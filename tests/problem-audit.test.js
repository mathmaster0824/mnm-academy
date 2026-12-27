/* 문제 DB 점검: 가짜 자료로 개수를 맞춰 보고, 어떤 쓰기도 일어나지 않는지 확인. 실행: node tests/problem-audit.test.js */
const {chromium}=require('playwright'),path=require('path'),fs=require('fs');
const src=fs.readFileSync(path.join(__dirname,'problem-repo.test.js'),'utf8'),STUB=src.slice(src.indexOf('const STUB = `')+14,src.indexOf('})();`;')+5);
const code=fs.readFileSync(path.join(__dirname,'../problem-audit.js'),'utf8'),PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
let bad=0;const check=(n,ok,d)=>{if(!ok)bad++;console.log(`AUDIT ${ok?'✔':'✖'} ${n}${ok?'':'  ← '+JSON.stringify(d)}`);};
check('코드에 저장·수정·삭제 호출이 없음',!/\.(set|update|delete|add|commit|batch|runTransaction)\(|fs(Set|Update|Add|Delete)\(|problem(Set|Update|Add|Delete)Doc|method:/.test(code.replace(/new Set\(|u\.has\(/g,'')));
(async()=>{
  const b=await chromium.launch({args:['--no-sandbox']}),page=await b.newPage({viewport:{width:800,height:1100}}),errs=[],methods=new Set();page.on('pageerror',e=>errs.push(e.message));
  await page.route(/^https?:/,r=>{const u=r.request().url();if(/firebasejs/.test(u))return r.fulfill({contentType:'application/javascript',body:STUB});if(!/mnm-photo-api/.test(u))return r.abort();methods.add(r.request().method());return /broken/.test(u)?r.fulfill({status:404,body:''}):r.fulfill({contentType:'image/png',body:PNG});});
  await page.goto('file://'+path.join(__dirname,'../index.html'));await page.waitForTimeout(400);
  const out=await page.evaluate(async()=>{
    const s=window.__store,P={type:'short',status:'active',grade:'중2',majorUnit:'도형'};s.problems={};s.problemKeys={};s.problemDrafts={};s.problemSources={src:{title:'가상교재',problemCount:9}};
    const put=(id,p,k)=>{s.problems[id]={...P,imageUrl:'/photo?key='+id,...p};if(k)s.problemKeys[id]=k;};
    put('a',{}, {answer:'비밀답7'});put('b',{}, {answer:'',acceptedAnswers:['2']});put('c',{});put('d',{}, {answer:' '});put('e',{type:'constructed'});put('broken',{}, {answer:'1',autoGradeAllowed:false});put('g',{imageUrl:'',grade:''},{answer:'1'});
    put('TW22-1',{sourceKey:'bundle:TW22'},{answer:'3',autoGradeAllowed:true});s.problemKeys.orphan={answer:'1'};
    const D=(id,x)=>s.problemDrafts[id]={sourceId:'src',...x};D('1',{no:'1',status:'saved',canonicalProblemId:'a'});D('2',{no:'2',status:'saved',canonicalProblemId:'a',duplicateOf:'a'});D('3',{no:'3',status:'saved',canonicalProblemId:'gone'});D('4',{no:'5',status:'error'});D('5',{no:'6',status:'review'});D('6',{status:'superseded'});
    const before=JSON.stringify(s);session={mode:'director'};document.body.insertAdjacentHTML('beforeend','<div id="t"></div>');render=()=>{document.getElementById('t').innerHTML=renderProblemAudit();};
    const shown=renderProblemRepository().includes('problemAuditCard');render();await runProblemAudit();
    const same=JSON.stringify(s)===before,r=problemAudit.report,html=document.getElementById('t').innerText;problemAudit.report=null;session={mode:'student'};await runProblemAudit();
    return {same,r,html,shown,student:problemAudit.report};});
  const {r}=out,m=r.manual;
  check('문제저장소 화면에 보임',out.shown);check('점검 전후 자료가 완전히 같음',out.same);check('사진 서버에는 읽기 요청만',[...methods].join()==='GET',[...methods]);
  check('직접 올린 것과 묶음을 구분',r.total===8&&m.total===7&&r.bundle.total===1,r);check('정상·정답 없음·빈 정답·서술형을 구분',m.ok===4&&m.answered===4&&m.answerMissing===1&&m.answerEmpty===1&&m.constructed===1&&m.answerUnchecked===1&&m.noContent===1&&m.noUnit===1,m);
  check('열리지 않는 그림을 셈',m.imageChecked===6&&m.imageFailed===1,m);check('공작소의 저장·미저장·사라진 문항을 구분',r.savedDrafts===2&&r.merged===1&&r.lost===1&&r.waitingTotal===2&&r.superseded===1,r);
  check('빠진 번호와 원본 개수 차이를 알려 줌',r.rows[0].gaps.join()==='4'&&r.rows[0].expected===9&&r.rows[0].drafts===5,r.rows);check('남은 정답 기록을 셈',r.orphanKeys===1);
  check('결과에 정답 내용이 없음',!/비밀답7/.test(out.html)&&!/비밀답7/.test(JSON.stringify(r)));check('학생은 실행할 수 없음',out.student===null);
  check('화면 오류 없음',!errs.length,errs);await b.close();process.exit(bad?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
