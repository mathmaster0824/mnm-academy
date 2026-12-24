/* 문제 묶음 가져오기 → 배정 → 학생 답 입력 → 채점. 메모리 Firestore·가짜 사진 서버만 사용(운영 접속 없음).
 * 실행: node tests/problem-bundle-import.test.js [실제묶음.json] — 실제 묶음은 정답이 있으므로 저장소에 넣지 않는다. */
const {chromium}=require('playwright'),path=require('path'),fs=require('fs');
const src=fs.readFileSync(path.join(__dirname,'problem-repo.test.js'),'utf8');
const STUB=src.slice(src.indexOf('const STUB = `')+14,src.indexOf('})();`;')+5);
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const row=(n,type,answer,autoGrade,group='01 가상단원 1회')=>({id:`TEST-01-${group.slice(-2,-1)}-${String(n).padStart(2,'0')}`,no:n,page:2,group,majorUnit:'가상대단원',middleUnit:'가상단원',type,answer,autoGrade,basis:'시험',image:PNG,solutionImage:PNG});
const sample={format:'mnm-problem-bundle',version:1,book:{id:'TEST',title:'가상교재',grade:'고1',semester:'1학기'},problems:[row(1,'mc','3',true),row(2,'short','-5',true),row(3,'short','1≤x≤7',false),row(1,'mc','2',true,'01 가상단원 2회')]};
const real=process.argv[2]?process.argv.slice(2).map(f=>JSON.parse(fs.readFileSync(f,'utf8'))).reduce((a,b)=>({...a,problems:a.problems.concat(b.problems)})):null;
let bad=0;const check=(n,ok,d)=>{if(!ok)bad++;console.log(`BUNDLE ${ok?'✔':'✖'} ${n}${ok?'':'  ← '+JSON.stringify(d)}`);};
(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:900,height:1100}});const errs=[],dialogs=[];const inbox={connected:false,new:{},done:[]};let live=0,peak=0,uploads=0,deletes=0,failName='';
  page.on('pageerror',e=>errs.push(e.message));page.on('dialog',d=>{dialogs.push(d.message());d.accept();});
  await page.route(/^https?:/,async r=>{
    const u=r.request().url(),headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'};
    if(/firebasejs/.test(u))return r.fulfill({contentType:'application/javascript',body:STUB});
    if(!/mnm-photo-api/.test(u))return r.abort();
    if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(r.request().method()==='DELETE'){deletes++;return r.fulfill({status:200,headers,body:'{}'});}
    if(new URL(u).pathname.startsWith('/problem-inbox')){
      const p=new URL(u).pathname.split('/')[2],ok=b=>r.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(b)});
      if(p==='key'){inbox.connected=r.request().method()==='POST';return ok({ok:true,key:'mnmi_test'});}
      if(!p)return ok({ok:true,connected:inbox.connected,waiting:Object.keys(inbox.new),done:[]});
      if(r.request().method()==='POST'){inbox.done.push(r.request().postDataJSON());delete inbox.new[p];return ok({ok:true});}
      return ok(inbox.new[p]);
    }
    if(new URL(u).pathname==='/upload'){const id=++uploads;peak=Math.max(peak,++live);await new Promise(ok=>setTimeout(ok,30));live--;if(failName&&(r.request().postDataBuffer()||'').toString('latin1').includes('filename="'+failName))return r.fulfill({status:500,headers,contentType:'application/json',body:'{"error":"가짜 오류"}'});
      return r.fulfill({status:201,headers,contentType:'application/json',body:JSON.stringify({ok:true,key:'mnm/problem-bank/t'+id+'.png'})});}
    return r.fulfill({status:200,headers,contentType:'image/png',body:Buffer.from(PNG.split(',')[1],'base64')});
  });
  await page.goto('file://'+path.join(__dirname,'..','index.html'));await page.waitForTimeout(500);
  await page.evaluate(()=>{session={mode:'director'};fauth.currentUser={getIdToken:async()=>'t'};document.body.insertAdjacentHTML('beforeend','<div id="bundleTest"></div>');render=()=>{document.getElementById('bundleTest').innerHTML=renderProblemBundleImport();};problemStore.loaded=true;});
  check('문제저장소 화면에 가져오기 카드가 보임',await page.evaluate(()=>renderProblemRepository().includes('problemBundleCard')));
  const pick=b=>page.setInputFiles('#bundleTest input[type=file]',{name:'b.json',mimeType:'application/json',buffer:Buffer.from(typeof b==='string'?b:JSON.stringify(b))}).then(()=>page.waitForTimeout(150));
  await page.evaluate(()=>render());
  const wrong=async(name,b)=>{await pick(b);check(name,await page.evaluate(()=>!problemBundle.data&&!!problemBundle.message));};
  await wrong('다른 파일은 거부','{}');await wrong('깨진 파일은 거부','{');
  await wrong('정답 없는 문항은 거부',{...sample,problems:[row(1,'mc','',true)]});await wrong('중복 ID는 거부',{...sample,problems:[row(1,'mc','1',true),row(1,'mc','1',true)]});
  await wrong('이미지 아닌 주소는 거부',{...sample,problems:[{...row(1,'mc','1',true),image:'javascript:1'}]});
  const files=l=>page.setInputFiles('#bundleTest input[type=file]',l.map((b,i)=>({name:`b${i}.json`,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(b))}))).then(()=>page.waitForTimeout(150));
  await files([sample,{...sample,book:{...sample.book,id:'OTHER'},problems:[row(9,'mc','1',true)]}]);check('다른 교재가 섞이면 거부',await page.evaluate(()=>!problemBundle.data&&/다른 교재/.test(problemBundle.message)));
  await files([sample,sample]);check('같은 파일 두 번이면 거부',await page.evaluate(()=>!problemBundle.data));
  await files([{...sample,problems:sample.problems.slice(0,3)},{...sample,problems:sample.problems.slice(3)}]);
  check('여러 파일을 합치고 처음부터 전체가 선택됨',await page.evaluate(()=>problemBundleRows().length===4&&document.querySelector('#problemBundleCard select').value===''));
  await pick(sample);await page.evaluate(()=>{problemBundle.group=problemBundleGroups(problemBundle.data)[0];render();});const store=()=>page.evaluate(()=>window.__store);const go=()=>page.evaluate(()=>startProblemBundleImport());
  failName='TEST-01-1-03-s';await go();let s=await store();
  check('첫 회차만 선택되어 등록, 이미지 실패 1건은 저장 안 함',Object.keys(s.problems||{}).length===2&&Object.keys(s.problemKeys||{}).length===2,Object.keys(s.problems||{}));
  check('실패한 문항의 올린 이미지는 정리',deletes===1,deletes);
  failName='';await page.evaluate(()=>{window.__store.problems['TEST-01-1-01'].problemText='원장이 고친 글';});await go();s=await store();
  check('다시 누르면 남은 문항만 이어서 등록',Object.keys(s.problems).length===3);
  check('이미 있는 문항의 수정은 덮어쓰지 않음',s.problems['TEST-01-1-01'].problemText==='원장이 고친 글');
  check('공개 문제에 정답·풀이 없음',!/"(answer|acceptedAnswers|explanation|explanationPhotos)"/.test(JSON.stringify(s.problems)));
  const flow=(ids,answers)=>page.evaluate(async({ids,answers})=>{
    db.classes=[{id:'c',name:'시험반',studentIds:['s1']}];db.students=[{id:'s1',name:'가상',status:'active'}];
    const all=(await fsdb.collection('problems').get()).docs.map(d=>({id:d.id,...d.data()}));problemStore.items=ids.map(id=>all.find(p=>p.id===id));problemStore.selected=new Set(ids);
    window.prompt=(m,d)=>d;await assignSelectedProblems();const aid=Object.keys(db.assignments).pop();
    const leak=/"(answer|acceptedAnswers|explanationPhotos)"/.test(JSON.stringify(window.__store.assignments[aid]));
    const h=document.createElement('div');document.body.append(h);h.innerHTML=renderOneStudentAnswerSheet(db.assignments[aid],'s1');
    ids.forEach((_,i)=>{document.getElementById(`ans_${aid}_${i}`).value=answers[i];});
    const typed=ids.map((_,i)=>document.getElementById(`ans_${aid}_${i}`).value);
    await submitAnswerSheet(aid,'s1');await directorGradeAnswerSubmission(aid,'s1');h.remove();
    return {leak,typed,states:window.__store.answerSubmissions[aid+'_s1'].autoResults.map(r=>r.state)};
  },{ids,answers});
  let f=await flow(['TEST-01-1-01','TEST-01-1-02','TEST-01-1-03'],['3','-5','1≤x≤7']);
  check('학생에게 가는 배정 자료에 정답 없음',!f.leak);
  check('맞은 답 ○ ○, 확인 필요 답은 확인중',f.states.join()==='correct,correct,pending',f);
  f=await flow(['TEST-01-1-01','TEST-01-1-02'],['1','5']);check('틀린 답은 ×',f.states.join()==='wrong,wrong',f);
  await page.evaluate(()=>{session={mode:'student'};});const before=uploads;await go();check('학생 화면에서는 등록 불가',uploads===before);await page.evaluate(()=>{session={mode:'director'};});
  if(real){
    await pick(real);await page.evaluate(()=>{problemBundle.group='';render();});const t=Date.now();await go();s=await store();
    const R=real.problems;check(`실제 묶음 ${R.length}문항 모두 등록`,R.every(p=>s.problems[p.id]&&s.problemKeys[p.id].answer===p.answer));check('동시에 4문항까지만 올림',peak===4,peak);console.log('  등록 시간(가짜 서버)',Date.now()-t,'ms');
    const auto=R.filter(p=>p.autoGrade);f=await flow(auto.map(p=>p.id),auto.map(p=>p.answer));check(`자동채점 대상 ${auto.length}문항 정답 입력 → 모두 ○`,f.states.every(x=>x==='correct'),f.states.filter(x=>x!=='correct').length);
    const wrongA=auto.map(p=>p.type==='mc'?String(p.answer%5+1):String(+p.answer+1));f=await flow(auto.map(p=>p.id),wrongA);check('같은 문항 오답 입력 → 모두 ×',f.states.every(x=>x==='wrong'));
    const m=R.filter(p=>!p.autoGrade);f=await flow(m.map(p=>p.id),m.map(p=>p.answer));check(`확인 필요 ${m.length}문항 → 모두 확인중`,f.states.every(x=>x==='pending'));
    await pick(real);await page.locator('#problemBundleCard').screenshot({path:process.env.SHOT||'/tmp/bundle.png'});
  }
  // 우편함: 버튼·확인창 없이 저장되고, 실패하면 남겨 두었다가 이어진다.
  const box=(n,no)=>({...sample,book:{...sample.book,id:'BOX',title:n},problems:no.map(i=>({...row(i,'mc','4',true),id:'BOX-01-'+i}))});
  const poll=()=>page.evaluate(()=>checkProblemInbox(true));const text=()=>page.evaluate(()=>document.getElementById('problemInboxChip')?.textContent||'');
  inbox.new={a1:box('우편교재',[1,2,3,4,5]),a2:box('우편교재',[6])};const asked=dialogs.length;
  await page.evaluate(()=>{session={mode:'student'};fauth.currentUser={uid:'stu',getIdToken:async()=>'t'};});await poll();check('학생 기기는 우편함을 건드리지 않음',Object.keys(inbox.new).length===2);
  await page.evaluate(()=>{session={mode:'director'};fauth.currentUser={uid:DIRECTOR_UID,getIdToken:async()=>'t'};});
  failName='BOX-01-3';await poll();s=await store();check('일부 실패하면 묶음을 지우지 않고 남김',!s.problems['BOX-01-3']&&!!inbox.new.a1&&/나머지/.test(await text()),await text());
  failName='';await poll();s=await store();check('다음 확인 때 남은 문항까지 스스로 저장',[1,2,3,4,5,6].every(i=>s.problems['BOX-01-'+i]&&s.problemKeys['BOX-01-'+i].answer==='4')&&!Object.keys(inbox.new).length,await text());
  check('누르거나 확인할 것이 없음',dialogs.length===asked);check('끝나면 알려 줌',/저장 완료/.test(await text()),await text());check('처리 결과를 서버에 남김',inbox.done.length===2&&inbox.done[0].saved===1&&inbox.done[0].exists===4,inbox.done);
  await page.evaluate(()=>{render();});await page.click('text=연결 열쇠 만들기');await page.waitForTimeout(150);check('연결 열쇠를 만들어 보여 줌',await page.evaluate(()=>document.getElementById('problemInboxKey')?.textContent==='mnmi_test'));
  if(process.env.SHOT2)await page.locator('#problemBundleCard').screenshot({path:process.env.SHOT2});
  check('화면 오류 없음',!errs.length,errs);await browser.close();process.exit(bad?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
