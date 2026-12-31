/* 문제 DB 점검: 가짜 자료로 개수를 맞춰 보고, 어떤 쓰기도 일어나지 않는지 확인. 실행: node tests/problem-audit.test.js */
const {chromium}=require('playwright'),path=require('path'),fs=require('fs');
const src=fs.readFileSync(path.join(__dirname,'problem-repo.test.js'),'utf8'),STUB=src.slice(src.indexOf('const STUB = `')+14,src.indexOf('})();`;')+5);
const code=fs.readFileSync(path.join(__dirname,'../problem-audit.js'),'utf8'),PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
let bad=0;const check=(n,ok,d)=>{if(!ok)bad++;console.log(`AUDIT ${ok?'✔':'✖'} ${n}${ok?'':'  ← '+JSON.stringify(d)}`);};
check('코드에 저장·수정·삭제 호출이 없음',!/\.(set|update|delete|add|commit|batch|runTransaction)\(|fs(Set|Update|Add|Delete)\(|problem(Set|Update|Add|Delete)Doc|method:/.test(code.replace(/seen\.add\(v\)/g,'')));
(async()=>{
  const b=await chromium.launch({args:['--no-sandbox']}),page=await b.newPage({viewport:{width:800,height:1100}}),errs=[],methods=new Set();page.on('pageerror',e=>errs.push(e.message));
  await page.route(/^https?:/,r=>{const u=r.request().url();if(/firebasejs/.test(u))return r.fulfill({contentType:'application/javascript',body:STUB});if(!/mnm-photo-api/.test(u))return r.abort();methods.add(r.request().method());return /broken/.test(u)?r.fulfill({status:404,body:''}):r.fulfill({contentType:'image/png',body:PNG});});
  await page.goto('file://'+path.join(__dirname,'../index.html'));await page.waitForTimeout(400);
  const out=await page.evaluate(async()=>{
    const s=window.__store,P={type:'short',status:'active',grade:'중2',majorUnit:'도형'};s.problems={};s.problemKeys={};s.problemDrafts={};s.problemSources={src:{title:'가상교재',problemCount:9}};
    const put=(id,p,k)=>{s.problems[id]={...P,imageUrl:'/photo?key='+id,...p};if(k)s.problemKeys[id]=k;};
    put('a',{}, {answer:'비밀답7'});put('b',{}, {answer:'',acceptedAnswers:['2']});put('c',{});put('d',{}, {answer:' '});put('e',{type:'constructed'});put('broken',{}, {answer:'1',autoGradeAllowed:false});put('g',{imageUrl:'',grade:''},{answer:'1'});
    put('TW22-1',{sourceKey:'bundle:TW22'},{answer:'3',autoGradeAllowed:true});s.problemKeys.orphan={answer:'1'};
    const D=(id,x)=>s.problemDrafts[id]={sourceId:'src',...x};D('1',{no:'1',status:'saved',canonicalProblemId:'a'});D('2',{no:'2',status:'saved',canonicalProblemId:'a',duplicateOf:'a'});D('3',{no:'3',status:'saved',canonicalProblemId:'gone'});D('4',{no:'5',status:'error'});D('5',{no:'6',status:'review',answer:'3',cropKey:'a'});D('7',{no:'7',status:'error',answer:'3',cropKey:'broken2'});D('8',{no:'8',status:'queued',answer:'3',cropKey:'broken2'});put('dup',{imageUrl:'/photo?key=c'},{answer:'9'});s.problems.a.cropKey='a';D('6',{status:'superseded'});
    const before=JSON.stringify(s);session={mode:'director'};fauth.currentUser={uid:DIRECTOR_UID,isAnonymous:false};document.body.insertAdjacentHTML('beforeend','<div id="t"></div>');render=()=>{document.getElementById('t').innerHTML=renderProblemAudit();};
    const shown=renderProblemRepository().includes('problemAuditCard');render();
    // 쓰기 통로를 모두 감시한다: 하나라도 불리면 실패
    const writes=[],real=fsdb.collection.bind(fsdb);fsdb.collection=c=>{const q=real(c),doc=q.doc;return Object.assign(q,{add:()=>{writes.push(c);},doc:id=>{const d=doc(id);for(const k of ['set','update','delete'])d[k]=()=>{writes.push(c+'/'+k);};return d;}});};fsdb.batch=()=>{writes.push('batch');};
    await runProblemAudit();
    const same=JSON.stringify(s)===before,r=problemAudit.report,html=document.getElementById('t').innerText;problemAudit.report=null;const deny=[];for(const [m,u] of [['student',{uid:'x',isAnonymous:true}],['director',{uid:'x',isAnonymous:false}],['director',{uid:'x',isAnonymous:true}],['director',null]]){session={mode:m};fauth.currentUser=u;await runProblemAudit();deny.push(renderProblemAudit()===''&&problemAudit.report===null);}
    return {writes,same,r,html,shown,deny};});
  const {r}=out,m=r.manual;
  check('문제저장소 화면에 보임',out.shown);check('점검 전후 자료가 완전히 같음',out.same);check('실행 중 쓰기 호출 0번',out.writes.length===0,out.writes);check('사진 서버에는 읽기 요청만',[...methods].join()==='GET',[...methods]);
  check('직접 올린 것과 묶음을 구분',r.total===9&&m.total===8&&r.bundle.total===1,r);check('정상·정답 없음·빈 정답·서술형을 구분',m.ok===5&&m.answered===5&&m.answerMissing===1&&m.answerEmpty===1&&m.constructed===1&&m.answerUnchecked===1&&m.noContent===1&&m.noUnit===1,m);
  check('열리지 않는 그림을 셈',m.imageChecked===7&&m.imageFailed===1,m);check('공작소의 저장·미저장·사라진 문항을 구분',r.savedDrafts===2&&r.merged===1&&r.lost===1&&r.waitingTotal===4&&r.superseded===1,r);
  check('빠진 번호와 원본 개수 차이를 알려 줌',r.rows[0].gaps.join()==='4'&&r.rows[0].expected===9&&r.rows[0].drafts===7,r.rows);check('남은 정답 기록을 셈',r.orphanKeys===1);
  check('결과에 정답 내용이 없음',!/비밀답7/.test(out.html)&&!/비밀답7/.test(JSON.stringify(r)));check('원장 계정이 아니면 버튼도 없고 실행도 안 됨',out.deny.length===4&&out.deny.every(Boolean),out.deny);
  const w=r.waitingDetail;check('저장소 중복 의심을 셈',r.duplicates===1,r.duplicates);check('공작소 미저장 문항의 정답 없음·그림 오류·중복을 셈',w.answerMissing===1&&w.noImage===1&&w.imageChecked===3&&w.imageFailed===2&&w.duplicates===1&&w.alreadyStored===1,w);
  if(process.env.SHOT){await page.evaluate(r=>{session={mode:'director'};fauth.currentUser={uid:DIRECTOR_UID,isAnonymous:false};problemAudit.report=r;document.body.innerHTML='<div id="t" style="padding:12px;background:#fff"></div>';render();},r);await page.locator('#problemAuditCard').screenshot({path:process.env.SHOT});}
  check('화면 오류 없음',!errs.length,errs);await b.close();process.exit(bad?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
