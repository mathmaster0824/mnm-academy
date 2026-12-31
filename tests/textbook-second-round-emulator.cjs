// 2회독: '익힘책 2회독' 배정이 1회독 익힘책의 오답 기록에 이어지고, 오답을 모두 다시 풀면 비교 보고서 초안이 한 번만 생기는지 확인한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const Bundle = require('../office/office-bundle.js');

const projectId = 'demo-mnm-second-round';
const [host, portText] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:19481').split(':');
const port = Number(portText), origin = `http://${host}:${port}`, root = path.resolve(__dirname, '..');
const sdk = path.dirname(require.resolve('firebase/package.json'));
const owner = 'qa-bank-director', studentId = 'qa-student', date = '2026-12-14';
const q = (page, no, group) => ({ id: `QA22-${page}-${no}`, page, no, group, type: 'mc', answer: '1', middleUnit: '이등변삼각형', majorUnit: '도형의 성질', difficulty: 2, points: 1 });
const bundle = { book: { id: 'QA22', title: '검증 익힘책', grade: '중2', semester: '2학기', curriculumId: 'M2-2' },
  problems: [q(9, 1, '1단원 01 성질'), q(9, 2, '1단원 01 성질'), q(10, 3, '1단원 01 성질'), { ...q(12, 1, '2단원 01 활용'), middleUnit: '닮음' }] };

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
      'courses/course-1': { name: '[중등] 중2-2학기', steps: [{ id: 'step-a', name: '첫 STEP' }] },
      ['practiceProgress/' + studentId]: { tracks: [{ id: 'first', book: '익힘책', courseId: 'course-1', done: false }, { id: 'second', book: '익힘책 2회독', courseId: 'course-1', done: false },
        { id: 'drill', book: '연산책', courseId: 'course-1', done: false }, { id: 'lost', book: '일품 2회독', courseId: 'course-1', done: false }] },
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
    const dialog = page.getByRole('dialog', { name: /문항 O\/X/ });
    const open = track => page.evaluate(([student, track, date]) => textbookPageProgress.open(student, track, date, 'class-1'), [studentId, track, date]);
    const click = name => dialog.getByRole('button', { name, exact: true }).click();
    const results = async () => (await admin.collection('textbookPageResults').get()).docs.map(doc => doc.data());
    const reports = async () => (await admin.collection('learningReports').get()).docs.map(doc => doc.data());
    const grade = async (pdfPage, wrong = []) => {
      await dialog.getByLabel('PDF 쪽', { exact: true }).fill(String(pdfPage));
      await click('문항 불러오기');
      await dialog.getByText('PDF ' + pdfPage + '쪽', { exact: false }).last().waitFor();
      await click('미풀이 전체 O');
      for (const no of wrong) await dialog.getByLabel(no + '번 O/X', { exact: true }).selectOption('X');
      await click('O/X 저장');
      await dialog.getByRole('status').first().getByText(/저장 · 새 풀이/).waitFor();
    };
    await open('second');
    await dialog.getByText(/1회독 ‘익힘책’의 채점 기록이 없습니다/).waitFor();
    await open('first');
    await dialog.getByText('문제은행에 등록된 교재 연결').click();
    await click('연결');
    await dialog.getByText('연결 완료', { exact: false }).waitFor();
    // 회독 구분(개념·유형)과 무관하므로 유형회독으로 채점해도 이어져야 한다.
    await dialog.getByLabel('회독', { exact: true }).selectOption('practice');
    await click('범위·STEP 설정');
    await page.getByRole('dialog', { name: /유형회독 학습 범위/ }).getByRole('button', { name: '범위 저장' }).click();
    await dialog.getByText(/완료 0\/3쪽/).waitFor();
    await grade(9, [2]); await grade(10);
    assert.equal((await reports()).length, 0);
    await grade(12, [1]);
    await dialog.getByText('최초 오답 2 · 해결 0 · 재오답 0 · 재풀이 전 2', { exact: false }).waitFor();
    assert.equal((await reports()).length, 0);
    // 당일 정정(12쪽 1번 → O)을 해도 2회독 대상에서 빠지지 않고 보고서도 생기지 않는다.
    await click('틀린 문항 모두 정정 O');
    await click('O/X 저장');
    await dialog.getByText(/오답 정정 1문항/).waitFor();
    await dialog.getByText('최초 오답 2 · 해결 0 · 재오답 0 · 재풀이 전 2', { exact: false }).waitFor();
    assert.equal((await reports()).length, 0);
    const saved = JSON.stringify((await results()).map(row => row.identity));
    // 1회독을 완료 처리한 뒤 '익힘책 2회독'을 연다.
    await page.evaluate(id => { db.practiceProgress[id].tracks[0].done = true; }, studentId);
    await open('second');
    await dialog.getByText('1회독 ‘익힘책’의 오답 2문항을 이어서 풉니다.').waitFor();
    assert.equal(await dialog.locator('[data-retry]').count(), 2);
    await dialog.getByText('1회독에서 정정함', { exact: false }).waitFor();
    await dialog.getByLabel('PDF 9쪽 2번 재풀이').selectOption('second:O');
    await click('재풀이 저장');
    await dialog.getByText('재풀이 1문항 저장', { exact: true }).waitFor();
    assert.equal((await reports()).length, 0);
    await dialog.getByLabel('PDF 12쪽 1번 재풀이').selectOption('second:X');
    await click('재풀이 저장');
    await dialog.getByText('재풀이 1문항 저장 · 비교 보고서 초안을 만들었습니다.', { exact: true }).waitFor();
    await dialog.getByText('미해결 오답 1문항', { exact: false }).waitFor();
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT });
    const rows = await results();
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.trackId === 'first' && row.round === 'practice'));
    assert.equal(JSON.stringify(rows.map(row => row.identity)), saved);
    assert.deepEqual(rows.flatMap(row => Object.values(row.marks)).filter(row => row.firstMark === 'X').map(row => row.retries.map(item => (item.pass || 1) + item.mark).join('')).sort(), ['1O2X', '2O']);
    let [report] = await reports();
    assert.equal(report.type, 'bookCompare');
    const { 전체문항수, 최초오답수, 최초오답률, 해결문항수, 오답해결률, 재오답문항수, 재오답률, 보완영역 } = report.values;
    assert.deepEqual([전체문항수, 최초오답수, 최초오답률, 해결문항수, 오답해결률, 재오답문항수, 재오답률, 보완영역], [4, 2, '50%', 1, '50%', 1, '50%', '· 닮음: 미해결 오답 1문항']);
    // 원장이 고친 초안은 채점이 바뀌어도 그대로이고, 보고서는 늘지 않는다.
    await click('보고서 초안 보기');
    assert.equal(await dialog.getByLabel('원장 종합 피드백').inputValue(), '전체 4문항 중 2문항을 처음에 맞혔습니다(50%). 처음 틀린 2문항을 2회독으로 다시 풀어 1문항을 해결했습니다. 다시 틀린 문항은 1개이며, 닮음 단원에 가장 많습니다(1문항).');
    await dialog.getByLabel('원장 종합 피드백').fill('꾸준히 잘했습니다.');
    await click('수정 내용 저장');
    await dialog.getByText('보고서를 저장했습니다.').waitFor();
    if (process.env.MNM_SHOT) await page.screenshot({ path: process.env.MNM_SHOT.replace('.png', '2.png') });
    await dialog.getByLabel('PDF 쪽', { exact: true }).fill('12');
    await click('문항 불러오기');
    await dialog.getByLabel('1번 O/X', { exact: true }).selectOption('fix:O');
    await click('O/X 저장');
    await dialog.getByText(/실수 고침 1문항/).waitFor();
    [report] = await reports();
    assert.equal((await reports()).length, 1);
    assert.deepEqual([report.status, report.values.종합피드백, report.values.재오답문항수], ['edited', '꾸준히 잘했습니다.', 1]);
    await click('보고서 초안 보기');
    await click('기록으로 다시 계산');
    await dialog.getByText('보고서를 저장했습니다.').waitFor();
    [report] = await reports();
    assert.deepEqual([report.values.종합피드백, report.values.재오답문항수, report.values.오답해결률], ['꾸준히 잘했습니다.', 0, '100%']);
    assert.equal(report.values.보완영역, '');
    // 1회독 배정이 없는 2회독은 짐작해서 연결하지 않는다.
    await open('lost');
    await dialog.getByText('1회독 ‘일품’ 배정을 찾지 못해 오답을 연결할 수 없습니다.').waitFor();
    // 2회독 대상이 아닌 연산책은 오답이 있어도 1회독 완료 때 기본 보고서를 만든다.
    await open('drill');
    await dialog.getByLabel('교재 판본').selectOption({ index: 1 });
    await dialog.getByRole('option', { name: '문제은행', exact: true }).waitFor({ state: 'attached' });
    await dialog.getByLabel('회독', { exact: true }).selectOption('practice');
    await grade(9, [1]); await grade(10); await grade(12);
    const basic = (await reports()).filter(row => row.type === 'bookDone');
    assert.equal(basic.length, 1);
    assert.deepEqual([basic[0].trackId, basic[0].values.최초정답률, basic[0].values.보완영역], ['drill', 75, '· 이등변삼각형: 최초 오답 1문항']);
    assert.equal(await dialog.getByRole('button', { name: /오답 다시 풀이/ }).count(), 0);
    // 4종 점검: 교재 보고서를 실제 기록으로 미리 만들되 아무것도 저장하지 않는다.
    const stored = JSON.stringify(await reports());
    const seen = await page.evaluate(async id => { const saved = (await fsdb.doc('practiceProgress/' + id).get()).data(); db.practiceProgress[id] = saved; return textbookPageProgress.previewReports([{ id, name: '점검' }]); }, studentId);
    assert.deepEqual(seen.map(row => [row.type, Boolean(row.values)]).sort(), [['bookCompare', true], ['bookDone', true]]);
    assert.equal(JSON.stringify(await reports()), stored);
    const daily = (await admin.doc('classRecords/class-1_' + date).get()).data()[studentId];
    assert.equal(daily.note, '기존 기록');
    // 채점을 저장하면 그날 유형학습 진도로 이어지고, 직접 적는 칸(lanes)은 만들지 않는다.
    assert.equal(daily.lanes, undefined);
    const linked = await page.evaluate(row => mrLessonLanes(row), daily);
    assert.equal(linked.practice.auto, true);
    assert.ok([linked.practice.stepLabelSnapshot, ...linked.practice.extraStepLabelSnapshots].includes('닮음'));
    assert.equal(linked.concept.auto, undefined);
    assert.equal(await problemDump(), before);
    assert.deepEqual(errors, []);
    console.log('PASS 2회독 → 1회독 오답 연결 · 오답만 재풀이 · 완료 시 비교 보고서 1회 · 원장 수정 보존 · 대상 외 교재 기본 보고서 · 등록 문항 변경 0건');
  } finally {
    await browser?.close();
    await env.cleanup();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
