(function () {
  'use strict';
  const core = window.TypeLearningCore;
  if(!core||typeof window.openTypeLearningStore!=='function') return;
  const labels={...core.kinds,review:'최초 채점 확인',correction:'종이 풀이 수정'};
  let current=null;
  const h=value=>escapeHtml(value ?? '');
  const dateFormat=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short'});
  const firstAccuracyLabels={unlearned:['미학습','gray'],insufficient:['판단 보류','gray'],stable:['안정','green'],good:['양호','blue'],improve:['보완','yellow'],focus:['집중','red']};

  function close() {
    const previous=current;
    current=null;
    previous?.dialog.remove();
  }
  function button(studentId,month='') {
    if(session?.mode!=='director') return '';
    return '<button class="btn sm outline" type="button" onclick="'+
      h('studentLearningEvidence.open('+JSON.stringify(studentId)+','+JSON.stringify(month)+')')+'">'+
      (month?'월말 유형 기록 조회':'문항별 학습 이력')+'</button>';
  }
  async function open(studentId,month='') {
    if(session?.mode!=='director'||!studentById(studentId)||(month&&!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)))return;
    close();
    const dialog=document.createElement('dialog');
    dialog.className='card';
    dialog.style.cssText='width:min(760px,calc(100% - 24px));max-height:85vh;overflow:auto;color:inherit;border:1px solid var(--line);';
    dialog.setAttribute('aria-labelledby','evidenceTitle');
    dialog.innerHTML='<div class="row between"><h3 id="evidenceTitle">'+h(studentById(studentId).name)+
      (month?' '+h(month)+' 유형별 학습 기록':' 문항별 학습 이력')+'</h3>'+
      '<button type="button" data-close class="btn sm outline">닫기</button></div><p data-status role="status"></p><div data-evidence></div>';
    const state=current={dialog,studentId,month,store:window.openTypeLearningStore(fsdb,firebase),limit:25,filter:'',course:''};
    dialog.querySelector('[data-close]').onclick=close;
    dialog.addEventListener('close',()=>{if(current===state)close();});
    document.body.append(dialog);
    dialog.showModal();
    await load(state);
  }
  const status=state=>state.dialog.querySelector('[data-status]');
  async function load(state) {
    status(state).textContent='학습 이력을 불러오는 중…';
    try {
      let catalogWarning='';
      const catalog=await state.store.currentCatalog().catch(()=>{
        catalogWarning='승인 분류를 읽지 못해 풀이 기록만 표시합니다.';
        return null;
      });
      if(state.month){
        const attempts=catalog?await state.store.attemptHistory(state.studentId,catalog.data):[];
        if(current!==state||session?.mode!=='director') return;
        const rows=catalog?core.monthlyEvidence(state.studentId,state.month,attempts,catalog.data):[];
        paintMonthly(state,rows,Boolean(catalog));
        status(state).textContent=catalogWarning?'승인 분류를 불러오지 못했습니다.':'';
        return;
      }
      const evidence=await state.store.studentEvidence(state.studentId,catalog?.data);
      if(current!==state||session?.mode!=='director') return;
      Object.assign(state,{catalog,evidence});
      paint(state);
      status(state).textContent=catalogWarning;
    } catch(error) {
      status(state).textContent='학습 이력을 불러오지 못했습니다. '+problemErrorText(error);
    }
  }
  function paintMonthly(state,rows,hasCatalog) {
    const host=state.dialog.querySelector('[data-evidence]');
    if(!rows.length){host.textContent=hasCatalog?'이 달의 승인 유형 풀이 기록이 없습니다.':'연결된 승인 분류 없음';return;}
    const marks=scores=>'<td>O '+scores.correct+' · X '+scores.wrong+'</td>';
    host.innerHTML='<table><thead><tr><th>승인 TYPE</th><th>최초 풀이</th><th>오답 재시험</th><th>유사 문제</th></tr></thead><tbody>'+
      rows.map(row=>'<tr><th scope="row">'+h(row.name)+'</th>'+marks(row.first)+marks(row.retest)+marks(row.similar)+'</tr>').join('')+'</tbody></table>';
  }
  function paint(state) {
    const {history,types}=state.evidence;
    const catalog=state.catalog?.data;
    const names=new Map((catalog?.records||[]).map(row=>[row.id,row.name]));
    const scope=state.course?catalog.records.filter(row=>row.kind==='type'&&row.courseId===state.course):[];
    const byType=new Map(types.map(row=>[row.type.id,row]));
    const typeList=state.course?scope.map(type=>byType.get(type.id)||{type,firstAccuracy:core.firstAttemptAccuracy([]),
      unresolved:0,retest:0,similar:0,relatedSkills:[]}):[...types];
    typeList.sort((a,b)=>b.unresolved-a.unresolved||a.type.name.localeCompare(b.type.name,'ko'));
    const typeIds=new Set(typeList.map(row=>row.type.id));
    const shown=history.filter(row=>(!state.course||typeIds.has(row.typeId))&&(!state.filter||row.typeId===state.filter));
    const host=state.dialog.querySelector('[data-evidence]');
    host.innerHTML='<p>'+ (state.catalog?'승인 분류 '+names.size+'개':'연결된 승인 분류 없음')+' · 이력 '+history.length+'건</p>'+
      (catalog?.courses.length?'<label for="evidenceCourse">과정</label> <select id="evidenceCourse" data-course><option value="">기록이 있는 유형</option>'+
        catalog.courses.map(course=>'<option value="'+h(course.id)+'" '+(course.id===state.course?'selected':'')+'>'+h(course.name)+'</option>').join('')+'</select>':'')+
      (typeList.length?'<h4>유형별 학습 근거</h4>'+typeList.map(row=>{
        const score=row.firstAccuracy;
        const [label,color]=firstAccuracyLabels[score.status];
        const badge='<span class="badge '+color+'" '+(color==='blue'?'style="background:#eaf2ff;color:#30567d;"':'')+'>'+label+'</span>';
        return '<div class="row" style="margin:5px 0">'+
        '<b>'+h(row.type.name)+'</b> <span class="badge gray">'+h(row.type.stage||'단계 미지정')+'</span> '+
        '<span>최초 정답률 '+(score.total?score.correct+'/'+score.total+'문항 ('+score.percent+'%)':'채점 기록 없음')+' '+badge+'</span> '+
        '<span>미해결 '+row.unresolved+' · 재시험 '+row.retest+' · 유사 '+row.similar+'</span>'+
        (row.signal?.source==='manual-preview'?'<small>기존 수동 판정 '+h(core.signals[row.signal.status])+'</small>':'')+
        (row.relatedSkills.length?'<small>점검 후보 SKILL '+h(row.relatedSkills.map(skill=>skill.name).join(', '))+'</small>':'')+'</div>';
      }).join(''):'')+
      '<div class="row between"><h4>풀이 및 채점 기록</h4><label for="evidenceType">유형</label> <select id="evidenceType" data-type><option value="">전체</option>'+
      typeList.map(({type})=>'<option value="'+h(type.id)+'" '+(type.id===state.filter?'selected':'')+'>'+h(type.name)+'</option>').join('')+'</select></div>'+
      (shown.length?shown.slice(0,state.limit).map(row=>{
        const at=core.evidenceTime(row);
        const mark=core.outcomes[row.outcome]||'미채점';
        return '<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><span>'+h(at?dateFormat.format(at):'날짜 미확인')+
          '</span> <b>'+h(labels[row.kind])+'</b> <span>'+h(mark)+'</span> <span>'+h(names.get(row.typeId)||'미분류')+'</span> '+
          '<small>'+h(row.number?row.number+'번 ':'')+h(row.problemId||'수동 세트')+'</small></div>';
      }).join(''):'<p>저장된 학습 이력이 없습니다.</p>')+
      (shown.length>state.limit?'<button type="button" class="btn sm outline" data-more>더 보기</button>':'');
    host.querySelector('[data-type]').onchange=event=>{state.filter=event.target.value;state.limit=25;paint(state);};
    const course=host.querySelector('[data-course]');
    if(course) course.onchange=event=>{state.course=event.target.value;state.filter='';state.limit=25;paint(state);};
    host.querySelector('[data-more]')?.addEventListener('click',()=>{state.limit+=25;paint(state);});
  }
  window.studentLearningEvidence={open,button,close};
})();
