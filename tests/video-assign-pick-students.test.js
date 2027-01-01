/* 동영상 과제 배정: 받을 학생 체크(전원/일부/1명). Playwright + 메모리 Firestore 가짜. 실행: node tests/video-assign-pick-students.test.js */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log(`VID-PICK ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
const D = '2026-11-02';
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  await page.route(/gstatic\.com\/firebasejs/, r => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, r => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  const setup = () => page.evaluate((D) => {
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' }; window.todayISO = () => D;
    db.students = ['가', '나', '다', '라'].map((n, i) => ({ id: 'stu_' + i, name: n + '학생', code: String(i), classId: 'cls_x', status: i === 3 ? 'withdrawn' : 'active', grade: '초5' }));
    db.classes = [{ id: 'cls_x', name: 'X반', dayGroup: 'mon-wed', studentIds: ['stu_0', 'stu_1', 'stu_2', 'stu_3'] }]; window.__store.classes = { cls_x: db.classes[0] };
    db.courses = [{ id: 'c5', name: '[초등] 초5-1학기', order: 1 }];
    db.videos = [1, 2].map(i => ({ id: 'v' + i, title: '영상' + i, url: 'https://m/' + i, courseId: 'c5', videoType: '개념', unit: 'U1' }));
    window.__store.classRecords = {}; db.classRecords = {}; currentSubState._vidBulkPick = {};
    currentSubState._vidAssignDraft = { ['cls_x_' + D + '___class_all__']: { type: '개념', courseId: 'c5', book: '', unit: '', checked: { v1: true } } };
    window.openConfirm = (t, m, f) => { window.__confirm = t + '|' + m; f(); };
    window.render = () => { document.getElementById('mainArea').innerHTML = '<div id="host">' + renderBulkVideoStudentPick('cls_x', D) + renderVideoAssignPicker('cls_x', D, '__class_all__') + '</div>'; }; render();
  }, D);
  const saved = s => page.evaluate(([s, D]) => ((window.__store.classRecords['cls_x_' + D] || {})[s]?.videoAssignments || []).map(v => v.title), [s, D]);
  const btn = page.locator('.vid-add-btn');
  await setup();
  check('학생 이름 체크 칸이 보이고(퇴원생 제외 3명) 기본은 전원 선택', (await page.locator('[data-bulk-stu] input:checked').count()) === 3 && (await page.locator('[data-bulk-stu]').count()) === 3);
  check('버튼이 "반 전체 3명 배정"', /반 전체 3명/.test(await btn.innerText()), await btn.innerText());
  await page.locator('[data-bulk-stu="stu_1"] input').uncheck();
  check('1명 해제 → 2명 배정 표시, 반 전체 문구 사라짐', /2명 배정/.test(await btn.innerText()) && !/반 전체/.test(await btn.innerText()), await btn.innerText());
  await page.locator('[data-bulk-stu="stu_1"] input').check();
  await page.locator('button', { hasText: '전체 해제' }).click();
  check('전체 해제 → 0명이고 버튼 비활성', (await btn.isDisabled()) && (await page.locator('[data-bulk-stu] input:checked').count()) === 0);
  await page.locator('[data-bulk-stu="stu_2"] input').check(); await page.locator('[data-bulk-stu="stu_0"] input').check();
  await btn.click(); await page.waitForTimeout(600);
  check('가·다 2명에게만 저장, 나는 저장 안 됨', (await saved('stu_0')).length === 1 && (await saved('stu_2')).length === 1 && (await saved('stu_1')).length === 0, JSON.stringify([await saved('stu_0'), await saved('stu_1'), await saved('stu_2')]));
  check('확인창에 선택한 학생 이름이 나옴', /선택한 학생/.test(await page.evaluate(() => window.__confirm)) && /가학생, 다학생/.test(await page.evaluate(() => window.__confirm)), await page.evaluate(() => window.__confirm));
  check('퇴원생은 저장 안 됨', (await saved('stu_3')).length === 0);
  // 1명만
  await setup(); await page.locator('button', { hasText: '전체 해제' }).click(); await page.locator('[data-bulk-stu="stu_1"] input').check();
  await btn.click(); await page.waitForTimeout(600);
  check('1명만 선택해서 배정', (await saved('stu_1')).length === 1 && (await saved('stu_0')).length === 0 && (await saved('stu_2')).length === 0);
  // 전원
  await setup(); await btn.click(); await page.waitForTimeout(600);
  check('기본(전원)은 3명 모두 저장, 확인창 제목은 "반 전체"', (await saved('stu_0')).length + (await saved('stu_1')).length + (await saved('stu_2')).length === 3 && /^반 전체/.test(await page.evaluate(() => window.__confirm)));
  check('브라우저 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter(x => !x).length; console.log(`VID-PICK SUMMARY total=${results.length} pass=${results.length - f} fail=${f}`); process.exit(f ? 1 : 0);
})();
