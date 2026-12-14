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
    const steps = courses.find(course=>course.id===plan?.courseId)?.steps || [];
    const origin = steps.findIndex(step=>step.id===plan?.startStepId);
    return origin<0 ? [] : steps.slice(origin);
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
        const chosen = student.actualTracks?.[record.date];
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
      if (!sequence.has(stepId) || !validDate(date) || date<plan.startDate || date>today) continue;
      actual.completed.add(stepId);
      if (classIds?.includes(cls?.id) && !records.some(row=>row.date===date&&row.attendance==='결석')) actual.dates.add(date);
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
    if (!Object.hasOwn(tracks,trackId) || !validDate(input.startDate) || !course?.steps?.some(step=>step.id===input.startStepId) ||
      !Number.isInteger(stepsPerLesson) || stepsPerLesson<1 || stepsPerLesson>course.steps.length) {
      throw new Error('과정, 시작일, 시작 STEP, 회차당 STEP 수를 확인해 주세요.');
    }
    const prior = student.tracks?.[trackId];
    return {...student, tracks:{...student.tracks,[trackId]:{
      courseId:course.id,startDate:input.startDate,startStepId:input.startStepId,stepsPerLesson,overrides:prior?.overrides || {},
      ...(prior?.courseId===course.id && prior.textbook ? {textbook:prior.textbook} : {}),
    }}};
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
    module.exports = {tracks, forecast, saveSettings, saveOverride};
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
            if (!record?.stepId && !record?.extraSteps?.length && record?.attendance!=='결석') continue;
            const rows = actual.get(studentId) || [];
            rows.push({date,stepId:record.stepId,extraSteps:record.extraSteps,stepType:record.stepType,attendance:record.attendance});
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
  const roundFor = key => tracks[key]?.phase==='개념' ? 'concept' : 'practice';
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
      if (form && !form.dataset.dirty) renderSettings();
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
  function open(classId, studentId, date) {
    if (session?.mode!=='director' || active?.classId!==classId || !classById(classId)?.studentIds?.includes(studentId)) return;
    closeEditor();
    const dialog = document.createElement('dialog');
    dialog.id = 'lessonPlanningDialog';
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(680px,calc(100% - 24px));max-height:86vh;overflow:auto;color:inherit;border:1px solid var(--line);padding:16px;';
    dialog.setAttribute('aria-labelledby','lessonPlannerTitle');
    dialog.addEventListener('close',()=>{if (editor?.dialog===dialog) closeEditor();});
    dialog.innerHTML = '<div class="row between"><h3 id="lessonPlannerTitle" style="margin:0">'+h(studentById(studentId)?.name)+' 예정 진도</h3>'+
      '<button type="button" class="btn sm outline" data-close>닫기</button></div>'+
      '<label for="lessonPlannerTrack">학습 구분</label> <select id="lessonPlannerTrack" data-track>'+options(Object.entries(tracks).map(([id,value])=>[id,value.label]))+'</select>'+
      '<div data-settings></div><p role="status" data-message></p><div data-results></div><div data-override></div>';
    document.body.append(dialog);
    const ctx = editor = {dialog, classId, studentId, trackId:'currentConcept', date, limit:8};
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
      renderSettings();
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
    host.innerHTML='<form data-lesson-settings class="class-field" style="margin-top:8px">'+
      '<div><label for="lessonPlanCourse">과정</label> <select id="lessonPlanCourse" name="courseId" required>'+options([['','과정 선택'],...courses.map(course=>[course.id,course.name])],plan?.courseId)+'</select></div>'+
      '<div><label for="lessonPlanStart">시작일</label> <input id="lessonPlanStart" type="date" name="startDate" required value="'+h(plan?.startDate || academicTodayISO())+'"></div>'+
      '<div><label for="lessonPlanStep">시작 STEP</label> <select id="lessonPlanStep" name="startStepId" required></select></div>'+
      '<div><label for="lessonPlanPace">회차당 STEP 수</label> <input id="lessonPlanPace" type="number" name="stepsPerLesson" required min="1" value="'+h(plan?.stepsPerLesson || '')+'"></div>'+
      '<div><button class="btn gold sm" type="submit">'+(plan?'설정 저장 및 재계산':'예정 진도 자동 생성')+'</button></div></form>';
    const form=host.querySelector('form');
    function showSteps(selected) {
      const steps=courses.find(course=>course.id===form.elements.courseId.value)?.steps || [];
      form.elements.startStepId.innerHTML=options(steps.map(step=>[step.id,step.name]),selected);
      form.elements.stepsPerLesson.max=steps.length || '';
    }
    showSteps(plan?.startStepId);
    form.elements.courseId.onchange=()=>showSteps();
    form.oninput=()=>{form.dataset.dirty='1';};
    form.onsubmit=event=>{
      event.preventDefault();
      const input=Object.fromEntries(new FormData(form));
      const trackId=ctx.trackId;
      persist(ctx, student=>saveSettings(student,trackId,input,db.courses),'설정을 저장하고 이후 예정 진도를 계산했습니다.',renderSettings);
    };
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
      persist(ctx,student=>({...student,actualTracks:{...student.actualTracks,[date]:key}}),'실제 진도의 학습 구분을 저장했습니다.');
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
  window.lessonPlanner={useClass,stop,summary,open,textbookPlans,bindTextbook};
})();
