// 알림톡 보고서 준비: 일일·월말 초안 생성 → 원장 수정 → 승인, 다시 만들어도 수정본·승인본 보존, 학생 접근 차단, 외부 전송 0건을 확인한다. 이름과 번호는 모두 가짜다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const projectId = 'demo-mnm-report-desk', owner = 'qa-report-director';
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:19482').split(':');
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
    batch.set(admin.doc('classRecords/c1_' + date), { a: { attendance: '출석', dailyTestScore: 85, stepLabelSnapshot: '이등변삼각형', lessonDetail: '성질 증명', textbookProgress: { p: { round: 'practice', book: '책', unit: '1단원', printedPage: 9, firstCount: 4, firstCorrect: 3 } } }, b: { attendance: '결석' } });
    batch.set(admin.doc('studentCodes/ca'), { studentId: 'a', status: 'active' });
    batch.set(admin.doc('studentPins/ca'), { pin: '1234' });
    batch.set(admin.doc('studentSessions/learner'), { studentId: 'a', code: 'ca', pin: '1234' });
    await batch.commit();
    const recordBefore = JSON.stringify((await admin.doc('classRecords/c1_' + date).get()).data());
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
      document.getElementById('loginScreen').style.display = 'none';
      document.getElementById('appShell').style.display = 'block';
      document.getElementById('mainArea').innerHTML = renderStudents();
    });
    await page.getByRole('button', { name: '알림톡 보고서 준비', exact: true }).click();
    const dialog = page.getByRole('dialog'), click = name => dialog.getByRole('button', { name, exact: true }).click(), status = text => dialog.getByRole('status').getByText(text).waitFor();
    const report = async id => (await admin.doc('learningReports/' + id).get()).data(), make = '초안 만들기 · 새 기록 반영';
    await dialog.getByText('완료된 교재 보고서가 없습니다', { exact: false }).waitFor();
    await dialog.getByLabel('종류').selectOption('daily');
    await dialog.getByLabel('날짜').fill(date);
    await dialog.getByText('아직 만든 보고서가 없습니다.').waitFor();
    assert.equal((await admin.collection('learningReports').get()).size, 0);
    await click(make);
    await status('새 초안 2건 · 새 기록 반영 0건 · 그대로 0건');
    const first = 'daily__a__' + date + '__c1', second = 'daily__b__' + date + '__c1';
    let saved = await report(first);
    assert.deepEqual([saved.values.평가결과, saved.values.유형회독, saved.values.수업상세, saved.status], ['· 일일 TEST: 85점 (PASS)', '책 · 1단원 · 9쪽 · 새 풀이 4문항 (정답 3)', '성질 증명', 'draft']);
    assert.equal((await report(second)).values.평가결과, '· 일일 TEST: 결석으로 응시하지 않음');
    await dialog.getByText('받는 번호 1개', { exact: false }).waitFor();
    await dialog.getByText('받을 번호 없음', { exact: false }).waitFor();
    await click('가학생 보고서 열기');
    await dialog.getByLabel('특이사항').fill('질문을 많이 했습니다.');
    await click('수정 내용 저장');
    await status('수정 내용을 저장했습니다.');
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT });
    // 점수가 바뀐 뒤 다시 만들면 점수만 바뀌고 원장이 쓴 글은 남는다.
    await admin.doc('classRecords/c1_' + date).set({ a: { dailyTestScore: 95 } }, { merge: true });
    await click(make);
    await status('새 초안 0건 · 새 기록 반영 1건 · 그대로 1건');
    saved = await report(first);
    assert.deepEqual([saved.values.평가결과, saved.values.특이사항, saved.status], ['· 일일 TEST: 95점 (PASS)', '질문을 많이 했습니다.', 'edited']);
    await click('가학생 보고서 열기');
    await click('이 내용으로 승인');
    await status('승인했습니다. 발송은 되지 않았습니다.');
    const approved = await report(first);
    assert.match(approved.approvedText, /95점[\s\S]*질문을 많이 했습니다\./);
    await admin.doc('classRecords/c1_' + date).set({ a: { dailyTestScore: 85 } }, { merge: true });
    await click(make);
    await status('새 초안 0건 · 새 기록 반영 0건 · 그대로 2건');
    assert.deepEqual(await report(first), approved);
    assert.equal(JSON.stringify((await admin.doc('classRecords/c1_' + date).get()).data()), recordBefore);
    await click('가학생 보고서 열기');
    await click('승인 취소하고 고치기');
    await status('승인을 취소했습니다.');
    assert.equal((await report(first)).approvedText, '');
    // 월말: 종합 피드백은 기록으로 만든 초안이 들어 있고, 비우면 승인할 수 없다.
    await dialog.getByLabel('종류').selectOption('monthly');
    await dialog.getByLabel('대상 월').fill('2026-12');
    await dialog.getByText('아직 만든 보고서가 없습니다.').waitFor();
    await click(make);
    await status('새 초안 2건 · 새 기록 반영 0건 · 그대로 0건');
    assert.deepEqual([(await report('monthly__a__2026-12')).values.일일테스트현황, (await report('monthly__a__2026-12')).values.유형회독진도], ['1회 · 평균 85점', '책 새 풀이 4문항 · 정답률 75%']);
    await click('가학생 보고서 열기');
    const approve = dialog.getByRole('button', { name: '이 내용으로 승인' });
    assert.match(await dialog.getByLabel('종합피드백').inputValue(), /^12월 수업 기록 1회 중 출석 1회입니다\..*일일 TEST 1회 평균은 85점입니다\./);
    await dialog.getByLabel('종합피드백').fill('');
    assert.equal(await approve.isDisabled(), true);
    await dialog.getByLabel('종합피드백').fill('꾸준히 성장했습니다.');
    assert.equal(await approve.isDisabled(), false);
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT.replace('.png', '2.png') });
    const before = JSON.stringify((await admin.collection('learningReports').get()).docs.map(doc => doc.data()));
    await dialog.getByLabel('종류').selectOption('check');
    await click('재원생 기록으로 점검');
    await status('점검을 마쳤습니다. 저장하거나 보낸 것은 없습니다.');
    await dialog.getByText('일일 리포트: 생성 2건 · 확인 필요 0건').click();
    await dialog.getByText('월말 성장 보고서: 생성 2건 · 확인 필요 0건').waitFor();
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT.replace('.png', '3.png') });
    const copied = decodeURIComponent(await dialog.getByRole('button', { name: /점검 결과 복사/ }).getAttribute('data-text'));
    assert.match(copied, /재원생 2명 · 받을 번호 확인 1명/);
    assert.doesNotMatch(copied, /가학생|나학생|0100000/);
    assert.equal(JSON.stringify((await admin.collection('learningReports').get()).docs.map(doc => doc.data())), before);
    assert.equal((await admin.collection('learningReports').get()).size, 4);
    const learner = env.authenticatedContext('learner', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await assertSucceeds(learner.doc('students/a').get());
    await assertFails(learner.doc('learningReports/' + first).get());
    await assertFails(learner.doc('learningReports/' + first).set({ status: 'approved' }));
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    console.log('PASS 일일·월말 초안 · 새 기록 반영 · 원장 수정/승인 보존 · 승인 전 확인 · 학생 접근 차단 · 외부 전송 0건');
  } finally { await browser?.close(); await env.cleanup(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
