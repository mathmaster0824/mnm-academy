/* 반 페이지 숙제 현황: 날짜 옆 📷 버튼으로 그날 올린 숙제·풀이 과정·타이머 사진 확인 (가짜 Firestore). 실행: node tests/class-hw-photos.test.js */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log(`CLS-HW-PHOTO ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
const LESSON = '2026-12-30', TODAY = '2026-12-30';
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());
  await page.route(/gstatic\.com\/firebasejs/, r => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, r => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  await page.evaluate(({ LESSON, TODAY }) => {
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' }; window.todayISO = () => TODAY;
    db.students = [{ id: 'stu_A', name: '도준', code: '1', classId: 'cls_x', status: 'active', grade: '중1' }];
    db.classes = [{ id: 'cls_x', name: 'X반', dayGroup: 'mon-wed', studentIds: ['stu_A'] }];
    homeworkRecentLoadState = 'ready'; homeworkRecentStart = '2026-12-01'; homeworkKnownDates.clear(); homeworkKnownStudents.clear();
    const img = t => 'data:image/jpeg;base64,' + t;
    db.submissions = {
      'stu_A_2026-12-28': { studentId: 'stu_A', classId: 'cls_x', date: '2026-12-28', submittedAt: '2026-12-28T10:00:00Z', status: '확인', hwPhotos: [img('H1'), img('H2')], practicePhotos: [img('P1')], timerPhotos: [img('T1')] },
      'stu_A_2026-12-29': { studentId: 'stu_A', classId: 'cls_x', date: '2026-12-29', status: '확인', photos: [img('OLD1')] },
      'stu_A_2026-12-27': { studentId: 'stu_A', classId: 'cls_x', date: '2026-12-27', status: '확인', hwPhotos: [] } };
    window.render = () => { document.getElementById('mainArea').innerHTML = renderClassRow(db.classes[0], db.students[0], LESSON, {}, '', '', false); }; render();
  }, { LESSON, TODAY });
  check('사진이 있는 날짜(12/28, 12/29)에 📷 버튼이 생김', (await page.locator('button.hw-photos').count()) === 2 && true);
  await page.evaluate(() => { db.submissions['stu_A_2026-12-29'].photos = []; render(); });
  check('사진 없는 날(12/29 비움)은 버튼이 없다', (await page.locator('button.hw-photos').count()) === 1);
  await page.evaluate(() => { db.submissions['stu_A_2026-12-29'].photos = ['data:image/jpeg;base64,OLD1']; render(); });
  check('버튼에 사진 장수 표시(숙제2+풀이1+타이머1=4장)', /4/.test(await page.locator('button.hw-photos[data-hwphotos="2026-12-28"]').textContent()));
  // 눌러서 열기: 숙제→풀이→타이머 순서, 이름표 표시
  await page.locator('button.hw-photos[data-hwphotos="2026-12-28"]').click();
  const o = await page.evaluate(() => ({ open: document.getElementById('lightbox').style.display === 'flex', n: lbArray.length, first: lbArray[0].slice(-2), counter: document.getElementById('lbCounter').textContent }));
  check('누르면 확대창이 열리고 4장, 첫 장은 숙제 사진·이름표 표시', o.open && o.n === 4 && o.first === 'H1' && /숙제 사진 · 1 \/ 4/.test(o.counter), JSON.stringify(o));
  const o2 = await page.evaluate(() => { lbIndex = 2; showLightboxImage(); const c = document.getElementById('lbCounter').textContent; lbIndex = 3; showLightboxImage(); return [c, document.getElementById('lbCounter').textContent]; });
  check('3번째는 풀이 과정, 4번째는 타이머 이름표', /풀이 과정/.test(o2[0]) && /타이머/.test(o2[1]), JSON.stringify(o2));
  // 예전 기록(photos)도 보임
  await page.evaluate(() => { document.getElementById('lightbox').style.display = 'none'; }); await page.locator('button.hw-photos[data-hwphotos="2026-12-29"]').click();
  check('예전 방식(photos) 기록도 열림', await page.evaluate(() => lbArray.length === 1 && lbArray[0].endsWith('OLD1')));
  // 날짜 배지의 인증/미인증 전환은 그대로, 사진 버튼 클릭은 인증 상태를 바꾸지 않음
  const before = await page.evaluate(() => JSON.stringify(db.submissions['stu_A_2026-12-28'].status));
  await page.evaluate(() => { document.getElementById('lightbox').style.display = 'none'; }); await page.locator('button.hw-photos[data-hwphotos="2026-12-28"]').click();
  check('사진 보기는 인증 상태를 바꾸지 않음', (await page.evaluate(() => JSON.stringify(db.submissions['stu_A_2026-12-28'].status))) === before);
  check('날짜 배지(인증 전환 버튼)는 그대로 존재', (await page.locator('button.hw-verify').count()) >= 1);
  // 해설 사진 확대(이름표 초기화): 다른 확대 후엔 이름표가 남지 않음
  await page.evaluate(() => { openLightbox('data:image/jpeg;base64,ZZ'); });
  check('다른 사진을 열면 이전 이름표가 남지 않음', (await page.evaluate(() => document.getElementById('lbCounter').textContent)) === '');
  // 학생(원장 아님)에게는 버튼 없음
  await page.evaluate(() => { session = { mode: 'student', studentId: 'stu_A' }; render(); });
  check('원장이 아니면 사진 버튼이 없다', (await page.locator('button.hw-photos').count()) === 0);
  check('브라우저 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter(x => !x).length; console.log(`CLS-HW-PHOTO SUMMARY total=${results.length} pass=${results.length - f} fail=${f}`); process.exit(f ? 1 : 0);
})();
