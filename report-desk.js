/* 알림톡 보고서 준비(원장 전용).
 * - 일일·월말 보고서 초안을 승인된 템플릿 변수에 맞춰 만들고, 교재 완료·비교 보고서 초안과 함께 확인·수정·승인한다.
 * - 저장: learningReports/{종류}__{학생ID}__{기준}. 보고서마다 문서가 하나라 두 번 만들어지지 않는다.
 * - 종합 피드백도 기록에 있는 사실만으로 초안을 만든다. 기록이 없는 항목은 문장을 만들지 않는다.
 * - '4종 점검'은 재원생 기록으로 결과를 미리 볼 뿐 아무것도 저장하지 않는다.
 * - 원장이 고친 칸은 다시 만들어도 그대로 두고, 승인한 보고서는 건드리지 않는다.
 * - 이 파일에는 발송 기능이 없다. 승인은 '보내도 되는 글'이라는 표시일 뿐이며 아무것도 나가지 않는다. */
(function () {
  'use strict';

  const Alimtalk = typeof module === 'object' && module.exports ? require('./alimtalk-templates') : MnmAlimtalk;
  const clean = value => String(value ?? '').trim();
  const bullets = lines => lines.length > 1 ? '\n' + lines.map(line => '  - ' + line).join('\n') : lines[0] || '';
  const day = date => Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));
  const share = (count, total) => Math.round(count / total * 100) + '%';

  function dailyValues(name, dateText, parts) {
    const tests = [];
    if (parts.kmm) tests.push(`KMM: ${parts.kmm.score}점 (${parts.kmm.score >= 80 ? 'PASS' : 'FAIL'})${parts.kmm.score < 70 ? ' · 수업 전후 30분 보강 예정' : ''}`);
    if (parts.score !== null) tests.push(`일일 TEST: ${parts.score}점 (${parts.score >= 80 ? 'PASS' : 'FAIL'})`);
    else tests.push(parts.kmm ? '일일 TEST: KMM 응시일로 실시하지 않음' : parts.attendance === '결석' ? '일일 TEST: 결석으로 응시하지 않음' : '일일 TEST: 실시하지 않음');
    const round = label => bullets(parts.textbooks.filter(line => line.startsWith('· ' + label + ': ')).map(line => line.slice(label.length + 4)));
    return { 학생명: name, 학습일자: dateText, 학습신호등: parts.traffic, 출석상태: parts.attendance, 평가결과: tests.map(line => '· ' + line).join('\n'),
      학습내용: parts.step, 수업상세: parts.detail, 문제적용: parts.practice, 개념회독: round('개념회독'), 유형회독: round('유형회독'),
      숙제제출이행: parts.homework, 숙제완성도: parts.quality, 동영상숙제: parts.videos, 특이사항: parts.note, 누적경고: parts.warnings, 교재완료: parts.booksDone };
  }

  /* 월말 종합 피드백 자동 초안. 출결·진도·채점·시험·숙제 기록에 있는 수와 이름만 문장으로 옮긴다.
   * 태도·이해도·성향 같은 평가는 기록으로 확인할 수 없으므로 만들지 않는다. 판단과 격려는 원장이 덧붙인다. */
  function monthlyFeedback({ month, data, records, lastStep, weak, fromMarks }) {
    const lines = [], { attendance, homework: { totals } } = data;
    const counts = [['출석', attendance.present], ['지각', attendance.late], ['결석', attendance.absent]].filter(([, count]) => count);
    if (counts.length) lines.push(`${Number(month.slice(5))}월 수업 기록 ${attendance.lessons}회 중 ${counts.map(([label, count]) => `${label} ${count}회`).join(', ')}입니다.`);
    const steps = [['개념학습', lastStep('concept')], ['유형학습', lastStep('practice')]].filter(([, row]) => row).map(([label, row]) => `${label} ‘${row.step}’`);
    if (steps.length) lines.push(`마지막 진도 기록은 ${steps.join(', ')}입니다.`);
    const pages = records.flatMap(({ rec }) => Object.values(rec.textbookProgress || {})), sum = key => pages.reduce((total, row) => total + (row?.[key] || 0), 0);
    if (sum('firstCount') && pages.every(row => !row?.firstCount || Number.isInteger(row.firstCorrect))) lines.push(`교재 ${sum('firstCount')}문항을 새로 풀어 처음에 ${sum('firstCorrect')}문항을 맞혔습니다(${share(sum('firstCorrect'), sum('firstCount'))}).`);
    if (sum('secondCount')) lines.push(`2회독 재풀이 ${sum('secondCount')}문항 중 ${sum('secondCorrect')}문항을 맞혔습니다.`);
    const tests = data.scores.dailyTests;
    if (tests.length) lines.push(`일일 TEST ${tests.length}회 평균은 ${Math.round(tests.reduce((total, row) => total + row.score, 0) / tests.length * 10) / 10}점${tests.length > 1 ? `이며, 첫 시험 ${tests[0].score}점, 마지막 시험 ${tests.at(-1).score}점입니다` : '입니다'}.`);
    if (data.scores.kmm.length) lines.push(`KMM은 ${data.scores.kmm.map(row => row.score + '점').join(', ')}입니다.`);
    if (totals.planned) lines.push(`숙제가 있던 ${totals.planned}일 중 ${totals.submitted}일 제출이 확인됐습니다.`);
    const most = Alimtalk.mostOf([...weak]);
    if (most) lines.push(fromMarks ? `처음 틀린 문항이 가장 많은 단원은 ${most.names}입니다(${most.each}${most.count}문항).` : `수업 기록에 가장 많이 적힌 오답 유형은 ${most.names}입니다(${most.each}${most.count}회).`);
    return lines.join(' ');
  }

  // data: mrBuildMonthlyReport 결과. records: 그 달 수업 기록. pages: 그 달에 저장된 교재 문항 기록.
  function monthlyValues({ name, month, data, records, pages, tracks, warnings }) {
    const inMonth = date => clean(date).startsWith(month);
    const lastStep = key => data.progress.filter(row => row.step && records.some(item => item.date === row.date && item.clsId === row.clsId && (row.lane || (item.rec.stepType === '유형' ? 'practice' : 'concept')) === key)).at(-1);
    const round = key => {
      const books = new Map();
      for (const { rec } of records) for (const row of Object.values(rec.textbookProgress || {})) {
        if (row?.round !== key || !row.firstCount) continue;
        const sum = books.get(row.book) || { count: 0, graded: 0, correct: 0 };
        sum.count += row.firstCount;
        if (Number.isInteger(row.firstCorrect)) { sum.graded += row.firstCount; sum.correct += row.firstCorrect; }
        books.set(row.book, sum);
      }
      const last = lastStep(key);
      const off = data.laneSkips?.[key];
      return bullets([last && `${last.step} (${day(last.date)})`, ...[...books].map(([book, sum]) => `${book} 새 풀이 ${sum.count}문항${sum.graded ? ` · 정답률 ${share(sum.correct, sum.graded)}` : ''}`), off && `미진행 ${off}일 (진도 평가 제외)`].filter(Boolean));
    };
    // 최초 오답이 많은 유형. 문항 기록이 없는 달에는 수업 기록에 적은 오답 유형을 쓴다.
    const weak = new Map();
    for (const page of pages) for (const [id, mark] of Object.entries(page.marks || {})) {
      if (mark.firstMark !== 'X' || !inMonth(mark.firstDate)) continue;
      const unit = page.itemUnits?.[id] || page.units || '단원 미확인';
      weak.set(unit, (weak.get(unit) || 0) + 1);
    }
    const fromMarks = weak.size > 0, items = fromMarks ? '문항' : '회';
    if (!fromMarks) for (const { rec } of records) for (const type of rec.errorTypes || []) {
      const label = typeof type === 'string' ? type : clean(type?.type);
      if (label) weak.set(label, (weak.get(label) || 0) + 1);
    }
    const tests = data.scores.dailyTests, average = tests.length ? tests.reduce((sum, row) => sum + row.score, 0) / tests.length : null;
    const { totals } = data.homework, quality = data.completeness, scores = quality.scores || [], levels = ['상', '중', '하'].filter(key => quality[key]);
    const attendance = data.attendance, monthly = warnings.filter(row => inMonth(row.date));
    const done = tracks.filter(track => track.done && inMonth(track.doneDate));
    return { 학생명: name, 보고연월: `${Number(month.slice(0, 4))}년 ${Number(month.slice(5))}월`,
      학습신호등: average === null ? '일일 TEST 기록 없음' : average >= 80 ? '🟢 순항 중' : average >= 60 ? '🟡 주의' : '🔴 관찰 필요',
      월간출결: attendance.lessons ? `수업 ${attendance.lessons}회 · 출석 ${attendance.present} · 지각 ${attendance.late} · 결석 ${attendance.absent}` : '',
      개념회독진도: round('concept'), 유형회독진도: round('practice'), 완료교재: done.map(track => track.book).join(', '),
      일일테스트현황: tests.length ? `${tests.length}회 · 평균 ${Math.round(average * 10) / 10}점` : '', KMM결과: data.scores.kmm.map(row => `${day(row.date)} ${row.score}점 (${row.score >= 80 ? 'PASS' : 'FAIL'})`).join(', '),
      주요오답유형: [...weak].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([unit, count]) => `${unit} ${count}${items}`).join(', '),
      숙제이행률: totals.planned ? `${share(totals.submitted, totals.planned)} (${totals.submitted}/${totals.planned}일)${totals.pending ? ` · 확인 대기 ${totals.pending}일` : ''}` : data.homework.submittedDays ? `제출 완료 ${data.homework.submittedDays}일` : '',
      숙제완성도: [scores.length && `10점 만점 평균 ${(scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1)}점`, levels.length && levels.map(key => `${key} ${quality[key]}회`).join(' · ')].filter(Boolean).join(' · '),
      동영상숙제: data.videoHomework ? `${data.videoHomework.completed}/${data.videoHomework.total} 완료` : '',
      경고현황: warnings.length ? `이번 달 ${monthly.length}회 · 누적 ${warnings.length}회` : '', 종합피드백: monthlyFeedback({ month, data, records, lastStep, weak, fromMarks }), 다음달학습방향: data.nextDirection.map(line => '· ' + line).join('\n') };
  }

  // 새 기록을 초안에 반영한다. 원장이 고친 칸은 그대로 두고, 승인한 보고서와 달라진 것이 없는 보고서는 저장하지 않는다.
  function mergeReport(existing, scope, auto, now) {
    if (!existing) return { ...scope, status: 'draft', revision: 1, values: auto, auto, createdAt: now, updatedAt: now };
    if (existing.status === 'approved' || JSON.stringify(Object.entries(existing.auto || {}).sort()) === JSON.stringify(Object.entries(auto).sort())) return null;
    const values = Object.fromEntries(Object.entries(auto).map(([key, value]) => [key, existing.values[key] === existing.auto?.[key] ? value : existing.values[key]]));
    return { ...existing, values, auto, revision: existing.revision + 1, updatedAt: now };
  }

  if (typeof module === 'object' && module.exports) { module.exports = { dailyValues, monthlyValues, mergeReport }; return; }

  const h = escapeHtml;
  const NAMES = { daily: '일일 리포트', monthly: '월말 성장 보고서', bookDone: '교재 완료 보고서', bookCompare: '교재 비교 보고서' };
  const STATUS = { draft: '초안', edited: '수정함', approved: '✓ 승인함' };
  const director = () => session?.mode === 'director';
  const reports = () => fsdb.collection('learningReports');
  let active;

  function close() {
    const ctx = active;
    active = undefined;
    ctx?.dialog.remove();
  }

  async function buildDaily(ctx) {
    const { date, classId } = ctx, cls = classById(classId), key = classId + '_' + date;
    // 화면에 남은 옛 자료가 아니라 서버의 최신 기록으로 만든다.
    const [record, submissions] = await Promise.all([fsdb.collection('classRecords').doc(key).get({ source: 'server' }),
      fsdb.collection('submissions').where('date', '>=', mrAddDays(date, -7)).where('date', '<=', date).get({ source: 'server' })]);
    if (!record.exists) return [];
    db.classRecords[key] = record.data();
    submissions.docs.forEach(doc => { db.submissions[doc.id] = doc.data(); });
    return (db.students || []).filter(student => student.status !== 'withdrawn' && record.data()[student.id]).map(student => ({
      scope: { type: 'daily', studentId: student.id, studentName: student.name, period: date, classId },
      id: ['daily', student.id, date, classId].join('__'),
      check: mrLaneConflicts(record.data()[student.id]).join('·'),
      auto: dailyValues(student.name, fmtDate(date), dailyReportParts(student, date, record.data()[student.id], cls?.dayGroup, classId)),
    }));
  }

  async function buildMonthly({ month }, onRaw) {
    const [raw, saved] = await Promise.all([mrFetchMonthData(month), fsdb.collection('textbookPageResults').where('updatedAt', '>=', month).get({ source: 'server' })]);
    onRaw?.(raw);
    const pages = saved.docs.map(doc => doc.data());
    return (db.students || []).filter(student => student.status !== 'withdrawn').map(student => {
      const input = mrInputForStudent(student, month, raw);
      if (!input.records.length) return null;
      const report = mrBuildMonthlyReport(input);
      return { check: report.conflicts.join(', '), scope: { type: 'monthly', studentId: student.id, studentName: student.name, period: month }, id: ['monthly', student.id, month].join('__'),
        auto: monthlyValues({ name: student.name, month, data: report.data, records: [...input.records].sort((a, b) => a.date.localeCompare(b.date)),
          pages: pages.filter(page => page.studentId === student.id), tracks: db.practiceProgress[student.id]?.tracks || [], warnings: verifiedWarnings(student) }) };
    }).filter(Boolean);
  }

  function transact(id, change) {
    return fsdb.runTransaction(async tx => {
      const current = (await tx.get(reports().doc(id))).data();
      const next = change(current);
      if (next) tx.set(reports().doc(id), next);
      return { data: next || current, action: !next ? 'same' : current ? 'updated' : 'created' };
    });
  }

  async function load(ctx) {
    const query = ctx.type === 'book' ? reports().where('type', 'in', ['bookDone', 'bookCompare']) : reports().where('type', '==', ctx.type).where('period', '==', ctx.type === 'daily' ? ctx.date : ctx.month);
    const [saved, contacts] = await Promise.all([query.get({ source: 'server' }), fsdb.collection('parentContacts').get({ source: 'server' })]);
    ctx.rows = new Map(saved.docs.map(doc => [doc.id, doc.data()]).filter(([, row]) => ctx.type !== 'daily' || row.classId === ctx.classId));
    ctx.contacts = Object.fromEntries(contacts.docs.map(doc => [doc.id, doc.data()]));
  }

  async function show(ctx) {
    if (active !== ctx) return;
    const { dialog } = ctx, turn = ctx.turn = {};
    const list = dialog.querySelector('[data-list]');
    list.textContent = '불러오는 중…';
    try { await load(ctx); } catch (error) { if (ctx.turn === turn && active === ctx) list.textContent = problemErrorText(error); return; }
    if (active === ctx && ctx.turn === turn) draw(ctx);
  }

  function draw(ctx) {
    const list = ctx.dialog.querySelector('[data-list]');
    const rows = [...ctx.rows].sort(([, a], [, b]) => a.studentName.localeCompare(b.studentName, 'ko'));
    list.innerHTML = rows.length ? `<p>보고서 ${rows.length}건 · 승인 ${rows.filter(([, row]) => row.status === 'approved').length}건</p>${rows.map(([id, row]) => {
      const filled = MnmAlimtalk.fill(row.type, row.values), phones = parentContacts.recipients(studentById(row.studentId), ctx.contacts[row.studentId]).length;
      return `<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line);gap:8px;flex-wrap:wrap;"><span><b>${h(row.studentName)}</b>${ctx.type === 'book' ? ' · ' + h(row.values.교재명) + ' · ' + NAMES[row.type] : ''}
        <small>${STATUS[row.status] || h(row.status)} · ${phones ? '받는 번호 ' + phones + '개' : '⚠ 받을 번호 없음'}${filled.problems.length ? ' · ⚠ ' + h(filled.problems[0]) : ''}</small></span>
        <button type="button" class="btn sm outline" data-open="${h(id)}" aria-label="${h(row.studentName)} 보고서 열기">열기</button></div>`; }).join('')}` : `<p>${ctx.type === 'book' ? '완료된 교재 보고서가 없습니다. 교재를 모두 채점하면 자동으로 생깁니다.' : '아직 만든 보고서가 없습니다.'}</p>`;
    list.querySelectorAll('[data-open]').forEach(button => { button.onclick = () => openReport(ctx, button.dataset.open); });
  }

  function openReport(ctx, id) {
    const { dialog } = ctx, list = dialog.querySelector('[data-list]'), row = ctx.rows.get(id), approved = row.status === 'approved';
    // 교재 보고서의 숫자는 채점 기록에서만 나온다. 채점을 고치고 교재 화면에서 다시 계산한다.
    const names = MnmAlimtalk.variablesOf(row.type).filter(name => name !== '학생명' && (!row.type.startsWith('book') || ['완료일', '보완영역', '종합피드백'].includes(name)));
    list.innerHTML = `<button type="button" class="btn sm outline" data-back>← 목록</button><h4>${h(row.studentName)} · ${NAMES[row.type]} (${STATUS[row.status] || h(row.status)})</h4>
      <form><fieldset ${approved ? 'disabled' : ''} style="border:0;padding:0;display:grid;gap:8px;">${names.map(name => {
        const long = /피드백|방향|영역|평가결과|회독|수업상세|특이사항/.test(name);
        return `<label>${name}${name === '종합피드백' && row.auto?.[name] ? (row.values[name] === row.auto[name] ? ' <small>(기록으로 만든 자동 초안 · 확인해 주세요)</small>' : ' <small>(원장 수정)</small>') : ''}<br>${long ? `<textarea name="${name}" rows="${name === '종합피드백' ? 4 : 2}" style="width:100%;">${h(row.values[name] ?? '')}</textarea>` : `<input name="${name}" value="${h(row.values[name] ?? '')}" style="width:100%;">`}</label>`; }).join('')}
      <button class="btn outline">수정 내용 저장</button></fieldset></form><p data-check></p><pre data-preview style="white-space:pre-wrap;background:#faf8f2;padding:12px;border-radius:9px;font-family:inherit;"></pre>
      <button type="button" class="btn ${approved ? 'outline' : 'gold'}" data-approve>${approved ? '승인 취소하고 고치기' : '이 내용으로 승인'}</button> <small>승인해도 발송되지 않습니다.</small>`;
    const form = list.querySelector('form'), approve = list.querySelector('[data-approve]');
    const typed = () => ({ ...row.values, ...Object.fromEntries(names.map(name => [name, form.elements[name].value])) });
    const preview = () => {
      const filled = MnmAlimtalk.fill(row.type, typed());
      list.querySelector('[data-preview]').textContent = approved ? row.approvedText : filled.text;
      list.querySelector('[data-check]').textContent = `${filled.length}/${MnmAlimtalk.LIMIT}자${filled.problems.length ? ' · 확인 필요: ' + filled.problems.join(' ') : ''}`;
      approve.disabled = !approved && filled.problems.length > 0;
      return filled;
    };
    const store = async (patch, done) => {
      if (ctx.busy || active !== ctx || !director()) return;
      ctx.busy = true;
      try {
        const { data } = await transact(id, current => {
          if (current?.revision !== row.revision) throw Error('다른 화면에서 보고서가 바뀌었습니다. 목록에서 다시 열어 주세요.');
          return { ...current, ...patch, revision: current.revision + 1, updatedAt: new Date().toISOString() };
        });
        ctx.rows.set(id, data);
        if (active === ctx && form.isConnected) { openReport(ctx, id); ctx.say(done); }
      } catch (error) { if (active === ctx) ctx.say(problemErrorText(error)); }
      finally { ctx.busy = false; }
    };
    form.oninput = preview;
    form.onsubmit = event => { event.preventDefault(); store({ values: typed(), status: 'edited' }, '수정 내용을 저장했습니다.'); };
    approve.onclick = () => {
      if (approved) return store({ status: 'edited', approvedText: '', approvedAt: '' }, '승인을 취소했습니다.');
      const unclear = row.type === 'daily' ? mrLaneConflicts(db.classRecords[row.classId + '_' + row.period]?.[row.studentId]) : [];
      if (unclear.length) return ctx.say(`${unclear.join('·')}: ‘학습 안 함’인데 교재 채점 기록이 있습니다. 수업 기록에서 확인하고 새 기록을 반영한 뒤 승인해 주세요.`);
      const filled = preview();
      if (!filled.problems.length) store({ values: typed(), status: 'approved', approvedText: filled.text, approvedAt: new Date().toISOString() }, '승인했습니다. 발송은 되지 않았습니다.');
    };
    list.querySelector('[data-back]').onclick = () => { ctx.say(''); draw(ctx); };
    preview();
  }

  async function generate(ctx, button) {
    if (ctx.busy || active !== ctx || !director()) return;
    if (ctx.type === 'monthly' && ctx.month >= todayISO().slice(0, 7) && !confirm('아직 끝나지 않은 달입니다. 지금까지의 기록으로 초안을 만들까요?')) return;
    ctx.busy = button.disabled = true;
    ctx.say('기록을 모으는 중…');
    try {
      // '학습 안 함'과 교재 채점이 어긋난 학생은 원장이 확인할 때까지 초안을 만들거나 고치지 않는다.
      const all = await (ctx.type === 'daily' ? buildDaily(ctx) : buildMonthly(ctx)), built = all.filter(row => !row.check), waiting = all.filter(row => row.check), now = new Date().toISOString();
      const saved = await Promise.all(built.map(({ id, scope, auto }) => transact(id, current => mergeReport(current, scope, auto, now))));
      const count = action => saved.filter(row => row.action === action).length;
      await show(ctx);
      const notice = waiting.length ? ` · ⚠ 확인 후 다시 만들기: ${waiting.map(row => `${row.scope.studentName} ${row.check}`).join(' / ')} — ‘학습 안 함’인데 교재 채점 기록이 있습니다. 반 화면의 수업 기록에서 확인해 주세요.` : '';
      if (active === ctx) ctx.say(all.length ? `새 초안 ${count('created')}건 · 새 기록 반영 ${count('updated')}건 · 그대로 ${count('same')}건${notice}` : '수업 기록이 없어 만들 보고서가 없습니다.');
    } catch (error) { if (active === ctx) ctx.say(problemErrorText(error)); }
    finally { ctx.busy = button.disabled = false; }
  }

  // 재원생의 실제 기록으로 4종을 만들어 보기만 한다. 저장도 발송도 하지 않는다.
  async function check(ctx, button) {
    if (ctx.busy || active !== ctx || !director()) return;
    ctx.busy = button.disabled = true;
    ctx.say('재원생 기록으로 만들어 보는 중… (저장하지 않습니다)');
    try {
      const students = (db.students || []).filter(student => student.status !== 'withdrawn');
      let raw;
      const [monthly, books, contacts] = await Promise.all([buildMonthly(ctx, value => { raw = value; }), textbookPageProgress.previewReports(students), fsdb.collection('parentContacts').get({ source: 'server' })]);
      // 일일 리포트는 반마다 그 달의 마지막 수업일 하나로 확인한다.
      const lessons = Object.entries(raw.recs).map(([classId, days]) => ({ classId, date: days.filter(row => students.some(student => row.data?.[student.id])).map(row => row.date).sort().at(-1) })).filter(row => row.date);
      const daily = (await Promise.all(lessons.map(buildDaily))).flat();
      if (active !== ctx) return;
      const phones = Object.fromEntries(contacts.docs.map(doc => [doc.id, doc.data()]));
      const made = [...[...daily, ...monthly].map(({ scope, auto, check }) => ({ ...(check && { reason: '학습 안 함과 채점 기록 확인 필요' }), type: scope.type, studentId: scope.studentId, name: scope.studentName, title: scope.type === 'daily' ? `${classById(scope.classId)?.name || ''} ${fmtDate(scope.period)}` : scope.period, values: check ? undefined : auto })), ...books];
      const summary = [`[보고서 4종 점검] ${ctx.month} · 재원생 ${students.length}명 · 받을 번호 확인 ${students.filter(student => parentContacts.recipients(student, phones[student.id]).length).length}명`];
      const sections = Object.keys(NAMES).map(type => {
        const rows = made.filter(row => row.type === type).map(row => ({ ...row, filled: row.values && Alimtalk.fill(type, row.values) }));
        const ready = rows.filter(row => row.filled), flawed = ready.filter(row => row.filled.problems.length), waiting = rows.filter(row => row.reason);
        const empty = Alimtalk.variablesOf(type).map(name => [name, ready.filter(row => !clean(row.values[name])).length]).filter(([, count]) => count);
        const line = `${NAMES[type]}: 생성 ${ready.length}건 · 확인 필요 ${flawed.length}건${waiting.length ? ` · ${type.startsWith('book') ? '완료 전' : '확인 대기'} ${waiting.length}건` : ''}`;
        const tally = list => Object.entries(list.reduce((sum, text) => ({ ...sum, [text]: (sum[text] || 0) + 1 }), {})).map(([text, count]) => `${text} ${count}건`).join(', ');
        const problems = tally(flawed.flatMap(row => row.filled.problems).map(text => text.replace(/^\d+자로.*/, '1,000자 초과'))), reasons = tally(waiting.map(row => row.reason.replace(/\d+\/\d+쪽/, '진행 중').replace(/ \d+개/g, '')));
        summary.push(line, ...[problems && '  확인: ' + problems, reasons && (type.startsWith('book') ? '  완료 전 이유: ' : '  확인 대기 이유: ') + reasons, empty.length && '  ‘해당 없음’으로 나오는 칸: ' + empty.map(([name, count]) => `${name} ${count}/${ready.length}`).join(', ')].filter(Boolean));
        return `<details data-type="${type}"><summary><b>${h(line)}</b></summary>${empty.length ? `<p><small>기록이 없어 ‘해당 없음’으로 나오는 칸: ${h(empty.map(([name, count]) => `${name} ${count}건`).join(', '))}</small></p>` : ''}
          ${ready.map(row => `<details><summary>${h(row.name)} · ${h(row.title)} · ${row.filled.length}자${row.filled.problems.length ? ' · ⚠ ' + h(row.filled.problems.join(' ')) : ''}</summary><pre style="white-space:pre-wrap;background:#faf8f2;padding:12px;border-radius:9px;font-family:inherit;">${h(row.filled.text)}</pre></details>`).join('')}
          ${waiting.length ? `<ul>${waiting.map(row => `<li>${h(row.name)} · ${h(row.title)} — ${h(row.reason)}</li>`).join('')}</ul>` : ''}${rows.length ? '' : '<p>해당하는 기록이 없습니다.</p>'}</details>`;
      });
      ctx.dialog.querySelector('[data-list]').innerHTML = `<button type="button" class="btn sm outline" onclick="copyText(this)" data-text="${encodeURIComponent(summary.join('\n'))}">점검 결과 복사 (학생 이름 제외)</button>${sections.join('')}`;
      ctx.say('점검을 마쳤습니다. 저장하거나 보낸 것은 없습니다.');
    } catch (error) { if (active === ctx) ctx.say(problemErrorText(error)); }
    finally { ctx.busy = button.disabled = false; }
  }

  function open(type = 'daily', { date = todayISO(), classId = db.classes?.[0]?.id || '', month = mrPrevMonthOf(todayISO()) } = {}) {
    if (!director()) return;
    close();
    const dialog = document.createElement('dialog');
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(820px,calc(100% - 24px));max-height:88vh;overflow:auto;';
    dialog.setAttribute('aria-labelledby', 'reportDeskTitle');
    const choice = (value, label, selected) => `<option value="${h(value)}" ${value === selected ? 'selected' : ''}>${h(label)}</option>`;
    dialog.innerHTML = `<div class="row between"><h3 id="reportDeskTitle">알림톡 보고서 준비</h3><button type="button" class="btn sm outline" data-close>닫기</button></div>
      <p><small>초안을 만들고 확인·수정·승인하는 곳입니다. 발송 기능은 아직 꺼져 있습니다.</small></p>
      <div class="row" style="gap:8px;flex-wrap:wrap;"><label>종류 <select name="type">${choice('daily', '일일 리포트', type)}${choice('monthly', '월말 성장 보고서', type)}${choice('book', '교재 완료·비교', type)}${choice('check', '4종 점검 (저장 안 함)', type)}</select></label>
        <label data-for="daily">반 <select name="classId">${(db.classes || []).map(cls => choice(cls.id, cls.name, classId)).join('')}</select></label><label data-for="daily">날짜 <input type="date" name="date" value="${h(date)}"></label>
        <label data-for="monthly check">대상 월 <input type="month" name="month" value="${h(month)}"></label><button type="button" class="btn sm gold" data-make>초안 만들기 · 새 기록 반영</button><button type="button" class="btn sm gold" data-check-all>재원생 기록으로 점검</button></div>
      <p role="status"></p><div data-list></div>`;
    const ctx = active = { dialog, type, date, classId, month, rows: new Map(), contacts: {}, say: text => { dialog.querySelector('[role=status]').textContent = text; } };
    const refresh = () => {
      dialog.querySelectorAll('[data-for]').forEach(label => { label.hidden = !label.dataset.for.split(' ').includes(ctx.type); });
      dialog.querySelector('[data-make]').hidden = ['book', 'check'].includes(ctx.type);
      dialog.querySelector('[data-check-all]').hidden = ctx.type !== 'check';
      ctx.say('');
      if (ctx.type !== 'check') return show(ctx);
      ctx.turn = {};
      dialog.querySelector('[data-list]').textContent = '이 달의 실제 기록으로 보고서 4종이 어떻게 나오는지 미리 봅니다. 저장하지 않습니다.';
    };
    dialog.querySelectorAll('[name]').forEach(input => { input.onchange = () => { if (input.value && !ctx.busy) { ctx[input.name] = input.value; refresh(); } }; });
    dialog.querySelector('[data-check-all]').onclick = event => check(ctx, event.currentTarget);
    dialog.querySelector('[data-make]').onclick = event => generate(ctx, event.currentTarget);
    dialog.querySelector('[data-close]').onclick = close;
    dialog.addEventListener('close', () => { if (active === ctx) close(); });
    document.body.append(dialog);
    dialog.showModal();
    refresh();
  }

  window.reportDesk = { open, close };
})();
