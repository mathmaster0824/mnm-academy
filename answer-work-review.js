(function () {
  'use strict';

  const processLevels = ['상','중','하'];
  const processReasons = ['개념 적용','논리','풀이 생략','수식·표현','미작성'];
  const gradeVersion = sub=>sub?.review?.eventId || sub?.gradeEventId || sub?.gradedAt || sub?.submittedAt || '';
  const initialMarks = sub=>sub?.review?.finalResults || sub?.autoResults || [];
  const latestMarks = sub=>sub?.paperCorrection?.marks || initialMarks(sub);

  function eligibleCorrections(sub, picks) {
    const current = latestMarks(sub);
    const marks = current.map(({state})=>({state}));
    const changes = [];
    for (const [index,outcome] of picks) {
      if (!Number.isInteger(index) || marks[index]?.state!=='wrong' || !['wrong','correct'].includes(outcome)) {
        throw new Error('현재 미해결 오답만 재채점할 수 있어요. 다시 불러와 주세요.');
      }
      if (changes.some(row=>row.index===index)) throw new Error('중복 문항을 확인해 주세요.');
      marks[index] = {state:outcome};
      changes.push({index,outcome});
    }
    if (!changes.length) throw new Error('종이 풀이를 확인한 문항의 결과를 선택하세요.');
    return {changes,marks};
  }

  function sampleCorrect(sub, count, pick) {
    const candidates = initialMarks(sub).flatMap((mark,index)=>mark.state==='correct'?[index]:[]);
    if (!Number.isInteger(count) || count<1 || count>candidates.length) {
      throw new Error('확인할 표본 수를 맞힌 문항 수 안에서 정해 주세요.');
    }
    const chosen=[];
    for (let remaining=count; remaining>0; remaining--) {
      const index=pick(candidates.length);
      chosen.push(candidates.splice(index,1)[0]);
    }
    return chosen.sort((a,b)=>a-b);
  }

  if (typeof module==='object' && module.exports) {
    module.exports={eligibleCorrections,sampleCorrect,gradeVersion,initialMarks,latestMarks};
    return;
  }

  const escape = value=>escapeHtml(value);
  const submission = id=>fsdb.collection('answerSubmissions').doc(id);
  const itemLabel = (assignment,index)=>assignment.problems[index]?.no ?? index+1;
  const markLabel = outcome=>outcome==='correct'?'○':'×';
  let active = null;

  function button(id) {
    return '<button type="button" class="btn sm outline" onclick="'+
      escape('answerWorkReview.open('+JSON.stringify(id)+')')+'">오답 재채점·서술과정 검사</button>';
  }
  function close() {
    const dialog=active?.dialog;
    active=null;
    dialog?.remove();
  }
  async function open(id) {
    const sub=db.answerSubmissions[id];
    const assignment=db.assignments[sub?.assignmentId];
    if (session?.mode!=='director' || sub?.gradingSchema!=='private-v1' || !assignment) return;
    close();
    const dialog=document.createElement('dialog');
    dialog.className='card';
    dialog.style.cssText='width:min(680px,calc(100% - 24px));max-height:85vh;overflow:auto;color:inherit;border:1px solid var(--line);';
    dialog.setAttribute('aria-labelledby','answerWorkReviewTitle');
    dialog.innerHTML='<div class="row between"><h3 id="answerWorkReviewTitle">오답 재채점·서술과정 검사</h3>'+
      '<button class="btn sm outline" data-close>닫기</button></div><p role="status" data-status>기록을 불러오는 중…</p><div data-review></div>';
    const ctx=active={id,assignment,dialog,ref:submission(id),date:currentSubState.classDate || academicTodayISO()};
    dialog.querySelector('[data-close]').onclick=close;
    dialog.addEventListener('close',()=>{if(active===ctx)close();});
    document.body.append(dialog);
    dialog.showModal();
    try { await reload(ctx); } catch(error) { setStatus(ctx,problemErrorText(error)); }
  }
  function setStatus(ctx,text) { ctx.dialog.querySelector('[data-status]').textContent=text; }
  async function reload(ctx) {
    const [data,events] = await Promise.all([ctx.ref.get({source:'server'}),
      ctx.ref.collection('gradingEvents').where('kind','in',['correction','work-sample','work-review']).get({source:'server'})]);
    if (active!==ctx || session?.mode!=='director') return;
    ctx.sub=data.data();
    if (!ctx.sub) throw new Error('제출된 답지를 찾지 못했어요.');
    ctx.events=events.docs.map(doc=>({id:doc.id,...doc.data()})).sort((a,b)=>a.gradedAt.localeCompare(b.gradedAt));
    db.answerSubmissions[ctx.id]={id:ctx.id,...ctx.sub};
    setStatus(ctx,'');
    paint(ctx);
  }
  function paint(ctx) {
    const host=ctx.dialog.querySelector('[data-review]');
    const initial=initialMarks(ctx.sub);
    if (initial.length!==ctx.assignment.problems.length) {
      host.textContent='최초 채점이 저장되면 검사할 수 있어요.';
      return;
    }
    if (initial.some(mark=>!['correct','wrong'].includes(mark.state))) {
      host.textContent='확인 중인 문항의 최초 채점을 마친 뒤 검사할 수 있어요.';
      return;
    }
    const corrections=ctx.events.filter(event=>event.kind==='correction');
    const wrong=latestMarks(ctx.sub).flatMap((mark,index)=>mark.state==='wrong'?[index]:[]);
    const sample=ctx.events.find(event=>event.kind==='work-sample');
    const lastReview=ctx.events.filter(event=>event.kind==='work-review').at(-1);
    const correctCount=initial.filter(mark=>mark.state==='correct').length;
    const rows=initial.flatMap((mark,index)=>{
      if (mark.state!=='wrong') return [];
      const history=corrections.flatMap(event=>event.changes.filter(row=>row.index===index).map(row=>markLabel(row.outcome)));
      const label=itemLabel(ctx.assignment,index)+'번 재채점';
      return ['<div class="row"><b>'+escape(itemLabel(ctx.assignment,index))+'번</b> <span class="badge red">최초 ×</span> '+
        history.map(result=>'<span class="badge '+(result==='○'?'green':'red')+'">'+result+'</span>').join(' ')+
        (wrong.includes(index) && ctx.round?'<label class="badge yellow">'+escape(label)+' <select name="q'+index+'">'+
          '<option value="">미선택</option><option value="correct">○ 해결</option><option value="wrong">× 미해결</option></select></label>':
          '<span>'+ (wrong.includes(index)?'다음 검사 대상':'재채점 완료')+'</span>')+'</div>'];
    }).join('');
    host.innerHTML='<h4>종이 풀이 재채점</h4><form data-correction>'+ (rows||'<p>최초 채점에서 확인된 오답이 없습니다.</p>')+
      (ctx.round?'<button class="btn gold sm">이번 재채점 저장</button>':wrong.length?'<button class="btn outline sm" type="button" data-round>새 검사 시작</button>':'')+'</form>'+
      '<h4>정답 문항 서술과정 검사</h4>'+ (sample?sampleForm(ctx,sample,lastReview):
        (correctCount?'<form data-sample><label>검수 표본 수 <input type="number" name="count" min="1" max="'+correctCount+'" required></label> '+
          '<button class="btn outline sm">검수 문항 무작위 선정</button></form>':'<p>표본을 선정할 정답 문항이 없습니다.</p>'));
    host.querySelector('[data-round]')?.addEventListener('click',()=>{ctx.round=crypto.randomUUID();paint(ctx);});
    host.querySelector('[data-correction]').onsubmit=event=>{
      event.preventDefault();
      if (!ctx.round) return;
      const picks=[...new FormData(event.currentTarget)].filter(([,value])=>value).map(([name,value])=>[Number(name.slice(1)),value]);
      const target=ctx.ref.collection('gradingEvents').doc('correction-'+ctx.round);
      const visibleVersion=ctx.sub.paperCorrection?.eventId || '';
      transact(ctx,async tx=>{
        const [before,prior]=await Promise.all([tx.get(ctx.ref),tx.get(target)]);
        if (prior.exists) return;
        const current=before.data();
        if (gradeVersion(current)!==gradeVersion(ctx.sub) || (current.paperCorrection?.eventId||'')!==visibleVersion) {
          throw new Error('다른 검사에서 결과가 갱신됐어요. 창을 다시 열어주세요.');
        }
        const {changes,marks}=eligibleCorrections(current,picks);
        const gradedAt=new Date().toISOString();
        tx.set(target,{kind:'correction',changes,gradedAt,lessonDate:ctx.date});
        tx.update(ctx.ref,{paperCorrection:{eventId:target.id,marks}});
      },'이번 재채점을 저장했습니다.',()=>{ctx.round=null;});
    };
    const choose=host.querySelector('[data-sample]');
    if (choose) choose.onsubmit=event=>{
      event.preventDefault();
      const count=Number(new FormData(choose).get('count'));
      const target=ctx.ref.collection('gradingEvents').doc('work-sample');
      let indices;
      try { indices=sampleCorrect(ctx.sub,count,size=>Math.floor(Math.random()*size)); }
      catch(error) { setStatus(ctx,error.message);return; }
      const key=homeworkVerifyDocKey(ctx.sub.studentId,ctx.assignment.classId,ctx.date);
      transact(ctx,async tx=>{
        const [before,prior]=await Promise.all([tx.get(ctx.ref),tx.get(target)]);
        if (prior.exists) return;
        if (gradeVersion(before.data())!==gradeVersion(ctx.sub)) throw new Error('채점이 갱신됐어요. 창을 다시 열어주세요.');
        tx.set(target,{kind:'work-sample',indices,homeworkSubmissionId:key||'',lessonDate:ctx.date,gradedAt:new Date().toISOString()});
      },'검수 문항을 원장 전용으로 저장했습니다.');
    };
    host.querySelector('[data-photos]')?.addEventListener('click',()=>showPhotos(ctx,sample));
    const evaluation=host.querySelector('[data-evaluation]');
    if (evaluation) evaluation.onsubmit=event=>{
      event.preventDefault();
      const data=new FormData(evaluation);
      const results=sample.indices.map(index=>({index,level:data.get('level'+index),reason:data.get('reason'+index)}));
      if (!results.some(row=>row.level) || results.some(row=>row.reason&&!row.level)) {
        setStatus(ctx,'확인한 문항에 상·중·하를 먼저 선택하세요.');
        return;
      }
      if (lastReview && JSON.stringify(lastReview.results)===JSON.stringify(results)) {
        setStatus(ctx,'같은 검사 결과가 이미 저장됐어요.');
        return;
      }
      const target=ctx.ref.collection('gradingEvents').doc('work-review-'+crypto.randomUUID());
      const sampleRef=ctx.ref.collection('gradingEvents').doc(sample.id);
      transact(ctx,async tx=>{
        const current=(await tx.get(sampleRef)).data();
        if (!current || (current.lastReviewId||'')!==(lastReview?.id||'')) {
          throw new Error('다른 검사에서 기록을 저장했어요. 창을 다시 열어주세요.');
        }
        tx.set(target,{kind:'work-review',sampleId:sample.id,gradedAt:new Date().toISOString(),results});
        tx.update(sampleRef,{lastReviewId:target.id});
      },'서술과정 검사만 저장했습니다.');
    };
  }
  async function transact(ctx,operation,success,after) {
    if (session?.mode!=='director' || active!==ctx || ctx.busy) return;
    ctx.busy=true;
    setStatus(ctx,'저장 중…');
    try {
      await fsdb.runTransaction(operation);
      after?.();
      await reload(ctx);
      if(active===ctx){setStatus(ctx,success);scheduleRender();}
    } catch(error) { if(active===ctx)setStatus(ctx,problemErrorText(error)); }
    finally { ctx.busy=false; }
  }
  function sampleForm(ctx,sample,saved) {
    const options=(values,selected)=>'<option value="">미선택</option>'+values.map(value=>
      '<option '+(value===selected?'selected':'')+'>'+escape(value)+'</option>').join('');
    return '<button class="btn sm outline" type="button" data-photos>기존 숙제 사진 확인</button><div data-photo-list></div>'+
      '<form data-evaluation>'+sample.indices.map(index=>{
        const result=saved?.results.find(row=>row.index===index);
        return '<div class="row"><b>'+escape(itemLabel(ctx.assignment,index))+'번</b> '+
          '<label for="workLevel'+index+'">서술과정</label> <select id="workLevel'+index+'" name="level'+index+'">'+
          options(processLevels,result?.level)+'</select> <label for="workReason'+index+'">사유</label> '+
          '<select id="workReason'+index+'" name="reason'+index+'">'+options(processReasons,result?.reason)+'</select></div>';
      }).join('')+'<button class="btn gold sm">서술과정 검사 저장</button></form>';
  }
  async function showPhotos(ctx,sample) {
    const host=ctx.dialog.querySelector('[data-photo-list]');
    host.textContent='사진을 확인하는 중…';
    try {
      const record=sample.homeworkSubmissionId?(await fsdb.doc('submissions/'+sample.homeworkSubmissionId).get()).data():null;
      const owned=record && (!record.studentId || record.studentId===ctx.sub.studentId) && (!record.classId || record.classId===ctx.assignment.classId);
      const photos=owned?[...(record.hwPhotos||[]),...(record.practicePhotos||[])]:[];
      host.textContent=photos.length?'':'기존 숙제 사진이 없습니다. 실제 종이 풀이를 확인하세요.';
      photos.forEach((photo,index)=>{
        const link=document.createElement('a');
        link.href=photoSrc(photo);
        link.target='_blank'; link.rel='noopener';
        link.textContent='사진 '+(index+1)+' 열기';
        const preview=document.createElement('img');
        preview.src=photoSrc(photo,true); preview.alt=''; preview.width=72;
        link.prepend(preview); host.append(link,' ');
      });
    } catch { host.textContent='숙제 사진을 불러오지 못했어요. 다시 시도해 주세요.'; }
  }
  window.answerWorkReview={button,open,close};
})();
