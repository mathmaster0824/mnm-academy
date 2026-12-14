// Runs the production class and answer UI against isolated Firestore rules.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment, assertFails} = require('@firebase/rules-unit-testing');
const {gradeInitialAnswerSubmission} = require('../functions/answerGradingCore');

const projectId = 'demo-mnm-answer-grading';
const [host,portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:18209').split(':');
const port = Number(portText);
const origin = 'http://'+host+':'+port;
const root = path.resolve(__dirname,'..');
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const owner = 'grading-test-director';
const classId = 'grading-class', studentId = 'grading-student', otherId = 'other-student';
const assignmentId = 'private-set', subId = assignmentId+'_'+studentId;
const date = '2026-12-13';
const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/B8AAusB9Yco2YcAAAAASUVORK5CYII=';
const evidence = {studentId,classId,date,status:'확인',hwPhotos:[photo],submittedAt:date+'T01:00:00Z'};
const problems = [
  {problemId:'choice',no:1,type:'mc',points:2},
  {problemId:'power',no:2,type:'short',points:1},
  {problemId:'candidate',no:3,type:'short',points:1},
  {problemId:'proof',no:4,type:'constructed',points:3},
  {problemId:'fraction',no:5,type:'short',points:1},
];
const assigned = {source:'problem-repository',status:'open',classId,title:'서술 과제',problems,studentIds:[studentId]};
const original = {assignmentId,studentId,gradingSchema:'private-v1',originalAnswers:['3','x2','2','','-3/2'],
  wrongReasons:{},submittedAt:date+'T02:00:00Z'};

function seedAuth(ctx,uid,studentId,code){
  const db=ctx.firestore();
  return Promise.all([
    db.doc('studentSessions/'+uid).set({studentId,code,pin:'1254'}),
    db.doc('studentCodes/'+code).set({studentId,status:'active'}),
    db.doc('studentPins/'+code).set({pin:'1254'}),
  ]);
}

(async()=>{
  const rawRules = await readFile(path.join(root,'firestore.rules'),'utf8');
  const productionOwner = rawRules.match(/request\.auth\.uid == '([^']+)'/)[1];
  const env = await initializeTestEnvironment({projectId,firestore:{host,port,rules:rawRules.replaceAll(productionOwner,owner)}});
  let browser;
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(ctx=>Promise.all([seedAuth(ctx,'pupil',studentId,'STU'),seedAuth(ctx,'other',otherId,'OTHER')]));
    const directorDb=env.authenticatedContext(owner).firestore();
    const pupilDb=env.authenticatedContext('pupil').firestore();
    const otherDb=env.authenticatedContext('other').firestore();
    const answerRef=directorDb.doc('answerSubmissions/'+subId);
    const pupilRef=pupilDb.doc('answerSubmissions/'+subId);
    const initialProgress={studentId,tracks:[{id:'keep-book',completedUnits:['유지할 단원']}]};
    await Promise.all([
      directorDb.doc('assignments/'+assignmentId).set(assigned),
      directorDb.doc('assignments/legacy').set({...assigned,source:'manual-test',problems:[{answer:'hidden',type:'short'}]}),
      directorDb.doc('assignments/other').set({...assigned,studentIds:[otherId]}),
      directorDb.doc('assignments/manual').set({...assigned,source:'manual-private-v1',problems:[{type:'short'}]}),
      directorDb.doc('assignments/manual/privateKeys/1').set({answer:'private'}),
      directorDb.doc('students/'+studentId).set({name:'검증학생',classId,grade:'중2',status:'active'}),
      directorDb.doc('classes/'+classId).set({name:'검증반',dayGroup:'mon-wed',studentIds:[studentId]}),
      directorDb.doc('submissions/'+studentId+'_'+date).set(evidence),
      directorDb.doc('practiceProgress/'+studentId).set(initialProgress),
      ...[['choice','③',true],['power','x²',true],['candidate','2',false],['fraction','−3/2',true]].map(([id,answer,verified])=>
        directorDb.doc('problemKeys/'+id).set({answer,...(verified?{verification:'director-confirmed-v1'}:{})})),
    ]);
    const publicAssignments=await pupilDb.collection('assignments').where('studentIds','array-contains',studentId)
      .where('source','in',['problem-repository','manual-private-v1']).limit(20).get();
    assert.deepEqual(publicAssignments.docs.map(doc=>doc.id).sort(),['manual',assignmentId]);
    await assertFails(pupilDb.doc('assignments/legacy').get());
    await assertFails(pupilDb.doc('assignments/other').get());
    await assertFails(pupilDb.doc('assignments/manual/privateKeys/1').get());
    await assertFails(pupilDb.doc('problemKeys/choice').get());
    await assertFails(pupilRef.set({...original,autoResults:[{state:'correct'}]}));
    await pupilRef.set(original);
    await assertFails(otherDb.doc('answerSubmissions/'+subId).get());
    await assertFails(pupilRef.update({originalAnswers:['different']}));
    await assertFails(pupilRef.update({paperCorrection:{marks:[{state:'correct'}]}}));
    await pupilRef.update({wrongReasons:{1:'계산실수'}});
    console.log('PASS 최초 제출·자기 배정만 허용, 원본 답안 변조·같은 과제 정답키·다른 학생 조회 차단');

    const executions=await Promise.all([gradeInitialAnswerSubmission(directorDb,answerRef),gradeInitialAnswerSubmission(directorDb,answerRef)]);
    assert.deepEqual(executions.sort(),[false,true]);
    assert.deepEqual((await pupilRef.get()).data().autoResults, ['correct','wrong','pending','pending','correct'].map(state=>({state})));
    assert.equal((await answerRef.collection('gradingEvents').get()).size,1);
    await assertFails(pupilRef.collection('gradingEvents').doc('initial').get());
    console.log('PASS 최초 자동 채점 중복 차단, 미검증·서술형 대기, 학생 응답에는 문항별 상태만 저장');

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
      if (url.origin===origin && /^\/[\w.-]+\.js$/.test(url.pathname)) {
        try {
          return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(root,file))});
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
    await page.evaluate(async ({classId,studentId,date})=>{
      window.todayISO=()=>date;
      window.academicTodayISO=()=>date;
      session={mode:'director'};
      document.getElementById('appShell').style.display='block';
      document.getElementById('loginScreen').style.display='none';
      for(const col of ['classes','students']){
        const snap=await fsdb.collection(col).get();
        db[col]=snap.docs.map(doc=>({id:doc.id,...doc.data()}));
      }
      db.submissions[studentId+'_'+date]=(await fsdb.doc('submissions/'+studentId+'_'+date).get()).data();
      currentView='classes';
      currentSubState={classId,classDate:date};
      yjPool.state='ready';
      render();
    },{classId,studentId,date});
    const begin=page.getByRole('button',{name:'오답 재채점·서술과정 검사',exact:true});
    await begin.click();
    const dialog=page.getByRole('dialog');
    await dialog.getByText('확인 중인 문항의 최초 채점을 마친 뒤 검사할 수 있어요.').waitFor();
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    await page.locator('[id="reviewPts_'+subId+'_2"]').fill('0');
    await page.locator('[id="reviewPts_'+subId+'_3"]').fill('3');
    const finalize=page.getByRole('button',{name:'최초 채점 확인',exact:true});
    await finalize.click();
    await finalize.waitFor({state:'hidden'});
    await begin.click();
    const round=dialog.getByRole('button',{name:'새 검사 시작',exact:true});
    const retry=dialog.getByRole('button',{name:'이번 재채점 저장',exact:true});
    await round.click();
    await dialog.getByLabel('2번 재채점').selectOption('wrong');
    await retry.click();
    await round.waitFor();
    assert.equal((await answerRef.collection('gradingEvents').where('kind','==','correction').get()).size,1);
    await round.click();
    await dialog.getByLabel('2번 재채점').selectOption('correct');
    await retry.click();
    await round.click();
    assert.equal(await dialog.getByLabel('2번 재채점').count(),0);
    assert.equal(await dialog.getByLabel('3번 재채점').count(),1);
    const grades=(await pupilRef.get()).data();
    assert.equal(grades.autoResults[1].state,'wrong');
    assert.equal(grades.review.finalResults[1].state,'wrong');
    assert.equal(grades.paperCorrection.marks[1].state,'correct');
    assert.deepEqual(grades.originalAnswers,original.originalAnswers);
    console.log('PASS 원장 화면에서 최초 채점과 종이 자필 재채점 이력을 분리, O 완료 문항은 검사 대상에서 제외');

    await dialog.getByLabel('검수 표본 수').fill('3');
    await dialog.getByRole('button',{name:'검수 문항 무작위 선정',exact:true}).click();
    const sample=answerRef.collection('gradingEvents').doc('work-sample');
    await dialog.getByRole('button',{name:'기존 숙제 사진 확인',exact:true}).click();
    await dialog.getByRole('link',{name:'사진 1 열기',exact:true}).waitFor();
    assert.deepEqual((await sample.get()).data().indices,[0,3,4]);
    await assertFails(pupilRef.collection('gradingEvents').doc('work-sample').get());
    await dialog.getByLabel('서술과정',{exact:true}).first().selectOption('중');
    await dialog.getByLabel('사유',{exact:true}).first().selectOption('논리');
    await dialog.getByRole('button',{name:'서술과정 검사 저장',exact:true}).click();
    await dialog.getByText('서술과정 검사만 저장했습니다.',{exact:true}).waitFor();
    assert.deepEqual((await directorDb.doc('submissions/'+studentId+'_'+date).get()).data(),evidence);
    assert.deepEqual((await directorDb.doc('practiceProgress/'+studentId).get()).data(),initialProgress);
    assert.deepEqual((await pupilRef.get()).data(),grades);
    assert.equal((await answerRef.collection('gradingEvents').where('kind','==','work-review').get()).size,1);
    console.log('PASS 표본은 정답 문항만, 사진 원본·숙제 인증·학습 기록 보존, 판단은 원장 전용으로 기록');

    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    const backup=await page.evaluate(()=>buildFullBackupSnapshot());
    assert.deepEqual(backup._backupMeta.failed,[]);
    assert.equal(backup.gradingEvents['answerSubmissions/'+subId+'/gradingEvents/work-sample'].kind,'work-sample');
    assert.deepEqual(backup.privateKeys['assignments/manual/privateKeys/1'],{answer:'private'});
    assert.deepEqual(errors,[]);
    console.log('PASS 기존 JSON 백업에 원장 전용 채점 이력과 키의 경로 및 원본 포함');
  } finally {
    await browser?.close();
    await env.cleanup();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
