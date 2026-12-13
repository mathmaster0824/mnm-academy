// Chromium exercises the real class screen against isolated Firestore Rules.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment, assertFails} = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-lesson-planner';
const host = '127.0.0.1';
const port = Number(process.env.MNM_FIRESTORE_PORT || 18209);
const origin = 'http://'+host+':'+port;
const root = path.resolve(__dirname,'..');
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const owner = 'lesson-plan-test-director', studentUid = 'lesson-plan-test-student';
const classId = 'plan_class', studentId = 'plan_student', otherId = 'other_student';
const courseId = 'existing_course', today = '2026-12-14';
const key = classId+'_'+today, prior = classId+'_2026-12-02';
const history = {attendance:'출석',stepId:'step-1',extraSteps:['step-2'],stepType:'개념',note:'과거 실제 기록'};
const weekdays = ['2026-12-14','2026-12-16','2026-12-18'];
const name = '검증 학생';
const steps = Array.from({length:6},(_,index)=>({id:'step-'+(index+1),name:'Unit 1 > STEP '+(index+1)+' 검증'}));

async function openClass(page) {
  await page.evaluate(async ({classId,today,key})=>{
    window.todayISO=()=>today;
    window.academicTodayISO=()=>today;
    session={mode:'director'};
    document.getElementById('appShell').style.display='block';
    document.getElementById('loginScreen').style.display='none';
    const cols=['classes','students','courses'];
    for (const col of cols) {
      const snap=await fsdb.collection(col).get();
      db[col]=snap.docs.map(doc=>({id:doc.id,...doc.data()}));
    }
    db.classRecords[key]=(await fsdb.doc('classRecords/'+key).get()).data();
    currentView='classes';
    currentSubState={classId,classDate:today,_classDateLoaded:{[key]:true}};
    yjPool.state='ready';
    render();
  },{classId,today,key});
}

(async()=>{
  const rawRules = await readFile(path.join(root,'firestore.rules'),'utf8');
  const productionOwner = rawRules.match(/request\.auth\.uid == '([^']+)'/)[1];
  const rules = rawRules.replaceAll(productionOwner,owner);
  const env = await initializeTestEnvironment({projectId,firestore:{host,port,rules}});
  let browser;
  try {
    await env.clearFirestore();
    const directorDb=env.authenticatedContext(owner).firestore();
    const pupilDb=env.authenticatedContext(studentUid).firestore();
    await directorDb.doc('courses/'+courseId).set({name:'기존 검증 과정',steps});
    await directorDb.doc('classes/'+classId).set({name:'검증반',dayGroup:'mon-wed',studentIds:[studentId,otherId],
      videoLessonSchedule:{breaks:[],extras:[{date:weekdays[2],time:'15:00'}]}});
    await directorDb.doc('students/'+studentId).set({name,grade:'중2',status:'active',classId});
    await directorDb.doc('students/'+otherId).set({name:'다른 학생',grade:'중2',status:'active',classId});
    const original={attendance:'출석',lessonDetail:'수업 메모 유지',dailyTestScore:'7'};
    await directorDb.doc('classRecords/'+key).set({[studentId]:original,[otherId]:{...original,stepId:'step-6'}});
    await directorDb.doc('classRecords/'+prior).set({[studentId]:history});
    await directorDb.doc('classRecords/other_class_2026-12-02').set({[studentId]:{...history,stepId:'step-5'}});
    const practice={studentId,tracks:[{id:'existing-book-id',done:false,completedUnits:['기존 단원']}]};
    await directorDb.doc('practiceProgress/'+studentId).set(practice);
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await Promise.all([
        db.doc('studentSessions/'+studentUid).set({studentId,code:'PLAN',pin:'1254'}),
        db.doc('studentCodes/PLAN').set({studentId,status:'active'}),
        db.doc('studentPins/PLAN').set({pin:'1254'}),
      ]);
    });
    const plansDoc = directorDb.doc('meta/lessonPlans_'+classId);
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--no-proxy-server']});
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
    await openClass(page);
    const card=page.locator('.class-student-card').filter({has:page.getByText(name,{exact:true})});
    const dialog=page.locator('#lessonPlanningDialog');
    const row=date=>dialog.locator('[data-plan-date="'+date+'"]');
    const open=()=>card.getByRole('button',{name:'계획 보기·수정',exact:true}).click();
    const close=()=>dialog.getByRole('button',{name:'닫기',exact:true}).click();
    const edit=date=>row(date).getByRole('button',{name:'수정',exact:true}).click();
    const manual=()=>dialog.getByRole('button',{name:'수동 계획 고정',exact:true}).click();
    const choose=step=>dialog.getByRole('checkbox',{name:step.name,exact:true});

    await open();
    await dialog.getByLabel('과정',{exact:true}).selectOption(courseId);
    await dialog.getByLabel('시작일',{exact:true}).fill('2026-12-01');
    await dialog.getByLabel('시작 STEP',{exact:true}).selectOption(steps[0].id);
    await dialog.getByLabel('회차당 STEP 수',{exact:true}).fill('1');
    await dialog.getByRole('button',{name:'예정 진도 자동 생성',exact:true}).click();
    await row(today).getByText(steps[2].name,{exact:true}).waitFor();
    await row(weekdays[1]).getByText(steps[3].name,{exact:true}).waitFor();
    assert.equal((await plansDoc.get()).data().students[studentId].tracks.currentConcept.startStepId,steps[0].id);
    assert.deepEqual((await directorDb.doc('classRecords/'+key).get()).data()[studentId],original);
    console.log('PASS 기존 실제 진도와 STEP ID로 브라우저에서 예정 진도 생성, 원본과 별도 저장');

    await edit(today);
    await choose(steps[3]).check();
    await manual();
    await row(today).getByText(steps[2].name+' · '+steps[3].name,{exact:true}).waitFor();
    await row(weekdays[1]).getByText(steps[4].name,{exact:true}).waitFor();
    await edit(weekdays[1]);
    await manual();
    await row(weekdays[1]).getByText('수동 고정',{exact:true}).waitFor();
    await edit(today);
    await dialog.getByRole('button',{name:'자동 계산으로 돌리기',exact:true}).click();
    await row(today).getByText('자동',{exact:true}).waitFor();
    await row(weekdays[1]).getByText(steps[4].name,{exact:true}).waitFor();
    await row(weekdays[1]).getByText('앞선 STEP이 아직 남아 있음',{exact:true}).waitFor();
    await row(weekdays[2]).getByText(steps[3].name,{exact:true}).waitFor();
    console.log('PASS 원장 수동 확대·원복 시 이후 진도 순서 갱신, 미래 고정 충돌과 보강일 표시');

    await close();
    const future=(await plansDoc.get()).data();
    await card.locator('select[onchange*="onStepCourseChange("]').selectOption(courseId);
    await card.locator('select[onchange*=",\'stepId\',"]').selectOption(steps[4].id);
    await card.locator('[data-lesson-plan-summary]').getByText(/실제 진도 반영됨/).waitFor();
    await open();
    await row(weekdays[1]).getByText('이미 실제 진도로 기록된 STEP',{exact:true}).waitFor();
    assert.deepEqual((await plansDoc.get()).data(),future);
    assert.deepEqual((await directorDb.doc('classRecords/'+prior).get()).data()[studentId],history);
    assert.deepEqual((await directorDb.doc('practiceProgress/'+studentId).get()).data(),practice);
    assert.equal((await directorDb.doc('classRecords/'+key).get()).data()[studentId].lessonDetail,original.lessonDetail);
    console.log('PASS 기존 수업 화면의 실제 진도 저장이 자동 재계산되며 기존 진도·수동 설정 그대로 보존');

    await page.reload();
    await openClass(page);
    await open();
    await row(weekdays[1]).getByText('수동 고정',{exact:true}).waitFor();
    await row(weekdays[1]).getByText('이미 실제 진도로 기록된 STEP',{exact:true}).waitFor();
    await assertFails(pupilDb.doc('meta/lessonPlans_'+classId).get());
    await assertFails(pupilDb.doc('meta/lessonPlans_'+classId).set({students:{}}));
    assert.deepEqual(Object.keys((await plansDoc.get()).data().students),[studentId]);
    console.log('PASS 재접속 및 학생 조회·변경 권한 차단, 다른 학생의 계획 미생성');

    await dialog.getByLabel('학습 구분',{exact:true}).selectOption('advancePractice');
    await dialog.getByLabel('과정',{exact:true}).selectOption(courseId);
    await dialog.getByLabel('시작일',{exact:true}).fill('2026-12-01');
    await dialog.getByLabel('회차당 STEP 수',{exact:true}).fill('1');
    await dialog.getByRole('button',{name:'예정 진도 자동 생성',exact:true}).click();
    await row(today).getByText(steps[0].name,{exact:true}).waitFor();
    const independent=(await plansDoc.get()).data().students[studentId].tracks;
    assert.deepEqual(independent.currentConcept,future.students[studentId].tracks.currentConcept);
    assert.equal(independent.advancePractice.startStepId,steps[0].id);
    assert.deepEqual(errors,[]);
    console.log('PASS 같은 기존 과정의 선행·유형회독은 현행·개념회독의 실제 진도와 별도로 계산');
  } finally {
    await browser?.close();
    await env.cleanup();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
