'use strict';
/* 가공이 끝난 문제 묶음(JSON)을 문제저장소에 등록한다. 앱의 '문제 묶음 가져오기'와 같은 문서 모양·같은 문항 ID를 쓴다.
 * 순서: 기존 문항 기록 → 시험 등록 10문항 → 다시 읽어 확인 → 이상이 없을 때만 나머지 등록 → 기존 문항 불변 확인.
 * 이미 있는 문항과 정답은 절대 고치지 않는다. 유료 AI 호출 없음. 묶음에는 정답이 있으므로 GitHub에 올리지 않는다. */
(function(root){
  const NODE=typeof require!=='undefined'&&typeof module!=='undefined',PT=NODE?require('../problem-types.js'):root.MnmProblemTypes,TM=NODE?require('../problem-type-map.js'):root.MnmProblemTypeMap,AG=NODE?require('../answer-grading.js'):root.MnmAnswerGrading;
  const FORBIDDEN=['answer','acceptedAnswers','correctAnswer','solution','explanation','answerText','answerKey'],TEST_SIZE=10,PARALLEL=4;
  const has=v=>String(v??'').trim()!=='',isImage=v=>/^data:image\/(png|jpeg);base64,/.test(v||'');
  const norm=v=>String(v??'').trim().replace(/\s+/g,'').replace(/[\u2460-\u2469]/g,c=>String(c.charCodeAt(0)-0x2460+1)).replace(/[\uFF10-\uFF19]/g,c=>String(c.charCodeAt(0)-0xFF10));
  // 묶음에 적힌 확정 유형. 표준 유형 목록에 있고 이름까지 같을 때만 쓴다
  const standardOf=p=>p.typeStatus==='confirmed'&&p.standardType&&PT.TYPES.find(t=>t.id===p.standardType.id&&t.name===p.standardType.name)||null;
  // 문항에 저장할 유형 칸. 앱의 확정 유형표가 우선하고, 둘 다 없으면 미확정(취약 유형 분석·유형별 출제에서 빠진다)
  function typeOf(p){const m=TM.typeFields(p.id);if(m)return m;const t=standardOf(p);return t?{curriculumId:t.course,primaryUnitId:t.id.slice(0,8),primaryTypeId:t.id,primaryTypeName:t.name,problemTypeName:t.name,classificationPending:false,classificationSource:p.standardType.basis==='heading'?'director-approved-heading':'director-approved'}:{}}
  function bundleError(b){
    if(!b||b.format!=='mnm-problem-bundle')return '문제 묶음 파일이 아닙니다.';
    if(b.version!==1)return '지원하지 않는 묶음 버전입니다.';
    if(!(b.book&&b.book.id&&b.book.title)||!Array.isArray(b.problems)||(b.holds!==undefined&&!Array.isArray(b.holds))||!(b.problems.length+(b.holds||[]).length))return '교재 정보나 문항이 없습니다.';
    const ids=new Set(),book=b.book,whole=book.totalProblems!==undefined||book.pageTotals!==undefined;
    if(whole){const n=book.pageTotals&&typeof book.pageTotals==='object'?Object.entries(book.pageTotals):[];
      if(!Number.isInteger(book.totalProblems)||!n.every(([k,v])=>/^[1-9]\d*$/.test(k)&&Number.isInteger(v)&&v>0)||n.reduce((s,[,v])=>s+v,0)!==book.totalProblems)return '교재 전체 문항 수와 쪽별 문항 수가 맞지 않습니다.'}
    if((b.holds||[]).length&&!whole)return '보류 문항이 있는데 교재 전체 문항 수가 없습니다.';
    for(const h of b.holds||[]){
      const at='보류 '+(h&&h.no||'?')+'번: ';
      if(!/^[A-Za-z0-9_-]{4,80}$/.test(h&&h.id||''))return at+'문항 ID가 올바르지 않습니다.';
      if(ids.has(h.id))return at+'문항 ID가 중복되었습니다.';ids.add(h.id);
      if(!h.reason||!h.middleUnit||!book.pageTotals[h.page])return at+'보류 이유·단원·쪽 정보가 없습니다.';
      if(![h.image,h.solutionImage,h.answerImage].every((v,i)=>i&&!v||isImage(v)))return at+'이미지가 올바르지 않습니다.';
    }
    for(const p of b.problems){
      const at=(p&&p.group||'')+' '+(p&&p.no||'?')+'번: ';
      if(!/^[A-Za-z0-9_-]{4,80}$/.test(p&&p.id||''))return at+'문항 ID가 올바르지 않습니다.';
      if(ids.has(p.id))return at+'문항 ID가 중복되었습니다.';ids.add(p.id);
      if(!['mc','short','constructed'].includes(p.type))return at+'답 종류를 알 수 없습니다.';
      if(!p.group||!p.middleUnit)return at+'단원 정보가 없습니다.';
      if(!isImage(p.image)||(p.solutionImage&&!isImage(p.solutionImage)))return at+'이미지가 올바르지 않습니다.';
      if(p.type!=='constructed'&&!has(p.answer))return at+'정답이 없습니다.';
      if(p.gradingGuide!==undefined&&(p.type!=='constructed'||typeof p.gradingGuide!=='string'||p.gradingGuide.length>2000))return at+'채점 기준 글이 올바르지 않습니다.';
      if(p.type==='constructed'&&(p.autoGrade===true||p.answerSpec))return at+'직접 채점 문항은 자동 채점할 수 없습니다.';
      if(p.typeStatus!==undefined&&!['confirmed','unconfirmed'].includes(p.typeStatus))return at+'유형 상태를 알 수 없습니다.';
      if((p.typeStatus==='confirmed')!==!!p.standardType)return at+'유형 상태와 표준 유형이 서로 맞지 않습니다.';
      if(p.standardType&&!standardOf(p))return at+'M&m 표준 유형 ID가 아닙니다.';
      if(p.type==='mc'&&!/^[1-5]$/.test(p.answer))return at+'객관식 정답은 1~5여야 합니다.';
      if(whole&&!book.pageTotals[p.page])return at+'쪽 정보가 교재와 맞지 않습니다.';
      if(p.answerSpec){const e=AG.specError(p.answerSpec,p.type);if(e)return at+e;if(p.autoGrade===true&&AG.grade(p.answerSpec,p.answer)!=='correct')return at+'정답과 채점 기준이 서로 맞지 않습니다.'}
      else if(whole&&p.autoGrade===true)return at+'채점 기준이 없습니다.';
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
    if(p.publisherType)problem.publisherType={section:String(p.publisherType.section||''),no:p.publisherType.no??null,title:String(p.publisherType.title||'')};   // 출판사 유형은 표준 유형과 따로 보관
    Object.assign(problem,typeOf(p));   // 원장이 확정한 유형표에 있는 문항만 유형을 연결한다
    problem.searchTokens=searchTokens(problem);
    const key={problemId:p.id,answer,acceptedAnswers:answer?[answer]:[],explanation:p.gradingGuide||'',explanationPhotos:solution?[solution.url]:[],autoGradeAllowed:p.autoGrade===true,answerVerify:p.autoGrade===true?'choice-or-number':'unverified',
      answerVerifyBasis:p.basis||'',answerSourceFile:book.title,answerSourcePage:p.page||null,answerLinkBasis:'student-teacher-overlay',updatedAt:now};
    if(p.answerSpec)key.answerSpec=p.answerSpec;   // 정답 종류별 채점 기준(answer-grading.js)
    return {problem,key};
  }
  function toBlob(dataUrl){const bin=atob(dataUrl.split(',')[1]),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type:dataUrl.slice(5,dataUrl.indexOf(';'))})}
  // 문서 전체를 문자열로 바꿔 전후를 비교한다(칸 순서는 무시).
  const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>k+':'+stable(v[k])).join(',')+'}':JSON.stringify(v)??'null';
  async function snapshot(entries){const m=new Map();m.books=new Map();for(const c of ['problems','problemKeys'])for(const e of await entries(c)){m.set(c+'/'+e.id,stable(e.data));if(c==='problems')m.books.set(e.data.sourceId,(m.books.get(e.data.sourceId)||0)+1)}return m}
  const changedDocs=(before,after)=>[...before].filter(([k,v])=>after.get(k)!==v).map(([k])=>k);

  // 이미 있는 문항의 빈 유형 칸만 채우고, 다시 읽어 다른 칸이 그대로인지 확인한다.
  async function fillType(d,id,cur,p){
    let f=TM.missingType(id,cur);
    if(!f&&p&&cur&&standardOf(p)&&!TM.typeFields(id)&&!['primaryTypeId','primaryTypeName','problemTypeName'].some(k=>has(cur[k]))&&!has(cur.classificationHold)){f=typeOf(p);for(const k of ['curriculumId','primaryUnitId'])if(has(cur[k]))delete f[k]}
    if(!f)return false;
    await d.db.update('problems',id,f);
    if(stable(await d.db.get('problems',id))!==stable({...cur,...f}))throw new Error('유형 연결 뒤 다른 칸이 달라졌습니다');
    return true;
  }
  // 이미 등록된 정답에 '단위 필수' 표시만 빠져 있으면 그 칸만 채운다. 정답·단위가 조금이라도 다르면 건드리지 않는다.
  async function fillUnit(d,p){
    if(!p.answerSpec||p.answerSpec.unitRequired!==true)return false;
    const k=await d.db.get('problemKeys',p.id);if(!k||!k.answerSpec||'unitRequired' in k.answerSpec||stable({...k.answerSpec,unitRequired:true})!==stable(p.answerSpec))return false;
    const f={answerSpec:{...k.answerSpec,unitRequired:true}};await d.db.update('problemKeys',p.id,f);
    if(stable(await d.db.get('problemKeys',p.id))!==stable({...k,...f}))throw new Error('단위 표시 뒤 다른 칸이 달라졌습니다');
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
  // 정답이 아직 확인되지 않은 문항. 문제저장소(problems)와 섞이지 않게 원장 전용 보류함(problemHolds)에만 둔다.
  async function holdOne(d,book,h){
    const [cur,done]=await Promise.all([d.db.get('problemHolds',h.id),d.db.get('problems',h.id)]);
    if(cur||done)return 'exists';
    const put=(v,s,category)=>v?d.storage.putCrop(toBlob(v),{no:h.id+s,category}):null;
    const image=await put(h.image,'','problem-crop'),solution=await put(h.solutionImage,'-s','problem-solution'),answer=await put(h.answerImage,'-a','problem-solution'),now=d.now();
    await d.db.set('problemHolds',h.id,{problemId:h.id,bookId:book.id,bookTitle:book.title,sourceProblemNo:String(h.no),sourcePage:h.page,group:h.group||'',majorUnit:h.majorUnit||'',middleUnit:h.middleUnit,
      sourceTypeLabel:h.typeLabel||'',predictedDifficulty:h.difficulty||null,reason:h.reason,status:'held',imageUrl:image.url,cropKey:image.key,solutionKey:solution?solution.key:'',answerImageKey:answer?answer.key:'',createdAt:now,updatedAt:now});
    return 'saved';
  }
  async function registerHolds(d,b,onStep){
    const rows=b.holds||[],r={total:rows.length,saved:0,exists:0,failed:[]};let next=0,streak=0;
    await Promise.all(Array.from({length:PARALLEL},async()=>{while(next<rows.length&&streak<3){const h=rows[next++];
      try{r[await holdOne(d,b.book,h)]++;streak=0}catch(e){r.failed.push({id:h.id,reason:String(e&&e.message||e).slice(0,160)});streak++}
      const n=r.saved+r.exists+r.failed.length;onStep(n,r.total,'보류 문항 보관');if(n%20===0&&d.beat)await d.beat().catch(()=>{})}}));
    return r;
  }
  // 보류함에서 정답이 확인되어 문제저장소에 들어간 문항은 보류를 끝낸 것으로 표시한다(그림·이력은 남긴다).
  async function closeHolds(d,bookId){
    const mine=(await d.entries('problemHolds')).filter(e=>e.data.bookId===bookId&&e.data.status==='held');let left=0;
    for(const e of mine){if(await d.db.get('problems',e.id))await d.db.update('problemHolds',e.id,{status:'registered',updatedAt:d.now()});else left++}
    return left;
  }
  // 저장한 것을 다시 읽어 문제·정답·그림·채점을 확인한다.
  async function verifyOne(d,p){
    const [q,k]=await Promise.all([d.db.get('problems',p.id),d.db.get('problemKeys',p.id)]);
    if(!q)return '문제가 저장되지 않음';
    if(FORBIDDEN.some(f=>Object.prototype.hasOwnProperty.call(q,f)))return '공개 문제에 정답이 들어 있음';
    if(p.type!=='constructed'){
      if(!k||!has(k.answer))return '정답이 연결되지 않음';
      if(k.autoGradeAllowed===true){const ok=(k.acceptedAnswers||[k.answer]).map(norm);if(!ok.includes(norm(k.answer))||ok.includes(norm(k.answer)+'9'))return '채점 시험 실패';if(p.answerSpec&&(AG.grade(k.answerSpec,k.answer)!=='correct'||AG.grade(k.answerSpec,k.answer+'9')==='correct'))return '채점 기준 시험 실패'}
    }
    return await d.storage.imageOk(q.imageUrl)?'':'문제 그림이 열리지 않음';
  }
  const testPick=rows=>{const n=Math.min(TEST_SIZE,rows.length);return Array.from({length:n},(_,i)=>rows[Math.floor(i*rows.length/n)])};
  // d:{db,storage,entries,now,beat?} → 결과. onStep(처리 수, 전체, 단계)
  async function registerBundle(d,b,onStep){
    // 로그인 없이 그림이 열리는 상태면 교재·정답 자료를 한 장도 올리지 않는다.
    if(d.storage.isLocked&&!await d.storage.isLocked())throw new Error('교재 그림 보호가 아직 켜지지 않아 등록하지 않았습니다. 저장된 것은 없습니다');
    const before=await snapshot(d.entries),fresh=b.problems.filter(p=>!before.has('problems/'+p.id)),test=testPick(fresh),testIds=new Set(test.map(p=>p.id));
    const r={title:b.book.title,total:b.problems.length,saved:0,exists:0,keyFilled:0,typeFilled:0,unitFilled:0,failed:[],tested:test.length,testFailed:[],stopped:false,changedExisting:[]};
    let done=0;const mine=new Set();
    const pool=async(rows,label)=>{let next=0,streak=0;await Promise.all(Array.from({length:PARALLEL},async()=>{while(next<rows.length&&!r.stopped){const p=rows[next++];
      try{const s=await registerOne(d,b.book,p);r[s]++;if(s==='keyFilled')mine.add('problemKeys/'+p.id);if(s!=='saved'&&await fillType(d,p.id,await d.db.get('problems',p.id),p)){r.typeFilled++;mine.add('problems/'+p.id)}if(s==='exists'&&await fillUnit(d,p)){r.unitFilled++;mine.add('problemKeys/'+p.id)}streak=0}catch(e){r.failed.push({id:p.id,reason:String(e&&e.message||e).slice(0,160)});if(++streak>=3)r.stopped=true}
      done++;onStep(done,r.total,label);if(done%20===0&&d.beat)await d.beat().catch(()=>{})}}))};
    await pool(test,'시험 등록');
    for(const p of test)if(!r.failed.some(f=>f.id===p.id)){const e=await verifyOne(d,p);if(e)r.testFailed.push({id:p.id,reason:e})}
    // 시험 단계는 기존 문서 일부(최대 40개)만 다시 읽어 읽기 횟수를 아끼고, 끝난 뒤 전부 비교한다
    if(test.length){const ks=[...before.keys()],pick=ks.length<=40?ks:Array.from({length:40},(_,i)=>ks[Math.floor(i*ks.length/40)]);
      r.changedExisting=(await Promise.all(pick.map(async k=>{const [c,id]=k.split('/');return stable(await d.db.get(c,id))===before.get(k)?'':k}))).filter(Boolean)}
    if(r.failed.length||r.testFailed.length||r.changedExisting.length){r.stopped=true;r.stoppedAt='test';return r}
    await pool(b.problems.filter(p=>!testIds.has(p.id)),'등록');
    const after=await snapshot(d.entries);r.changedExisting=changedDocs(before,after).filter(k=>!mine.has(k));
    r.registered=b.problems.filter(p=>after.has('problems/'+p.id)).length;
    if((b.holds||[]).length&&!r.stopped)r.holds=await registerHolds(d,b,onStep);
    r.book={count:after.books.get(b.book.id)||0,total:b.book.totalProblems||0,held:b.book.totalProblems?await closeHolds(d,b.book.id):0};
    return r;
  }

  // 성과 숫자: 실제 DB 문서만 센다.
  function stats(problems,keys,books,holds){
    const km=new Map(keys.map(k=>[k.id,k.data])),zero=()=>({registered:0,usable:0,gradable:0,typed:0,untyped:0}),all=zero(),by=new Map();let held=0,linkable=0;
    for(const {id,data:p} of problems){
      const k=km.get(id),filled=!!k&&(has(k.answer)||(k.acceptedAnswers||[]).some(has)),content=has(p.imageUrl)||has(p.cropKey)||has(p.problemText);
      if(p.classificationHold)held++;if(TM.missingType(id,p))linkable++;
      const usable=p.excludeFromExam!==true&&content&&(!p.status||p.status==='active')&&(filled||p.type==='constructed');
      const add={registered:1,usable:+usable,gradable:+(usable&&p.type!=='constructed'&&filled&&k.autoGradeAllowed!==false),typed:+(has(p.primaryTypeId)&&p.classificationPending!==true),untyped:+(!has(p.primaryTypeId)||p.classificationPending===true)};
      const kind=String(p.sourceKey||'').startsWith('bundle:')?'묶음':p.dedupMode==='office'?'PDF 자동':'직접 올림',name=kind+' · '+(p.sourceName||p.bookName||'출처 이름 없음');
      if(!by.has(name))by.set(name,zero());for(const t of [all,by.get(name)])for(const f in add)t[f]+=add[f];
    }
    // 일부만 등록된 교재는 전체 문항 수와 함께 보여 준다
    const partial=(books||[]).filter(b=>b.total>0).map(b=>{const count=problems.filter(p=>p.data.sourceId===b.bookId).length;
      return {title:b.title,count,total:b.total,held:(holds||[]).filter(h=>h.data.bookId===b.bookId&&h.data.status==='held').length,complete:count>=b.total}});
    return {all,held,linkable,partial,rows:[...by].map(([name,v])=>({name,...v})).sort((a,b)=>b.registered-a.registered)};
  }
  const line=s=>'등록 '+s.registered+' · 출제 가능 '+s.usable+' · 채점 가능 '+s.gradable+' · 표준 유형 분류 완료 '+s.typed+' · 미분류 '+(s.untyped??s.registered-s.typed);
  const bookLine=b=>b.title+': 교재 전체 '+b.total+'문항 중 '+b.count+'문항 등록'+(b.complete?' (전체 등록)':' (부분 등록 — 교재 완료 아님)')+(b.held?' · 정답 확인 전 보류 '+b.held:'');
  function statsText(s,jobs,at){return ['M&m 문제은행 현황 '+(at||''),'전체: '+line(s.all)].concat(s.held?['유형 별도 관리 '+s.held+'문항(보존 중)']:[],(s.partial||[]).map(bookLine),['','[자료별]'],s.rows.map(r=>'- '+r.name+': '+line(r)),'','[접수한 파일 '+jobs.length+'개]',
    jobs.map(j=>'- '+(j.name||j.title)+': '+(j.stateLabel||j.state)+(j.task==='bundle-register'?'':(j.pdfKey?' · 원본 보관됨':' · 원본 없음'))+(j.message?' · '+j.message:'')))
    .flat().join('\n')}
  const api={parseBundle,bundleError,bundleDocs,registerBundle,linkTypes,stats,statsText,bookLine,TEST_SIZE};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmOfficeBundle=api;
})(typeof self!=='undefined'?self:this);
