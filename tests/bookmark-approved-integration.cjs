const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function checkApprovedBookmarks({page, owner, kid, anon, assertFails, check}) {
  const fixture = JSON.parse(await fs.readFile(process.env.MNM_BOOKMARK_APPROVED_FIXTURE,'utf8'));
  const areas=fixture.courses[0].units.flatMap(unit=>unit.areas);
  assert.equal(areas.length,28);
  const course='test-bookmark-course', student='synthetic-student', newlyAssigned='synthetic-bookmark-new', classStudent='synthetic-bookmark-class-student';
  const existingId='track_previous-print', manualKey=encodeURIComponent(course)+'|'+encodeURIComponent('개념책');
  const previousCard={book:'익힘책',course,color:'파랑',student:'합성 기존',studentId:student,rows:[{unit:'기존 단원',name:'기존 기록'}],createdAt:'2025-01-01'};
  const template={book:'개념책',course,color:'보라',verified:true,rows:[{unit:'교재 별도',name:'기존 수동 설정'}]};
  const existingProgress={tracks:[
    {id:'previous-print',book:'익힘책',courseId:course,completedUnits:['1. 소인수분해'],done:true,doneDate:'2026-11-21',rating:5},
    {id:'selected-print',book:'개념책',courseId:course,completedUnits:['3. 문자와 식'],done:false},
    {id:'skip-print',book:'연산책',courseId:course,completedUnits:[],done:false},
  ],separateProgress:'보존 확인'};
  const settings=owner.doc('meta/settings');
  await settings.set({bookTrackerV1:{templates:{[manualKey]:template},cards:{[existingId]:previousCard}},otherSettings:'keep'});
  await owner.doc('practiceProgress/'+student).set(existingProgress);
  const students=[student,newlyAssigned,classStudent].map((id,i)=>({id,name:'합성 학생 '+i,grade:i===1?'초6':'중1'}));
  await Promise.all(students.map(({id,...profile})=>owner.doc('students/'+id).set(profile)));
  const saved=async()=> (await settings.get()).data().bookTrackerV1;
  const sync=async()=>page.evaluate(async()=>{
    db.settings=(await fsdb.doc('meta/settings').get()).data();
    render();
  });
  await page.evaluate(({student,students,classStudent,existingProgress})=>{
    db.courses=[];
    db.students=students;
    db.practiceProgress={[student]:existingProgress};
    db.classes=[{id:'synthetic-bookmark-class',studentIds:[classStudent]}];
    render();
  },{student,students,classStudent,existingProgress});
  await sync();
  async function register(title, term='1학기', withCourse=true){
    await page.evaluate(()=>goto('textbookShelf'));
    await page.getByRole('button',{name:'교재 등록',exact:true}).click();
    const form=page.locator('.textbook-form');
    await form.getByLabel('교재명',{exact:true}).fill(title);
    await form.getByLabel('학년',{exact:true}).fill('중학교 1학년');
    await form.getByLabel('학기',{exact:true}).fill(term);
    if(withCourse)await form.getByLabel('기존 과정').selectOption(course);
    await form.getByRole('button',{name:'교재 정보 저장'}).click();
    await page.waitForFunction(title=>!textbookShelf.busy&&textbookSelected()?.title===title,title);
    return page.evaluate(()=>textbookSelected().id);
  }
  const existingBook=await register('연산책','1학기',false);
  check('승인 소분이 없으면 교재 원본 등록만 완료',!(await saved()).cards['textbook_'+existingBook]);
  await page.evaluate(()=>goto('bookTracker'));
  const input=page.getByLabel('승인 영역 JSON 불러오기',{exact:true});
  await input.waitFor({state:'visible',timeout:8000});
  check('교육과정이 비어 있어도 공통 소분 가져오기와 출력 보관함을 표시',
    (await owner.collection('courses').get()).empty&&await page.getByRole('heading',{name:'출력 보관함'}).isVisible());
  const upload=async value=> input.setInputFiles({name:'approved-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  const mixed=structuredClone(fixture);
  mixed.courses[0].units[0].areas[0].status='draft';
  await upload(mixed);
  await page.getByText(/불러오기 실패.*승인된 학습 영역/).waitFor();
  check('미승인 영역이 포함된 JSON을 저장 전에 거부',!(await saved()).approvedAreaVersion);
  page.once('dialog',dialog=>dialog.accept());
  await upload(fixture);
  await page.getByText('승인 영역 28개를 공통 기준으로 저장했습니다.',{exact:true}).waitFor();
  await sync();
  await page.getByText('저장된 승인 영역 28개',{exact:true}).waitFor();
  const imported=await saved(), version=imported.approvedAreaVersion;
  const versionPath='meta/bookmark_'+version;
  const versioned=async()=> (await owner.doc(versionPath).get()).data();
  assert.deepEqual((await versioned()).courses[0].units.flatMap(unit=>unit.areas).map(area=>area.id),areas.map(area=>area.id));
  check('실제 원장 확정 28개를 원장 전용 공통 기준에 저장하며 기존 책갈피는 유지',
    imported.cards[existingId].createdAt===previousCard.createdAt&&Object.keys(imported.cards).length===1);
  await Promise.all([assertFails(kid.doc('meta/settings').get()),assertFails(anon.doc('meta/settings').get()),
    assertFails(kid.doc(versionPath).get()),assertFails(anon.doc(versionPath).get())]);

  const ilpumId=await register('일품','1학기',false);
  await sync();
  await page.evaluate(()=>goto('bookTracker'));
  const blankCourseCard=page.getByLabel(/교재용 .*일품/);
  await blankCourseCard.check();
  const [blankCoursePrint]=await Promise.all([page.waitForEvent('popup'),
    page.getByRole('button',{name:'선택 카드 인쇄 미리보기'}).click()]);
  await blankCoursePrint.getByText(/A4 가로 .*10mm 스티커/).waitFor();
  check('교육과정이 비어 있어도 학년과 학기로 교재용 책갈피를 만들고 인쇄 가능',
    await blankCoursePrint.locator('.bt-grid [data-area-id]').count()===28&&
    await blankCoursePrint.getByRole('heading',{name:'일품',exact:true}).isVisible());
  assert.equal(await blankCoursePrint.locator('.bt-student .bt-field-value').textContent(),'');
  await blankCoursePrint.close();
  await blankCourseCard.uncheck();
  await owner.doc('courses/'+course).set({name:'[중등] 중1-1학기',steps:[]});
  await page.evaluate(async course=>{
    db.courses=[{id:course,...(await fsdb.doc('courses/'+course).get()).data()}];
    render();
  },course);

  const workbookId=await register('익힘책');
  const draftCourseId=await register('다른 학기 교재','2학기',false);
  const books=(await saved()).cards;
  const workbook=books['textbook_'+workbookId], ilpum=books['textbook_'+ilpumId];
  check('같은 학년·학기 신규 서재 두 교재에 동일 28개 소분과 각 교재명·색상 적용',
    workbook.book==='익힘책'&&workbook.color==='파랑'&&ilpum.book==='일품'&&ilpum.color==='노랑'&&
    workbook.bookmarkVersionId===version&&ilpum.bookmarkCourseId===workbook.bookmarkCourseId&&!workbook.rows);
  check('미승인 학기 교재는 자동 생성 대상에서 제외',!books['textbook_'+draftCourseId]&&!books['textbook_'+existingBook]);

  await page.getByRole('button',{name:/연산책/}).first().click();
  await page.getByRole('button',{name:'교재용 책갈피 생성',exact:true}).click();
  await page.getByText('교재용 책갈피를 출력 보관함에 추가했습니다.',{exact:true}).waitFor();
  check('이미 등록된 교재는 원장 선택 이후에만 생성',(await saved()).cards['textbook_'+existingBook].book==='연산책');

  await page.evaluate(({course,newlyAssigned})=>{
    currentSubState._newTrackDraft={[newlyAssigned]:{courseId:course,category:'1회독'}};
    currentSubState._addingTrack={};
    const form=document.createElement('section');
    form.id='test-individual-book-assignment';
    form.innerHTML=renderAddTrackForm(newlyAssigned);
    document.body.append(form);
  },{course,newlyAssigned});
  const individualAssignment=page.locator('#test-individual-book-assignment');
  await individualAssignment.getByLabel('시작일(선택)').fill('2026-12-07');
  await individualAssignment.getByLabel('목표일(선택)').fill('2027-01-30');
  await page.evaluate(newlyAssigned=>confirmAddPresetBundle(newlyAssigned,0)
    .finally(()=>document.getElementById('test-individual-book-assignment').remove()),newlyAssigned);
  const now=(await owner.doc('practiceProgress/'+newlyAssigned).get()).data().tracks;
  const individual=(await saved()).cards;
  check('기존 개별 배정 경로가 승인 소분으로 책갈피를 생성하고 수동 교재 색상도 유지',
    now.length===3&&now.every(track=>individual['track_'+track.id].book===track.book)&&
    individual['track_'+now.find(track=>track.book==='개념책').id].color==='보라');
  check('개별 배정 날짜를 기존 진도 문서에 저장',
    now.every(track=>track.startDate==='2026-12-07'&&track.targetDate==='2027-01-30'));
  const beforeRetry=individual['track_'+now[0].id];
  await page.evaluate(({newlyAssigned,now})=>window.BTassigned(newlyAssigned,now),{newlyAssigned,now});
  assert.deepEqual((await saved()).cards['track_'+now[0].id],beforeRetry);

  await page.evaluate(course=>{
    const setup=document.createElement('div');
    for(const [id,value] of [['bulkTrackCourseSel',course],['bulkTrackCategorySel','2회독'],['bulkTrackBundleSel','1'],
      ['bulkTrackStartDate',''],['bulkTrackTargetDate','2027-02-12']]){
      const input=document.createElement('input');input.id=id;input.value=value;setup.append(input);
    }
    const button=document.createElement('button');setup.append(button);document.body.append(setup);
    return applyBulkTrack('synthetic-bookmark-class',button).finally(()=>setup.remove());
  },course);
  const grouped=(await owner.doc('practiceProgress/'+classStudent).get()).data().tracks;
  const classCards=(await saved()).cards;
  check('반 일괄 배정에서 새로 저장된 교재의 책갈피 자동 생성',
    grouped.length===2&&grouped.every(track=>classCards['track_'+track.id].bookmarkVersionId===version));
  check('반 배정에서 입력된 목표일만 저장',grouped.every(track=>!('startDate' in track)&&track.targetDate==='2027-02-12'));

  await sync();
  await page.evaluate(()=>goto('bookTracker'));
  await page.getByText(/기존 진행 교재 책갈피 생성/).click();
  await page.locator('input[value="selected-print"]').check();
  await page.getByRole('button',{name:'선택한 진행 교재 책갈피 생성'}).click();
  await page.getByText('선택한 교재의 책갈피 1개 생성').waitFor();
  const selected=(await saved()).cards;
  assert.deepEqual(selected[existingId],previousCard);
  assert.deepEqual((await saved()).templates[manualKey],template);
  assert.deepEqual((await owner.doc('practiceProgress/'+student).get()).data(),existingProgress);
  check('선택한 기존 교재만 생성하고 기존 학생 진도·개별 설정·책갈피 보존',
    !!selected['track_selected-print']&&!selected['track_skip-print']);

  const revised=structuredClone(fixture);
  revised.courses[0].units[0].areas[0].typeIds=['TEST-REFERENCE'];
  page.once('dialog',dialog=>dialog.accept());
  await upload(revised);
  await page.getByText('승인 영역 28개를 공통 기준으로 저장했습니다.',{exact:true}).waitFor();
  await sync();
  const state=await saved();
  check('새 승인판을 가져와도 출력 보관함은 저장 당시 승인판을 그대로 참조',
    state.approvedAreaVersion!==version&&state.cards['textbook_'+workbookId].bookmarkVersionId===version&&
    (await versioned()).courses[0].units[0].areas[0].typeIds.length===0);
  await page.reload();
  await page.evaluate(async ({course,students})=>{
    session={mode:'director'};
    document.getElementById('loadingScreen').style.display='none';
    document.getElementById('appShell').style.display='block';
    db.courses=[{id:course,...(await fsdb.doc('courses/'+course).get()).data()}];
    db.students=await Promise.all(students.map(async ({id})=>({id,...(await fsdb.doc('students/'+id).get()).data()})));
    db.settings=(await fsdb.doc('meta/settings').get()).data();
    goto('bookTracker');
  },{course,students});
  await page.getByText('선택 과정 승인 영역 28개',{exact:true}).waitFor();
  const output=page.getByLabel(/교재용 .*익힘책/).filter({visible:true});
  await output.check();
  await page.getByLabel(/합성 학생 1 .*익힘책$/).check();
  await page.getByLabel(/합성 학생 2 .*일품$/).check();
  await page.getByLabel(/합성 기존 .*익힘책$/).check();
  const [popup]=await Promise.all([page.waitForEvent('popup'),page.getByRole('button',{name:'선택 카드 인쇄 미리보기'}).click()]);
  await popup.getByText(/A4 가로 .*10mm 스티커/).waitFor();
  const unassigned=popup.locator('.bt-card').filter({has:popup.getByRole('heading',{name:'익힘책',exact:true})})
    .filter({has:popup.locator('.bt-student .bt-field-value:empty')});
  check('기존 완북공작소 인쇄 경로에서 실제 28개 영역과 원래 교재명·색상 표기',
    await unassigned.locator('.bt-grid [data-area-id]').count()===28&&
    await unassigned.evaluate(node=>getComputedStyle(node).getPropertyValue('--ink'))==='#5796D5');
  const printed=await popup.locator('.bt-card').evaluateAll(cards=>Object.fromEntries(cards.map(card=>{
    const field=name=>card.querySelector('.bt-'+name+' .bt-field-value').textContent;
    return [field('student'),{book:card.querySelector('h2').textContent,course:card.querySelector('.bt-course').textContent,
      start:field('start'),target:field('target'),finished:field('finished'),stars:card.querySelector('.bt-stars').textContent}];
  })));
  const blank={course:'중1-1',finished:'',stars:'☆☆☆☆☆'};
  check('재접속 후 기존·신규 학생 및 미배정 교재를 한 번에 세로 인쇄',
    await popup.locator('.bt-paper[data-capacity="4"] .bt-card').count()===4&&Object.keys(printed).length===4);
  assert.deepEqual(printed,{
    '':{...blank,book:'익힘책',start:'',target:''},
    '합성 학생 0':{...blank,book:'익힘책',start:'',target:''},
    '합성 학생 1':{...blank,book:'익힘책',start:'2026-12-07',target:'2027-01-30'},
    '합성 학생 2':{...blank,book:'일품',start:'',target:'2027-02-12'},
  });
  check('실제 진도 저장 경로의 과정·학생·교재와 등록일만 표시하며 완북일·별점은 수기란 유지',true);
  const outputDir=process.env.MNM_BOOKMARK_PRINT_OUTPUT;
  if(outputDir)await fs.mkdir(outputDir,{recursive:true});
  const pdf=await popup.pdf({preferCSSPageSize:true,printBackground:true,
    path:outputDir?path.join(outputDir,'assigned-bookmarks-a4.pdf'):undefined});
  assert.ok(pdf.length>1000);
  const afterPrint=await saved();
  assert.deepEqual(afterPrint.cards[existingId],previousCard);
  assert.deepEqual((await owner.doc('practiceProgress/'+student).get()).data(),existingProgress);
  await popup.close();
};
