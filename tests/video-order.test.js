/* 영상 학습 순서: 보관함, 개별 배정, 반 전체 배정, 학생 숙제 화면, 원장의 학생 상세가 모두 교육과정 순서로 같은지. 모든 학년학기를 확인한다. Playwright + 메모리 Firestore 가짜. */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(ok); console.log(`VID-ORDER ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => d.accept());
  await page.route(/gstatic\.com\/firebasejs/, (r) => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, (r) => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  // 실제 교육과정 데이터(SEED_DATA)의 모든 학년학기 × 모든 단원에 개념 3개·유형 4개를 만들고, 등록 순서를 뒤섞는다. 정답 순서는 따로 만들어 둔다.
  const courses = await page.evaluate(() => {
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' }; window.todayISO = () => '2026-12-31'; window.academicTodayISO = () => '2026-12-31';
    // 운영에는 미적분1이 '[고등] 미적분'으로, 확통보다 늦게 등록되어 있다
    db.courses = SEED_DATA.courses.map((c, i) => textbookCourse({ id: 'c' + i, name: c.name === '[고등] 미적분1' ? '[고등] 미적분' : c.name, steps: c.steps.map((n, j) => ({ id: 's' + i + '_' + j, name: n })) })).reverse();
    window.__raw = Object.fromEntries(SEED_DATA.courses.map((c) => [c.name, c.steps]));
    db.students = [1, 2].map((n) => ({ id: 'stu_' + n, name: '가짜' + n, code: String(n), status: 'active', grade: '중1' }));
    db.classes = [{ id: 'cls_x', name: 'X반', dayGroup: 'mon-wed', studentIds: ['stu_1', 'stu_2'] }]; window.__store.classes = { cls_x: db.classes[0] };
    window.__order = ['초2-2학기', '초3-1학기', '초3-2학기', '초4-1학기', '초4-2학기', '초5-1학기', '초5-2학기', '초6-1학기', '초6-2학기', '중1-1학기', '중1-2학기', '중2-1학기', '중2-2학기', '중3-1학기', '중3-2학기', '공수 1', '공수 2', '대수', '미적분', '확통'];
    window.__want = {}; const all = [];
    window.__order.forEach((nm) => {
      const c = db.courses.find((x) => x.name.endsWith('] ' + nm)); if (!c) throw new Error('과정 없음 ' + nm);
      const units = UNIT_LIST_OVERRIDES[c.name] || [...new Set(c.steps.map((s) => s.name.split('>')[0].trim()))].sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5))), L = [];
      units.forEach((u, i) => [2, 6, 10].forEach((n) => L.push({ title: `${['하', '가', '나', '다'][i % 4]}개념 ${n}. 설명`, videoType: '개념', unit: u })));
      ({ '초': ['개념책', '유형책', '연산책', '쎈', '최상위'], '중': ['개념책', '익힘책', '연산책', '최상위라이트', '일품'], '고': ['CODI', '라쎈', '마플시너지', '고쟁이'] })[courseGradeLevel(c.id)].forEach((b) => units.forEach((u) => ['유형 2 1번', '유형 2 10번', '유형 11 1번'].forEach((t) => L.push({ title: `${b} ${t}`, videoType: '유형', book: b, unit: u }))));
      L.forEach((v, i) => { v.id = `${c.id}_${i}`; v.courseId = c.id; v.url = 'https://v/' + v.id; }); window.__want[c.id] = L.map((v) => v.id); all.push(...L);
    });
    window.__wantAll = all.map((v) => v.id);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    window.__shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    db.videos = window.__shuffle(all); window.__store.videos = Object.fromEntries(all.map((v) => [v.id, v]));
    window.render = () => {};
    return window.__order.map((nm) => db.courses.find((x) => x.name.endsWith('] ' + nm)).id);
  });
  // 교과서 단원 순서: 번호와 순서가 함께 맞고, STEP은 하나도 빠지지 않는다
  { const T = await page.evaluate(() => ['초5-1', '초5-2', '초6-1'].map((n) => { const c = db.courses.find((x) => x.name.includes(n)), ids = (L) => L.map((s) => s.id).sort().join();
      return { u: courseUnitsList(c.id).join('|'), ok: ids(c.steps) === ids(c.rawSteps) && c.rawSteps.map((s) => s.name).join() === window.__raw[c.name].join() && textbookCourse(c).steps === c.steps }; }));
    const W = ['Unit 1. 자연수의 혼합계산|Unit 2. 약수와 배수|Unit 3. 대응관계|Unit 4. 약분과 통분|Unit 5. 분수의 덧셈과 뺄셈 (통분)|Unit 6. 다각형의 둘레와 넓이', 'Unit 1. 수의 범위와 어림하기|Unit 2. 분수의 곱셈|Unit 3. 도형의 합동과 대칭|Unit 4. 소수의 곱셈|Unit 5. 직육면체와 정육면체|Unit 6. 평균과 가능성', 'Unit 1. 분수의 나눗셈|Unit 2. 각기둥과 각뿔|Unit 3. 소수의 나눗셈|Unit 4. 비와 비율|Unit 5. 여러가지 그래프|Unit 6. 부피와 겉넓이'];
    check('초5-1·초5-2·초6-1 단원이 교과서 번호와 순서, STEP은 그대로', T.every((t, i) => t.ok && t.u === W[i]), JSON.stringify(T));
    const others = await page.evaluate(() => db.courses.filter((c) => !c.rawSteps).every((c) => c.steps.map((s) => s.name).join() === window.__raw[c.name === '[고등] 미적분' ? '[고등] 미적분1' : c.name].join()) && db.courses.filter((c) => c.rawSteps).length === 3);
    check('다른 17개 학년학기의 단원과 STEP은 바뀌지 않음', others); }
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]); const first = (a, b) => { const i = a.findIndex((x, k) => x !== b[k]); return `${i}번째 ${a[i]} ≠ ${b[i]}`; };
  const want = await page.evaluate(() => window.__want), wantAll = await page.evaluate(() => window.__wantAll);
  { const g = await page.evaluate(() => sortedCourses().map((c) => c.id)); check('학년학기 목록 20개: 초2-2 → … → 대수 → 미적분 → 확통', same(g, courses), g.join()); }
  const libIds = () => page.evaluate(() => { const b = document.createElement('div'); b.innerHTML = renderVideoLib(); return [...b.querySelectorAll('table a.link')].map((a) => a.getAttribute('href').slice(10)); });
  { const g = await libIds(); check(`영상 보관함 전체 ${wantAll.length}개: 학년학기 → 개념(단원) → 유형(교재 → 단원 → 유형)`, same(g, wantAll), first(g, wantAll)); }
  for (const id of courses) {
    const nm = await page.evaluate((id) => courseById(id).name, id);
    await page.evaluate((id) => { currentSubState.videoCourse = id; }, id); const lib = await libIds();
    // 개별·반 전체 배정창 목록과 단원 고르는 칸
    const picks = await page.evaluate((id) => ['stu_1', '__class_all__'].map((w) => {
      const out = [], units = [];
      ['개념', '유형'].forEach((type) => {
        currentSubState._vidAssignDraft = { ['cls_x_2026-12-31_' + w]: { type, courseId: id, book: '', unit: '', checked: {} } };
        const b = document.createElement('div'); b.innerHTML = renderVideoAssignPicker('cls_x', '2026-12-31', w);
        out.push(...[...b.querySelectorAll('input[type=checkbox]')].map((x) => /toggleVidPick\('[^']*','([^']*)'/.exec(x.getAttribute('onchange'))[1]));
        units.push([...b.querySelectorAll('select')].pop().innerText || [...[...b.querySelectorAll('select')].pop().options].map((o) => o.value).filter(Boolean).join('|'));
      }); return { out, units: units.map((u) => u) };
    }), id);
    const unitOk = await page.evaluate((id) => { const u = courseUnitsList(id); return same2(sortVideoUnits(id, window.__shuffle(u)), u); function same2(a, b) { return a.join('|') === b.join('|'); } }, id);
    // 뒤섞어 체크해서 개별·반 전체로 배정 → 저장 순서와 학생 화면 순서
    const res = await page.evaluate(async (id) => {
      window.__store.classRecords = {}; window.__store.studentRecords = {}; db.classRecords = {}; videoHomeworkArchive.clear(); videoMetaCache.clear();
      session = { mode: 'director' }; const V = window.__shuffle(db.videos.filter((v) => v.courseId === id)), d = '2026-12-31';
      const draft = (w) => { currentSubState._vidAssignDraft = { [`cls_x_${d}_${w}`]: { type: '개념', courseId: id, book: '', unit: '', checked: Object.fromEntries(V.map((v) => [v.id, true])) } }; };
      draft('stu_1'); await addVideoAssign('cls_x', d, 'stu_1');
      window.openConfirm = (t, m, f) => { window.__p = f(); }; draft('__class_all__'); confirmBulkVideoAssign('cls_x', d); await window.__p;
      const saved = ['stu_1', 'stu_2'].map((s) => window.__store.classRecords['cls_x_' + d][s].videoAssignments.map((v) => v.videoId));
      const vids = db.videos; db.videos = []; session = { mode: 'student', studentId: 'stu_2' }; // 학생 기기에는 보관함 목록이 없다
      renderStudentHomeworkPage(); await videoMetaLoading; const b = document.createElement('div'); b.innerHTML = renderStudentHomeworkPage();
      const stu = [...b.querySelectorAll('a.link')].map((a) => a.getAttribute('href')).filter((h) => h.startsWith('https://v/')).map((h) => h.slice(10));
      db.videos = vids; session = { mode: 'director' }; return { saved, stu };
    }, id);
    const W = want[id], bad = [];
    if (!same(lib, W)) bad.push('보관함 ' + first(lib, W)); if (!same(picks[0].out, W)) bad.push('개별 ' + first(picks[0].out, W)); if (!same(picks[1].out, W)) bad.push('반 전체 ' + first(picks[1].out, W));
    if (!unitOk) bad.push('단원 목록'); res.saved.forEach((s, i) => { if (!same(s, W)) bad.push('저장' + i + ' ' + first(s, W)); }); if (!same(res.stu, W)) bad.push('학생 ' + first(res.stu, W));
    check(`${nm}: 보관함 = 개별 = 반 전체 = 학생 화면 (${W.length}개)`, !bad.length, bad.join(' / '));
  }
  // 운영에 올라가 있는 모션 묶음 전체: 단원 → 모션 단원 → 묶음 번호
  const real = await page.evaluate(() => {
    const C = (s) => db.courses.find((x) => x.name === videoSlugCourse(s)).id, L = [];
    Object.entries(VIDEO_MOTION_MAP).forEach(([s, [u, p]]) => p.split('|').forEach((_, i) => L.push({ id: s + '#' + (i + 1), title: `[모션] 이름 ${i + 1}. 내용`, url: `https://mathmaster0824.github.io/mnm-academy/motion/${s}/?c=${101 + i}`, courseId: C(s), unit: courseUnitsList(C(s))[u], videoType: '개념' })));
    return { n: L.length, got: sortVideos(window.__shuffle(L)).map((v) => v.id), empty: L.filter((v) => !v.unit).length };
  });
  { const slugs = [...new Set(real.got.map((x) => x.split('#')[0]))], W = '4-1-1 4-1-2 4-1-3 4-1-4 4-1-5 4-1-6 5-1-1 5-1-2 5-1-3 5-1-4 5-1-5 5-1-6 6-1-1 6-1-2 6-1-3 6-1-4 6-1-5 6-1-6 m1-1-1 m1-1-2 m1-1-3 m1-1-4 m1-1-5 m2-1-1 m2-1-2 m2-1-3 m2-1-4 m2-1-5 m3-1-1 m3-1-2 m3-1-3 m3-1-4 h1-1-1 h1-1-2 h1-1-3 h1-2-1 h2-1-1 h2-1-2'.split(' ');
    const nums = slugs.every((s) => { const L = real.got.filter((x) => x.startsWith(s + '#')).map((x) => +x.split('#')[1]); return L.every((n, i) => n === i + 1); });
    check(`운영 모션 묶음 ${real.n}개: 교육과정 단원 순서, 묶음 번호 1, 2, … 순서`, same(slugs, W) && nums && !real.empty, slugs.join()); }
  // 이미 부여한 숙제: 뒤섞인 순서로 저장되어 있고, 옛 유튜브 영상(보관함에서 지워짐)과 모션 낱개·묶음이 섞여 있다
  const old = await page.evaluate(async () => {
    const c = db.courses.find((x) => x.name.includes('중1-1')).id, h = db.courses.find((x) => x.name.includes('공수 1')).id, k = db.courses.find((x) => x.name.includes('공수 2')).id;
    const M = (s, n) => `https://mathmaster0824.github.io/mnm-academy/motion/${s}/?c=${n}`, Y = (id) => 'https://youtu.be/' + id;
    const P = [
      ['에라토스테네스의 채', Y('STH2Vc2Qi-4'), c, '1. 소인수분해'], ['거듭제곱', Y('6tXKKy9maKI'), c, '1. 소인수분해'], ['[모션] 중1-1 소인수분해 6. 소인수분해', M('m1-1-1', '6'), c, '1. 소인수분해'], ['[모션] 중1-1 소인수분해 6-1. 왜 배울까', M('m1-1-1', '6-1'), c, '1. 소인수분해'],
      ['[모션] 중1-1 소인수분해 4. 약수 구하기', M('m1-1-1', '104'), c, '1. 소인수분해'], ['약수의 개수', Y('hYg3NwFBPRE'), c, '1. 소인수분해'], ['[모션] 중1-1 소인수분해 14. 관계', M('m1-1-1', '14'), c, '1. 소인수분해'],
      ['수직선', Y('xUYaPeJy510'), c, '2. 정수와 유리수'], ['추리게임', Y('VWvk0WRjCwE'), '', ''], ['[모션] 중1-1 문자와 식 6. 규칙', M('m1-1-3', '106'), c, '3. 문자와 식'], ['[모션] 중1-1 일차방정식 1. 등식', M('m1-1-4', '101'), c, '3. 문자와 식'],
      ['[모션] 공통수학1 다항식의 연산 12. 조립제법', M('h1-1-1', '112'), h, 'Unit 1. 다항식'], ['[모션] 공통수학1 나머지정리와 인수분해 1. 항등식', M('h1-1-2', '101'), h, 'Unit 1. 다항식'], ['[모션] 공통수학1 나머지정리와 인수분해 10. 공식', M('h1-1-2', '110'), h, 'Unit 1. 다항식'],
      ['집합', 'https://youtu.be/a', k, 'Unit 2. 집합과 명제', 1], ['부분집합', 'https://youtu.be/b', k, 'Unit 2. 집합과 명제', 2], ['가나다 먼저 아님', 'https://youtu.be/c', k, 'Unit 2. 집합과 명제', 3],
    ].map(([title, url, courseId, unit, order], i) => ({ id: 'p' + i, title, url, courseId, unit, order, videoType: '개념' }));
    window.__store.videos = Object.fromEntries(P.filter((v) => v.order).map((v) => [v.id, v])); // 순서를 지정한 것만 보관함에 남아 있다
    const A = window.__shuffle(P).map((v, i) => ({ assignmentId: 'a' + v.id, videoId: v.id, title: v.title, url: v.url, courseId: v.courseId, unit: v.unit, videoType: '개념', done: i % 3 === 0, photos: i % 3 === 0 ? [{ storageKey: 'k' + v.id, url: 'https://x/' + v.id + '.jpg' }] : [], ...(i % 2 ? { watch: { pct: i } } : {}) }));
    db.classRecords = { 'cls_x_2026-12-30': { stu_1: { videoAssignments: A.slice(0, 8) } }, 'cls_x_2026-12-28': { stu_1: { videoAssignments: A.slice(8) } } };
    window.__store.classRecords = JSON.parse(JSON.stringify(db.classRecords)); videoHomeworkArchive.clear(); videoMetaCache.clear();
    const before = JSON.stringify([db.classRecords, window.__store.classRecords]), vids = db.videos; db.videos = [];
    session = { mode: 'student', studentId: 'stu_1' }; renderStudentHomeworkPage(); await videoMetaLoading;
    const b = document.createElement('div'); b.innerHTML = renderStudentHomeworkPage(); const html = b.innerHTML;
    const got = [...b.querySelectorAll('a.link')].map((a) => a.textContent).filter((t) => P.some((v) => v.title === t));
    // 화면 순서가 바뀌어도 각 줄의 사진·버튼은 저장된 자기 칸(idx)을 가리킨다
    const idxOk = sortAssignedVideos(storedVideoAssignments('stu_1')).every((x) => videoAssignmentsAt(x.key, 'stu_1')[x.idx] === x.v);
    session = { mode: 'director' }; const d = document.createElement('div'); d.innerHTML = renderStudentDetail('stu_1', true); const det = [...d.querySelectorAll('[data-assigned-video] a.link')].map((a) => a.textContent);
    db.videos = vids; return { got, det, want: P.map((v) => v.title), kept: before === JSON.stringify([db.classRecords, window.__store.classRecords]), idxOk };
  });
  check('이미 부여한 숙제(뒤섞인 저장, 지운 유튜브·낱개·묶음 섞임): 학생 화면이 학습 순서', same(old.got, old.want), old.got.join(' | '));
  check('원장의 학생 상세도 같은 순서', same(old.det, old.want), old.det.join(' | '));
  check('저장된 숙제와 인증 기록은 한 글자도 바뀌지 않음', old.kept);
  check('사진·시청 버튼이 원래 저장 칸을 가리킴', old.idxOk);
  check('페이지 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter((x) => !x).length;
  console.log(f ? `VID-ORDER FAIL ${f}/${results.length}` : `VID-ORDER OK ${results.length}/${results.length}`); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
