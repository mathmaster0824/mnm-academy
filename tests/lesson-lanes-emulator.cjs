// 수업 기록의 개념학습·유형학습을 따로 저장하고, 예전 기록·교재 채점 진도와 섞여도 서로 덮어쓰지 않는지 실제 화면으로 확인한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const projectId = 'demo-mnm-lesson-lanes', owner = 'qa-lanes-director';
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:19483').split(':');
const port = Number(portText), origin = `http://${host}:${port}`, root = path.resolve(__dirname, '..');
const sdk = path.dirname(require.resolve('firebase/package.json')), jszip = require.resolve('jszip/dist/jszip.min.js');

async function main() {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8').replace(/request\.auth\.uid == '[^']+'/, `request.auth.uid == '${owner}'`);
  const env = await initializeTestEnvironment({ projectId, firestore: { host, port, rules } });
  let browser;
  try {
    await env.clearFirestore();
    const admin = env.authenticatedContext(owner).firestore();
    const people = { a: ['가학생', '중2'], b: ['나학생', '중2'] }, date = '2026-12-14';
    const batch = admin.batch();
    for (const [id, [name, grade, school = '']] of Object.entries(people)) batch.set(admin.doc('students/' + id), { name, grade, school, code: 'c' + id, status: 'active' });
    batch.set(admin.doc('classes/c1'), { name: '중2반', dayGroup: '월수금', studentIds: ['a', 'b'] });
    batch.set(admin.doc('parentContacts/a'), { studentId: 'a', contacts: [{ phone: '01000001005', relation: '모', consent: true }], revision: 1 });
    const legacy = { attendance: '출석', dailyTestScore: 85, stepType: '유형', stepId: 's1', stepLabelSnapshot: '[중2-2] 이등변삼각형', extraSteps: ['s2'], extraStepLabelSnapshots: ['[중2-2] 직각삼각형'], lessonDetail: '예전 상세' };
    batch.set(admin.doc('classRecords/c1_' + date), { a: legacy, b: { attendance: '출석', textbookProgress: { p: { round: 'practice', book: '책', unit: '닮음', progressLabel: '닮은 도형', printedPage: 9, pdfPage: 9, firstCount: 4, firstCorrect: 3 } } } });
    batch.set(admin.doc('classRecords/c1_2026-11-18'), { b: { attendance: '출석', stepType: '유형', stepId: 't1', stepLabelSnapshot: '옛' } });
    batch.set(admin.doc('classRecords/c1_2026-11-20'), { b: { attendance: '출석', stepId: 's2', stepLabelSnapshot: '옛' } });
    batch.set(admin.doc('studentCodes/ca'), { studentId: 'a', status: 'active' });
    batch.set(admin.doc('studentPins/ca'), { pin: '1234' });
    batch.set(admin.doc('studentSessions/learner'), { studentId: 'a', code: 'ca', pin: '1234' });
    await batch.commit();
    browser = await chromium.launch({ executablePath: process.env.MNM_CHROMIUM, args: ['--no-sandbox', '--no-proxy-server'] });
    const page = await browser.newPage({ viewport: { width: 1000, height: 1100 }, deviceScaleFactor: process.env.MNM_SHOT ? 2 : 1 });
    const errors = [], outside = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), name = path.basename(url.pathname);
      if (url.origin === origin && name === 'index.html') return route.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(root, name), 'utf8')
        .replace('firebase.initializeApp(firebaseConfig);', `firebase.initializeApp({projectId:${JSON.stringify(projectId)}});`)
        .replace('const fsdb = firebase.firestore();', `const fsdb = firebase.firestore(); fsdb.useEmulator('${host}',${port},{mockUserToken:{sub:'${owner}'}});`) });
      if (url.origin === origin && /^\/[\w.-]+\.js$/.test(url.pathname) && fs.existsSync(path.join(root, name))) return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(root, name)) });
      if (name === 'jszip.min.js') return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(jszip) });
      if (url.hostname === 'www.gstatic.com' && name.startsWith('firebase-')) return route.fulfill({ contentType: 'application/javascript', body: name === 'firebase-auth-compat.js'
        ? `firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'${owner}'}});` : fs.readFileSync(path.join(sdk, name)) });
      if (url.origin === origin) return route.continue();
      if (route.request().method() !== 'GET') outside.push(url.href);
      return route.abort();
    });
    await page.goto(origin + '/index.html');
    await page.evaluate(async () => {
      session = { mode: 'director' };
      db.students = (await fsdb.collection('students').get()).docs.map(doc => ({ id: doc.id, ...doc.data() }));
      db.classes = [{ id: 'c1', name: '중2반', dayGroup: '월수금', studentIds: ['a', 'b'] }];
      db.courses = [{ id: 'k2', name: '중2-2', steps: [{ id: 's1', name: 'Unit 1. 삼각형 > STEP 1 이등변삼각형' }, { id: 's2', name: 'Unit 1. 삼각형 > STEP 2 직각삼각형' }, { id: 's3', name: 'Unit 2. 닮음 > STEP 1 닮은 도형' }] },
        { id: 'k3', name: '중3-1', steps: [{ id: 't1', name: 'Unit 1. 제곱근 > STEP 1 제곱근의 뜻' }] }];
      db.classRecords = Object.fromEntries((await fsdb.collection('classRecords').get()).docs.filter(doc => doc.id.endsWith('12-14')).map(doc => [doc.id, doc.data()]));
      document.getElementById('loginScreen').style.display = 'none';
      document.getElementById('appShell').style.display = 'block';
      currentView = 'classes'; currentSubState = { classId: 'c1', classDate: '2026-12-14', _classDateLoaded: { 'c1_2026-12-14': true } };
      render();
    });
    const card = name => page.locator('.class-student-card').filter({ has: page.getByText(name, { exact: true }) });
    const field = (name, label) => card(name).getByLabel(label, { exact: true });
    const saved = async (id, check) => { for (let i = 0; i < 40; i++) { const row = (await admin.doc('classRecords/c1_' + date).get()).data()[id]; if (check(row)) return row; await page.waitForTimeout(100); } throw Error('저장되지 않음 ' + check); };
    const daily = () => page.evaluate(date => buildDailyReportText(studentById('a'), date, db.classRecords['c1_' + date].a, '월수금', 'c1'), date);
    // 예전 기록은 당시 구분인 유형학습 칸에만 보인다.
    assert.equal(await field('가학생', '유형학습 STEP').inputValue(), 's1');
    assert.equal(await field('가학생', '유형학습 단원').inputValue(), 'Unit 1. 삼각형');
    assert.equal(await field('가학생', '유형학습 수업 상세').inputValue(), '예전 상세');
    assert.equal(await field('가학생', '개념학습 STEP').inputValue(), '');
    assert.match(await daily(), /· 오늘 유형학습: \[중2-2\] 이등변삼각형 \+ \[중2-2\] 직각삼각형\n· 수업 상세: 예전 상세/);
    // 같은 날 개념학습은 다른 학년학기로 기록한다.
    await field('가학생', '개념학습 학년학기').selectOption('k3');
    await field('가학생', '개념학습 단원').selectOption('Unit 1. 제곱근');
    await field('가학생', '개념학습 STEP').selectOption('t1');
    await field('가학생', '개념학습 수업 상세').fill('제곱근 도입');
    await field('가학생', '개념학습 수업 상세').blur();
    let row = await saved('a', row => row.lanes?.concept?.lessonDetail === '제곱근 도입');
    assert.deepEqual(row, { ...legacy, lanes: { concept: { stepId: 't1', stepLabelSnapshot: '[중3-1] 제곱근 > 제곱근의 뜻', lessonDetail: '제곱근 도입' } } });
    assert.match(await daily(), /· 오늘 개념학습: \[중3-1\] 제곱근 > 제곱근의 뜻\n· 개념학습 수업 상세: 제곱근 도입\n· 오늘 유형학습: \[중2-2\] 이등변삼각형.*\n· 유형학습 수업 상세: 예전 상세/);
    // 유형학습을 고쳐도 예전 원본 필드와 개념학습은 그대로다.
    await field('가학생', '유형학습 단원').selectOption('Unit 2. 닮음');
    await field('가학생', '유형학습 STEP').selectOption('s3');
    row = await saved('a', row => row.lanes?.practice?.stepId === 's3');
    const { lanes, ...rest } = row;
    assert.deepEqual(rest, legacy);
    assert.equal(lanes.concept.stepId, 't1');
    // 진도 추가도 영역마다 따로 저장한다.
    await card('가학생').locator('[data-lane=concept]').getByRole('button', { name: '+ 진도 추가' }).click();
    await field('가학생', '개념학습 추가 학년학기').selectOption('k2');
    await field('가학생', '개념학습 추가 STEP').selectOption('s2');
    row = await saved('a', row => row.lanes?.concept?.extraSteps?.length === 1);
    assert.equal(row.lanes.practice.extraSteps, undefined);
    // 교재 채점 진도는 빈 칸에만 보이고 저장되지 않으며, 직접 적으면 직접 적은 기록을 쓴다.
    await card('나학생').locator('[data-lane=practice]').getByText('교재 채점 진도: 닮은 도형 (자동 반영)').waitFor();
    const autoText = await page.evaluate(date => buildDailyReportText(studentById('b'), date, db.classRecords['c1_' + date].b, '월수금', 'c1'), date);
    assert.match(autoText, /· 오늘 유형학습: 닮은 도형/);
    assert.equal((await saved('b', Boolean)).lanes, undefined);
    // 한 달 전의 지난 진도도 영역마다 따로 찾아 오늘 칸에 넣는다.
    const lane = name => card('나학생').locator('[data-lane=' + name + ']'), load = name => lane(name).getByRole('button', { name: '지난 진도 불러오기' });
    await lane('concept').getByText('지난 시간(11/20(금)): [중2-2] 직각삼각형', { exact: false }).waitFor();
    await lane('practice').getByText('지난 시간(11/18(수)): [중3-1] 제곱근의 뜻', { exact: false }).waitFor();
    await load('concept').click();
    const loaded = await saved('b', row => row.lanes?.concept?.stepId === 's2');
    assert.equal(loaded.lanes.practice, undefined);
    assert.equal(await field('나학생', '개념학습 STEP').inputValue(), 's2');
    assert.equal(await load('concept').count(), 0);
    assert.equal(await load('practice').count(), 1);
    await field('나학생', '유형학습 학년학기').selectOption('k2');
    await field('나학생', '유형학습 STEP').selectOption('s1');
    const manual = await saved('b', row => row.lanes?.practice?.stepId === 's1');
    assert.equal(manual.textbookProgress.p.progressLabel, '닮은 도형');
    await card('나학생').getByText('직접 적은 기록을 그대로 씁니다', { exact: false }).waitFor();
    if (process.env.MNM_SHOT) await card('가학생').screenshot({ path: process.env.MNM_SHOT });
    // 일괄 적용은 고른 영역만 바꾼다.
    await page.locator('#bulkStepType').selectOption('concept');
    await page.locator('#bulkCourseSel').selectOption('k2');
    await page.locator('#bulkStep').selectOption('s1');
    await page.evaluate(date => applyBulk('c1', date), date);
    row = await saved('a', row => row.lanes?.concept?.stepId === 's1');
    assert.deepEqual([row.lanes.practice.stepId, row.lanes.concept.lessonDetail, row.lessonDetail], ['s3', '제곱근 도입', '예전 상세']);
    assert.equal(await page.evaluate(date => db.classRecords['c1_' + date].a.lanes.concept.lessonDetail, date), '제곱근 도입');
    // 알림톡 일일·월말 보고서에 두 영역이 각각 들어간다.
    await page.evaluate(date => reportDesk.open('daily', { date, classId: 'c1' }), date);
    const desk = page.getByRole('dialog'), report = async id => (await admin.doc('learningReports/' + id).get()).data();
    await desk.getByRole('button', { name: '초안 만들기 · 새 기록 반영' }).click();
    await desk.getByRole('status').getByText('새 초안 2건').waitFor();
    const values = (await report('daily__a__' + date + '__c1')).values;
    assert.match(values.학습내용, /개념학습 · \[중2-2\].*이등변삼각형[\s\S]*유형학습 · \[중2-2\] 닮음 > 닮은 도형/);
    assert.match(values.수업상세, /개념학습: 제곱근 도입[\s\S]*유형학습: 예전 상세/);
    await desk.getByLabel('종류').selectOption('monthly');
    await desk.getByLabel('대상 월').fill('2026-12');
    await desk.getByRole('button', { name: '초안 만들기 · 새 기록 반영' }).click();
    await desk.getByRole('status').getByText('새 초안 2건').waitFor();
    const month = (await report('monthly__a__2026-12')).values;
    assert.match(month.개념회독진도, /이등변삼각형 \(12\/14\)/);
    assert.match(month.유형회독진도, /닮은 도형 \(12\/14\)/);
    // ── 학습 진행 / 학습 안 함 / 미기록 ──
    await page.evaluate(() => reportDesk.close());
    const box = (name, key) => card(name).locator('[data-lane=' + key + ']'), press = (name, key, label) => box(name, key).getByRole('button', { name: label, exact: true }).click();
    const says = []; page.on('dialog', dialog => says.push(dialog.message()));
    const textOf = id => page.evaluate(([date, id]) => buildDailyReportText(studentById(id), date, db.classRecords['c1_' + date][id], '월수금', 'c1'), [date, id]);
    const beforeSkip = await saved('a', Boolean);
    assert.equal(await box('가학생', 'practice').getByRole('button', { name: '미기록', exact: true }).isDisabled(), true);
    await press('가학생', 'practice', '학습 안 함');
    row = await saved('a', row => row.lanes?.practice?.status === 'skipped');
    assert.deepEqual(row, { ...beforeSkip, lanes: { ...beforeSkip.lanes, practice: { ...beforeSkip.lanes.practice, status: 'skipped' } } });
    await box('가학생', 'practice').getByText('지우지 않고 보관 중', { exact: false }).waitFor();
    assert.match(await textOf('a'), /· 오늘 개념학습: .*이등변삼각형[\s\S]*· 오늘 유형학습: 미진행/);
    if (process.env.MNM_SHOT) await card('가학생').screenshot({ path: process.env.MNM_SHOT.replace('.png', '-skip.png') });
    // 진도 일괄 적용은 학습 안 함인 학생을 건너뛰고 알린다.
    const bulk = async (lane, status, step) => { await page.locator('#bulkStepType').selectOption(lane); await page.locator('#bulkLaneStatus').selectOption(status);
      await page.locator('#bulkCourseSel').selectOption(step ? 'k2' : ''); if (step) await page.locator('#bulkStep').selectOption(step); await page.evaluate(date => applyBulk('c1', date), date); };
    await bulk('practice', '', 's2');
    await saved('b', row => row.lanes.practice.stepId === 's2');
    assert.equal((await saved('a', Boolean)).lanes.practice.stepId, 's3');
    assert.match(says.at(-1), /가학생 유형학습 \(학습 안 함\)/);
    await bulk('practice', 'skipped', 's2');
    assert.match(says.at(-1), /함께 적용할 수 없어요/);
    await bulk('both', 'skipped');
    assert.match(says.at(-1), /가학생 개념학습 \(오늘 진도·채점 있음\)[\s\S]*나학생 유형학습 \(오늘 진도·채점 있음\)/);
    // 다시 학습 진행으로 바꾸면 적어 둔 진도가 그대로 돌아온다.
    await press('가학생', 'practice', '학습 진행');
    await saved('a', row => row.lanes.practice.status === 'done');
    assert.equal(await field('가학생', '유형학습 STEP').inputValue(), 's3');
    // 채점 기록이 있는 날의 학습 안 함은 원장에게 확인을 청하고, 그동안 보고서를 만들지 않는다.
    await press('나학생', 'practice', '학습 안 함');
    await box('나학생', 'practice').getByRole('alert').waitFor();
    if (process.env.MNM_SHOT) await card('나학생').screenshot({ path: process.env.MNM_SHOT.replace('.png', '-check.png') });
    const reportBefore = await report('daily__b__' + date + '__c1'), monthBefore = await report('monthly__b__2026-12');
    await page.evaluate(date => reportDesk.open('daily', { date, classId: 'c1' }), date);
    const make = desk.getByRole('button', { name: '초안 만들기 · 새 기록 반영' }), status = desk.getByRole('status');
    await make.click();
    await status.getByText('확인 후 다시 만들기: 나학생 유형학습', { exact: false }).waitFor();
    assert.deepEqual(await report('daily__b__' + date + '__c1'), reportBefore);
    await desk.getByRole('button', { name: '나학생 보고서 열기' }).click();
    await desk.getByRole('button', { name: '이 내용으로 승인' }).click();
    await status.getByText('확인하고 새 기록을 반영한 뒤 승인', { exact: false }).waitFor();
    await desk.getByLabel('종류').selectOption('monthly');
    await desk.getByLabel('대상 월').fill('2026-12');
    await make.click();
    await status.getByText('확인 후 다시 만들기: 나학생 12/14 유형학습', { exact: false }).waitFor();
    assert.deepEqual(await report('monthly__b__2026-12'), monthBefore);
    await page.evaluate(() => reportDesk.close());
    const graded = (await saved('b', Boolean)).textbookProgress;
    await press('나학생', 'practice', '학습 안 함 유지');
    row = await saved('b', row => row.lanes.practice.skipChecked);
    assert.deepEqual(row.textbookProgress, graded);
    assert.equal(await box('나학생', 'practice').getByRole('alert').count(), 0);
    assert.match(await textOf('b'), /· 오늘 유형학습: 미진행/);
    await page.evaluate(date => reportDesk.open('monthly', { date, classId: 'c1', month: '2026-12' }), date);
    await make.click();
    await status.getByText('새 기록 반영', { exact: false }).waitFor();
    assert.match((await report('monthly__b__2026-12')).values.유형회독진도, /미진행 1일 \(진도 평가 제외\)/);
    await page.evaluate(() => reportDesk.close());
    // 평가만 진행한 날: 두 영역 모두 미진행. 미기록과는 다르게 보인다. 이전 진도는 그대로 찾는다.
    await page.evaluate(async () => { const key = 'c1_2026-12-16'; await fsdb.collection('classRecords').doc(key).set({ a: { attendance: '출석', dailyTestScore: 90 }, b: { attendance: '출석' } }); db.classRecords[key] = (await fsdb.collection('classRecords').doc(key).get()).data();
      currentSubState.classDate = '2026-12-16'; currentSubState._classDateLoaded[key] = true; render(); });
    const next = async () => (await admin.doc('classRecords/c1_2026-12-16').get()).data(), dayText = id => page.evaluate(id => buildDailyReportText(studentById(id), '2026-12-16', db.classRecords['c1_2026-12-16'][id], '월수금', 'c1'), id);
    assert.doesNotMatch(await dayText('a'), /미진행/);
    await page.locator('#bulkStepType').selectOption('both'); await page.locator('#bulkLaneStatus').selectOption('skipped');
    await page.evaluate(() => applyBulk('c1', '2026-12-16'));
    assert.deepEqual((await next()).a, { attendance: '출석', dailyTestScore: 90, lanes: { concept: { status: 'skipped' }, practice: { status: 'skipped' } } });
    assert.match(await dayText('a'), /일일테스트: 90점[\s\S]*· 오늘 개념학습: 미진행\n· 오늘 유형학습: 미진행/);
    await box('가학생', 'practice').getByText('닮은 도형 · 그대로 유지', { exact: false }).waitFor();
    assert.equal(await box('가학생', 'practice').getByRole('button', { name: '지난 진도 불러오기' }).count(), 0);
    await press('가학생', 'practice', '미기록');
    await box('가학생', 'practice').getByRole('button', { name: '지난 진도 불러오기' }).click();
    await page.waitForFunction(() => db.classRecords['c1_2026-12-16'].a.lanes.practice.stepId === 's3');
    await press('가학생', 'concept', '학습 진행');
    assert.match(await dayText('a'), /· 오늘 개념학습: 학습 진행\n· 오늘 유형학습: .*닮은 도형/);
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    console.log('PASS 개념·유형 독립 입력 · 예전 기록 원본 보존 · 교재 채점은 빈 칸만 · 일괄 적용 한 영역만 · 일일/월말 각각 반영 · 학습 안 함/미기록 구분 · 충돌 시 확인');
  } finally { await browser?.close(); await env.cleanup(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
