// AI 사무실로 등록한 문제은행 문항이 회독 O/X 기록까지 이어지는지 실제 화면과 격리된 Firestore로 확인한다.
// MNM_BUNDLE=<묶음 파일> 을 주면 가상 문항 대신 그 파일의 문항(정답·그림 제외)으로 확인한다. MNM_SHOT=<png> 는 화면 저장.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const Bundle = require('../office/office-bundle.js');

const projectId = 'demo-mnm-textbook-bank';
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:19481').split(':');
const port = Number(portText), origin = `http://${host}:${port}`, root = path.resolve(__dirname, '..');
const sdk = path.dirname(require.resolve('firebase/package.json'));
const owner = 'qa-bank-director', studentId = 'qa-student', date = '2026-12-14';
const q = (page, no, group) => ({ id: `QA22-${page}-${no}`, page, no, group, type: 'mc', answer: '1', middleUnit: '이등변삼각형', majorUnit: '도형의 성질', difficulty: 2, points: 1 });
const bundle = process.env.MNM_BUNDLE ? JSON.parse(fs.readFileSync(process.env.MNM_BUNDLE, 'utf8')) : {
  book: { id: 'QA22', title: '검증 교재 2-2', grade: '중2', semester: '2학기', curriculumId: 'M2-2' },
  problems: [q(9, 1, '1단원 01 성질'), q(9, 2, '1단원 01 성질'), q(10, 3, '1단원 01 성질'), q(12, 1, '1단원 02 활용')],
};
const byPage = Map.groupBy(bundle.problems, row => Number(row.page));
const pages = [...byPage.keys()].sort((a, b) => a - b);
const firstPage = byPage.get(pages[0]);

async function main() {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8').replace(/request\.auth\.uid == '[^']+'/, `request.auth.uid == '${owner}'`);
  const env = await initializeTestEnvironment({ projectId, firestore: { host, port, rules } });
  let browser;
  try {
    await env.clearFirestore();
    const admin = env.authenticatedContext(owner).firestore();
    const docs = {
      ['students/' + studentId]: { name: '검증 학생', classId: 'class-1', status: 'active', grade: '중2' },
      'classes/class-1': { name: '검증반', studentIds: [studentId], dayGroup: 'mon-wed' },
      'courses/course-1': { name: '중2-2', steps: [{ id: 'step-a', name: '첫 STEP' }] },
      ['practiceProgress/' + studentId]: { tracks: [{ id: 'track-1', book: '배정 교재', courseId: 'course-1', completedUnits: [], done: false }] },
      ['classRecords/class-1_' + date]: { [studentId]: { attendance: '출석', note: '기존 기록' } },
      ['officeBooks/bundle_' + bundle.book.id]: { title: bundle.book.title, kind: 'bundle', count: bundle.problems.length },
    };
    // 실제 등록 코드가 만드는 문서를 그대로 쓴다.
    for (const row of bundle.problems) docs['problems/' + row.id] = Bundle.bundleDocs(bundle.book, row, { url: 'https://img.invalid/a.png', key: 'k' }, null, date).problem;
    const entries = Object.entries(docs);
    for (let i = 0; i < entries.length; i += 400) {
      const batch = admin.batch();
      for (const [id, data] of entries.slice(i, i + 400)) batch.set(admin.doc(id), JSON.parse(JSON.stringify(data)));
      await batch.commit();
    }
    const problemDump = async () => JSON.stringify((await admin.collection('problems').get()).docs.map(doc => [doc.id, doc.data()]));
    const before = await problemDump();
    browser = await chromium.launch({ executablePath: process.env.MNM_CHROMIUM, args: ['--no-sandbox', '--no-proxy-server'] });
    const page = await browser.newPage({ viewport: { width: 800, height: 1100 }, deviceScaleFactor: process.env.MNM_SHOT ? 2 : 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), name = path.basename(url.pathname);
      if (url.origin === origin && name === 'index.html') return route.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(root, name), 'utf8')
        .replace('firebase.initializeApp(firebaseConfig);', `firebase.initializeApp({projectId:${JSON.stringify(projectId)}});`)
        .replace('const fsdb = firebase.firestore();', `const fsdb = firebase.firestore(); fsdb.useEmulator('${host}',${port},{mockUserToken:{sub:'${owner}'}});`) });
      if (url.origin === origin && /^\/[\w.-]+\.js$/.test(url.pathname) && fs.existsSync(path.join(root, name))) return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(root, name)) });
      if (url.hostname === 'www.gstatic.com' && name.startsWith('firebase-')) return route.fulfill({ contentType: 'application/javascript', body: name === 'firebase-auth-compat.js'
        ? `firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'${owner}'}});` : fs.readFileSync(path.join(sdk, name)) });
      return url.origin === origin ? route.continue() : route.abort();
    });
    await page.goto(origin + '/index.html');
    await page.evaluate(async ({ studentId, date }) => {
      session = { mode: 'director' };
      for (const name of ['students', 'classes', 'courses']) db[name] = (await fsdb.collection(name).get()).docs.map(doc => ({ id: doc.id, ...doc.data() }));
      db.practiceProgress[studentId] = (await fsdb.collection('practiceProgress').doc(studentId).get()).data();
      window.todayISO = window.academicTodayISO = () => date;
      document.getElementById('loginScreen').style.display = 'none';
      document.getElementById('appShell').style.display = 'block';
      document.getElementById('mainArea').innerHTML = renderPracticeTracks(studentId, date, 'class-1');
    }, { studentId, date });
    await page.getByRole('button', { name: '문항 O/X', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /문항 O\/X/ });
    await dialog.getByText(/등록 교재가 없습니다/).waitFor();
    await dialog.getByText('문제은행에 등록된 교재 연결').click();
    await dialog.getByRole('button', { name: '연결', exact: true }).click();
    await dialog.getByText(`연결 완료 · ${bundle.problems.length}문항.`, { exact: false }).waitFor();
    assert.equal((await admin.collection('textbooks').get()).size, 1);
    // 다시 눌러도 교재나 연결이 늘지 않는다.
    await dialog.getByRole('button', { name: '연결', exact: true }).click();
    await dialog.getByText('문제은행 문항을 확인하는 중…').waitFor({ state: 'hidden' });
    assert.equal((await admin.collection('textbooks').get()).size, 1);
    assert.equal((await admin.collection('problemSources').get()).size, 1);
    // 문항이 있는 쪽 범위가 미리 채워지고, 문항이 없는 쪽은 전체 쪽수에 들어가지 않는다.
    await dialog.getByRole('button', { name: '범위·STEP 설정' }).click();
    await page.getByRole('dialog', { name: /개념회독 학습 범위/ }).getByRole('button', { name: '범위 저장' }).click();
    await dialog.getByText(new RegExp(`완료 0/${pages.length}쪽`)).waitFor();
    // 단원을 고르면 시작 쪽이 채워진다.
    await dialog.getByLabel('단원 찾기').selectOption({ index: 1 });
    assert.equal(await dialog.getByLabel('PDF 쪽', { exact: true }).inputValue(), String(pages[0]));
    const load = () => dialog.getByRole('button', { name: '문항 불러오기', exact: true }).click();
    const save = () => dialog.getByRole('button', { name: 'O/X 저장', exact: true }).click();
    await load();
    await dialog.getByText(`0/${firstPage.length}문항 풀이`, { exact: false }).waitFor();
    assert.equal(await dialog.locator('select[data-mark]').count(), firstPage.length);
    await dialog.getByRole('button', { name: '미풀이 전체 O' }).click();
    await dialog.locator('select[data-mark]').first().selectOption('X');
    await save();
    await dialog.getByText(new RegExp(`새 풀이 ${firstPage.length}문항.*쪽 완료`)).waitFor();
    await dialog.getByText(`최초 정답 ${firstPage.length - 1} · 남은 오답 1`, { exact: false }).waitFor();
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT });
    // 다시 풀어 또 틀림 → 다시 풀어 맞음. 최초 X는 남고 횟수는 두 번이다.
    await dialog.locator('select[data-mark]').first().selectOption('retry:X');
    await save();
    await dialog.getByText(/오답 정정 1문항 · 실수 고침 0문항/).waitFor();
    await dialog.getByRole('button', { name: '틀린 문항 모두 정정 O' }).click();
    await save();
    await dialog.getByText('남은 오답 0', { exact: false }).waitFor();
    const rows = (await admin.collection('textbookPageResults').get()).docs.map(doc => doc.data());
    assert.equal(rows.length, 1);
    const marks = Object.values(rows[0].marks);
    assert.equal(marks.length, firstPage.length);
    assert.deepEqual(Object.keys(rows[0].marks).sort(), firstPage.map(row => row.id).sort());
    const wrong = marks.find(row => row.firstMark === 'X');
    assert.deepEqual([wrong.mark, wrong.retries.map(row => row.mark)], ['O', ['X', 'O']]);
    const record = (await admin.doc('classRecords/class-1_' + date).get()).data()[studentId];
    assert.equal(record.note, '기존 기록');
    const { firstCount, firstCorrect, retryCount, retryCorrect } = Object.values(record.textbookProgress)[0];
    assert.deepEqual([firstCount, firstCorrect, retryCount, retryCorrect], [firstPage.length, firstPage.length - 1, 2, 1]);
    // 유형회독은 별도 기록으로 시작한다.
    await dialog.getByLabel('회독', { exact: true }).selectOption('practice');
    await load();
    await dialog.getByText(`0/${firstPage.length}문항 풀이`, { exact: false }).waitFor();
    // 일부만 등록된 교재: 등록된 문항을 다 풀어도 쪽·교재 완료가 되지 않는다. 등록 전 쪽은 안내만 한다.
    if (!process.env.MNM_BUNDLE) {
      const totals = { 9: 3, 10: 1, 11: 2, 12: 1 };
      await admin.doc('officeBooks/bundle_QA22').set({ total: 7, held: 3, pageTotals: totals, partial: true }, { merge: true });
      await admin.doc('problemHolds/QA22-9-9').set({ bookId: 'QA22', status: 'held' });
      const student = env.authenticatedContext('qa-other').firestore();
      for (const path of ['problemHolds/QA22-9-9', 'problems/' + firstPage[0].id, 'problemKeys/' + firstPage[0].id]) await assert.rejects(student.doc(path).get(), /permission|PERMISSION/);
      await dialog.locator('[data-bank]').evaluate(el => { el.open = false; });
      await page.evaluate(() => document.querySelector('dialog[open]')?.close());
      await page.evaluate(({ studentId, date }) => window.textbookPageProgress.open(studentId, 'track-1', date, 'class-1'), { studentId, date });
      await dialog.getByLabel('교재 판본').selectOption({ index: 1 });
      await dialog.getByText('문제은행에 등록된 교재 연결').click();
      assert.match(await dialog.locator('[data-bank-select]').innerText(), /4\/7문항 \(부분 등록\)/);
      await dialog.getByRole('button', { name: '연결', exact: true }).click();
      await dialog.getByText(/교재 전체 7문항 중 일부만 등록되어 있어/).waitFor();
      await dialog.getByLabel('회독', { exact: true }).selectOption('practice');
      await dialog.getByRole('button', { name: '범위·STEP 설정' }).click();
      await page.getByRole('dialog', { name: /유형회독 학습 범위/ }).getByRole('button', { name: '범위 저장' }).click();
      await dialog.getByText(/완료 0\/4쪽/).waitFor();
      for (const pdf of [9, 10, 12]) {
        await dialog.getByLabel('PDF 쪽', { exact: true }).fill(String(pdf));
        await load();
        await dialog.getByRole('button', { name: '미풀이 전체 O' }).click();
        if (pdf === 9) assert.equal(await dialog.locator('input[name=reviewed]').isDisabled(), true);
        await save();
        await dialog.getByText(pdf === 9 ? /이 쪽 전체 3문항 중 2문항만 등록됨/ : /쪽 완료/).waitFor();
      }
      await dialog.getByLabel('PDF 쪽', { exact: true }).fill('11');
      await load();
      await dialog.getByText('이 쪽의 2문항은 정답 확인이 끝나지 않아 아직 등록되지 않았습니다', { exact: false }).waitFor();
      await dialog.getByText(/완료 2\/4쪽/).waitFor();
      assert.equal(await dialog.locator('[data-make-report]').count(), 0);
      const saved = (await admin.collection('textbookPageResults').get()).docs;
      for (const doc of saved) if (doc.data().round === 'practice') await doc.ref.delete();
      await admin.doc('problemHolds/QA22-9-9').delete();
      await page.evaluate(() => document.querySelector('dialog[open]')?.close());
      await page.evaluate(({ studentId, date }) => window.textbookPageProgress.open(studentId, 'track-1', date, 'class-1'), { studentId, date });
      await dialog.getByLabel('교재 판본').selectOption({ index: 1 });
      await dialog.getByLabel('회독', { exact: true }).selectOption('practice');
      await dialog.getByLabel('PDF 쪽', { exact: true }).fill('10');
      firstPage.splice(0, firstPage.length, ...byPage.get(10));
      await load();
      await dialog.getByText('0/1문항 풀이', { exact: false }).waitFor();
    }
    // 등록 문항이 그 사이 바뀌면 저장을 막는다.
    await admin.doc('problems/' + firstPage[0].id).update({ sourceProblemNo: '999' });
    await dialog.getByRole('button', { name: '미풀이 전체 O' }).click();
    await save();
    await dialog.getByText('검수 문항이 변경되었습니다', { exact: false }).waitFor();
    assert.equal((await admin.collection('textbookPageResults').get()).size, 1);
    await admin.doc('problems/' + firstPage[0].id).update({ sourceProblemNo: String(firstPage[0].no) });
    assert.equal(await problemDump(), before);
    // 모든 쪽이 번호 충돌 없이 불려오는지 확인한다.
    const loaded = await page.evaluate(async id => (await fsdb.collection('problems').where('sourceId', '==', id).get()).docs.map(doc => [doc.id, doc.data().sourcePage]), bundle.book.id);
    assert.equal(loaded.length, bundle.problems.length);
    assert.deepEqual(errors, []);
    console.log(`PASS 문제은행 교재 연결 · ${bundle.problems.length}문항 ${pages.length}쪽 · 최초/다시 풀이 분리 · 중복 연결 없음 · 등록 문항 변경 0건`);
  } finally {
    await browser?.close();
    await env.cleanup();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
