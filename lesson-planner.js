(function () {
  'use strict';

  const tracks = {
    currentConcept: {label:'현행 · 개념회독', phase:'개념'},
    currentPractice: {label:'현행 · 유형회독', phase:'유형'},
    advanceConcept: {label:'선행 · 개념회독', phase:'개념'},
    advancePractice: {label:'선행 · 유형회독', phase:'유형'},
  };
  const regularDays = {'mon-wed':[1,3], 'tue-thu':[2,4]};
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const roundFor = key => tracks[key]?.phase==='개념' ? 'concept' : 'practice';
  function validDate(date) {
    if (!datePattern.test(date)) return false;
    const value = new Date(date + 'T00:00:00Z');
    return Number.isFinite(+value) && value.toISOString().slice(0,10) === date;
  }
  function nextDate(date) {
    const value = new Date(date + 'T00:00:00Z');
    value.setUTCDate(value.getUTCDate() + 1);
    return value.toISOString().slice(0,10);
  }
  function lessonCalendar(cls) {
    const rules = cls?.videoLessonSchedule || {};
    const days = regularDays[cls?.dayGroup] || [];
    const breaks = (rules.breaks || []).filter(period=>validDate(period.start) && validDate(period.end) && period.start<=period.end);
    const extras = [...new Set((rules.extras || []).map(lesson=>lesson.date).filter(validDate))].sort();
    const regular = date=>days.includes(new Date(date+'T00:00:00Z').getUTCDay());
    const closedUntil = date=>breaks.reduce((end,period)=>
      period.start<=date && date<=period.end && period.end>end ? period.end:end,'');
    return {
      has:date=>extras.includes(date) || (regular(date) && !closedUntil(date)),
      next(from) {
        const extra = extras.find(date=>date>=from);
        if (!days.length) return extra;
        for (let date=from; validDate(date); date=nextDate(date)) {
          if (extra && extra<=date) return extra;
          const closed = closedUntil(date);
          if (closed) date=closed;
          else if (regular(date)) return date;
        }
        return extra;
      },
    };
  }
  function planSteps(plan, courses) {
    const course = courses.find(row=>row.id===plan?.courseId);
    // 교과서 순서로 바뀐 과정(rawSteps): 그전에 세운 계획은 원래 범위의 STEP을 그대로 두고, 나오는 순서만 교과서대로 한다.
    const before = course?.rawSteps && plan?.stepOrder!=='textbook';
    const steps = (before ? course.rawSteps : course?.steps) || [];
    const origin = steps.findIndex(step=>step.id===plan?.startStepId);
    const end = plan?.endStepId ? steps.findIndex(step=>step.id===plan.endStepId) : steps.length-1;
    if (origin<0 || end<origin) return [];
    const range = steps.slice(origin,end+1);
    if (!before) return range;
    const ids = new Set(range.map(step=>step.id));
    return course.steps.filter(step=>ids.has(step.id));
  }
  function actualProgress({student, records, courses, trackId, today, steps}) {
    const byTrack = new Map(Object.entries(student.tracks || {}).filter(([id])=>Object.hasOwn(tracks,id)).map(([id,plan])=>[
      id,{startDate:plan.startDate, stepIds:new Set(planSteps(plan,courses).map(step=>step.id))},
    ]));
    const trackSequence = new Set(steps.map(step=>step.id));
    const completed = new Set(), dates = new Set(), ambiguous = [];
    for (const record of records) {
      if (!validDate(record.date) || record.date>today || record.attendance==='결석') continue;
      const phase = record.stepType || '개념';
      if (tracks[trackId].phase!==phase) continue;
      const recorded = [...new Set([record.stepId,...(Array.isArray(record.extraSteps)?record.extraSteps:[])])].filter(id=>trackSequence.has(id));
      if (!recorded.length || record.date<student.tracks[trackId].startDate) continue;
      const needsOwner = new Set();
      for (const id of recorded) {
        const candidates = [...byTrack].filter(([key,value])=>tracks[key].phase===phase &&
          record.date>=value.startDate && value.stepIds.has(id)).map(([key])=>key);
        const chosen = student.actualTracks?.[record.date+'|'+phase] ?? student.actualTracks?.[record.date];
        if (candidates.length>1 && !candidates.includes(chosen)) {
          candidates.forEach(key=>needsOwner.add(key));
        } else if (candidates.length===1 || chosen===trackId) {
          completed.add(id);
          dates.add(record.date);
        }
      }
      if (needsOwner.size) ambiguous.push({date:record.date, tracks:[...needsOwner]});
    }
    return {completed, dates, ambiguous};
  }
  function forecast({student, trackId, courses, cls, records, today, textbookSteps=[]}) {
    const plan = student?.tracks?.[trackId];
    if (!plan) return null;
    const steps = planSteps(plan,courses);
    if (!steps.length || !validDate(plan.startDate) || !Number.isInteger(plan.stepsPerLesson) || plan.stepsPerLesson<1) {
      return {error:'과정 또는 시작 STEP을 다시 선택해 주세요.'};
    }
    const calendar = lessonCalendar(cls);
    const actual = actualProgress({student,records,courses,trackId,today,steps});
    const sequence=new Set(steps.map(step=>step.id));
    for(const {stepId,date,classIds} of textbookSteps){
      if (!sequence.has(stepId) || !validDate(date) || date>today || (date<plan.startDate && !plan.countEarlierTextbookProgress)) continue;
      actual.completed.add(stepId);
      if (date>=plan.startDate && classIds?.includes(cls?.id) && !records.some(row=>row.date===date&&row.attendance==='결석')) actual.dates.add(date);
    }
    const pending = new Map(steps.filter(step=>!actual.completed.has(step.id)).map(step=>[step.id,step]));
    const order = new Map(steps.map((step,index)=>[step.id,index]));
    const locks = Object.entries(plan.overrides || {}).filter(([day])=>validDate(day) && day>=today)
      .sort(([a],[b])=>a.localeCompare(b));
    const reserved = new Map();
    for (const [date,fixed] of locks) {
      for (const step of fixed) {
        if (pending.has(step.id) && !reserved.has(step.id)) reserved.set(step.id,date);
      }
    }
    const rows = [];
    function manualRow(date, fixed) {
      const issues = [];
      const isLesson = calendar.has(date);
      if (date<plan.startDate) issues.push('계획 시작일 이전');
      if (!isLesson) issues.push('휴강 또는 수업 일정 없음');
      if (actual.dates.has(date)) issues.push('실제 진도 기록 있음');
      if (fixed.some(step=>!order.has(step.id))) issues.push('현재 계획에 없는 STEP');
      if (fixed.some(step=>actual.completed.has(step.id))) issues.push('이미 실제 진도로 기록된 STEP');
      if (fixed.some(step=>reserved.has(step.id) && reserved.get(step.id)!==date)) issues.push('다른 날의 수동 계획과 중복');
      const firstUnfixed = [...pending.keys()].find(id=>!fixed.some(step=>step.id===id));
      if (fixed.some(step=>reserved.get(step.id)===date && order.get(step.id)>order.get(firstUnfixed))) {
        issues.push('앞선 STEP이 아직 남아 있음');
      }
      if (date>=plan.startDate && isLesson && !actual.dates.has(date)) {
        for (const step of fixed) if (reserved.get(step.id)===date) pending.delete(step.id);
      }
      return {date, source:'manual', steps:fixed, issues};
    }
    for (let day=today, lockIndex=0; validDate(day) && (pending.size || lockIndex<locks.length);) {
      const nextLock = [...reserved.keys()].reduce((bound,id)=>pending.has(id)?Math.min(bound,order.get(id)):bound,Infinity);
      const picked = [...pending.values()].filter(step=>!reserved.has(step.id) && order.get(step.id)<nextLock).slice(0,plan.stepsPerLesson);
      const slot = picked.length ? calendar.next(day<plan.startDate?plan.startDate:day) : undefined;
      const [fixedDate,fixed] = locks[lockIndex] || [];
      if (fixedDate && (!slot || fixedDate<=slot)) {
        rows.push(manualRow(fixedDate,fixed));
        lockIndex++;
        day=nextDate(fixedDate);
      } else if (slot) {
        if (!actual.dates.has(slot)) {
          for (const step of picked) pending.delete(step.id);
          rows.push({date:slot,source:'auto',steps:picked,issues:[]});
        }
        day=nextDate(slot);
      } else break;
    }
    return {
      completed:actual.completed.size, remaining:steps.length-actual.completed.size, unplaced:pending.size,
      actualDates:[...actual.dates], ambiguous:actual.ambiguous, rows,
    };
  }

  function saveSettings(student, trackId, input, courses) {
    const course = courses.find(row=>row.id===input.courseId);
    const stepsPerLesson = Number(input.stepsPerLesson);
    const prior = student.tracks?.[trackId];
    const sameCourse=prior?.courseId===input.courseId;
    const endStepId=input.endStepId ?? (sameCourse?prior?.endStepId:'');
    const plan={courseId:input.courseId,startDate:input.startDate,startStepId:input.startStepId,...(endStepId&&{endStepId}),...(course?.rawSteps&&{stepOrder:'textbook'})};
    if (!Object.hasOwn(tracks,trackId) || !validDate(input.startDate) || !planSteps(plan,courses).length ||
      !Number.isInteger(stepsPerLesson) || stepsPerLesson<1 || stepsPerLesson>course.steps.length) {
      throw new Error('과정, 시작일, STEP 범위, 회차당 STEP 수를 확인해 주세요.');
    }
    return {...student, tracks:{...student.tracks,[trackId]:{
      ...plan,stepsPerLesson,overrides:prior?.overrides || {},
      ...(sameCourse && prior.textbook ? {textbook:prior.textbook} : {}),
      ...(sameCourse && prior.countEarlierTextbookProgress ? {countEarlierTextbookProgress:true} : {}),
    }}};
  }

  const bookTitle = value=>String(value ?? '').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  function batchStudentPlan({student, assigned, plan, trackId, book, uniqueTitle, courses}) {
    const title=bookTitle(book.title);
    const candidates=assigned.filter(row=>row.id && row.courseId===plan.courseId);
    const exact=candidates.filter(row=>row.textbookId===book.id);
    const legacy=candidates.filter(row=>!row.textbookId && bookTitle(row.book)===title);
    const matches=exact.length?exact:uniqueTitle&&title?legacy:[];
    const prior=student?.tracks?.[trackId];
    const steps=planSteps(plan,courses);
    if(prior){
      const binding=prior.textbook;
      const same=prior.courseId===plan.courseId && prior.startDate===plan.startDate && prior.startStepId===plan.startStepId &&
        planSteps(prior,courses).at(-1)?.id===steps.at(-1)?.id && prior.stepsPerLesson===plan.stepsPerLesson &&
        binding?.textbookId===book.id && binding.round===roundFor(trackId) && matches.length===1 && matches[0].id===binding.trackId;
      if(same) return {label:'이미 같은 계획이 등록됨',type:'duplicate'};
      const fixed=Object.keys(prior.overrides || {}).length;
      return {label:'기존 '+tracks[trackId].label+' 계획'+(fixed?' · 수동 고정 '+fixed+'일':''),type:'conflict'};
    }
    if(matches.length!==1) return {label:matches.length>1 || (legacy.length && !uniqueTitle)
      ? '배정 교재의 판본을 한 권으로 확인할 수 없음' : '선택한 판본의 교재 배정 없음',type:'mismatch'};
    const track=matches[0];
    if(track.done) return {label:'이미 완료한 교재 배정',type:'completed'};
    const round=roundFor(trackId);
    const range=new Set(steps.map(step=>step.id));
    const overlap=Object.entries(student?.tracks || {}).some(([id,other])=>tracks[id] && roundFor(id)===round && (
      (other.textbook?.textbookId===book.id && other.textbook.trackId===track.id) ||
      (other.courseId===plan.courseId && planSteps(other,courses).some(step=>range.has(step.id)))));
    if(overlap) return {label:'같은 회독에 연결된 교재 또는 겹치는 STEP 계획이 있음',type:'conflict'};
    return {type:'ready',matchedByTitle:!exact.length,plan:{...plan,textbook:{textbookId:book.id,trackId:track.id,round},countEarlierTextbookProgress:true}};
  }
  function saveOverride(student, trackId, date, stepIds, courses, today) {
    const plan = student.tracks?.[trackId];
    if (!plan || !validDate(date) || date<today) throw new Error('오늘 이후 날짜의 예정 진도를 선택하세요.');
    const overrides = {...plan.overrides};
    if (stepIds===null) {
      delete overrides[date];
    } else {
      const selected = new Set(stepIds);
      const steps = planSteps(plan,courses).filter(step=>selected.has(step.id));
      if (steps.length!==selected.size) throw new Error('현재 과정의 STEP을 다시 선택하세요.');
      overrides[date] = steps.map(({id,name})=>({id,name}));
    }
    return {...student,tracks:{...student.tracks,[trackId]:{...plan,overrides}}};
  }

  if (typeof module==='object' && module.exports) {
    module.exports = {tracks, forecast, saveSettings, saveOverride, batchStudentPlan};
    return;
  }

  /* Parent app dependencies are shared with the existing class-management screen. */
  let active = null;
  let editor = null;
  const h = value=>escapeHtml(value);
  const ref = classId=>fsdb.collection('meta').doc('lessonPlans_'+classId);
  const emptyStudent = {};
  const joinStepNames = steps=>steps.map(step=>step.name).join(' · ');
  function summarizeSteps(steps) {
    if (!steps.length) return '예정 없음';
    const first = steps[0].name.split('>').at(-1).trim();
    return first+(steps.length>1?' 외 '+(steps.length-1)+'개':'');
  }

  function closeEditor() {
    if (!editor) return;
    const current = editor;
    editor = null;
    current.dialog.remove();
  }
  function stop() {
    active?.stopPlans?.();
    active?.stopActual?.();
    active?.books.forEach(entry=>entry.stop?.());
    active = null;
    closeEditor();
  }
  function projectHistory(ctx) {
    const starts = Object.values(ctx.plans).flatMap(student=>Object.values(student.tracks || {}).map(plan=>plan.startDate)).filter(validDate).sort();
    const from = starts[0] || '';
    if (from===ctx.from) return;
    ctx.stopActual?.();
    ctx.from = from;
    ctx.actualReady = !from;
    ctx.actualError = false;
    ctx.actual = new Map();
    if (!from) return;
    const prefix = ctx.classId+'_';
    const id = firebase.firestore.FieldPath.documentId();
    ctx.stopActual = fsdb.collection('classRecords').where(id,'>=',prefix+from).where(id,'<',prefix+'\uf8ff')
      .onSnapshot({includeMetadataChanges:true},snap=>{
        if (active!==ctx || ctx.from!==from || snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
        const actual = new Map();
        for (const doc of snap.docs) {
          const date = doc.id.slice(-10);
          if (!validDate(date) || doc.id!==prefix+date) continue;
          for (const [studentId,record] of Object.entries(doc.data())) {
            const rows = actual.get(studentId) || [];
            // 개념·유형 영역을 따로 센다. 교재 채점은 아래 교재 연결에서 완료 기준으로 따로 세므로 여기서는 직접 적은 진도만 본다.
            const lanes = mrLessonLanes(record), before = rows.length;
            for (const [lane,stepType] of [['concept','개념'],['practice','유형']]) {
              const {stepId,extraSteps} = lanes[lane];
              if (stepId || extraSteps.length) rows.push({date,stepId,extraSteps,stepType,attendance:record?.attendance});
            }
            if (rows.length===before && record?.attendance==='결석') rows.push({date,attendance:'결석'});
            if (!rows.length) continue;
            actual.set(studentId,rows);
          }
        }
        ctx.actual = actual;
        ctx.actualReady = true;
        ctx.actualError = false;
        refresh();
      },()=>{
        if (active!==ctx || ctx.from!==from) return;
        ctx.actualError = true;
        refresh();
      });
  }
  const bindingKey = (studentId, planId) => JSON.stringify([studentId,planId]);

  function projectTextbooks(ctx) {
    const used=new Set();
    for(const [studentId,student] of Object.entries(ctx.plans)) {
      for(const [planId,plan] of Object.entries(student.tracks || {})) {
        const binding=plan.textbook;
        if(!tracks[planId] || !binding?.trackId || !binding.textbookId || binding.round!==roundFor(planId)) continue;
        const key=bindingKey(studentId,planId);
        used.add(key);
        const signature=JSON.stringify(binding);
        const old=ctx.books.get(key);
        if(old?.signature===signature)continue;
        old?.stop?.();
        const entry={signature};
        ctx.books.set(key,entry);
        entry.stop=window.textbookPageProgress?.watchBinding(studentId,binding,data=>{
          if(active!==ctx || ctx.books.get(key)!==entry)return;
          entry.data=data;
          refresh();
        });
      }
    }
    for(const [key,entry] of ctx.books)if(!used.has(key)){entry.stop?.();ctx.books.delete(key);}
  }

  function textbookPlans(classId,studentId,courseId,round) {
    if(!classId || active?.classId!==classId || !active.loaded)return [];
    return Object.entries(active.plans[studentId]?.tracks || {}).filter(([id,plan])=>
      tracks[id] && plan.courseId===courseId && roundFor(id)===round).map(([id,plan])=>({id,label:tracks[id].label,binding:plan.textbook}));
  }

  async function bindTextbook(classId,studentId,planId,courseId,binding) {
    if(session?.mode!=='director' || !tracks[planId] || !classId || (binding && roundFor(planId)!==binding.round))return;
    const target=ref(classId);
    await fsdb.runTransaction(async tx=>{
      const current=(await tx.get(target)).data();
      const student=current?.students?.[studentId];
      const plan=student?.tracks?.[planId];
      if(plan?.courseId!==courseId)throw Error('연결할 기존 과정과 예정 진도를 확인해 주세요.');
      if(binding){
        if(Object.entries(student.tracks).some(([id,other])=>id!==planId && other.textbook?.trackId===binding.trackId &&
            other.textbook.textbookId===binding.textbookId && other.textbook.round===binding.round)) {
          throw Error('같은 교재 회독이 다른 예정 진도에 이미 연결되어 있습니다.');
        }
        const [book,progress,cls]=await Promise.all([
          tx.get(fsdb.collection('textbooks').doc(binding.textbookId)),
          tx.get(fsdb.collection('practiceProgress').doc(studentId)),
          tx.get(fsdb.collection('classes').doc(classId)),
        ]);
        if(book.data()?.courseId!==courseId || !cls.data()?.studentIds?.includes(studentId) ||
           !progress.data()?.tracks?.some(track=>track.id===binding.trackId&&track.courseId===courseId&&(!track.textbookId||track.textbookId===binding.textbookId))) {
          throw Error('교재 판본, 반, 학생의 교재 배정을 확인해 주세요.');
        }
      }
      const {textbook,...rest}=plan;
      const next=binding?{...rest,textbook:binding}:rest;
      const students={...current.students,[studentId]:{...student,tracks:{...student.tracks,[planId]:next}}};
      tx.set(target,{classId,students},{mergeFields:['classId','students']});
    });
  }

  function useClass(cls) {
    if (session?.mode!=='director') return;
    if (active?.classId===cls.id) return;
    stop();
    const ctx = active = {classId:cls.id,plans:{},actual:new Map(),books:new Map(),from:'',actualReady:true,loaded:false};
    ctx.stopPlans = ref(cls.id).onSnapshot({includeMetadataChanges:true},doc=>{
      if (active!==ctx || doc.metadata?.fromCache || doc.metadata?.hasPendingWrites) return;
      ctx.loaded = true;
      ctx.planError = false;
      ctx.plans = doc.data()?.students || {};
      const form = editor?.dialog.querySelector('[data-lesson-settings]');
      if (form && !editor.bulk && !form.dataset.dirty) renderSettings();
      projectHistory(ctx);
      projectTextbooks(ctx);
      refresh();
    },()=>{
      if (active!==ctx) return;
      ctx.planError = true;
      refresh();
    });
  }
  function refresh() {
    if (currentView==='classes') scheduleRender();
    renderResults();
  }
  function currentForecast(studentId, trackId) {
    const student=active.plans[studentId];
    const plan=student?.tracks?.[trackId];
    const binding=plan?.textbook;
    const linked=active.books.get(bindingKey(studentId,trackId));
    const assigned=Boolean(binding && db.practiceProgress[studentId]?.tracks?.some(track=>track.id===binding.trackId && track.courseId===plan.courseId &&
      (!track.textbookId || track.textbookId===binding.textbookId)));
    const progress=assigned && linked?.data?.courseId===plan.courseId ? linked.data.progress : null;
    const result=forecast({student,trackId,courses:db.courses,cls:classById(active.classId),
      records:active.actual.get(studentId) || [],today:academicTodayISO(),textbookSteps:progress?.steps || []});
    if(result && binding) result.textbookStatus=progress ? (progress.total ? `교재 ${progress.complete}/${progress.total}쪽 완료` : '교재 학습 범위 확인 필요') :
      linked?.data?.error || (!linked?.data ? '교재 진도 확인 중…' : '연결된 교재 배정 확인 필요');
    return result;
  }
  function status() {
    if (active.planError || active.actualError) return '예정 진도 자료를 불러오지 못했습니다.';
    if (!active.loaded || !active.actualReady) return '예정 진도 확인 중…';
    return '';
  }
  function summary(cls, student, date) {
    if (session?.mode!=='director') return '';
    const open = h('lessonPlanner.open('+JSON.stringify(cls.id)+','+JSON.stringify(student.id)+','+JSON.stringify(date)+')');
    let lines = [];
    if (active?.classId===cls.id && !status()) {
      lines = Object.keys(active.plans[student.id]?.tracks || {}).filter(id=>Object.hasOwn(tracks,id)).map(id=>{
        const plan = currentForecast(student.id,id);
        if (plan.error) return h(tracks[id].label+' · 설정 확인 필요');
        const row = plan.rows.find(item=>item.date===date);
        const next = plan.rows.find(item=>item.date>date);
        const description = row ? (row.source==='manual'?'수동 · ':'')+summarizeSteps(row.steps) : plan.actualDates.includes(date)
          ? '실제 진도 반영됨' : next && date>=academicTodayISO() ? '다음 '+fmtDate(next.date)+' · '+summarizeSteps(next.steps)
          : plan.remaining ? '선택 날짜에 예정 없음' : '남은 STEP 없음';
        const conflict = plan.ambiguous.length || plan.rows.some(item=>item.issues.length);
        return '<div>'+h(tracks[id].label+' · '+description+(plan.textbookStatus?' · '+plan.textbookStatus:'')+(conflict?' · 확인 필요':''))+'</div>';
      });
    }
    return '<div data-lesson-plan-summary style="font-size:11px;margin:0 0 6px"><b>예정 진도</b> '+
      '<button type="button" class="btn sm outline" onclick="'+open+'">계획 보기·수정</button>'+
      (lines.join('') || h(active?.classId===cls.id?status()||'설정된 계획 없음':''))+'</div>';
  }
  function options(values, selected) {
    return values.map(([value,label])=>'<option value="'+h(value)+'" '+(value===selected?'selected':'')+'>'+h(label)+'</option>').join('');
  }
  function bulkButton(cls,date) {
    if(session?.mode!=='director' || !cls.studentIds?.some(id=>studentById(id) && studentById(id).status!=='withdrawn')) return '';
    const click=h('lessonPlanner.openBulk('+JSON.stringify(cls.id)+','+JSON.stringify(date)+')');
    return '<button type="button" class="btn sm outline" onclick="'+click+'">예정 진도 일괄 등록</button>';
  }
  function open(classId, studentId, date) {
    if (session?.mode!=='director' || active?.classId!==classId || !classById(classId)?.studentIds?.includes(studentId)) return;
    openEditor(classId,studentId,date);
  }
  function openBulk(classId,date) {
    if(session?.mode!=='director' || active?.classId!==classId || !classById(classId)?.studentIds?.length) return;
    openEditor(classId,null,date);
  }
  function openEditor(classId,studentId,date) {
    closeEditor();
    const bulk=studentId===null;
    const dialog = document.createElement('dialog');
    dialog.id = 'lessonPlanningDialog';
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(680px,calc(100% - 24px));max-height:86vh;overflow:auto;color:inherit;border:1px solid var(--line);padding:16px;';
    dialog.setAttribute('aria-labelledby','lessonPlannerTitle');
    dialog.addEventListener('close',()=>{if (editor?.dialog===dialog) closeEditor();});
    const title=bulk?classById(classId).name+' 예정 진도 일괄 등록':studentById(studentId)?.name+' 예정 진도';
    dialog.innerHTML = '<div class="row between"><h3 id="lessonPlannerTitle" style="margin:0">'+h(title)+'</h3>'+
      '<button type="button" class="btn sm outline" data-close>닫기</button></div>'+
      '<label for="lessonPlannerTrack">학습 구분</label> <select id="lessonPlannerTrack" data-track>'+options(Object.entries(tracks).map(([id,value])=>[id,value.label]))+'</select>'+
      '<div data-settings></div><p role="status" data-message></p><div data-results></div><div data-override></div>';
    document.body.append(dialog);
    const ctx = editor = {dialog, classId, studentId, bulk, trackId:'currentConcept', date, limit:8};
    const savedTrack = Object.keys(active.plans[studentId]?.tracks || {}).find(id=>Object.hasOwn(tracks,id));
    if (savedTrack) ctx.trackId = savedTrack;
    dialog.querySelector('[data-close]').onclick = closeEditor;
    const selector = dialog.querySelector('[data-track]');
    selector.value = ctx.trackId;
    selector.onchange = ()=>{
      ctx.trackId = selector.value;
      ctx.limit = 8;
      ctx.dialog.querySelector('[data-override]').replaceChildren();
      ctx.dialog.querySelector('[data-message]').textContent = '';
      if(bulk) clearBulkPreview(ctx);
      else renderSettings();
      renderResults();
    };
    renderSettings();
    renderResults();
    dialog.showModal();
  }
  function renderSettings() {
    if (!editor || !active.loaded || active.planError) return;
    const ctx=editor, plan=active.plans[ctx.studentId]?.tracks?.[ctx.trackId];
    const host=ctx.dialog.querySelector('[data-settings]');
    const courses=sortedCourses().filter(course=>course.steps?.length);
    const now=academicTodayISO();
    const start=plan?.startDate || (ctx.bulk && ctx.date>=now?ctx.date:now);
    host.innerHTML='<form data-lesson-settings class="class-field" style="margin-top:8px">'+
      (ctx.bulk?bulkRoster(ctx):'')+
      '<div><label for="lessonPlanCourse">과정</label> <select id="lessonPlanCourse" name="courseId" required>'+options([['','과정 선택'],...courses.map(course=>[course.id,course.name])],plan?.courseId)+'</select></div>'+
      (ctx.bulk?'<div><label for="lessonPlanBook">교재 판본</label> <select id="lessonPlanBook" name="textbookId" required style="max-width:100%" disabled><option value="">과정 선택 후 교재 판본 선택</option></select></div>':'')+
      '<div><label for="lessonPlanStart">시작일</label> <input id="lessonPlanStart" type="date" name="startDate" required '+(ctx.bulk?'min="'+h(now)+'" ':'')+'value="'+h(start)+'"></div>'+
      '<div><label for="lessonPlanStep">시작 STEP</label> <select id="lessonPlanStep" name="startStepId" required></select></div>'+
      (ctx.bulk||plan?.endStepId?'<div><label for="lessonPlanEnd">마지막 STEP</label> <select id="lessonPlanEnd" name="endStepId"></select></div>':'')+
      '<div><label for="lessonPlanPace">회차당 STEP 수</label> <input id="lessonPlanPace" type="number" name="stepsPerLesson" required min="1" value="'+h(plan?.stepsPerLesson || '')+'"></div>'+
      '<div><button class="btn gold sm" type="submit">'+(ctx.bulk?'등록 대상 확인':plan?'설정 저장 및 재계산':'예정 진도 자동 생성')+'</button></div></form>';
    const form=host.querySelector('form');
    function showSteps(selected,last) {
      const steps=courses.find(course=>course.id===form.elements.courseId.value)?.steps || [];
      const choices=steps.map(step=>[step.id,step.name]);
      form.elements.startStepId.innerHTML=options(choices,selected);
      if(form.elements.endStepId) form.elements.endStepId.innerHTML=options([['','과정 마지막 STEP'],...choices],last);
      form.elements.stepsPerLesson.max=steps.length || '';
    }
    showSteps(plan?.startStepId,plan?.endStepId);
    form.elements.courseId.onchange=()=>{
      showSteps();
      if(ctx.bulk) loadBulkBooks(ctx,form);
    };
    form.oninput=()=>{
      form.dataset.dirty='1';
      if(ctx.bulk) clearBulkPreview(ctx);
    };
    form.onsubmit=event=>{
      event.preventDefault();
      if(ctx.bulk) {
        const data=new FormData(form);
        batchPreview(ctx,form,Object.fromEntries(data),data.getAll('student'));
        return;
      }
      const input=Object.fromEntries(new FormData(form));
      const trackId=ctx.trackId;
      persist(ctx, student=>saveSettings(student,trackId,input,db.courses),'설정을 저장하고 이후 예정 진도를 계산했습니다.',renderSettings);
    };
    if(ctx.bulk){
      const all=form.querySelector('[data-all-students]');
      const students=[...form.querySelectorAll('[name=student]')];
      all.onchange=()=>{
        students.forEach(box=>{box.checked=all.checked;});
        clearBulkPreview(ctx);
      };
      students.forEach(box=>{box.onchange=()=>{
        all.checked=students.every(item=>item.checked);
        all.indeterminate=!all.checked && students.some(item=>item.checked);
      };});
    }
  }
  function bulkRoster(ctx) {
    ctx.roster=[...new Set(classById(ctx.classId).studentIds||[])].map(studentById).filter(row=>row && row.status!=='withdrawn');
    return '<fieldset style="margin:0 0 8px;padding:6px 8px;border:1px solid var(--line)"><legend>등록 학생</legend>'+
      '<label><input type="checkbox" data-all-students checked> 전체 선택</label><div class="row" style="max-height:160px;overflow:auto;flex-wrap:wrap;gap:6px 12px">'+
      ctx.roster.map(({id,name})=>'<label><input type="checkbox" name="student" value="'+h(id)+'" checked> '+h(name)+'</label>').join('')+'</div></fieldset>';
  }
  const bookLabel=book=>[book.title,book.grade,book.semester,book.publisher,book.edition].filter(Boolean).join(' · ');
  async function courseBooks(courseId) {
    const snap=await fsdb.collection('textbooks').where('courseId','==',courseId).get({source:'server'});
    return snap.docs.map(doc=>({...doc.data(),id:doc.id})).sort((a,b)=>bookLabel(a).localeCompare(bookLabel(b),'ko'));
  }
  async function loadBulkBooks(ctx,form) {
    const field=form.elements.textbookId;
    const courseId=form.elements.courseId.value;
    const request=ctx.bookRequest=(ctx.bookRequest||0)+1;
    field.disabled=true;
    field.innerHTML=options([['',courseId?'교재 판본 확인 중…':'과정 선택 후 교재 판본 선택']]);
    if(!courseId)return;
    try {
      const books=await courseBooks(courseId);
      if(editor!==ctx || ctx.bookRequest!==request)return;
      field.innerHTML=options([['',books.length?'교재 판본 선택':'등록된 교재 판본 없음'],...books.map(book=>[book.id,bookLabel(book)])]);
      field.disabled=!books.length;
    } catch{
      if(editor===ctx && ctx.bookRequest===request) field.innerHTML=options([['','교재 판본 조회 실패 · 과정 다시 선택']]);
    }
  }
  function clearBulkPreview(ctx) {
    ctx.preview=null;
    ctx.dialog.querySelector('[data-results]').replaceChildren();
    ctx.dialog.querySelector('[data-message]').textContent='';
  }
  async function readBatch(ctx,input,ids,confirmed) {
    const trackId=ctx.trackId;
    const today=academicTodayISO();
    if(!validDate(input.startDate) || input.startDate<today) throw Error('오늘 이후의 시작일을 선택하세요.');
    if(!input.courseId || !input.textbookId) throw Error('과정과 교재 판본을 선택하세요.');
    const books=await courseBooks(input.courseId);
    const target=ref(ctx.classId);
    const doc=(collection,id)=>fsdb.collection(collection).doc(id);
    return fsdb.runTransaction(async tx=>{
      const [raw,classSnap,courseSnap,bookSnap]=await Promise.all([
        tx.get(target),tx.get(doc('classes',ctx.classId)),tx.get(doc('courses',input.courseId)),tx.get(doc('textbooks',input.textbookId)),
      ]);
      if(!classSnap.exists || !courseSnap.exists || bookSnap.data()?.courseId!==input.courseId) throw Error('반, 과정, 교재 판본을 다시 확인하세요.');
      const cls={...classSnap.data(),id:classSnap.id};
      const book={...bookSnap.data(),id:bookSnap.id};
      const uniqueTitle=books.filter(row=>bookTitle(row.title)===bookTitle(book.title)).length===1;
      const courses=[textbookCourse({...courseSnap.data(),id:courseSnap.id})];
      const plan=saveSettings({},trackId,input,courses).tracks[trackId];
      const steps=planSteps(plan,courses);
      const mapped=new Set((book.progressPlans?.[roundFor(trackId)]?.ranges||[]).map(range=>range.stepId));
      const unmapped=steps.filter(step=>!mapped.has(step.id)).length;
      const firstLesson=lessonCalendar(cls).next(plan.startDate);
      if(!firstLesson) throw Error('시작일 이후 이 반의 수업 일정을 확인해 주세요.');
      const students=raw.data()?.students || {};
      const items=await Promise.all(ids.map(async id=>{
        const item={id,name:ctx.roster.find(row=>row.id===id).name};
        if(!cls.studentIds?.includes(id)) return {...item,type:'mismatch',label:'현재 이 반의 배정 학생이 아님'};
        const [profile,progress]=await Promise.all([tx.get(doc('students',id)),tx.get(doc('practiceProgress',id))]);
        if(!profile.exists || profile.data().status==='withdrawn') return {...item,type:'mismatch',label:'재원 상태 또는 학생 정보 확인 필요'};
        return {...item,...batchStudentPlan({student:students[id],assigned:progress.data()?.tracks||[],plan,trackId,book,uniqueTitle,courses})};
      }));
      const preview={items,firstLesson,book:bookLabel(book),steps:steps.map(({id,name})=>({id,name})),unmapped};
      if(!confirmed) return {preview};
      if(JSON.stringify(preview)!==JSON.stringify(confirmed)) return {preview,stale:true};
      const ready=items.filter(item=>item.type==='ready');
      if(editor!==ctx || session?.mode!=='director') throw Error('예정 진도 등록 창을 다시 열어 주세요.');
      const next={...students};
      for(const item of ready){
        const original=students[item.id];
        next[item.id]={...original,tracks:{...original?.tracks,[trackId]:item.plan}};
      }
      if(ready.length) tx.set(target,{classId:ctx.classId,students:next},{mergeFields:['classId','students']});
      return {preview,saved:ready.length};
    });
  }
  async function batchPreview(ctx,form,input,selected,confirmed) {
    if(editor!==ctx || session?.mode!=='director' || ctx.busy)return;
    const ids=ctx.roster.filter(row=>selected.includes(row.id)).map(row=>row.id);
    const message=ctx.dialog.querySelector('[data-message]');
    if(!ids.length){message.textContent='등록할 학생을 선택하세요.';return;}
    const selector=ctx.dialog.querySelector('[data-track]');
    const host=ctx.dialog.querySelector('[data-results]');
    ctx.busy=true;
    form.inert=selector.disabled=host.inert=true;
    message.textContent=confirmed?'저장 중…':'등록 대상 확인 중…';
    try {
      const result=await readBatch(ctx,input,ids,confirmed);
      if(editor!==ctx)return;
      ctx.preview=result.preview;
      const {items,firstLesson,book,steps,unmapped}=result.preview;
      const ready=items.filter(item=>item.type==='ready').length;
      const duplicates=items.filter(item=>item.type==='duplicate').length;
      const excluded=items.length-ready-duplicates;
      const saved=result.saved!==undefined;
      const counts=(saved?result.saved+'명 등록 완료':'등록 가능 '+ready+'명')+' · 이미 등록 '+duplicates+'명 · 제외 '+excluded+'명';
      message.textContent=result.stale?'교재 배정 또는 기존 계획이 바뀌었습니다. 새 결과를 확인해 주세요. '+counts:counts;
      host.innerHTML='<p>'+h(book)+' · '+h(steps[0].name+' ~ '+steps.at(-1).name)+' · 첫 수업 '+h(fmtDate(firstLesson))+'</p>'+
        (unmapped?'<p>PDF 범위와 연결되지 않은 '+unmapped+'개 STEP은 수업 기록을 기준으로 계산합니다.</p>':'')+
        '<ul>'+items.map(item=>'<li>'+h(item.name)+' · '+h(item.label||(saved?'등록 완료':item.matchedByTitle?'등록 가능 · 교재명 일치':'등록 가능'))+'</li>').join('')+'</ul>'+
        (saved?'<p>기존 계획과 완료 기록은 보존했습니다. 연결된 O/X에 따라 학생별로 예정 진도가 계산됩니다.</p>':
          (ready?'<button type="button" class="btn gold sm" data-confirm-bulk>가능한 '+ready+'명에게 등록</button>':''));
      const confirm=host.querySelector('[data-confirm-bulk]');
      if(confirm) confirm.onclick=()=>batchPreview(ctx,form,input,ids,result.preview);
    }catch(error){
      if(editor===ctx)message.textContent='등록을 처리하지 못했습니다. '+error.message;
    }finally{
      ctx.busy=false;
      form.inert=selector.disabled=host.inert=false;
    }
  }
  async function persist(ctx, change, label, after) {
    if (editor!==ctx || session?.mode!=='director' || ctx.busy) return;
    ctx.busy = true;
    const message = ctx.dialog.querySelector('[data-message]');
    const selector = ctx.dialog.querySelector('[data-track]');
    selector.disabled = true;
    message.textContent = '저장 중…';
    try {
      await fsdb.runTransaction(async tx=>{
        const target=ref(ctx.classId);
        const current=(await tx.get(target)).data() || {};
        const students=current.students || {};
        const next={...students,[ctx.studentId]:change(students[ctx.studentId] || emptyStudent)};
        tx.set(target,{classId:ctx.classId,students:next},{mergeFields:['classId','students']});
      });
      if (editor===ctx) {
        message.textContent=label;
        after?.();
      }
    } catch (error) {
      if (editor===ctx) message.textContent='저장하지 못했습니다. '+error.message;
    } finally {
      ctx.busy=false;
      selector.disabled=false;
    }
  }
  function renderResults() {
    if (!editor || active?.classId!==editor.classId) return;
    const ctx=editor, host=ctx.dialog.querySelector('[data-results]');
    if (active.loaded && !ctx.dialog.querySelector('[data-lesson-settings]')) renderSettings();
    if(ctx.bulk){
      if(!ctx.dialog.querySelector('[data-lesson-settings]')) host.textContent=active.planError?'예정 진도 자료를 불러오지 못했습니다.':'예정 진도 확인 중…';
      else if(!ctx.preview && !ctx.busy) host.replaceChildren();
      return;
    }
    if (status()) { host.textContent=status(); return; }
    const plan=currentForecast(ctx.studentId,ctx.trackId);
    if (!plan || plan.error) { host.textContent=plan?.error || '설정을 저장하면 기존 STEP 순서대로 예정 진도가 생성됩니다.'; return; }
    const rows=plan.rows.slice(0,ctx.limit);
    const conflicts=plan.rows.filter(row=>row.issues.length);
    const savedTrack=active.plans[ctx.studentId]?.tracks?.[ctx.trackId];
    host.innerHTML='<p>실제 기록 '+plan.completed+' STEP · 남은 '+plan.remaining+' STEP'+
      (plan.unplaced?' · 일정 또는 수동 계획 확인 필요 '+plan.unplaced+' STEP':'')+'</p>'+
      (plan.textbookStatus?'<p>'+h(plan.textbookStatus)+' <button type="button" class="btn sm outline" data-unlink>교재 연결 해제</button></p>':'')+
      (plan.actualDates.includes(academicTodayISO())?'<p>오늘 실제 진도는 기존 수업 기록에서 반영했습니다.</p>':'')+
      (conflicts.length?'<p data-plan-conflicts>수동 계획 확인 필요 '+conflicts.length+'건 · '+h(conflicts.map(row=>fmtDate(row.date)).join(', '))+'</p>':'')+
      '<div>'+rows.map(row=>'<div class="row" data-plan-date="'+h(row.date)+'" style="margin:4px 0;gap:6px"><b>'+
        h(fmtDate(row.date))+'</b> <span>'+h(row.source==='manual'?'수동 고정':'자동')+'</span> <span>'+h(joinStepNames(row.steps)||'예정 없음')+'</span>'+
        '<button type="button" class="btn sm outline" data-edit="'+h(row.date)+'">수정</button>'+
        (row.issues.length?'<span style="color:var(--red)">'+h(row.issues.join(' · '))+'</span>':'')+'</div>').join('')+'</div>'+
      (plan.rows.length>rows.length?'<button type="button" class="btn sm outline" data-more>더 보기</button>':'')+
      '<button type="button" class="btn sm outline" data-custom>날짜별 계획 추가·변경</button>'+
      (plan.ambiguous.length?'<p>두 계획에 해당하는 실제 진도는 반영할 학습 구분을 선택하세요.</p>':'')+
      plan.ambiguous.map(item=>'<label>실제 진도 '+h(fmtDate(item.date))+' <select data-actual="'+h(item.date)+'">'+
        options([['','구분 선택'],...item.tracks.map(id=>[id,tracks[id].label])])+'</select></label>').join('');
    host.querySelector('[data-custom]').onclick=()=>editOverride(ctx.date>=academicTodayISO()?ctx.date:academicTodayISO());
    const unlink=host.querySelector('[data-unlink]');
    if(unlink)unlink.onclick=async()=>{
      unlink.disabled=true;
      const message=ctx.dialog.querySelector('[data-message]');
      try {
        await bindTextbook(ctx.classId,ctx.studentId,ctx.trackId,savedTrack.courseId,null);
        message.textContent='교재 연결을 해제했습니다.';
      } catch(error){message.textContent=error.message;}
      finally{unlink.disabled=false;}
    };
    const more=host.querySelector('[data-more]');
    if (more) more.onclick=()=>{ctx.limit+=8;renderResults();};
    host.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>editOverride(button.dataset.edit));
    host.querySelectorAll('[data-actual]').forEach(select=>select.onchange=()=>{
      if (!select.value) return;
      const key=select.value, date=select.dataset.actual;
      persist(ctx,student=>({...student,actualTracks:{...student.actualTracks,[date+'|'+tracks[key].phase]:key}}),'실제 진도의 학습 구분을 저장했습니다.');
    });
  }
  function editOverride(date) {
    const ctx=editor, host=ctx.dialog.querySelector('[data-override]');
    const trackId=ctx.trackId;
    const student=active.plans[ctx.studentId], plan=student.tracks[trackId];
    host.innerHTML='<form data-lesson-override style="margin-top:10px"><label>계획 날짜 <input type="date" name="date" required min="'+
      h(academicTodayISO())+'" value="'+h(date)+'"></label><div data-choices style="max-height:180px;overflow:auto"></div>'+
      '<div class="row"><button class="btn gold sm" type="submit">수동 계획 고정</button>'+
      '<button class="btn sm outline" type="button" data-reset>자동 계산으로 돌리기</button></div></form>';
    const form=host.querySelector('form');
    function showChoices() {
      const day=form.elements.date.value;
      const saved=plan.overrides?.[day] ?? currentForecast(ctx.studentId,trackId).rows.find(item=>item.date===day)?.steps ?? [];
      const selected=new Set(saved.map(step=>step.id));
      form.querySelector('[data-choices]').innerHTML=planSteps(plan,db.courses).map(step=>
        '<label style="display:block"><input type="checkbox" name="step" value="'+h(step.id)+'" '+(selected.has(step.id)?'checked':'')+'> '+h(step.name)+'</label>').join('');
      form.querySelector('[data-reset]').disabled=!Object.hasOwn(plan.overrides || {},day);
    }
    form.elements.date.onchange=showChoices;
    showChoices();
    const commit=(day,steps)=>persist(ctx,current=>saveOverride(current,trackId,day,steps,db.courses,academicTodayISO()),
      '수동 계획을 반영해 이후 예정 진도를 다시 계산했습니다.',()=>host.replaceChildren());
    form.onsubmit=event=>{
      event.preventDefault();
      commit(form.elements.date.value,new FormData(form).getAll('step'));
    };
    form.querySelector('[data-reset]').onclick=()=>commit(form.elements.date.value,null);
    form.elements.date.focus();
  }
  window.lessonPlanner={useClass,stop,summary,open,bulkButton,openBulk,textbookPlans,bindTextbook};
})();
