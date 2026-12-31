/* 표준 유형 미분류 문항 표시·유형별 출제 제외, 로그인 전용 그림 표시·인쇄. 가짜 자료·가짜 보관소만 쓴다. 실행: node tests/exam-unclassified.test.js */
const {chromium}=require('playwright'),path=require('path'),fs=require('fs');
const src=fs.readFileSync(path.join(__dirname,'problem-repo.test.js'),'utf8'),STUB=src.slice(src.indexOf('const STUB = `')+14,src.indexOf('})();`;')+5);
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
let bad=0;const check=(n,ok,d)=>{if(!ok)bad++;console.log(`UNTYPED ${ok?'✔':'✖'} ${n}${ok?'':'  ← '+JSON.stringify(d)}`);};
(async()=>{
  const b=await chromium.launch({args:['--no-sandbox']}),ctx=await b.newContext({viewport:{width:800,height:1100}}),page=await ctx.newPage(),errs=[];let open=0,blocked=0,down=false;page.on('pageerror',e=>errs.push(e.message));
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*'};
  await ctx.route(/^https?:/,r=>{const q=r.request(),u=q.url();if(/firebasejs/.test(u))return r.fulfill({contentType:'application/javascript',body:STUB});if(!/mnm-photo-api/.test(u))return r.abort();if(q.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(down||!/Bearer /.test(q.headers().authorization||'')){blocked++;return r.fulfill({status:401,headers,body:'{}'});}open++;return r.fulfill({headers,contentType:'image/png',body:PNG});});
  await page.goto('file://'+path.join(__dirname,'../index.html'));await page.waitForTimeout(400);
  const out=await page.evaluate(()=>{
    const img=n=>PHOTO_API_BASE+'/photo?key='+encodeURIComponent('mnm/problem-bank/problem-crop/'+n+'.png'),P={type:'mc',status:'active',grade:'고1',majorUnit:'다항식',middleUnit:'다항식의 연산',points:1};
    window.P={typed:{...P,id:'typed',primaryTypeId:'T1',primaryTypeName:'곱셈공식',classificationPending:false,imageUrl:img(1)},
      pending:{...P,id:'pending',primaryTypeId:'',classificationPending:true,sourceTypeLabel:'유형 01',imageUrl:img(2)},
      odd:{...P,id:'odd',primaryTypeName:'곱셈공식',classificationPending:true,imageUrl:img(3)},
      legacy:{...P,id:'legacy',subtype:'곱셈공식',imageUrl:''}};
    session={mode:'director'};fauth.currentUser={uid:DIRECTOR_UID,getIdToken:async()=>'t'};
    const f=examMakerStore.filter,by=()=>Object.values(window.P).filter(examMakerMatchesFilter).map(p=>p.id).join();
    const unit=(f.middleUnit='다항식의 연산',by());f.subtype='곱셈공식';const type=by();f.subtype='';f.middleUnit='';
    problemStore.items=Object.values(window.P);problemStore.loaded=true;
    document.body.innerHTML='<div id="t">'+renderProblemRepository()+'</div>';
    return {unit,type,badges:document.getElementById('t').innerHTML.split('표준 유형 미분류').length-1};
  });
  check('단원으로 고르면 미분류 문항도 쓸 수 있음',out.unit==='typed,pending,odd,legacy',out);
  check('유형으로 고르면 미분류 문항은 빠지고 기존 문항은 그대로',out.type==='typed,legacy',out);
  check('문제저장소에 미분류 표시(확정·예전 문항에는 없음)',out.badges===2,out);
  await page.waitForFunction(()=>[...document.querySelectorAll('#t img')].every(i=>{i.scrollIntoView();return i.src.startsWith('blob:')&&i.complete&&i.naturalWidth>0;}),null,{timeout:8000}).catch(()=>{});
  const shown=await page.evaluate(()=>[...document.querySelectorAll('#t img')].map(i=>[i.src.slice(0,5),i.naturalWidth]));
  check('막힌 그림을 원장 로그인으로 받아 보여 줌',shown.length===3&&shown.every(x=>x[0]==='blob:'&&x[1]>0)&&blocked>=3,{shown,blocked});
  const n=open;await page.evaluate(()=>{document.getElementById('t').innerHTML=renderProblemRepository();});await page.waitForTimeout(300);check('다시 그려도 새로 받지 않음',open===n,[n,open]);
  const print=async()=>{const [win]=await Promise.all([ctx.waitForEvent('page'),page.evaluate(()=>{examMakerStore.items=[window.P.typed,window.P.pending].map(p=>({problemId:p.id,points:1,problemSnapshot:examProblemSnapshot(p)}));printExamPaper(false);})]);
    await win.waitForSelector('.problem-image',{state:'attached',timeout:8000});await win.waitForTimeout(200);const r=await win.evaluate(()=>[...document.querySelectorAll('.problem-image')].map(i=>i.naturalWidth));await win.close();return r;};
  check('시험지 인쇄 화면에도 그림이 나옴',(await print()).join()==='1,1');
  await page.evaluate(()=>MnmPrivatePhotos.clear());down=true;const says=[];page.on('dialog',d=>{says.push(d.message());d.accept();});await print();check('인쇄할 그림을 못 받으면 알려 줌',says.length===1&&/2개를 불러오지 못했/.test(says[0]),says);down=false;
  const student=await page.evaluate(async()=>{session={mode:'student'};const u=window.P.typed.imageUrl;return (await MnmPrivatePhotos.load(u))===u;});check('학생 화면에서는 로그인 표를 붙여 받지 않음',student);
  const g=await page.evaluate(async()=>{session={mode:'director'};window.__store.problemKeys={x:{answer:'5/6',acceptedAnswers:['5/6'],autoGradeAllowed:true,answerSpec:{kind:'number',value:'5/6',unit:''}},y:{answer:'2,5',acceptedAnswers:['2,5'],autoGradeAllowed:true,answerSpec:{kind:'choice',unordered:true,value:[2,5]}},z:{answer:'7',acceptedAnswers:['7'],autoGradeAllowed:false,answerSpec:{kind:'number',value:'7'}},old:{answer:'7',acceptedAnswers:['7']}};
    const go=async(id,a)=>{const r=localGradeProblem(await problemWithGradingKey({problemId:id,type:'short',points:2}),a);return r.state+r.earnedPoints;};
    return [await go('x','5/6'),await go('x','10/12'),await go('x','1/6'),await go('y','⑤②'),await go('y','2'),await go('z','7'),await go('old','7'),await go('old','8')];});
  check('채점 기준 연결: 분수·복수 정답·미확인·기존 문항',g.join()==='correct2,pendingnull,wrong0,correct2,wrong0,pendingnull,correct2,wrong0',g);
  check('화면 오류 없음',errs.length===0,errs);await b.close();console.log(bad?'실패 '+bad:'모두 통과');process.exit(bad?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
