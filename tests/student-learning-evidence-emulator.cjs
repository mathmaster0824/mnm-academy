const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
const projectId='demo-mnm-student-evidence';
const [host,portText]=(process.env.FIRESTORE_EMULATOR_HOST||'127.0.0.1:18213').split(':');
const port=Number(portText), origin=`http://${host}:${port}`;
const root=path.resolve(__dirname,'..'), firebaseDir=path.dirname(require.resolve('firebase/package.json'));
const director='evidence-test-director', owner=director, studentId='evidence-student';
const catalog={dataset:'mnm-taxonomy-approved-transfer',schemaVersion:1,productionApproved:false,sourceRevision:'evidence-test-only',
  courses:[{id:'M2',name:'합성 중2'}],mergedIds:{previous:'type-1'},records:[
    {id:'type-1',courseId:'M2',kind:'type',name:'검증 승인 유형',status:'approved',stage:'유형'},
    {id:'type-2',courseId:'M2',kind:'type',name:'풀이 전 승인 유형',status:'approved',stage:'개념'},
    {id:'skill-1',courseId:'M2',kind:'skill',name:'검증 승인 풀이 기술',status:'approved'},
  ]};
const assignment={source:'problem-repository',classId:'example-class',studentIds:[studentId],problems:[{problemId:'problem-1',no:7},{problemId:'problem-2',no:8}]};
const submission={assignmentId:'assignment-1',studentId,gradingSchema:'private-v1',originalAnswers:['학생 입력 A','학생 입력 B'],
  autoResults:[{state:'wrong'},{state:'wrong'}],gradedAt:'2026-12-12T08:05:00Z',submittedAt:'2026-12-12T08:04:00Z',
  paperCorrection:{eventId:'correction-1',marks:[{state:'correct'},{state:'wrong'}]}};
const oldProgress={studentId,tracks:[{id:'book-kept',done:false}]};
const report={month:'2026-12',studentId,status:'edited',generated:{version:1,text:'보관한 자동 초안'},edited:{text:'원장의 기존 수정본'}};

(async()=>{
  const rawRules=await readFile(path.join(root,'firestore.rules'),'utf8');
  const productionOwner=rawRules.match(/request\.auth\.uid == '([^']+)'/)[1];
  const env=await initializeTestEnvironment({projectId,firestore:{host,port,rules:rawRules.replaceAll(productionOwner,director)}});
  let browser;
  try {
    await env.clearFirestore();
    const admin=env.authenticatedContext(director).firestore();
    const student=env.authenticatedContext('pupil').firestore();
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await Promise.all([
        db.doc('studentCodes/EVIDENCE').set({studentId,status:'active'}),
        db.doc('studentSessions/pupil').set({studentId,code:'EVIDENCE',pin:'1254'}),
        db.doc('studentPins/EVIDENCE').set({pin:'1254'}),
      ]);
    });
    const subRef=admin.doc('answerSubmissions/submission-1');
    await Promise.all([
      admin.doc('students/'+studentId).set({name:'검증 학생',grade:'중2',status:'active'}),
      admin.doc('assignments/assignment-1').set(assignment),subRef.set(submission),
      subRef.collection('gradingEvents').doc('correction-1').set({kind:'correction',gradedAt:'2026-12-12T08:30:00Z',changes:[{index:0,outcome:'correct'}]}),
      admin.doc('answerSubmissions/another').set({...submission,studentId:'other-student'}),
      admin.doc('problems/problem-1').set({primaryTypeId:'previous',skillIds:['skill-1','draft-skill']}),
      admin.doc('problems/problem-2').set({primaryTypeId:'type-1',skillIds:['skill-1','draft-skill']}),
      admin.doc('problemKeys/problem-1').set({answer:'비공개 정답'}),
      admin.doc('practiceProgress/'+studentId).set(oldProgress),
      admin.doc('monthlyReports/monthly-kept').set(report),
    ]);
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM,args:['--no-sandbox','--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:900,height:760}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url()), file=path.basename(url.pathname);
      if (url.origin===origin && file==='index.html') {
        const html=await readFile(path.join(root,file),'utf8');
        const local=html.replace('firebase.initializeApp(firebaseConfig);','firebase.initializeApp({projectId:'+JSON.stringify(projectId)+'});')
          .replace('const fsdb = firebase.firestore();','const fsdb = firebase.firestore(); fsdb.useEmulator('+JSON.stringify(host)+','+port+
            ',{mockUserToken:{sub:'+JSON.stringify(owner)+'}});');
        assert.notEqual(local,html);
        return route.fulfill({contentType:'text/html',body:local});
      }
      if (url.origin===origin && /^\/(?:preview\/)?[\w.-]+\.js$/.test(url.pathname)) {
        try {
          return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(root,url.pathname.slice(1)))});
        } catch(error) {
          if (error.code!=='ENOENT') throw error;
        }
      }
      if (url.hostname==='www.gstatic.com' && file.startsWith('firebase-')) {
        const body=file==='firebase-auth-compat.js'
          ? 'firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'+JSON.stringify(owner)+'}});'
          : await readFile(path.join(firebaseDir,file));
        return route.fulfill({contentType:'application/javascript',body});
      }
      if (url.origin===origin) return route.continue();
      return route.abort();
    });
    await page.goto(origin+'/index.html');
    await page.evaluate(async ({studentId,catalog})=>{
      session={mode:'director'};
      document.getElementById('appShell').style.display='block';
      document.getElementById('loginScreen').style.display='none';
      const profile=await fsdb.doc('students/'+studentId).get();
      db.students=[{id:profile.id,...profile.data()}];
      currentView='students';
      currentSubState={studentDetail:studentId};
      await openTypeLearningStore(fsdb,firebase).importCatalog(catalog);
      render();
    },{studentId,catalog});
    const open=page.getByRole('button',{name:'문항별 학습 이력',exact:true});
    await open.click();
    const dialog=page.getByRole('dialog');
    await dialog.getByText('승인 분류 3개 · 이력 3건',{exact:true}).waitFor();
    await dialog.getByText('판단 보류',{exact:true}).waitFor();
    await dialog.getByText('미해결 1 · 재시험 0 · 유사 0',{exact:true}).waitFor();
    await dialog.getByLabel('과정',{exact:true}).selectOption('M2');
    await dialog.locator('b').filter({hasText:'풀이 전 승인 유형'}).waitFor();
    await dialog.getByText('미학습',{exact:true}).waitFor();
    await dialog.getByText('종이 풀이 수정',{exact:true}).waitFor();
    await dialog.getByText('점검 후보 SKILL 검증 승인 풀이 기술',{exact:true}).waitFor();
    assert.doesNotMatch(await dialog.innerText(),/비공개 정답|학생 입력 A|draft-skill/);
    await dialog.getByLabel('유형',{exact:true}).selectOption('type-1');
    assert.equal(await dialog.getByText('최초 풀이',{exact:true}).count(),2);
    console.log('PASS 실제 학생별 관리 UI에서 승인 별칭·TYPE·SKILL, 최초 풀이와 종이 수정, 미해결 건수 확인');
    await assertFails(student.doc('typeLearningPreview/catalog').get());
    await assertFails(student.doc('answerSubmissions/submission-1/gradingEvents/correction-1').get());
    assert.deepEqual((await subRef.get()).data(),submission);
    assert.deepEqual((await admin.doc('practiceProgress/'+studentId).get()).data(),oldProgress);
    console.log('PASS 다른 학생 기록과 미승인 분류를 집계에서 제외, 분류·검사 접근 차단 및 원본 데이터 보존');
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    await page.evaluate(async ({studentId,report})=>{
      currentView='monthlyReport';
      currentSubState={};
      await mrLoadDocs(report.month);
      mrState().month=report.month;
      mrOpen(studentId);
    },{studentId,report});
    await page.getByRole('button',{name:'월말 유형 기록 조회',exact:true}).click();
    await dialog.getByRole('columnheader',{name:'최초 풀이',exact:true}).waitFor();
    assert.ok((await dialog.getByRole('cell').allTextContents()).includes('O 0 · X 2'));
    assert.equal(await page.locator('#mrText').inputValue(),'원장의 기존 수정본');
    assert.deepEqual((await admin.doc('monthlyReports/monthly-kept').get()).data(),report);
    assert.deepEqual(errors,[]);
    console.log('PASS 월말 화면의 풀이 구분 조회가 기존 수정본과 저장된 초안을 보존');
  } finally {
    await browser?.close();
    await env.cleanup();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
