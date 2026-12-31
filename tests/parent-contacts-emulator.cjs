// 학부모 연락처: 실제 엑셀 파일 → 미리보기 → 원장 확인 → 저장, 그리고 학생 접근 차단을 격리된 Firestore로 확인한다. 이름과 번호는 모두 가짜다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const projectId = 'demo-mnm-parent-contacts', owner = 'qa-contact-director';
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:19481').split(':');
const port = Number(portText), origin = `http://${host}:${port}`, root = path.resolve(__dirname, '..');
const sdk = path.dirname(require.resolve('firebase/package.json')), jszip = require.resolve('jszip/dist/jszip.min.js');

async function main() {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8').replace(/request\.auth\.uid == '[^']+'/, `request.auth.uid == '${owner}'`);
  const env = await initializeTestEnvironment({ projectId, firestore: { host, port, rules } });
  let browser;
  try {
    await env.clearFirestore();
    const admin = env.authenticatedContext(owner).firestore();
    const people = { a: ['가학생', '중2', '가중'], b: ['나학생', '중1'], d1: ['동명', '중2', '가중'], d2: ['동명', '중3'], c: ['변경생', '중3'], s: ['같은번호', '중3'], e1: ['형제일', '초6'], e2: ['형제이', '중1'], x: ['오류생', '중1'], y: ['빈칸생', '중1'] };
    const batch = admin.batch();
    for (const [id, [name, grade, school = '']] of Object.entries(people)) batch.set(admin.doc('students/' + id), { name, grade, school, code: 'c' + id, status: 'active' });
    batch.set(admin.doc('students/w'), { name: '퇴원생', grade: '중1', status: 'withdrawn', code: 'cw' });
    const old = phone => ({ contacts: [{ phone, relation: '모', consent: true, consentAt: 't0' }], revision: 1 });
    batch.set(admin.doc('parentContacts/c'), { studentId: 'c', ...old('01000001005') });
    batch.set(admin.doc('parentContacts/s'), { studentId: 's', ...old('01000001006') });
    batch.set(admin.doc('studentCodes/ca'), { studentId: 'a', status: 'active' });
    batch.set(admin.doc('studentPins/ca'), { pin: '1234' });
    batch.set(admin.doc('studentSessions/learner'), { studentId: 'a', code: 'ca', pin: '1234' });
    await batch.commit();
    const studentsBefore = JSON.stringify((await admin.collection('students').get()).docs.map(doc => doc.data()));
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
      document.getElementById('loginScreen').style.display = 'none';
      document.getElementById('appShell').style.display = 'block';
      document.getElementById('mainArea').innerHTML = renderStudents();
    });
    await page.getByRole('button', { name: '학부모 연락처', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('알림톡 받을 수 있음 2명').waitFor();
    await dialog.getByLabel('엑셀 파일 선택').setInputFiles(path.join(__dirname, 'fixtures/parent-contacts-sample.xlsx'));
    await dialog.getByText('자동 매칭 2건 · 확인 필요 7건 · 이미 등록 1건 · 번호 없음·오류 2건').waitFor();
    await dialog.getByRole('button', { name: '2명 저장' }).waitFor();
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT });
    // 미리보기까지는 아무것도 저장되지 않는다.
    assert.equal((await admin.collection('parentContacts').get()).size, 2);
    const act = (line, value) => dialog.getByLabel(line + '줄 처리').selectOption(value);
    assert.equal(await dialog.getByLabel('6줄 학생').inputValue(), 'd1');
    assert.equal(await dialog.getByLabel('7줄 학생').inputValue(), '');
    assert.equal(await dialog.getByLabel('7줄 처리').isDisabled(), true);
    await dialog.getByLabel('7줄 학생').selectOption('d2');
    await act(6, 'add'); await act(7, 'add'); await act(8, 'replace'); await act(10, 'add'); await act(11, 'add');
    await dialog.getByLabel(/모두 알림톡 수신을 확인한/).check();
    // 미리보기 뒤 다른 화면에서 형제이 번호가 생기면 그 학생만 저장하지 않는다.
    await admin.doc('parentContacts/e2').set({ studentId: 'e2', ...old('01000007777') });
    await dialog.getByRole('button', { name: '7명 저장' }).click();
    await dialog.getByText(/6명 저장 완료 · 실패 1명 \(형제이/).waitFor();
    const saved = Object.fromEntries((await admin.collection('parentContacts').get()).docs.map(doc => [doc.id, doc.data()]));
    assert.deepEqual(Object.fromEntries(Object.entries(saved).map(([id, doc]) => [id, doc.contacts.map(row => row.relation + row.phone)])), {
      a: ['모01000001001', '부01000002001'], b: ['모01000001002'], d1: ['모01000001003'], d2: ['모01000001004'], c: ['모01000001055'], s: ['모01000001006'], e1: ['모01000001007'], e2: ['모01000007777'] });
    assert.equal(saved.c.history[0].before[0].phone, '01000001005');
    assert.equal(saved.a.contacts.every(row => row.consent), true);
    // 수동 등록·수신 확인 해제·삭제
    await dialog.getByText('학생별 확인·수정').click();
    await dialog.getByRole('listitem').filter({ hasText: '빈칸생' }).getByRole('button', { name: '수정' }).click();
    const single = page.getByRole('dialog', { name: '빈칸생 학생 학부모 연락처' });
    await single.getByText('등록된 번호가 없습니다.').waitFor();
    await single.getByLabel('휴대폰 번호').fill('010-12');
    await single.getByRole('button', { name: '추가' }).click();
    await single.getByText('휴대폰 번호 하나를 정확히 입력해 주세요.').waitFor();
    await single.getByLabel('휴대폰 번호').fill('010 0000 1010');
    await single.getByRole('button', { name: '추가' }).click();
    await single.getByText('번호를 저장했습니다.').waitFor();
    await single.getByLabel('알림톡 수신 확인').check();
    await single.getByText('수신 확인을 저장했습니다.').waitFor();
    assert.equal((await admin.doc('parentContacts/y').get()).data().contacts[0].consent, true);
    await single.getByRole('button', { name: '삭제' }).click();
    await single.getByText('번호를 삭제했습니다.').waitFor();
    assert.deepEqual((await admin.doc('parentContacts/y').get()).data().contacts, []);
    // 학생은 자기 문서는 읽어도 연락처는 읽거나 쓸 수 없고, 학생 문서에는 번호가 들어가지 않는다.
    const learner = env.authenticatedContext('learner').firestore();
    await assertSucceeds(learner.doc('students/a').get());
    await assertFails(learner.doc('parentContacts/a').get());
    await assertFails(learner.collection('parentContacts').get());
    await assertFails(learner.doc('parentContacts/a').set({ contacts: [] }));
    await assertFails(env.unauthenticatedContext().firestore().doc('parentContacts/a').get());
    assert.equal(JSON.stringify((await admin.collection('students').get()).docs.map(doc => doc.data())), studentsBefore);
    await single.getByRole('button', { name: '닫기' }).click();
    const views = await page.evaluate(() => { session = { mode: 'student', studentId: 'a' }; const html = renderStudentDetail('a', false); parentContacts.openAll(); parentContacts.openStudent('a'); return { html, dialogs: document.querySelectorAll('dialog').length }; });
    assert.doesNotMatch(views.html, /학부모 연락처|0100000/);
    assert.equal(views.dialogs, 0);
    assert.deepEqual([errors, outside], [[], []]);
    console.log('PASS 엑셀 읽기 · 자동 매칭 · 동명이인/미매칭/형제/번호 변경은 확인 후 저장 · 동시 변경 보호 · 수동 등록 · 학생 접근 차단 · 외부 전송 0건');
  } finally { await browser?.close(); await env.cleanup(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
