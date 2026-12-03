/* KMM 보강 목록 '삭제'(목록에서만 제외, 점수 기록 보존, 되돌리기) (가짜 Firestore). 실행: node tests/kmm-makeup-delete.test.js */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log(`KMM-DEL ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route(/gstatic\.com\/firebasejs/, r => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, r => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  const r = await page.evaluate(async () => {
    const o = {};
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' };
    db.classes = []; db.students = [{ id: 'a', name: '안수한', grade: '중2', status: 'active' }, { id: 'b', name: '김보강', grade: '중2', status: 'active' }];
    db.kmm = [{ id: 'k1', studentId: 'a', date: '2026-11-20', score: 40, range: '1~3' }, { id: 'k0', studentId: 'a', date: '2026-10-01', score: 30 }, { id: 'k2', studentId: 'b', date: '2026-11-20', score: 50 }];
    const updates = []; window.fsUpdate = async (c, id, d) => { updates.push([c, id, d]); return true; };
    window.render = () => { document.getElementById('mainArea').innerHTML = renderKmmMakeup(); }; render();
    const txt = () => document.getElementById('mainArea').textContent;
    o.before = txt().includes('안수한') && txt().includes('김보강'); o.delBtns = document.querySelectorAll('[data-kmm-del]').length;
    // 취소하면 아무 일도 없음
    window.confirm = () => false; document.querySelector('[data-kmm-del="a"]').click(); await new Promise(r => setTimeout(r, 50));
    o.cancelNoWrite = updates.length === 0 && txt().includes('안수한');
    // 확인하면 보강 목록에서만 빠지고 점수 기록은 안 지워짐
    let msg = ''; window.confirm = m => { msg = m; return true; };
    document.querySelector('[data-kmm-del="a"]').click(); await new Promise(r => setTimeout(r, 80));
    o.writes = JSON.stringify(updates.map(u => [u[0], u[1], Object.keys(u[2]).sort().join(',')]));
    o.onlyFlag = updates.length === 1 && updates[0][0] === 'kmm' && updates[0][1] === 'k1' && updates[0][2].makeupDismissed === true;
    o.keptRecords = db.kmm.length === 3 && db.kmm.find(k => k.id === 'k1').score === 40;
    o.msgOk = /점수 기록은 지워지지 않아요/.test(msg);
    const activeText = document.getElementById('mainArea').querySelectorAll('.card'); 
    o.removedFromActive = !document.querySelector('[data-kmm-del="a"]') && !!document.querySelector('[data-kmm-del="b"]');
    o.inDismissedList = !!document.querySelector('[data-kmm-dismissed="a"]');
    // 되돌리기
    document.querySelector('[data-kmm-dismissed="a"] button').click(); await new Promise(r => setTimeout(r, 80));
    o.restored = !!document.querySelector('[data-kmm-del="a"]') && !document.querySelector('[data-kmm-dismissed="a"]') && updates[1][2].makeupDismissed === false;
    // 제외 후 새 점수(미달)가 입력되면 다시 올라옴
    db.kmm.find(k => k.id === 'k1').makeupDismissed = true; db.kmm.push({ id: 'k3', studentId: 'a', date: '2026-12-01', score: 45 }); render();
    o.newScoreBack = !!document.querySelector('[data-kmm-del="a"]');
    return o;
  });
  check('삭제 버튼이 각 학생 줄에 표시', r.before && r.delBtns === 2, JSON.stringify(r));
  check('확인창에서 취소하면 저장 안 함', r.cancelNoWrite, JSON.stringify(r));
  check('확인하면 해당 KMM 기록에 제외 표시만 저장(다른 필드·다른 문서 변경 없음)', r.onlyFlag, r.writes);
  check('KMM 점수 기록은 하나도 지워지지 않음', r.keptRecords, '');
  check('확인창에 점수 기록 보존 안내', r.msgOk, '');
  check('목록에서 빠지고 다른 학생은 그대로, 제외 목록에 표시', r.removedFromActive && r.inDismissedList, JSON.stringify(r));
  check('되돌리기하면 다시 보강 목록', r.restored, JSON.stringify(r));
  check('제외 후 새 미달 점수가 입력되면 다시 올라옴', r.newScoreBack, '');
  check('브라우저 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter(x => !x).length; console.log(`KMM-DEL SUMMARY total=${results.length} pass=${results.length - f} fail=${f}`); process.exit(f ? 1 : 0);
})();
