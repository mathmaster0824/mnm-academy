const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-textbook-page-progress';
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:19481').split(':');
const port = Number(portText);
const origin = `http://${host}:${port}`;
const root = path.resolve(__dirname, '..');
const sdkFiles = path.dirname(require.resolve('firebase/package.json'));
const owner = 'qa-textbook-director';
const studentId = 'qa-student';
const date = '2026-12-14';
const originalTrack = { id: 'track-1', book: '등록된 익힘책', courseId: 'course-1', completedUnits: ['기존 단원'], done: false };
const originalClass = { [studentId]: { attendance: '출석', stepId: 'kept-step', note: '기존 기록' } };
const fixed = { '2026-12-16': [{id:'step-fixed',name:'수동 고정 STEP'}] };

async function seed(admin) {
  const norm = { title: '같은 제목 교재', courseId: 'course-1', grade: '중1', semester: '1학기' };
  const docs = {
    ['students/' + studentId]: { name: '검증 학생', classId: 'class-1', status: 'active', grade: '중1' },
    'studentSessions/qa-learner': {studentId,code:'qa-code',pin:'1234'},
    'studentCodes/qa-code': {studentId,status:'active'},
    'studentPins/qa-code': {pin:'1234'},
    ['submissions/'+studentId+'_2026-09-30']: {studentId,date:'2026-09-30',status:'제출완료',hwPhotos:['kept.jpg']},
    'submissions/other_2026-09-30': {studentId:'other',date:'2026-09-30',status:'제출완료'},
    'classes/class-1': { name: '검증반', studentIds: [studentId], dayGroup:'mon-wed' },
    'courses/course-1': { name: '중1-1', steps: [{id:'step-a',name:'첫 STEP'},{id:'step-b',name:'다음 STEP'},{id:'step-fixed',name:'수동 고정 STEP'}] },
    'meta/lessonPlans_class-1': {classId:'class-1',students:{[studentId]:{tracks:{
      currentConcept:{courseId:'course-1',startDate:date,startStepId:'step-a',stepsPerLesson:1,overrides:fixed},
      currentPractice:{courseId:'course-1',startDate:date,startStepId:'step-a',stepsPerLesson:1,overrides:{}},
    }}}},
    ['practiceProgress/' + studentId]: { tracks: [originalTrack] },
    ['classRecords/class-1_' + date]: originalClass,
    'textbooks/edition-a': { ...norm, edition: '2025 판' },
    'textbooks/edition-b': { ...norm, edition: '2026 판' },
    'textbooks/other-course': { ...norm, courseId: 'other', title: '다른 과정 교재' },
    'problemSources/student-b': { textbookId: 'edition-b', assetKind: 'problems', fileName: '2026 학생용.pdf', pageCount:6 },
    'problemSources/teacher-b': { textbookId: 'edition-b', assetKind: 'teacher', fileName: '2026 교사용.pdf' },
    'problemSources/student-a': { textbookId: 'edition-a', assetKind: 'problems', fileName: '2025 학생용.pdf' },
    'problemDrafts/occurrence-2': { sourceId: 'student-b', page: 3, problemNo: '2', canonicalProblemId: 'p2', status: 'saved', middleUnit: '정수와 유리수' },
    'problemDrafts/occurrence-10': { sourceId: 'student-b', page: '3', problemNo: '10', canonicalProblemId: 'p10', status: 'saved', middleUnit: '정수와 유리수' },
    'problemDrafts/unreviewed': { sourceId: 'student-b', page: 3, problemNo: '1', canonicalProblemId: 'p1', status: 'draft' },
    'problemDrafts/wrong-edition': { sourceId: 'student-a', page: 3, problemNo: '99', canonicalProblemId: 'p99', status: 'saved' },
  };
  const batch = admin.batch();
  for (const [id, data] of Object.entries(docs)) batch.set(admin.doc(id), data);
  await batch.commit();
}

async function main() {
  const localRules = (await readFile(path.join(root, 'firestore.rules'), 'utf8'))
    .replace(/request\.auth\.uid == '[^']+'/, `request.auth.uid == '${owner}'`);
  const env = await initializeTestEnvironment({ projectId, firestore: { host, port, rules: localRules } });
  let browser;
  try {
    await env.clearFirestore();
    const admin = env.authenticatedContext(owner).firestore();
    await seed(admin);
    browser = await chromium.launch({ executablePath: process.env.MNM_CHROMIUM, args: ['--no-sandbox', '--no-proxy-server'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const file = new URL(route.request().url());
      const name = path.basename(file.pathname);
      if (file.origin === origin && name === 'index.html') {
        const html = await readFile(path.join(root, name), 'utf8');
        const local = html.replace('firebase.initializeApp(firebaseConfig);', `firebase.initializeApp({projectId:${JSON.stringify(projectId)}});`)
          .replace('const fsdb = firebase.firestore();', `const fsdb = firebase.firestore(); fsdb.useEmulator('${host}',${port},{mockUserToken:{sub:'${owner}'}});`);
        assert.notEqual(local, html);
        return route.fulfill({ contentType: 'text/html', body: local });
      }
      if (file.origin === origin && /^\/[\w.-]+\.js$/.test(file.pathname)) {
        try { return await route.fulfill({ contentType: 'application/javascript', body: await readFile(path.join(root, name)) }); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      if (file.hostname === 'www.gstatic.com' && name.startsWith('firebase-')) {
        const body = name === 'firebase-auth-compat.js'
          ? `firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'${owner}'}});`
          : await readFile(path.join(sdkFiles, name));
        return route.fulfill({ contentType: 'application/javascript', body });
      }
      if (file.origin === origin) return route.continue();
      return route.abort();
    });
    await page.goto(origin + '/index.html');
    await page.evaluate(async ({ studentId, date }) => {
      session = { mode: 'director' };
      for (const coll of ['students', 'classes', 'courses']) {
        const rows = await fsdb.collection(coll).get();
        db[coll] = rows.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      }
      db.practiceProgress[studentId] = (await fsdb.collection('practiceProgress').doc(studentId).get()).data();
      window.todayISO = () => date;
      window.academicTodayISO = () => date;
      lessonPlanner.useClass(db.classes[0]);
      document.getElementById('loginScreen').style.display = 'none';
      document.getElementById('appShell').style.display = 'block';
      document.getElementById('mainArea').innerHTML = renderPracticeTracks(studentId, date, 'class-1');
    }, { studentId, date });
    await page.getByRole('button', { name: '문항 O/X', exact: true }).click();
    const dialog = page.getByRole('dialog',{name:/문항 O\/X/});
    const pageNumber = dialog.getByLabel('PDF 쪽', { exact: true });
    const load = dialog.getByRole('button', { name: '문항 불러오기', exact: true });
    const save = dialog.getByRole('button', { name: 'O/X 저장', exact: true });
    await dialog.getByLabel('교재 판본').selectOption('edition-b');
    assert.equal(await dialog.getByRole('option', { name: '다른 과정 교재', exact: false }).count(), 0);
    await dialog.getByRole('option', { name: '2026 학생용.pdf', exact: true }).waitFor({ state: 'attached' });
    assert.equal(await dialog.getByRole('option', { name: '2026 교사용.pdf', exact: true }).count(), 0);
    await dialog.getByRole('button',{name:'범위·STEP 설정'}).click();
    const range = page.getByRole('dialog',{name:/개념회독 학습 범위/});
    await range.getByLabel('시작 PDF 쪽').fill('3');
    await range.getByLabel('끝 PDF 쪽').fill('3');
    await range.getByLabel('기존 STEP').selectOption('step-a');
    await range.getByRole('button',{name:'범위 추가'}).click();
    await range.getByLabel('시작 PDF 쪽').nth(1).fill('4');
    await range.getByLabel('끝 PDF 쪽').nth(1).fill('4');
    await range.getByLabel('기존 STEP').nth(1).selectOption('step-b');
    await range.getByRole('button',{name:'범위 저장'}).click();
    await dialog.getByText(/완료 0\/2쪽/).waitFor();
    await dialog.getByRole('button',{name:'이 교재 연결'}).click();
    await dialog.getByText('예정 진도에 교재를 연결했습니다.',{exact:true}).waitFor();
    await pageNumber.fill('3');
    await load.click();
    await dialog.getByText('0/2문항 풀이 · 다음 미풀이 2번', { exact: true }).waitFor();
    assert.equal(await dialog.getByLabel('99번 O/X', { exact: true }).count(), 0);
    assert.equal(await dialog.getByLabel('1번 O/X', { exact: true }).count(), 0);
    await dialog.getByLabel('2번 O/X', { exact: true }).selectOption('X');
    await save.click();
    await dialog.getByText(/새 풀이 1문항 · 오답 정정 0문항.*다음 미풀이 10번/).waitFor({ timeout: 10000 })
      .catch(async error => { console.error(await dialog.locator('[role=status]').innerText()); throw error; });
    const stored = await admin.collection('textbookPageResults').get();
    assert.equal(stored.size, 1);
    const row = stored.docs[0].ref;
    const first = (await row.get()).data();
    assert.equal(first.textbookId, 'edition-b');
    assert.equal(first.round, 'concept');
    assert.equal(first.printedPage, null);
    assert.equal(first.marks['occurrence-2'].firstDate, date);
    await dialog.getByLabel('인쇄 교재 쪽', { exact: false }).fill('9');
    // 전체 버튼은 이미 채점한 2번(X)을 건드리지 않는다.
    await dialog.getByRole('button', { name: '미풀이 전체 X' }).click();
    assert.equal(await dialog.getByLabel('2번 O/X', { exact: true }).inputValue(), '');
    assert.equal(await dialog.getByLabel('10번 O/X', { exact: true }).inputValue(), 'X');
    await dialog.getByLabel('2번 O/X', { exact: true }).selectOption('retry:O');
    await dialog.getByLabel('원본에서 이 쪽의 문항 번호를 모두 확인함').check();
    await save.click();
    await dialog.getByText(/새 풀이 1문항 · 오답 정정 1문항.*쪽 완료/).waitFor();
    await dialog.getByText(/완료 1\/2쪽/).waitFor();
    await dialog.getByText(/PDF 4쪽.*문항표 확인 필요/).waitFor();
    const revised = (await row.get()).data();
    assert.equal(revised.printedPage, 9);
    assert.equal(revised.marks['occurrence-2'].firstMark, 'X');
    assert.equal(revised.marks['occurrence-2'].mark, 'O');
    await dialog.getByLabel('회독', { exact: true }).selectOption('practice');
    await load.click();
    await dialog.getByText('0/2문항 풀이 · 다음 미풀이 2번', { exact: true }).waitFor();
    await dialog.getByLabel('2번 O/X', { exact: true }).selectOption('O');
    await save.click();
    await dialog.getByText(/새 풀이 1문항 · 오답 정정 0문항/).waitFor();
    assert.equal((await admin.collection('textbookPageResults').get()).size, 2);
    const practice = (await admin.collection('textbookPageResults').where('round', '==', 'practice').get()).docs[0].ref;
    await practice.update({ revision: 2 });
    await dialog.getByLabel('10번 O/X', { exact: true }).selectOption('X');
    await save.click();
    await dialog.getByText('다른 화면에서 변경했습니다. 문항을 다시 불러와 주세요.', { exact: true }).waitFor();
    assert.equal((await practice.get()).data().marks['occurrence-10'], undefined);
    await pageNumber.fill('4');
    await load.click();
    await dialog.getByText('이 PDF 쪽에서 번호가 확인된 검수 문항을 찾지 못했습니다.', { exact: true }).waitFor();
    await assertFails(env.authenticatedContext('another-pupil').firestore().doc(row.path).get());
    assert.deepEqual((await admin.doc('practiceProgress/' + studentId).get()).data(), { tracks: [originalTrack] });
    const savedClass=(await admin.doc('classRecords/class-1_' + date).get()).data()[studentId];
    const {textbookProgress,...priorFields}=savedClass;
    assert.deepEqual(priorFields,originalClass[studentId]);
    assert.deepEqual(Object.values(textbookProgress).map(result=>[result.round,result.firstCount,result.firstCorrect,result.retryCount,result.retryCorrect,result.correctedCount]).sort(),[['concept',2,0,1,1,0],['practice',1,1,0,0,0]]);
    const report=await page.evaluate(async ({studentId,date})=>{
      const snap=await fsdb.collection('classRecords').doc('class-1_'+date).get();
      return buildDailyReportText(studentById(studentId),date,snap.data()[studentId],'mon-wed','class-1');
    },{studentId,date});
    assert.match(report,/개념회독: 같은 제목 교재 · 중1 · 1학기 · 2026 판 · 정수와 유리수 · 9쪽 · 새 풀이 2문항 \(정답 0\) · 오답 정정 1문항 \(정답 1\)/);
    assert.match(report,/유형회독: 같은 제목 교재 .* PDF 3쪽 · 새 풀이 1문항 \(정답 1\)/);
    assert.match(report,/특이사항: 기존 기록/);
    await dialog.getByRole('button',{name:'닫기'}).click();
    await page.evaluate(({studentId,date})=>lessonPlanner.open('class-1',studentId,date),{studentId,date});
    const planner=page.getByRole('dialog');
    await planner.getByText(/실제 기록 1 STEP · 남은 2 STEP/).waitFor();
    assert.match(await planner.locator('[data-plan-date="2026-12-16"]').innerText(),/수동 고정\s+수동 고정 STEP/);
    const planned=(await admin.doc('meta/lessonPlans_class-1').get()).data().students[studentId].tracks;
    assert.deepEqual(planned.currentConcept.overrides,fixed);
    assert.equal(planned.currentPractice.textbook,undefined);
    await page.evaluate(async ({studentId,date,report})=>{
      const wrap=document.createElement('div');
      wrap.innerHTML=renderDailyReportActions(studentId,date,'class-1',report,'복사하기',true);
      const first=wrap.querySelector('[data-student]');
      const second=first.cloneNode();
      const confirm=window.confirm;
      window.confirm=()=>true;
      try{await Promise.all([recordDailyReportSent(first),recordDailyReportSent(second)]);}
      finally{window.confirm=confirm;}
    },{studentId,date,report});
    const sent=(await admin.collection('feedbacks').get()).docs;
    assert.equal(sent.length,1);
    assert.equal(sent[0].data().reportText,report);
    const student=env.authenticatedContext('qa-learner').firestore();
    assert.equal((await student.doc('submissions/'+studentId+'_2026-09-30').get()).data().hwPhotos[0],'kept.jpg');
    await assertFails(student.doc('submissions/other_2026-09-30').get());
    await assertFails(student.doc(sent[0].ref.path).get());
    const backup = await page.evaluate(() => buildFullBackupSnapshot());
    assert.deepEqual(backup._backupMeta.failed, []);
    assert.equal(Object.keys(backup.textbookPageResults).length, 2);
    assert.equal(backup.feedbacks.find(entry=>entry.id===sent[0].id).reportText,report);
    assert.deepEqual(errors, []);
    console.log('PASS 판본과 PDF 식별 · 전체 범위 부분 진도 · 미풀이 이동 · 회독별 STEP 재계산 · 수동 고정 · 일일 리포트 · 원본과 JSON 백업');
  } finally {
    await browser?.close();
    await env.cleanup();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
