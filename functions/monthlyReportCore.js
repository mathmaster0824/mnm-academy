/* MNM monthly report core v1
 * 월말 학습 리포트 초안 생성 로직. Firestore/DOM에 접근하지 않는 순수 함수 모음이다.
 * - 앱(index.html)과 Cloud Functions(functions/index.js)가 이 파일의 동일한 코드를 사용한다.
 *   index.html 안의 MONTHLY_CORE_START ~ MONTHLY_CORE_END 사이 내용은 이 파일과 항상 같아야 하며,
 *   `node scripts/check-monthly-core-sync.js` 로 확인한다.
 * - 기록에 실제로 있는 정보만 쓰고, 없으면 '기록 없음'으로 둔다. 내부 전용 메모(conceptMemo 등)는 입력으로 받지 않는다.
 */
var MR_VERSION = 1;
var MR_CUTOVER = '2026-09-07'; // 숙제 리스타트 기준일: 이전 날짜는 제출 집계에서 제외
var MR_NONE = '기록 없음';
var MR_DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function mrPad(n) { return String(n).padStart(2, '0'); }
function mrMonthRange(ym) {
  var p = String(ym).split('-'), y = Number(p[0]), m = Number(p[1]);
  var ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: y + '-' + mrPad(m) + '-01', endEx: ny + '-' + mrPad(nm) + '-01', end: y + '-' + mrPad(m) + '-' + mrPad(last) };
}
// 'YYYY-MM-DD' 날짜가 속한 달의 직전 달 'YYYY-MM'
function mrPrevMonthOf(dateISO) {
  var y = Number(dateISO.slice(0, 4)), m = Number(dateISO.slice(5, 7));
  m -= 1; if (m === 0) { m = 12; y -= 1; }
  return y + '-' + mrPad(m);
}
function mrAddDays(dateISO, n) {
  var d = new Date(dateISO + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.getUTCFullYear() + '-' + mrPad(d.getUTCMonth() + 1) + '-' + mrPad(d.getUTCDate());
}
function mrWeekStart(dateISO) {
  var dow = new Date(dateISO + 'T00:00:00Z').getUTCDay();
  return mrAddDays(dateISO, dow === 0 ? -6 : 1 - dow);
}
// 월에 걸친 모든 주의 월요일 목록 (weeklyPlans 문서 ID: 반ID_주시작일)
function mrWeekStartsOfMonth(ym) {
  var r = mrMonthRange(ym), out = [], w = mrWeekStart(r.start);
  while (w < r.endEx) { out.push(w); w = mrAddDays(w, 7); }
  return out;
}
function mrHash(str) {
  var h = 5381;
  for (var i = 0; i < str.length; i++) { h = ((h << 5) + h + str.charCodeAt(i)) | 0; }
  return (h >>> 0).toString(16);
}
function mrMd(dateISO) { return Number(dateISO.slice(5, 7)) + '/' + Number(dateISO.slice(8, 10)); }
function mrHasText(v) { return v !== undefined && v !== null && String(v).trim() !== ''; }

// 제출 문서 상태 분류: submitted(제출 완료·인정·레거시) / pending(과거 방식 검토대기) / rejected(불합격·재제출 필요)
function mrSubmissionKind(sub) {
  var st = String((sub && sub.status) || '').trim();
  if (st === '' || st === '확인' || st === 'approved' || st === '제출완료') return 'submitted';
  if (st === '불합격' || st === '최종불합격' || st === 'rejected') return 'rejected';
  return 'pending';
}

/* input:
 *  month 'YYYY-MM', today 'YYYY-MM-DD'
 *  student {id,name,grade}
 *  classes [{id,name}]            이 달에 기록이 있거나 현재 소속인 반
 *  records [{clsId,date,rec}]     classRecords[반_날짜][학생ID]
 *  plans   [{clsId,weekStart,plan}] weeklyPlans[반_주시작일] 문서 데이터
 *  submissions [{date,classId,sub}] 해당 학생의 이 달 제출 문서 (classId는 문서의 classId, 없으면 '')
 *  kmm [{date,score,range}]
 *  stepLabelOf(stepId, rec) → 표시용 STEP 이름 (없으면 스냅샷 사용)
 */
function mrVideoKey(item) {
  return item.assignmentId ? JSON.stringify(['id',item.assignmentId]) : JSON.stringify(['legacy',item.title,item.url,item.assignedAt]);
}
function mrVideoReview(reviews,item) {
  var key=mrVideoKey(item);
  return (reviews || []).find(function (row) { return row.key===key; });
}
function mrVideoState(item,reviews) {
  var evidence=mrVideoReview(reviews,item);
  var last=evidence?.events?.at(-1);
  return {done:Boolean(item.done || last?.confirmed), direct:Boolean(last?.confirmed), photo:Boolean(item.done && item.photos?.length), at:last?.at || ''};
}
function mrVideoSummary(records) {
  var counts={total:0,completed:0,direct:0,photo:0};
  records.forEach(function (rec) {
    (rec.videoAssignments || []).forEach(function (item) {
      var state=mrVideoState(item,rec.videoAssignmentReviews);
      counts.total++;
      if(state.done) counts.completed++;
      if(state.direct) counts.direct++;
      if(state.photo) counts.photo++;
    });
  });
  return counts;
}
function mrVideoLine(stats) {
  if(!stats?.total) return '';
  return '· 동영상 숙제: '+stats.completed+'/'+stats.total+' 완료 · 원장 직접 확인 '+stats.direct+'건 · 필기사진 인증 '+stats.photo+'건';
}

// 10점제 점수(앱의 homeworkScoreValue와 같은 기준). 이 파일은 앱 밖에서도 단독으로 돌아야 하므로 여기 둔다. 0점도 점수다.
function mrHomeworkScore(rec) {
  var score = rec && rec.homeworkQualityScore;
  return score && score.version === 1 && Number.isFinite(score.total) && score.total >= 0 && score.total <= 10 ? score.total : null;
}
function mrScoreAverage(scores) {
  return (scores.reduce(function (a, b) { return a + b; }, 0) / scores.length).toFixed(1);
}

/* 수업일 하나의 개념학습·유형학습 기록. 두 영역은 서로 독립이다.
 * - 새 입력: rec.lanes.concept / rec.lanes.practice. 예전 입력(rec.stepId·stepType·lessonDetail 등)은 고치지 않고 당시 구분의 영역으로 읽는다.
 * - 수동 진도가 비어 있을 때만 교재 채점 진도(textbookProgress[].progressLabel)로 채워 보여준다(auto). 저장된 수동 기록은 바꾸지 않는다. */
var MR_LANES = { concept: '개념학습', practice: '유형학습' };
function mrTextbookLane(rec, lane) {
  var labels = [];
  Object.keys((rec && rec.textbookProgress) || {}).map(function (id) { return rec.textbookProgress[id]; })
    .filter(function (row) { return row && row.round === lane && row.firstCount > 0 && row.progressLabel; })
    .sort(function (a, b) { return a.pdfPage - b.pdfPage; })
    .forEach(function (row) { if (labels.indexOf(row.progressLabel) < 0) labels.push(row.progressLabel); });
  return labels;
}
// 그날 이 영역의 교재 채점 흔적(쪽·풀이 수). '학습 안 함'과 충돌하는지, 원장이 확인한 뒤 채점이 더 생겼는지 비교한다.
function mrGradedMark(rec, lane) {
  var rows = (rec && rec.textbookProgress) || {};
  return Object.keys(rows).filter(function (id) { var row = rows[id]; return row && row.round === lane && (row.firstCount || row.retryCount || row.secondCount); }).sort()
    .map(function (id) { return [id, rows[id].firstCount || 0, rows[id].retryCount || 0, rows[id].secondCount || 0].join(':'); }).join('|');
}
/* 상태(part.status): 'done' 학습 진행 · 'skipped' 학습 안 함 · '' 미기록. 상태를 고르지 않아도 적은 내용이나 교재 채점이 있으면 학습 진행이다.
 * 학습 안 함이면 그날 내용은 진도로 세지 않고 part.kept에 그대로 돌려준다(저장된 기록은 지우지 않는다).
 * 학습 안 함인데 채점 기록이 있으면 part.conflict. 원장이 '학습 안 함 유지'를 확인하면 그때의 채점 흔적을 skipChecked에 남긴다. */
function mrLessonLanes(rec) {
  rec = rec || {};
  var legacy = rec.stepType === '유형' ? 'practice' : 'concept', out = {};
  Object.keys(MR_LANES).forEach(function (lane) {
    var own = (rec.lanes && rec.lanes[lane]) || {}, part = { ownStep: own.stepId !== undefined, ownExtras: own.extraSteps !== undefined };
    ['stepId', 'stepLabelSnapshot', 'lessonDetail', 'extraSteps', 'extraStepLabelSnapshots'].forEach(function (key) {
      var value = own[key] !== undefined ? own[key] : lane === legacy ? rec[key] : undefined;
      part[key] = /^extra/.test(key) ? (Array.isArray(value) ? value : []) : value || '';
    });
    if (!part.stepId && !part.stepLabelSnapshot && !part.extraSteps.length) {
      var labels = mrTextbookLane(rec, lane);
      if (labels.length) { part.auto = true; part.stepLabelSnapshot = labels[0]; part.extraStepLabelSnapshots = labels.slice(1); }
    }
    var filled = Boolean(part.stepId || part.stepLabelSnapshot || part.extraSteps.length || mrHasText(part.lessonDetail));
    part.status = own.status === 'skipped' ? 'skipped' : own.status === 'done' || filled ? 'done' : '';
    part.filled = filled;
    if (part.status === 'skipped') {
      var graded = mrGradedMark(rec, lane);
      part = { status: 'skipped', filled: filled, conflict: Boolean(graded) && own.skipChecked !== graded, kept: part, ownStep: part.ownStep, ownExtras: part.ownExtras,
        stepId: '', stepLabelSnapshot: '', lessonDetail: '', extraSteps: [], extraStepLabelSnapshots: [] };
    }
    out[lane] = part;
  });
  return out;
}
// 비어 있지 않은 영역만 글로 바꾼다. labelOf(STEP ID, 기록) → 이름
function mrLessonLines(rec, labelOf) {
  var lanes = mrLessonLanes(rec), split = Boolean((rec && rec.lanes) || lanes.concept.auto || lanes.practice.auto);
  return Object.keys(MR_LANES).map(function (lane) {
    var part = lanes[lane];
    var step = part.stepId ? ((part.ownStep && part.stepLabelSnapshot) || labelOf(part.stepId, part) || part.stepLabelSnapshot) : part.stepLabelSnapshot;
    var extras = part.extraSteps.length ? part.extraSteps.map(function (id, i) { return (part.ownExtras && part.extraStepLabelSnapshots[i]) || labelOf(id, part) || part.extraStepLabelSnapshots[i] || ''; }) : part.extraStepLabelSnapshots;
    var detail = mrHasText(part.lessonDetail) ? String(part.lessonDetail).replace(/\s*\n+\s*/g, ' ').trim() : '';
    return { lane: lane, name: MR_LANES[lane], split: split, auto: Boolean(part.auto), step: step || '', extras: extras.filter(Boolean), detail: detail };
  }).filter(function (line) { return line.step || line.extras.length || line.detail; });
}

// 학습 안 함과 채점 기록이 어긋나 원장 확인이 필요한 영역 이름
function mrLaneConflicts(rec) {
  var lanes = mrLessonLanes(rec);
  return Object.keys(MR_LANES).filter(function (lane) { return lanes[lane].conflict; }).map(function (lane) { return MR_LANES[lane]; });
}

function mrBuildMonthlyReport(input) {
  var range = mrMonthRange(input.month);
  var today = input.today || range.end;
  var stepLabelOf = input.stepLabelOf || function (id, rec) { return (rec && rec.stepLabelSnapshot) || ''; };
  var classes = input.classes || [];
  var clsName = {}; classes.forEach(function (c) { clsName[c.id] = c.name; });
  var records = (input.records || []).filter(function (r) { return r.date >= range.start && r.date < range.endEx; })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.clsId < b.clsId ? -1 : 1); });

  // 1) 출결
  var att = { lessons: records.length, present: 0, late: 0, absent: 0, other: 0, abnormal: [] };
  records.forEach(function (r) {
    var a = (r.rec && r.rec.attendance) || '';
    if (a === '출석') att.present++; else if (a === '지각') { att.late++; att.abnormal.push(mrMd(r.date) + ' 지각'); }
    else if (a === '결석') { att.absent++; att.abnormal.push(mrMd(r.date) + ' 결석'); } else att.other++;
  });

  // 2) 진도 + 수업 상세
  var progress = [], skips = {}, conflicts = [];
  records.forEach(function (r) {
    // 학습 안 함은 진도 미달이 아니라 '미진행 일수'로만 센다. 결석한 날과 아직 확인하지 않은 충돌은 세지 않는다.
    var lanes = mrLessonLanes(r.rec);
    Object.keys(MR_LANES).forEach(function (lane) {
      if (lanes[lane].conflict) conflicts.push(mrMd(r.date) + ' ' + MR_LANES[lane]);
      else if (lanes[lane].status === 'skipped' && r.rec.attendance !== '결석') skips[lane] = (skips[lane] || 0) + 1;
    });
    // lane은 나눠 적은 기록에만 붙인다. 예전 기록만 있는 달의 리포트는 '변화 없음'으로 그대로 남는다.
    mrLessonLines(r.rec, stepLabelOf).forEach(function (line) {
      var entry = { date: r.date, clsId: r.clsId, step: line.step, extras: line.extras, detail: line.detail };
      if (line.split) entry.lane = line.lane;
      progress.push(entry);
    });
  });

  // 3) 숙제 제출 이행: 주간계획에 숙제가 적힌 날(리스타트 기준일 이후, 오늘까지)을 기준으로 반별 집계
  var perClassHw = {};
  classes.forEach(function (c) { perClassHw[c.id] = { planned: 0, submitted: 0, pending: 0, rejected: 0, missing: 0, missingDates: [], hasPlan: false }; });
  var subsByDate = {};
  (input.submissions || []).forEach(function (s) { if (s.date >= range.start && s.date < range.endEx) { (subsByDate[s.date] = subsByDate[s.date] || []).push(s); } });
  (input.plans || []).forEach(function (pl) {
    var h = perClassHw[pl.clsId]; if (!h) return;
    var per = (pl.plan && pl.plan[input.student.id]) || {};
    h.hasPlan = true;
    for (var off = 0; off < 7; off++) {
      var date = mrAddDays(pl.weekStart, off);
      if (date < range.start || date >= range.endEx || date > today || date < MR_CUTOVER) continue;
      var cell = per[MR_DAY_KEYS[new Date(date + 'T00:00:00Z').getUTCDay()]];
      if (!mrHasText(cell)) continue;
      h.planned++;
      var cands = (subsByDate[date] || []).filter(function (s) { return !s.classId || s.classId === pl.clsId; });
      var best = cands.find(function (s) { return s.classId === pl.clsId; }) || cands[0];
      if (!best) { h.missing++; h.missingDates.push(date); continue; }
      var k = mrSubmissionKind(best.sub);
      if (k === 'submitted') h.submitted++; else if (k === 'pending') h.pending++; else h.rejected++;
    }
  });
  var hwTotals = { planned: 0, submitted: 0, pending: 0, rejected: 0, missing: 0 };
  Object.keys(perClassHw).forEach(function (id) { ['planned', 'submitted', 'pending', 'rejected', 'missing'].forEach(function (k) { hwTotals[k] += perClassHw[id][k]; }); });
  var hwHasPlan = Object.keys(perClassHw).some(function (id) { return perClassHw[id].hasPlan; });
  var submittedDays = {}; (input.submissions || []).forEach(function (s) { if (mrSubmissionKind(s.sub) === 'submitted') submittedDays[s.date] = true; });

  // 4) 숙제 완성도 (수업 중 기록한 값만, 미기록은 미평가)
  var comp = { '상': 0, '중': 0, '하': 0, unrated: 0, scores: [], perClass: {} };
  classes.forEach(function (c) { comp.perClass[c.id] = { '상': 0, '중': 0, '하': 0, unrated: 0, scores: [] }; });
  records.forEach(function (r) {
    var lv = r.rec && r.rec.homeworkCompletionLevel;
    var pc = comp.perClass[r.clsId] || (comp.perClass[r.clsId] = { '상': 0, '중': 0, '하': 0, unrated: 0, scores: [] });
    var numeric=mrHomeworkScore(r.rec);
    if(numeric!==null){comp.scores.push(numeric);pc.scores.push(numeric);}
    else if (lv === '상' || lv === '중' || lv === '하') { comp[lv]++; pc[lv]++; } else { comp.unrated++; pc.unrated++; }
  });

  // 5) 점수
  var tests = [];
  records.forEach(function (r) {
    var v = r.rec && r.rec.dailyTestScore;
    if (v !== undefined && v !== null && v !== '' && !isNaN(Number(v))) tests.push({ date: r.date, score: Number(v) });
  });
  var kmm = (input.kmm || []).filter(function (k) { return k.date >= range.start && k.date < range.endEx && k.score !== undefined && k.score !== '' && !isNaN(Number(k.score)); })
    .map(function (k) { return { date: k.date, score: Number(k.score), range: k.range || '' }; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var avg = tests.length ? Math.round(tests.reduce(function (a, b) { return a + b.score; }, 0) / tests.length) : null;

  // 6) 특이사항
  var notes = [];
  records.forEach(function (r) { if (r.rec && mrHasText(r.rec.note)) notes.push({ date: r.date, clsId: r.clsId, note: String(r.rec.note).replace(/\s*\n+\s*/g, ' ').trim() }); });

  // 7) 다음 달 방향 초안 (기록 기반 문장만. 원장 검토 전제)
  var dir = [];
  if (progress.length) {
    var last = progress[progress.length - 1];
    var lastTxt = last.step || last.detail;
    if (progress.some(function (p) { return p.lane; })) lastTxt = Object.keys(MR_LANES).map(function (lane) {
      var own = progress.filter(function (p) { return p.lane === lane; }).pop();
      return own ? MR_LANES[lane] + ' ' + (own.step || own.detail) : '';
    }).filter(Boolean).join(', ') || lastTxt;
    if (lastTxt) dir.push('이번 달 마지막 진도(' + lastTxt + ')에 이어 다음 단계를 진행할 예정입니다.');
  }
  if (tests.length >= 2 && tests[tests.length - 1].score < tests[0].score - 5) dir.push('일일테스트 점수가 월초보다 내려가 있어 취약 단원 점검과 복습을 병행하겠습니다.');
  else if (avg !== null && avg < 70) dir.push('일일테스트 평균이 ' + avg + '점으로, 기본 개념 정리와 반복 확인에 비중을 두겠습니다.');
  if (comp['하'] >= 2 || (comp['하'] >= 1 && comp['하'] >= comp['상'] + comp['중'])) dir.push('숙제 완성도 ‘하’가 반복되어, 분량 조절과 풀이·오답 정리 습관 점검을 함께 하겠습니다.');
  if (att.absent >= 2) dir.push('결석이 있었던 부분은 보강 여부를 확인하겠습니다.');
  if (hwHasPlan && hwTotals.missing >= 2) dir.push('숙제 미제출이 있었던 날이 있어 제출 습관을 함께 점검하겠습니다.');

  var multi = classes.length > 1;
  var perClass = classes.map(function (c) {
    var recs = records.filter(function (r) { return r.clsId === c.id; });
    var lastP = progress.filter(function (p) { return p.clsId === c.id; }).pop();
    return {
      clsId: c.id, name: c.name, lessons: recs.length,
      present: recs.filter(function (r) { return r.rec && r.rec.attendance === '출석'; }).length,
      lastProgress: lastP ? (lastP.step || lastP.detail || '') : '',
      homework: perClassHw[c.id], completeness: comp.perClass[c.id]
    };
  });

  var data = {
    version: MR_VERSION, month: input.month, studentId: input.student.id,
    attendance: att, progress: progress, homework: { totals: hwTotals, hasPlan: hwHasPlan, perClass: perClassHw, submittedDays: Object.keys(submittedDays).length },
    completeness: { '상': comp['상'], '중': comp['중'], '하': comp['하'], unrated: comp.unrated },
    scores: { dailyTests: tests, average: avg, kmm: kmm }, notes: notes, nextDirection: dir,
    perClass: multi ? perClass : []
  };
  // 점수가 있는 달에만 넣어, 등급만 쓰던 기존 리포트는 '변화 없음'으로 그대로 남는다.
  if(comp.scores.length) data.completeness.scores=comp.scores;
  var videos=mrVideoSummary(records.map(function (r) { return r.rec || {}; }));
  if(videos.total) data.videoHomework=videos;
  if(Object.keys(skips).length) data.laneSkips=skips;
  return { data: data, text: mrRenderText(input.student, data, clsName, multi), sig: mrHash(JSON.stringify(data)), conflicts: conflicts };
}

function mrRenderText(student, d, clsName, multi) {
  var m = Number(d.month.slice(5, 7));
  var L = [];
  L.push('[M&m 수학훈련소] ' + student.name + ' 학생 ' + m + '월 학습 리포트');
  L.push('');
  L.push('1. 출결·수업 참여');
  if (!d.attendance.lessons) L.push('· ' + MR_NONE);
  else {
    L.push('· 수업 ' + d.attendance.lessons + '회 (출석 ' + d.attendance.present + ' · 지각 ' + d.attendance.late + ' · 결석 ' + d.attendance.absent + ')');
    if (d.attendance.abnormal.length) L.push('· 지각·결석: ' + d.attendance.abnormal.join(', '));
  }
  L.push('');
  L.push('2. 진도와 수업 내용');
  if (!d.progress.length && !d.laneSkips) L.push('· ' + MR_NONE);
  d.progress.forEach(function (p) {
    var head = (multi && clsName[p.clsId] ? '[' + clsName[p.clsId] + '] ' : '') + (p.lane ? MR_LANES[p.lane] + (p.step ? ' ' : '') : '') + (p.step || '');
    if (p.extras.length) head += (head ? ' + ' : '') + p.extras.join(', ');
    L.push('· ' + mrMd(p.date) + ' ' + head + (p.detail ? (head ? ' — ' : '') + p.detail : ''));
  });
  if (d.laneSkips) L.push('· 미진행(진도 평가에서 제외): ' + Object.keys(MR_LANES).filter(function (lane) { return d.laneSkips[lane]; }).map(function (lane) { return MR_LANES[lane] + ' ' + d.laneSkips[lane] + '일'; }).join(', '));
  L.push('');
  L.push('3. 숙제 제출 이행');
  if (d.homework.hasPlan) {
    var t = d.homework.totals;
    if (!t.planned) L.push('· ' + MR_NONE);
    else {
      L.push('· 숙제가 있었던 ' + t.planned + '일 중 제출 완료 ' + t.submitted + '일' + (t.pending ? ' · 확인 대기 ' + t.pending + '일' : '') + (t.rejected ? ' · 재제출 필요 ' + t.rejected + '일' : '') + (t.missing ? ' · 미제출 ' + t.missing + '일' : ''));
    }
  } else if (d.homework.submittedDays) {
    L.push('· 제출 완료 ' + d.homework.submittedDays + '일 (주간 숙제 계획 기록 없음)');
  } else L.push('· ' + MR_NONE);
  var videoLine=mrVideoLine(d.videoHomework);
  if(videoLine) L.push(videoLine);
  L.push('');
  L.push('4. 숙제 완성도 (수업 시간 확인)');
  var c = d.completeness, ratedN = c['상'] + c['중'] + c['하'];
  if(c.scores?.length)L.push('· 10점제 평균 '+mrScoreAverage(c.scores)+'점 ('+c.scores.length+'회 평가)');
  if (!ratedN && !c.unrated && !c.scores?.length) L.push('· ' + MR_NONE);
  else if(!ratedN&&c.scores?.length) { if(c.unrated) L.push('· 미평가 '+c.unrated+'회'); }
  else L.push('· 상 ' + c['상'] + ' · 중 ' + c['중'] + ' · 하 ' + c['하'] + ' · 미평가 ' + c.unrated);
  L.push('');
  L.push('5. 점수');
  if (!d.scores.dailyTests.length && !d.scores.kmm.length) L.push('· ' + MR_NONE);
  if (d.scores.dailyTests.length) {
    var ts = d.scores.dailyTests, f = ts[0], l = ts[ts.length - 1];
    L.push('· 일일테스트 ' + ts.length + '회 평균 ' + d.scores.average + '점' + (ts.length > 1 ? ' (' + mrMd(f.date) + ' ' + f.score + '점 → ' + mrMd(l.date) + ' ' + l.score + '점)' : ''));
  }
  d.scores.kmm.forEach(function (k) { L.push('· KMM ' + mrMd(k.date) + ' ' + k.score + '점' + (k.range ? ' (' + k.range + ')' : '') + ' ' + (k.score >= 80 ? 'PASS' : 'FAIL')); });
  L.push('');
  L.push('6. 특이사항');
  if (!d.notes.length) L.push('· ' + MR_NONE);
  d.notes.forEach(function (n) { L.push('· ' + mrMd(n.date) + (multi && clsName[n.clsId] ? ' [' + clsName[n.clsId] + ']' : '') + ' ' + n.note); });
  if (multi && d.perClass.length) {
    L.push('');
    L.push('[반별 요약]');
    d.perClass.forEach(function (p) {
      var hw = p.homework || {}, cp = p.completeness || {};
      L.push('· ' + p.name + ': 수업 ' + p.lessons + '회' + (p.lastProgress ? ' · 최근 진도 ' + p.lastProgress : '') +
        (hw.planned ? ' · 숙제 제출 ' + hw.submitted + '/' + hw.planned + '일' : '') +
        (cp.scores?.length ? ' · 완성도 10점제 평균 ' + mrScoreAverage(cp.scores) + '점' : '') +
        (!cp.scores?.length || cp['상'] || cp['중'] || cp['하'] ? ' · 완성도 상 ' + (cp['상'] || 0) + ' 중 ' + (cp['중'] || 0) + ' 하 ' + (cp['하'] || 0) : '') + ' 미평가 ' + (cp.unrated || 0));
    });
  }
  L.push('');
  L.push('7. 다음 달 학습 방향');
  if (!d.nextDirection.length) L.push('· ' + MR_NONE);
  d.nextDirection.forEach(function (x) { L.push('· ' + x); });
  return L.join('\n');
}

/* 재생성 시 문서 갱신 규칙 (앱·함수 공통).
 * existing: 기존 monthlyReports 문서 데이터 또는 null, built: mrBuildMonthlyReport 결과, nowISO: 생성 시각
 * 반환: { action: 'create'|'skip'|'update'|'newer', doc } — doc은 저장할 전체 문서(create/update) 또는 변경 필드(newer)
 * 원칙: 원장 수정본(edited)은 절대 덮어쓰지 않는다. 수정본이 있으면 새 초안은 versions에만 쌓고 hasNewerDraft로 알린다. */
function mrApplyGenerated(existing, built, nowISO, studentName) {
  var entry = { version: 1, generatedAt: nowISO, sig: built.sig, text: built.text };
  if (!existing) {
    return { action: 'create', doc: { month: built.data.month, studentId: built.data.studentId, studentName: studentName || '', status: 'draft',
      generated: { version: 1, generatedAt: nowISO, sig: built.sig, text: built.text, data: built.data }, versions: [entry], edited: null, hasNewerDraft: false, createdAt: nowISO } };
  }
  var cur = existing.generated || {};
  if (cur.sig === built.sig) return { action: 'skip', doc: {} };
  var versions = (existing.versions || []).slice();
  var nextVersion = (versions.length ? Math.max.apply(null, versions.map(function (v) { return v.version || 0; })) : (cur.version || 0)) + 1;
  entry.version = nextVersion;
  versions.push(entry);
  if (versions.length > 8) versions = versions.slice(versions.length - 8);
  if ((existing.edited && mrHasText(existing.edited.text)) || existing.status === 'reviewed' || existing.status === 'edited') {
    // 수정본 보존: generated는 최신 자동 초안으로 갱신하되 edited는 그대로 두고 알림만 켠다.
    return { action: 'newer', doc: { generated: { version: nextVersion, generatedAt: nowISO, sig: built.sig, text: built.text, data: built.data }, versions: versions, hasNewerDraft: true, updatedAt: nowISO } };
  }
  return { action: 'update', doc: { generated: { version: nextVersion, generatedAt: nowISO, sig: built.sig, text: built.text, data: built.data }, versions: versions, hasNewerDraft: false, status: 'draft', updatedAt: nowISO } };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { mrLaneConflicts: mrLaneConflicts, mrGradedMark: mrGradedMark, MR_VERSION: MR_VERSION, mrMonthRange: mrMonthRange, mrPrevMonthOf: mrPrevMonthOf, mrWeekStartsOfMonth: mrWeekStartsOfMonth, mrBuildMonthlyReport: mrBuildMonthlyReport, mrApplyGenerated: mrApplyGenerated, mrSubmissionKind: mrSubmissionKind, mrAddDays: mrAddDays, mrLessonLanes: mrLessonLanes, mrLessonLines: mrLessonLines };
}
