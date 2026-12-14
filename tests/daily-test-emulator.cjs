const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const projectId='demo-mnm-daily-test';
const [host,portText]=(process.env.FIRESTORE_EMULATOR_HOST||'127.0.0.1:18213').split(':');
const port=Number(portText), origin=`http://${host}:${port}`;
const root=path.resolve(__dirname,'..'), firebaseDir=path.dirname(require.resolve('firebase/package.json'));
const owner='daily-test-director', studentId='daily-student',classId='daily-class',date='2026-12-13';
const record={[studentId]:{attendance:'출석',stepId:'step-approved',dailyTestScore:7}};
const catalog={dataset:'mnm-taxonomy-approved-transfer',schemaVersion:1,productionApproved:false,sourceRevision:'daily-test-only',
  courses:[{id:'M2',name:'합성 중2'}],mergedIds:{},records:[
    {id:'type-1',courseId:'M2',kind:'type',name:'검증 승인 유형',status:'approved',stage:'유형'},
  ]};
(async()=>{
  const rawRules=await readFile(path.join(root,'firestore.rules'),'utf8');
  const productionOwner=rawRules.match(/request\.auth\.uid == '([^']+)'/)[1];
  const env=await initializeTestEnvironment({projectId,firestore:{host,port,rules:rawRules.replaceAll(productionOwner,owner)}});
  let browser;
  try {
    await env.clearFirestore();
    const admin=env.authenticatedContext(owner).firestore();
    const seed=admin.batch();
    seed.set(admin.doc('students/'+studentId),{name:'검증 학생',grade:'중2',classId,status:'active'});
    seed.set(admin.doc('classes/'+classId),{name:'검증반',dayGroup:'mon-wed',studentIds:[studentId]});
    seed.set(admin.doc('courses/course-1'),{name:'검증 과정',steps:[{id:'step-approved',name:'검증 STEP',typeIds:['type-1']}]});
    seed.set(admin.doc('classRecords/'+classId+'_2026-12-09'),record);
    for(const [id,prompt,verified] of [['choice-A','검수 문항 알파',true],['choice-B','검수 문항 베타',true],['choice-C','미검수 문항',false],[ 'choice-D','검수 문항 알파',true]]){
      seed.set(admin.doc('problems/'+id),{status:'active',primaryTypeId:'type-1',problemText:prompt,type:'short',points:1});
      seed.set(admin.doc('problemKeys/'+id),{answer:'7',...(verified?{verification:'director-confirmed-v1',verifiedAt:date}:{})});
    }
    await seed.commit();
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
    await page.evaluate(async ({studentId,classId,date,catalog})=>{
      window.todayISO=()=>date;
      window.academicTodayISO=()=>date;
      session={mode:'director'};
      document.getElementById('appShell').style.display='block';
      document.getElementById('loginScreen').style.display='none';
      for(const col of ['classes','students','courses']){
        const data=await fsdb.collection(col).get();
        db[col]=data.docs.map(doc=>({id:doc.id,...doc.data()}));
      }
      await openTypeLearningStore(fsdb,firebase).importCatalog(catalog);
      currentView='classes'; currentSubState={classId,classDate:date};
      yjPool.state='ready';
      render();
    },{studentId,classId,date,catalog});
    const btn=page.getByRole('button',{name:'일일 TEST 준비',exact:true});
    const dialog=page.getByRole('dialog');
    await btn.click();
    try { await dialog.getByRole('button',{name:'문항 구성 확인',exact:true}).click({timeout:12000}); }
    catch(error) { console.error(await dialog.allTextContents(),errors); throw error; }
    await dialog.getByText('확보 2문항 · 재배분 0문항 · 부족 8문항',{exact:true}).waitFor();
    assert.doesNotMatch(await dialog.innerText(),/미검수 문항/);
    await dialog.getByRole('button',{name:'확보한 문항으로 초안 저장',exact:true}).click();
    const open=dialog.getByRole('button',{name:'시험지 만들기에서 열기',exact:true});
    await open.waitFor();
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    await btn.click();
    await open.waitFor();
    const saved=await admin.collection('exams').get();
    assert.equal(saved.size,1);
    const properties=saved.docs[0].data();
    assert.equal(properties.dailyTest.missing,8);
    assert.equal(properties.dailyTest.previousLessonDate,'2026-12-09');
    const items=await admin.collection('exam_items').where('examId','==',saved.docs[0].id).get();
    assert.deepEqual(items.docs.map(doc=>doc.data().evidenceGroup),['previous','previous']);
    assert.ok(items.docs.every(doc=>!Object.hasOwn(doc.data().problemSnapshot,'answer')));
    assert.deepEqual((await admin.doc('classRecords/'+classId+'_2026-12-09').get()).data(),record);
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    const paper=page.getByRole('button',{name:'일일 TEST 답안표',exact:true});
    const activeRecord=admin.doc('classRecords/'+classId+'_'+date);
    await activeRecord.set({[studentId]:{attendance:'지각',dailyTestScore:77,note:'원래 기록'}});
    await paper.click();
    const save=dialog.getByRole('button',{name:'채점 저장',exact:true});
    await save.waitFor();
    assert.equal(await save.isDisabled(),true);
    assert.equal(await dialog.getByText('7',{exact:true}).count(),2);
    await dialog.getByRole('button',{name:'전체 정답',exact:true}).click();
    await dialog.getByText('100점',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'2번 O',exact:true}).click();
    await dialog.getByText('50점',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'초기화',exact:true}).click();
    assert.equal(await save.isDisabled(),true);
    assert.equal((await activeRecord.get()).data()[studentId].dailyTestScore,77);
    await dialog.getByRole('button',{name:'전체 정답',exact:true}).click();
    await dialog.getByRole('button',{name:'2번 O',exact:true}).click();
    await save.click();
    await dialog.getByText('채점 및 점수를 저장했습니다.',{exact:true}).waitFor();
    const grade=(await activeRecord.get()).data()[studentId];
    assert.equal(grade.dailyTestScore,50);
    assert.equal(grade.note,'원래 기록');
    assert.equal(grade.attendance,'지각');
    assert.deepEqual(grade.dailyTestPaperGrade.marks,['O','X']);
    assert.equal((await admin.collection('answerSubmissions').get()).size,0);
    await dialog.getByRole('button',{name:'오답 유사문항 찾기',exact:true}).click();
    await dialog.getByText('요청 1문항 · 확보 0문항 · 부족 1문항',{exact:true}).waitFor();
    await admin.doc('problems/similar').set({status:'active',primaryTypeId:'type-1',problemText:'새로 검수한 유사문항',type:'short'});
    await admin.doc('problemKeys/similar').set({answer:'9',verification:'director-confirmed-v1',verifiedAt:date});
    await dialog.getByRole('button',{name:'오답 유사문항 찾기',exact:true}).click();
    await dialog.getByText('요청 1문항 · 확보 1문항 · 부족 0문항',{exact:true}).waitFor();
    const popupPromise=page.waitForEvent('popup');
    await dialog.getByRole('button',{name:'유사문항 인쇄',exact:true}).click();
    const popup=await popupPromise;
    await popup.getByText('새로 검수한 유사문항',{exact:true}).waitFor();
    assert.equal(await popup.getByText('정답 및 해설',{exact:false}).count(),0);
    await popup.close();
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    await paper.click();
    await dialog.getByRole('button',{name:'2번 X',exact:true}).waitFor();
    await dialog.getByRole('button',{name:'전체 정답',exact:true}).click();
    await activeRecord.update({[studentId+'.dailyTestScore']:88});
    await save.click();
    await dialog.getByText('저장된 점수가 바뀌었습니다. 답안표를 다시 열어 주세요.',{exact:true}).waitFor();
    const concurrent=(await activeRecord.get()).data()[studentId];
    assert.equal(concurrent.dailyTestScore,88);
    assert.deepEqual(concurrent.dailyTestPaperGrade.marks,['O','X']);
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    console.log('PASS 일일 TEST 답안표 정답·O/X·초기화·점수 저장과 보존, 유사문항 부족 표시·직접 출력');
    await btn.click();
    await open.click();
    await page.getByRole('button',{name:'학생용 미리보기',exact:true}).waitFor();
    await page.getByText('시험지 문항 (2)',{exact:false}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS 반별 일일 TEST에서 승인 문항만 구성하고 부족 수량을 표시, 저장·재열기 중복 방지, 시험지 만들기 연결 및 실제 진도 보존');
  } finally {
    await browser?.close();
    await env.cleanup();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
