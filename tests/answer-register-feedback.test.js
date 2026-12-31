/* 질문 답변 등록: 등록 중 표시·성공/실패 안내·중복 클릭 방지 (가짜 Firestore). 실행: node tests/answer-register-feedback.test.js */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(!!ok); console.log(`ANS-REG ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route(/gstatic\.com\/firebasejs/, r => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, r => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  const r = await page.evaluate(async () => {
    const o = {};
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' }; window.alert = () => {}; window.syncAnsweredQuestionToProblemRepo = async () => {};
    db.students = [{ id: 's', name: '재욱', code: '1', status: 'active', grade: '중1' }]; db.solutionPhotos = []; db.classes = [];
    const mk = id => ({ id, studentId: 's', date: '2026-12-03', text: '질문 ' + id, status: '대기', answerText: '', photos: [], answerPhotos: [], sourceType: 'OTHER' });
    db.questions = [mk('q1'), mk('q2'), mk('q3'), mk('q4')]; currentSubState = {};
    const draw = () => { document.getElementById('mainArea').innerHTML = renderQnaDirector(); };
    window.render = draw; draw();
    const toast = () => document.getElementById('spToast')?.textContent || '';
    const btn = id => document.querySelector(`[onclick="answerQuestion('${id}')"]`);
    // 1) 성공 → 초록 안내, 저장 1회, 버튼 원상복구
    let writes = []; window.updateActiveQuestion = async (id, d) => { writes.push(['questions', id, d]); return true; };
    document.getElementById('ans_q1').value = '이렇게 푸세요';
    await answerQuestion('q1');
    o.okWrite = writes.length === 1 && writes[0][1] === 'q1' && writes[0][2].answerText === '이렇게 푸세요' && writes[0][2].status === '답변완료';
    o.okToast = /✅ 답변을 등록했어요/.test(toast()) && /전체/.test(toast());
    // 2) 저장 실패(false) → 빨간 안내 + 입력 유지 + 버튼 복구
    document.getElementById('spToast')?.remove(); window.updateActiveQuestion = async () => false;
    document.getElementById('ans_q2').value = '답변 내용'; await answerQuestion('q2');
    o.failToast = /답변을 저장하지 못했어요/.test(toast()); o.failKeep = document.getElementById('ans_q2').value === '답변 내용';
    o.failBtn = btn('q2').disabled === false && /답변 등록/.test(btn('q2').textContent);
    // 3) 예외 → 안내 + 버튼 복구
    document.getElementById('spToast')?.remove(); window.updateActiveQuestion = async () => { throw new Error('boom'); };
    document.getElementById('ans_q3').value = 'x'; await answerQuestion('q3');
    o.errToast = /오류가 났어요/.test(toast()); o.errBtn = btn('q3').disabled === false;
    // 4) 중복 클릭 → 한 번만 저장, 진행 중 버튼 문구
    let n = 0; window.updateActiveQuestion = async () => { n++; await new Promise(r => setTimeout(r, 200)); return true; };
    document.getElementById('ans_q4').value = 'y'; const p1 = answerQuestion('q4'); const mid = btn('q4').textContent + '|' + btn('q4').disabled; const p2 = answerQuestion('q4'); await Promise.all([p1, p2]);
    o.dbl = n === 1; o.mid = mid;
    return o;
  });
  check('성공: 답변 저장 1회(내용·답변완료)', r.okWrite, JSON.stringify(r));
  check('성공: 초록 안내(전체 탭에서 볼 수 있음)', r.okToast, JSON.stringify(r));
  check('저장 실패: 빨간 안내, 입력 유지, 버튼 복구', r.failToast && r.failKeep && r.failBtn, JSON.stringify(r));
  check('예외: 오류 안내와 버튼 복구', r.errToast && r.errBtn, JSON.stringify(r));
  check('중복 클릭은 한 번만 저장, 진행 중엔 "등록 중..." 잠금', r.dbl && /등록 중\.\.\.\|true/.test(r.mid), JSON.stringify(r));
  check('브라우저 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter(x => !x).length; console.log(`ANS-REG SUMMARY total=${results.length} pass=${results.length - f} fail=${f}`); process.exit(f ? 1 : 0);
})();
