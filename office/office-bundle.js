'use strict';
/* 가공이 끝난 문제 묶음(JSON)을 문제저장소에 등록한다. 앱의 '문제 묶음 가져오기'와 같은 문서 모양·같은 문항 ID를 쓴다.
 * 순서: 기존 문항 기록 → 시험 등록 10문항 → 다시 읽어 확인 → 이상이 없을 때만 나머지 등록 → 기존 문항 불변 확인.
 * 이미 있는 문항과 정답은 절대 고치지 않는다. 유료 AI 호출 없음. 묶음에는 정답이 있으므로 GitHub에 올리지 않는다. */
(function(root){
  const TM=(typeof require!=='undefined'&&typeof module!=='undefined')?require('../problem-type-map.js'):root.MnmProblemTypeMap;
  const FORBIDDEN=['answer','acceptedAnswers','correctAnswer','solution','explanation','answerText','answerKey'],TEST_SIZE=10,PARALLEL=4;
  const has=v=>String(v??'').trim()!=='',isImage=v=>/^data:image\/(png|jpeg);base64,/.test(v||'');
  const norm=v=>String(v??'').trim().replace(/\s+/g,'').replace(/[\u2460-\u2469]/g,c=>String(c.charCodeAt(0)-0x2460+1)).replace(/[\uFF10-\uFF19]/g,c=>String(c.charCodeAt(0)-0xFF10));
  function bundleError(b){
    if(!b||b.format!=='mnm-problem-bundle')return '문제 묶음 파일이 아닙니다.';
    if(b.version!==1)return '지원하지 않는 묶음 버전입니다.';
    if(!(b.book&&b.book.id&&b.book.title)||!Array.isArray(b.problems)||!b.problems.length)return '교재 정보나 문항이 없습니다.';
    const ids=new Set();
    for(const p of b.problems){
      const at=(p&&p.group||'')+' '+(p&&p.no||'?')+'번: ';
      if(!/^[A-Za-z0-9_-]{4,80}$/.test(p&&p.id||''))return at+'문항 ID가 올바르지 않습니다.';
      if(ids.has(p.id))return at+'문항 ID가 중복되었습니다.';ids.add(p.id);
      if(!['mc','short','constructed'].includes(p.type))return at+'답 종류를 알 수 없습니다.';
      if(!p.group||!p.middleUnit)return at+'단원 정보가 없습니다.';
      if(!isImage(p.image)||(p.solutionImage&&!isImage(p.solutionImage)))return at+'이미지가 올바르지 않습니다.';
      if(p.type!=='constructed'&&!has(p.answer))return at+'정답이 없습니다.';
      if(p.type==='mc'&&!/^[1-5]$/.test(p.answer))return at+'객관식 정답은 1~5여야 합니다.';
    }
    return '';
  }
  const parseBundle=data=>{let b;try{b=JSON.parse(typeof data==='string'?data:new TextDecoder().decode(data))}catch(_){throw new Error('묶음 파일을 읽지 못했습니다. 받은 파일을 그대로 선택해 주세요.')}const e=bundleError(b);if(e)throw new Error(e);return b};
  const words=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[^0-9a-z가-힣]+/g,' ').trim().split(/\s+/).filter(x=>x.length>1);
  function searchTokens(p){
    const out=new Set(),add=(k,v)=>{const full=words(v).join('');if(full.length>1)out.add(k+':'+full);words(v).forEach(w=>{out.add(k+':'+w);for(let i=0;i<w.length-1;i++)out.add(k+':'+w.slice(i,i+2))})};
    add('g',p.grade);add('s',p.semester);add('major',p.majorUnit);add('middle',p.middleUnit);words(p.problemText).forEach(w=>out.add('q:'+w));return [...out].slice(0,160);
  }
  function bundleDocs(book,p,image,solution,now){
    const answer=String(p.answer||'').trim(),sourceKey='bundle:'+book.id;
    const problem={problemText:book.title+' '+p.group+' '+p.no+'번',type:p.type,questionFormat:{mc:'multiple_choice',short:'short_answer',constructed:'constructed_response'}[p.type],points:Number(p.points)||1,
      grade:book.grade||'',semester:book.semester||'',majorUnit:p.majorUnit||'',middleUnit:p.middleUnit,smallUnit:'',curriculumVersion:'2022-revised',curriculumId:book.curriculumId||'',primaryUnitId:'',
      primaryTypeId:'',primaryTypeName:'',solutionSkills:[],conceptTags:[],conditionTags:[],sourceTypeLabel:p.typeLabel||'',predictedDifficulty:p.difficulty||null,classificationPending:true,
      materialKind:'textbook',pastExam:false,isPastExam:false,imageUrl:image.url,cropKey:image.key,sourceId:book.id,sourceName:book.title,sourcePage:p.page||null,problemNo:p.group+' '+p.no+'번',sourceProblemNo:String(p.no),
      occurrenceId:p.id,sourceKey,sourceKeys:[sourceKey],originTypes:['bundle'],dedupFingerprint:'bundle1:'+p.id,dedupFingerprintVersion:'bundle-1',dedupMode:'bundle',status:'active',createdAt:now,updatedAt:now};
    Object.assign(problem,TM.typeFields(p.id)||{});   // 원장이 확정한 유형표에 있는 문항만 유형을 연결한다
    problem.searchTokens=searchTokens(problem);
    const key={problemId:p.id,answer,acceptedAnswers:answer?[answer]:[],explanation:'',explanationPhotos:solution?[solution.url]:[],autoGradeAllowed:p.autoGrade===true,answerVerify:p.autoGrade===true?'choice-or-number':'unverified',
      answerVerifyBasis:p.basis||'',answerSourceFile:book.title,answerSourcePage:p.page||null,answerLinkBasis:'student-teacher-overlay',updatedAt:now};
    if(p.answerSpec)key.answerSpec=p.answerSpec;   // 새 채점 기능이 배포되면 쓰는 기준. 지금 채점에는 쓰이지 않는다.
    return {problem,key};
  }
  function toBlob(dataUrl){const bin=atob(dataUrl.split(',')[1]),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type:dataUrl.slice(5,dataUrl.indexOf(';'))})}
  // 문서 전체를 문자열로 바꿔 전후를 비교한다(칸 순서는 무시).
  const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>k+':'+stable(v[k])).join(',')+'}':JSON.stringify(v)??'null';
  async function snapshot(entries){const m=new Map();for(const c of ['problems','problemKeys'])for(const e of await entries(c))m.set(c+'/'+e.id,stable(e.data));return m}
  const changedDocs=(before,after)=>[...before].filter(([k,v])=>after.get(k)!==v).map(([k])=>k);

  // 이미 있는 문항의 빈 유형 칸만 채우고, 다시 읽어 다른 칸이 그대로인지 확인한다.
  async function fillType(d,id,cur){
    const f=TM.missingType(id,cur);if(!f)return false;
    await d.db.update('problems',id,f);
    if(stable(await d.db.get('problems',id))!==stable({...cur,...f}))throw new Error('유형 연결 뒤 다른 칸이 달라졌습니다');
    return true;
  }
  async function linkTypes(d,onStep){
    const rows=(await d.entries('problems')).filter(e=>TM.missingType(e.id,e.data)),r={total:rows.length,filled:0,failed:[]};let next=0;
    await Promise.all(Array.from({length:PARALLEL},async()=>{while(next<rows.length){const e=rows[next++];
      try{const cur=await d.db.get('problems',e.id);if(await fillType(d,e.id,cur))r.filled++}catch(x){r.failed.push({id:e.id,reason:String(x&&x.message||x).slice(0,160)})}
      if(onStep)onStep(r.filled+r.failed.length,r.total)}}));return r;
  }
  // 한 문항. 결과: saved | exists | keyFilled
  async function registerOne(d,book,p){
    const [cur,key]=await Promise.all([d.db.get('problems',p.id),d.db.get('problemKeys',p.id)]);
    if(cur){
      if(key||p.type==='constructed')return 'exists';
      await d.db.set('problemKeys',p.id,bundleDocs(book,p,{},null,d.now()).key);return 'keyFilled';
    }
    if(key&&norm(key.answer)!==norm(p.answer))throw new Error('같은 ID의 정답 기록이 이미 있고 값이 달라 건드리지 않았습니다');
    const image=await d.storage.putCrop(toBlob(p.image),{no:p.id});
    const solution=p.solutionImage?await d.storage.putCrop(toBlob(p.solutionImage),{no:p.id+'-s',category:'problem-solution'}):null;
    const docs=bundleDocs(book,p,image,solution,d.now());
    if(!key)await d.db.set('problemKeys',p.id,docs.key);   // 정답을 먼저 써서 보이는 문제에는 항상 정답이 있게 한다
    await d.db.set('problems',p.id,docs.problem);return 'saved';
  }
  // 저장한 것을 다시 읽어 문제·정답·그림·채점을 확인한다.
  async function verifyOne(d,p){
    const [q,k]=await Promise.all([d.db.get('problems',p.id),d.db.get('problemKeys',p.id)]);
    if(!q)return '문제가 저장되지 않음';
    if(FORBIDDEN.some(f=>Object.prototype.hasOwnProperty.call(q,f)))return '공개 문제에 정답이 들어 있음';
    if(p.type!=='constructed'){
      if(!k||!has(k.answer))return '정답이 연결되지 않음';
      if(k.autoGradeAllowed===true){const ok=(k.acceptedAnswers||[k.answer]).map(norm);if(!ok.includes(norm(k.answer))||ok.includes(norm(k.answer)+'9'))return '채점 시험 실패'}
    }
    return await d.storage.imageOk(q.imageUrl)?'':'문제 그림이 열리지 않음';
  }
  const testPick=rows=>{const n=Math.min(TEST_SIZE,rows.length);return Array.from({length:n},(_,i)=>rows[Math.floor(i*rows.length/n)])};
  // d:{db,storage,entries,now,beat?} → 결과. onStep(처리 수, 전체, 단계)
  async function registerBundle(d,b,onStep){
    const before=await snapshot(d.entries),fresh=b.problems.filter(p=>!before.has('problems/'+p.id)),test=testPick(fresh),testIds=new Set(test.map(p=>p.id));
    const r={title:b.book.title,total:b.problems.length,saved:0,exists:0,keyFilled:0,typeFilled:0,failed:[],tested:test.length,testFailed:[],stopped:false,changedExisting:[]};
    let done=0;const mine=new Set();
    const pool=async(rows,label)=>{let next=0,streak=0;await Promise.all(Array.from({length:PARALLEL},async()=>{while(next<rows.length&&!r.stopped){const p=rows[next++];
      try{const s=await registerOne(d,b.book,p);r[s]++;if(s==='keyFilled')mine.add('problemKeys/'+p.id);if(s!=='saved'&&await fillType(d,p.id,await d.db.get('problems',p.id))){r.typeFilled++;mine.add('problems/'+p.id)}streak=0}catch(e){r.failed.push({id:p.id,reason:String(e&&e.message||e).slice(0,160)});if(++streak>=3)r.stopped=true}
      done++;onStep(done,r.total,label);if(done%20===0&&d.beat)await d.beat().catch(()=>{})}}))};
    await pool(test,'시험 등록');
    for(const p of test)if(!r.failed.some(f=>f.id===p.id)){const e=await verifyOne(d,p);if(e)r.testFailed.push({id:p.id,reason:e})}
    // 시험 단계는 기존 문서 일부(최대 40개)만 다시 읽어 읽기 횟수를 아끼고, 끝난 뒤 전부 비교한다
    if(test.length){const ks=[...before.keys()],pick=ks.length<=40?ks:Array.from({length:40},(_,i)=>ks[Math.floor(i*ks.length/40)]);
      r.changedExisting=(await Promise.all(pick.map(async k=>{const [c,id]=k.split('/');return stable(await d.db.get(c,id))===before.get(k)?'':k}))).filter(Boolean)}
    if(r.failed.length||r.testFailed.length||r.changedExisting.length){r.stopped=true;r.stoppedAt='test';return r}
    await pool(b.problems.filter(p=>!testIds.has(p.id)),'등록');
    const after=await snapshot(d.entries);r.changedExisting=changedDocs(before,after).filter(k=>!mine.has(k));
    r.registered=b.problems.filter(p=>after.has('problems/'+p.id)).length;return r;
  }

  // 성과 숫자: 실제 DB 문서만 센다.
  function stats(problems,keys){
    const km=new Map(keys.map(k=>[k.id,k.data])),zero=()=>({registered:0,usable:0,gradable:0,typed:0}),all=zero(),by=new Map();let held=0,linkable=0;
    for(const {id,data:p} of problems){
      const k=km.get(id),filled=!!k&&(has(k.answer)||(k.acceptedAnswers||[]).some(has)),content=has(p.imageUrl)||has(p.cropKey)||has(p.problemText);
      if(p.classificationHold)held++;if(TM.missingType(id,p))linkable++;
      const usable=p.excludeFromExam!==true&&content&&(!p.status||p.status==='active')&&(filled||p.type==='constructed');
      const add={registered:1,usable:+usable,gradable:+(usable&&p.type!=='constructed'&&filled&&k.autoGradeAllowed!==false),typed:+(has(p.primaryTypeId)&&p.classificationPending!==true)};
      const kind=String(p.sourceKey||'').startsWith('bundle:')?'묶음':p.dedupMode==='office'?'PDF 자동':'직접 올림',name=kind+' · '+(p.sourceName||p.bookName||'출처 이름 없음');
      if(!by.has(name))by.set(name,zero());for(const t of [all,by.get(name)])for(const f in add)t[f]+=add[f];
    }
    return {all,held,linkable,rows:[...by].map(([name,v])=>({name,...v})).sort((a,b)=>b.registered-a.registered)};
  }
  const line=s=>'등록 '+s.registered+' · 출제 가능 '+s.usable+' · 채점 가능 '+s.gradable+' · 유형 분류 완료 '+s.typed;
  function statsText(s,jobs,at){return ['M&m 문제은행 현황 '+(at||''),'전체: '+line(s.all)].concat(s.held?['유형 별도 관리 '+s.held+'문항(보존 중)']:[],['','[자료별]'],s.rows.map(r=>'- '+r.name+': '+line(r)),'','[접수한 파일 '+jobs.length+'개]',
    jobs.map(j=>'- '+(j.name||j.title)+': '+(j.stateLabel||j.state)+(j.task==='bundle-register'?'':(j.pdfKey?' · 원본 보관됨':' · 원본 없음'))+(j.message?' · '+j.message:'')))
    .flat().join('\n')}
  const api={parseBundle,bundleError,bundleDocs,registerBundle,linkTypes,stats,statsText,TEST_SIZE};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmOfficeBundle=api;
})(typeof self!=='undefined'?self:this);
