/* 단원을 고르면 그 단원의 [모션]이 모두 체크되고, 일부만 남겨 내거나 전체 선택·해제를 할 수 있는지. Playwright + 메모리 Firestore 가짜. */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(ok); console.log(`VID-UNIT ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => d.accept());
  await page.route(/gstatic\.com\/firebasejs/, (r) => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, (r) => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  const setup = (dup) => page.evaluate((dup) => {
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' }; window.todayISO = () => '2026-11-02';
    db.students = [1, 2].map((n) => ({ id: 'stu_' + n, name: '가짜' + n, code: String(n), classId: 'cls_x', status: 'active', grade: '초5' }));
    db.classes = [{ id: 'cls_x', name: 'X반', dayGroup: 'mon-wed', studentIds: ['stu_1', 'stu_2'] }]; window.__store.classes = { cls_x: db.classes[0] };
    db.courses = [{ id: 'c5', name: '[초등] 초5-1학기', order: 1 }];
    const mo = (u, n, p) => Array.from({ length: n }, (_, i) => ({ id: p + (i + 1), title: `[모션] ${u} ${i + 1}. 개념`, url: `https://m/${p}?c=${i + 1}`, courseId: 'c5', videoType: '개념', unit: u }));
    db.videos = [...mo('Unit 1', 5, 'a').reverse(), ...mo('Unit 6', 10, 'f').reverse(), { id: 'old', title: '예전 영상', url: 'https://y/1', courseId: 'c5', videoType: '개념', unit: 'Unit 1' }, { id: 'o2', title: '모션 없는 단원', url: 'https://y/2', courseId: 'c5', videoType: '개념', unit: 'Unit 9' }];
    window.__store.classRecords = {}; db.classRecords = {}; window.__who = dup;
    currentSubState._vidAssignDraft = { ['cls_x_2026-11-02_' + dup]: { type: '개념', courseId: 'c5', book: '', unit: '', checked: {} } };
    window.render = () => { document.getElementById('mainArea').innerHTML = '<div id="host">' + renderVideoAssignPicker('cls_x', '2026-11-02', window.__who) + '</div>'; }; window.render();
  }, dup);
  const unit = (u) => page.locator('#host select').nth(2).selectOption(u);
  const n = () => page.locator('#host input[type=checkbox]:checked').count(), btn = page.locator('.vid-add-btn');
  const saved = (s) => page.evaluate((s) => ((window.__store.classRecords['cls_x_2026-11-02'] || {})[s]?.videoAssignments || []).map((v) => v.title), s);
  await setup('stu_1');
  check('단원 고르기 전에는 아무것도 체크되지 않음', (await n()) === 0);
  await unit('Unit 1');
  check('1단원 선택: 모션 5개 전부 체크, 예전 영상은 체크 안 됨', (await n()) === 5 && (await btn.innerText()).includes('5개') && !(await page.getByLabel('예전 영상').isChecked()));
  await btn.click(); await page.waitForTimeout(300);
  check('그대로 추가: 5개 전부 숙제로 저장', (await saved('stu_1')).length === 5, JSON.stringify(await saved('stu_1')));
  await setup('stu_2'); await unit('Unit 1');
  await page.getByLabel('Unit 1 2. 개념').uncheck(); await page.getByLabel('Unit 1 4. 개념').uncheck();
  check('2개 해제하면 버튼에 3개', (await btn.innerText()).includes('3개'));
  await btn.click(); await page.waitForTimeout(300);
  { const L = (await saved('stu_2')).map((t) => t.match(/ (\d+)\./)[1]).sort().join(); check('고른 3개만 숙제로 저장', L === '1,3,5', L); }
  await page.locator('[data-vid-none]').click(); check('전체 해제', (await n()) === 0);
  await page.locator('[data-vid-all]').click(); check('전체 선택(예전 영상 포함 6개)', (await n()) === 6);
  await unit('Unit 9'); check('모션이 없는 단원은 예전처럼 빈 선택', (await n()) === 0);
  await unit('Unit 6');
  { const T = await page.locator('#host label').allInnerTexts(); check('개념 10개가 1, 2, … 10 순서', T.map((t) => t.match(/ (\d+)\./)[1]).join() === '1,2,3,4,5,6,7,8,9,10', T.join('|')); }
  await page.evaluate(() => { for (const k of Object.keys(window.__store)) if (k !== 'classes') window.__store[k] = {}; });
  await setup('__class_all__'); await unit('Unit 1');
  check('반 전체: 5개 · 2명 배정으로 표시', /5개.*2명/.test(await btn.innerText()), await btn.innerText());
  await page.evaluate(() => { window.openConfirm = (t, m, f) => f(); }); await btn.click(); await page.waitForTimeout(600);
  check('반 전체: 두 학생 모두 5개 저장', (await saved('stu_1')).length === 5 && (await saved('stu_2')).length === 5);
  if (process.env.SHOT) { await setup('stu_1'); await unit('Unit 1'); await page.locator('#host').screenshot({ path: process.env.SHOT }); }
  check('페이지 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter((x) => !x).length;
  console.log(f ? `VID-UNIT FAIL ${f}/${results.length}` : `VID-UNIT OK ${results.length}/${results.length}`); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
