/* 반 페이지: 그날 말고 최근 7일 안에 내준 영상 숙제(수요일 → 금요일 보강)를 학생 카드에서 바로 확인. Playwright + 메모리 Firestore 가짜. 운영 접속 없음. */
const { chromium } = require('playwright'); const path = require('path'); const STUB = require('./helpers/firestore-stub.js');
const results = []; const check = (n, ok, d) => { results.push(ok); console.log(`PREV-VID ${ok ? '✔' : '✖'} ${n}${ok ? '' : '  ← ' + (d || '')}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] }); const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => d.accept());
  await page.route(/gstatic\.com\/firebasejs/, (r) => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  await page.route(/^https?:\/\/(?!file)/, (r) => { if (/gstatic\.com\/firebasejs/.test(r.request().url())) return r.fallback(); r.abort(); });
  await page.goto('file://' + path.join(__dirname, '..', 'index.html')); await page.waitForTimeout(800);
  await page.evaluate(() => {
    document.getElementById('loginScreen').style.display = 'none'; document.getElementById('appShell').style.display = 'block';
    session = { mode: 'director' }; window.todayISO = () => '2026-11-06'; window.academicTodayISO = () => '2026-11-06';
    db.students = [{ id: 'stu_J', name: '가짜준희', code: '1', status: 'active', grade: '중1', classId: 'cls_x' }, { id: 'stu_K', name: '가짜다른', code: '2', status: 'active', grade: '중1', classId: 'cls_x' }];
    db.classes = [{ id: 'cls_x', name: '월수5:30', dayGroup: 'mon-wed', studentIds: ['stu_J', 'stu_K'] }];
    const P = (k) => ({ storageKey: k, url: 'https://x/' + k + '.jpg', contentType: 'image/jpeg' });
    // 수요일(11/4)에 7개: 3개는 인증사진(자동 완료), 4개는 사진 없음(미인증). 오래된 것(10/20)과 다른 학생도 있음.
    const wed = Array.from({ length: 7 }, (_, i) => ({ title: '영상' + (i + 1), url: 'https://v/' + i, done: i < 3, photos: i < 3 ? [P('w' + i + 'a'), P('w' + i + 'b')] : [] }));
    window.__store.classRecords = {}; db.classRecords = {
      'cls_x_2026-11-04': { stu_J: { videoAssignments: wed }, stu_K: { videoAssignments: [{ title: '다른학생영상', url: 'u', done: false, photos: [] }] } },
      'cls_x_2026-10-20': { stu_J: { videoAssignments: [{ title: '아주오래전영상', url: 'u', done: true, photos: [] }] } },
      'cls_x_2026-11-06': { stu_J: { videoAssignments: [{ title: '오늘내준영상', url: 'u', done: false, photos: [] }] } },
      'cls_x_2026-11-07': { stu_J: { videoAssignments: [{ title: '미래영상', url: 'u', done: false, photos: [] }] } },
    };
    window.__store.classRecords = JSON.parse(JSON.stringify(db.classRecords));
    window.render = () => {
      const date = window.__classDate || '2026-11-06';
      document.getElementById('mainArea').innerHTML = renderClassRow(db.classes[0], db.students[window.__stu || 0], date, db.classRecords['cls_x_'+date] || {}, '', '', false);
    };
    window.render();
  });
  const box = page.locator('[data-assigned-videos]');
  const items = box.locator('[data-assigned-video]');
  const earlier = items.filter({has:page.locator('time')});
  const total = page.locator('[data-video-total]');
  check('당일 1건과 과거 7건이 동일한 목록에 나오며 총계는 3/8', (await box.count()) === 1 && (await total.innerText()) === '3/8 완료' && (await items.count()) === 8, await box.innerText());
  check('수요일(11/4) 날짜와 영상 제목이 줄마다 표시, 인증된 3개는 사진 장수(📷2) + 사진 썸네일', (await box.innerText()).includes('11/4') && (await box.innerText()).includes('영상1') && (await earlier.first().innerText()).includes('📷2') && (await box.locator('.vphoto img').count()) === 6);
  check('과거의 미완료 4개가 같은 체크박스 모양으로 표시', (await earlier.locator('input[type=checkbox]:not(:checked)').count()) === 4);
  check('당일 영상은 첫 줄, 미래와 7일보다 오래된 완료 과제는 당일 목록에서 숨김', (await items.first().locator('label').innerText()).trim().startsWith('오늘내준영상') && !(await box.innerText()).includes('아주오래전영상') && !(await box.innerText()).includes('미래영상'));
  const pendingLabels = items.filter({has:page.locator('input[type=checkbox]:not(:checked)')}).locator('label');
  check('당일과 이전 미완료 과제 5건 모두 빨간 제목과 미인증 표시', await pendingLabels.evaluateAll(labels=>labels.length===5 &&
    labels.every(label=>getComputedStyle(label).color==='rgb(201, 66, 54)' && label.querySelector('strong')?.textContent==='미인증')));
  check('다른 학생의 영상은 섞이지 않음', !(await box.innerText()).includes('다른학생영상'));
  // 사진을 눌러 크게 보기 / 원장 화면도 필기 증빙 확인
  await box.locator('.vphoto img').first().click(); await page.waitForTimeout(200);
  check('썸네일을 누르면 크게 보기(라이트박스)', (await page.evaluate(() => getComputedStyle(document.getElementById('lightbox')).display)) !== 'none');
  await page.evaluate(() => { document.getElementById('lightbox').style.display = 'none'; });
  const un = earlier.nth(3).locator('input[type=checkbox]');
  check('원장 화면: 미인증 영상에 완료 체크 칸이 있음', (await un.count()) === 1 && !(await un.isChecked()));
  await un.click();
  check('필기 사진 없이는 체크해도 미완료 유지', !(await un.isChecked()) && (await total.innerText()) === '3/8 완료');
  await page.evaluate(() => {
    const key='cls_x_2026-11-04';
    const photo={storageKey:'evidence',url:'https://x/evidence.jpg'};
    db.classRecords[key].stu_J.videoAssignments[3].photos=[photo];
    window.__store.classRecords[key].stu_J.videoAssignments[3].photos=[photo];
    window.render();
  });
  await un.click();
  await total.getByText('4/8 완료').waitFor();
  check('증빙이 있는 과제의 완료 상태는 수요일 원본 기록에 저장', await page.evaluate(() => db.classRecords['cls_x_2026-11-04'].stu_J.videoAssignments[3].done === true));
  check('완료된 과제에서는 빨간색과 미인증 표시 해제', await earlier.nth(3).locator('label').evaluate(label=>
    getComputedStyle(label).color!=='rgb(201, 66, 54)' && !label.textContent.includes('미인증')));
  // 학생이 없는 반/기록 없는 학생: 영역이 없음
  await page.evaluate(() => { window.__stu = 1; window.render(); });
  check('이전 영상 기록이 있는 다른 학생도 자기 것만 표시', (await box.innerText()).includes('다른학생영상') && !(await box.innerText()).includes('영상1'));
  await page.evaluate(() => { db.classRecords = { 'cls_x_2026-11-06': {} }; videoHomeworkArchive.clear(); window.render(); });
  check('표시할 과제가 없으면 빈 목록 표시', (await items.count()) === 0 && (await total.innerText()) === '0/0 완료' && (await box.innerText()).includes('표시할 동영상 과제가 없어요'));
  await page.evaluate(() => {
    window.__stu = 0;
    const assignments = Array.from({length:11}, (_,i) => ({title:'부여한 영상 '+(i+1),url:'https://v/'+i,done:false}));
    db.classRecords['cls_x_2026-11-05'] = {stu_J:{videoAssignments:assignments}};
    db.videos = [{id:'new',title:'추가 가능한 영상',url:'https://v/new'}];
    window.render();
  });
  check('당일 0건이고 전날 11건이면 추가 버튼 바로 아래 11건과 0/11 완료 표시',
    (await items.count()) === 11 && (await earlier.count()) === 11 && (await total.innerText()) === '0/11 완료' &&
    await box.evaluate(el=>!!el.previousElementSibling.querySelector('.vid-add-btn') && !el.textContent.includes('표시할 동영상 과제가 없어요')));
  await page.evaluate(() => { window.__classDate = '2026-11-05'; window.render(); });
  check('전날로 날짜를 바꿔도 동일한 11건이 같은 목록에 표시', (await items.count()) === 11 && (await earlier.count()) === 0 && (await total.innerText()) === '0/11 완료');
  await page.evaluate(() => {
    videoHomeworkArchive.set('cls_x_2026-10-20', {stu_J:[{title:'오래된 미인증 과제',url:'old',done:false}]});
    window.render();
  });
  check('7일이 지난 미완료 영상도 미인증과 함께 총계에 표시', (await box.innerText()).includes('오래된 미인증 과제') && (await total.innerText()) === '0/12 완료');
  const deadlines=await page.evaluate(() => {
    const at=(date,time)=>Date.parse(date+'T'+time+':00+09:00');
    const monWed={name:'월수530',dayGroup:'mon-wed'};
    const tueThu={name:'화목610',dayGroup:'tue-thu'};
    const moved={...monWed,videoLessonSchedule:{time:'16:00',breaks:[{start:'2026-11-02',end:'2026-11-13'}],extras:[{date:'2026-11-06',time:'15:00'}]}};
    const onlyBreak={...moved,videoLessonSchedule:{...moved.videoLessonSchedule,extras:[]}};
    const assignedAt=at('2026-11-02','16:00');
    return [
      ['월수반은 부여 직후 다음 실제 수업 시작까지 수행',nextVideoLessonAt(monWed,assignedAt)===at('2026-11-02','17:30')],
      ['정규 수업 시작과 동시에 부여했다면 다음 수업까지 수행',nextVideoLessonAt(monWed,at('2026-11-02','17:30'))===at('2026-11-04','17:30')],
      ['화목반 과제는 주말을 넘겨 다음 화요일까지 수행',nextVideoLessonAt(tueThu,at('2026-11-05','18:30'))===at('2026-11-10','18:10')],
      ['휴강·방학 전체를 건너뛰고 설정된 시작 시간 적용',nextVideoLessonAt(onlyBreak,assignedAt)===at('2026-11-16','16:00')],
      ['방학 중 등록한 실제 보강을 다음 수업으로 사용',nextVideoLessonAt(moved,assignedAt)===at('2026-11-06','15:00')],
      ['공식 변경 시간이 지난 뒤 그날 정규 시간을 다시 적용하지 않음',nextVideoLessonAt({...monWed,videoLessonSchedule:{extras:[{date:'2026-11-02',time:'15:00'}]}},assignedAt)===at('2026-11-04','17:30')],
      ['수업 시간이 확인되지 않으면 임의로 마감하지 않음',nextVideoLessonAt({name:'별도시간',dayGroup:'mon-wed'},assignedAt)===null],
      ['마감 안내는 한국시간 수업 시작에서 전환',videoHomeworkDeadline({assignedAt:new Date(assignedAt).toISOString()},'cls_x_2026-11-02',at('2026-11-02','17:29')).startsWith('마감 11/2') && videoHomeworkDeadline({assignedAt:new Date(assignedAt).toISOString()},'cls_x_2026-11-02',at('2026-11-02','17:30')).startsWith('기한 초과')],
      ['기존 과제의 배정 시각이 없으면 기한 초과를 소급 확정하지 않음',videoOverdueAt({done:false},at('2026-11-04','17:30'),at('2026-11-16','16:00'))===''],
      ['기한 전에 인증한 과제는 늦게 조회해도 기한 초과로 기록하지 않음',videoOverdueAt({assignedAt:new Date(assignedAt).toISOString(),done:true,certifiedAt:'2026-11-04T08:29:00Z'},at('2026-11-04','17:30'),at('2026-11-16','16:00'))===''],
      ['기록한 기한 초과 시점은 일정 변경이나 인증 후에도 보존',videoOverdueAt({overdueAt:'2026-11-04T08:30:00Z',done:true},at('2026-11-16','16:00'),at('2026-11-16','15:00'))==='2026-11-04T08:30:00Z'],
    ];
  });
  deadlines.forEach(([name, ok]) => check(name, ok));
  check('페이지 오류 없음', errs.length === 0, errs.join('|'));
  await browser.close(); const f = results.filter((x) => !x).length;
  console.log(f ? `PREV-VID FAIL ${f}/${results.length}` : `PREV-VID OK ${results.length}/${results.length}`); process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
