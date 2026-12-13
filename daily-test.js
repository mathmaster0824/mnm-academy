(function () {
  'use strict';
  const core=typeof module==='object'&&module.exports?require('./preview/type-learning-core'):window.TypeLearningCore;
  if (!core) return;
  const groups={previous:'직전 수업',recent:'최근 미해결 오답',weak:'원장 지정 취약 유형'};
  const dayOf=row=>core.evidenceTime(row)?new Date(core.evidenceTime(row)+9*3600000).toISOString().slice(0,10):'';
  const defaults=grade=>/^초/.test(grade)?{previous:4,recent:2,weak:2}:/^[중고]/.test(grade)?{previous:5,recent:3,weak:2}:null;
  const sum=counts=>Object.values(counts).reduce((total,n)=>total+n,0);

  function chooseDaily(catalog,counts,eligible,pool) {
    const index=new Map(catalog.records.filter(row=>row.status==='approved'&&row.kind==='type').map(row=>[row.id,row]));
    const groupIds=Object.keys(groups);
    if(groupIds.some(group=>!Number.isInteger(counts[group])||counts[group]<0)||sum(counts)<1||sum(counts)>10){
      throw Error('문항 수는 0 이상의 정수로, 합계는 1~10개로 설정하세요.');
    }
    const ids=Object.fromEntries(groupIds.map(group=>[group,new Set((eligible[group]||[]).filter(id=>index.has(id)))]));
    const choices=groupIds.map(group=>[group,pool.flatMap(problem=>{
      const typeId=counts[group]&&problem.typeIds.find(id=>ids[group].has(id));
      if(!typeId||problem.source!=='repository'||!core.validId(problem.id)||!problem.prompt?.trim())return [];
      return [{problem:{...problem,typeId,group},key:problem.prompt.normalize('NFC').trim().replace(/\s+/g,' ')}];
    })]);
    const slots=choices.flatMap(([group,options])=>Array.from({length:counts[group]},()=>({group,choices:options})));
    core.matchSlots(slots);
    const initial=groupIds.map(group=>({group,requested:counts[group],matched:slots.filter(slot=>slot.group===group&&slot.problem).length}));
    const items=slots.flatMap(slot=>slot.problem?[slot.problem]:[]);
    const used=new Set(items.map(problem=>problem.prompt.normalize('NFC').trim().replace(/\s+/g,' ')));
    let redistributed=0;
    // Remaining slots may use verified material linked to one of the three evidence sources.
    const remaining=choices.flatMap(([,options])=>options);
    for(const {problem,key} of remaining){
      if(items.length>=sum(counts))break;
      if(used.has(key)||items.some(item=>item.id===problem.id))continue;
      used.add(key); items.push(problem); redistributed++;
    }
    return {items,initial,redistributed,missing:sum(counts)-items.length};
  }

  function recentTypes(rows,from,to,classId) {
    const seen=new Map();
    for(const row of [...rows].sort((a,b)=>core.evidenceTime(a)-core.evidenceTime(b))){
      const date=dayOf(row);
      if(row.classId!==classId||!row.problemId||!row.typeId||!date||date>=to||row.kind==='similar'||row.outcome==='pending')continue;
      seen.set(JSON.stringify([row.chainId,row.problemId]),{row,date});
    }
    return [...new Set([...seen.values()].filter(({row,date})=>date>=from&&row.outcome==='wrong').map(({row})=>row.typeId))];
  }

  if(typeof module==='object'&&module.exports){module.exports={chooseDaily,recentTypes,defaults};return;}
  if(typeof window.openTypeLearningStore!=='function')return;
  const h=value=>escapeHtml(value??'');
  let current=null;
  function button(cls,s,date){
    if(session?.mode!=='director'||!defaults(s.grade))return '';
    return '<button type="button" class="btn sm outline" onclick="'+h('dailyTest.open('+[cls.id,s.id,date].map(value=>JSON.stringify(value)).join(',')+')')+'">일일 TEST 준비</button>';
  }
  function close(){const dialog=current?.dialog;current=null;dialog?.remove();}
  const say=(state,message)=>{state.dialog.querySelector('[data-status]').textContent=message;};

  async function previousLesson(classId,studentId,date,catalog) {
    const key=firebase.firestore.FieldPath.documentId(), prefix=classId+'_';
    const source=fsdb.collection('classRecords');
    const first=await source.where(key,'>=',prefix+'0000-01-01').where(key,'<',prefix+date).limit(1).get();
    const earliest=first.docs[0]?.id.slice(-10);
    let previous;
    for(let end=date;earliest&&end>earliest&&!previous;){
      const lookback=addDaysISO(end,-42), start=lookback>earliest?lookback:earliest;
      const snapshot=await source.where(key,'>=',prefix+start).where(key,'<',prefix+end).get();
      previous=snapshot.docs.slice().reverse().find(doc=>{
        const rec=doc.data()[studentId];
        return doc.id===prefix+doc.id.slice(-10)&&rec?.attendance!=='결석'&&Boolean(rec?.stepId||rec?.extraSteps?.length||rec?.lessonDetail);
      });
      end=start;
    }
    if(!previous)return {date:'',typeIds:[]};
    const rec=previous.data()[studentId], stepIds=new Set([rec.stepId,...(rec.extraSteps||[])]);
    // An explicit association is needed to relate a STEP to its approved TYPEs.
    const approved=new Set(catalog.records.filter(row=>row.kind==='type'&&row.status==='approved').map(row=>row.id));
    const ids=db.courses.flatMap(course=>course.steps||[]).filter(step=>stepIds.has(step.id))
      .flatMap(step=>[step.primaryTypeId,...(Array.isArray(step.typeIds)?step.typeIds:[])]).filter(core.validId)
      .map(id=>core.resolveId(catalog.mergedIds,id)).filter(id=>approved.has(id));
    return {date:previous.id.slice(-10),typeIds:[...new Set(ids)]};
  }

  async function open(classId,studentId,date){
    const cls=classById(classId), student=studentById(studentId), counts=defaults(student?.grade);
    if(session?.mode!=='director'||!counts||!cls?.studentIds?.includes(studentId)||!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
    close();
    const dialog=document.createElement('dialog');
    dialog.className='card';
    dialog.style.cssText='width:min(700px,calc(100% - 24px));max-height:85vh;overflow:auto;color:inherit;border:1px solid var(--line);';
    dialog.setAttribute('aria-labelledby','dailyTestTitle');
    dialog.innerHTML='<div class="row between"><h3 id="dailyTestTitle">'+h(student.name)+' 일일 TEST</h3>'+
      '<button type="button" data-close class="btn sm outline">닫기</button></div><p data-status role="status"></p><div data-editor></div>';
    const state=current={cls,student,date,dialog,counts,store:window.openTypeLearningStore(fsdb,firebase)};
    dialog.querySelector('[data-close]').onclick=close;
    dialog.addEventListener('close',()=>{if(current===state)close();});
    document.body.append(dialog);
    dialog.showModal();
    say(state,'저장된 시험지와 승인 분류를 확인 중…');
    try{
      const id='daily_'+await core.digest(JSON.stringify([classId,studentId,date]));
      state.ref=fsdb.collection('exams').doc(id);
      const saved=await state.ref.get({source:'server'});
      if(current!==state)return;
      if(saved.exists){showSaved(state,saved.data());return;}
      const catalog=await state.store.currentCatalog();
      if(!catalog){say(state,'연결된 승인 TYPE이 없습니다. 새 시험지는 만들 수 없어요.');return;}
      const [evidence,previous]=await Promise.all([state.store.studentEvidence(studentId,catalog.data),previousLesson(classId,studentId,date,catalog.data)]);
      if(current!==state||session?.mode!=='director')return;
      Object.assign(state,{catalog,evidence,previous});
      paint(state);
    }catch(error){say(state,problemErrorText(error));}
  }
  function paint(state){
    const host=state.dialog.querySelector('[data-editor]');
    say(state,state.previous.typeIds.length?'':'직전 수업 STEP과 연결된 승인 TYPE을 찾지 못했습니다.');
    host.innerHTML='<p>'+h(state.date)+' 수업 · '+h(state.previous.date?'직전 기록 '+state.previous.date:'직전 수업 기록 없음')+'</p>'+
      '<form><div class="row">'+Object.entries(groups).map(([group,label])=>
        '<div><label for="daily_'+group+'">'+h(label)+'</label> <input id="daily_'+group+'" name="'+group+'" type="number" min="0" max="10" required value="'+state.counts[group]+'"></div>').join('')+
      '<div><label for="daily_days">최근 오답 기간(일)</label> <input id="daily_days" name="days" type="number" min="1" max="365" required value="7"></div></div>'+
      '<button class="btn sm gold">문항 구성 확인</button></form><div data-candidate></div>';
    const form=host.querySelector('form');
    form.oninput=()=>host.querySelector('[data-candidate]').replaceChildren();
    form.onsubmit=async event=>{
      event.preventDefault();
      if(state.busy||current!==state)return;
      state.busy=true;
      const fields=[...form.elements];
      fields.forEach(field=>{field.disabled=true;});
      const target=host.querySelector('[data-candidate]');
      target.replaceChildren();
      const counts=Object.fromEntries(Object.keys(groups).map(key=>[key,Number(form.elements[key].value)]));
      const days=Number(form.elements.days.value);
      try{
        if(sum(counts)!==sum(state.counts))throw Error('영역별 문항 수의 합계를 '+sum(state.counts)+'개로 맞춰 주세요.');
        const eligible={previous:state.previous.typeIds,recent:recentTypes(state.evidence.history,addDaysISO(state.date,-days),state.date,state.cls.id),
          weak:state.evidence.types.filter(row=>row.signal.status==='weak').map(row=>row.type.id)};
        const ids=[...new Set(Object.values(eligible).flat())];
        const pool=ids.length?await state.store.candidates(ids,state.catalog.data):[];
        if(current!==state)return;
        const plan=chooseDaily(state.catalog.data,counts,eligible,pool.filter(row=>!state.evidence.history.some(attempt=>attempt.problemId===row.id)));
        say(state,'확보 '+plan.items.length+'문항 · 재배분 '+plan.redistributed+'문항 · 부족 '+plan.missing+'문항');
        target.innerHTML='<p>'+plan.initial.map(({group,requested,matched})=>h(groups[group])+' '+matched+'/'+requested).join(' · ')+'</p>'+
          (plan.items.length?'<ol>'+plan.items.map(problem=>'<li>'+h(problem.prompt)+'</li>').join('')+'</ol><button type="button" class="btn sm gold">'+
            (plan.missing?'확보한 문항으로 초안 저장':'기존 시험지 만들기에 저장')+'</button>':'');
        target.querySelector('button')?.addEventListener('click',()=>save(state,plan,counts,days));
      }catch(error){say(state,problemErrorText(error));}
      finally{state.busy=false;fields.forEach(field=>{field.disabled=false;});}
    };
  }

  async function save(state,plan,counts,days){
    if(state.busy||current!==state||session?.mode!=='director')return;
    state.busy=true;
    try{
      const exam=await fsdb.runTransaction(async tx=>{
        const existing=await tx.get(state.ref);
        if(existing.exists)return existing.data();
        const [cls,activeCatalog]=await Promise.all([tx.get(fsdb.collection('classes').doc(state.cls.id)),
          tx.get(fsdb.collection('typeLearningPreview').doc('catalog'))]);
        if(!cls.data()?.studentIds?.includes(state.student.id))throw Error('이 학생의 현재 반 배정을 확인하세요.');
        if(activeCatalog.data()?.versionId!==state.catalog.id)throw Error('승인 분류가 갱신됐습니다. 다시 구성하세요.');
        const records=await Promise.all(plan.items.map(async problem=>{
          const [source,key]=await Promise.all([tx.get(fsdb.collection('problems').doc(problem.id)),tx.get(fsdb.collection('problemKeys').doc(problem.id))]);
          const canonical=state.catalog.data.mergedIds;
          const aliases=Object.keys(canonical).filter(id=>canonical[id]===problem.typeId);
          const current=source.exists?core.repositoryProblem(problem.id,source.data(),[problem.typeId,...aliases]):null;
          if(current?.prompt!==problem.prompt||!core.isVerifiedAnswer(key.data()))throw Error('문항 검증 상태가 바뀌었습니다. 다시 구성하세요.');
          return source.data();
        }));
        const now=new Date().toISOString();
        const data={title:`${state.date} ${state.student.name} 일일 TEST`,grade:state.student.grade,range:'',examDate:state.date,duration:'',instructions:'',
          itemCount:records.length,totalPoints:records.reduce((n,record)=>n+(Number(record.points)||1),0),status:'draft',
          schemaVersion:1,createdAt:now,updatedAt:now,createdByMode:'director',source:'daily-test',classId:state.cls.id,studentId:state.student.id,
          dailyTest:{catalogVersionId:state.catalog.id,previousLessonDate:state.previous.date,counts,days,missing:plan.missing,redistributed:plan.redistributed}};
        tx.set(state.ref,data);
        records.forEach((record,index)=>{
          const item=plan.items[index], itemOrder=index+1;
          const ref=fsdb.collection('exam_items').doc(state.ref.id+'_'+String(itemOrder).padStart(3,'0'));
          tx.set(ref,{examId:state.ref.id,itemOrder,problemId:item.id,points:Number(record.points)||1,problemVersion:record.updatedAt||'',
            problemSnapshot:examProblemSnapshot(record),createdAt:now,typeId:item.typeId,evidenceGroup:item.group});
        });
        return data;
      });
      if(current===state)showSaved(state,exam);
    }catch(error){say(state,problemErrorText(error));}
    finally{state.busy=false;}
  }
  function showSaved(state,exam){
    if(exam.source!=='daily-test'||exam.classId!==state.cls.id||exam.studentId!==state.student.id||exam.examDate!==state.date){
      say(state,'기존 시험지의 수업 정보를 확인하세요.');return;
    }
    say(state,'저장된 초안 '+exam.itemCount+'문항 · 부족 '+(exam.dailyTest?.missing||0)+'문항');
    const host=state.dialog.querySelector('[data-editor]');
    host.innerHTML='<button type="button" class="btn sm outline">시험지 만들기에서 열기</button>';
    host.querySelector('button').onclick=()=>{
      const id=state.ref.id;
      if(!examMakerStore.exams.some(row=>row.id===id))examMakerStore.exams.unshift({id,...exam});
      close(); goto('examMaker'); openSavedExam(id);
    };
  }
  window.dailyTest={open,button,close};
})();
