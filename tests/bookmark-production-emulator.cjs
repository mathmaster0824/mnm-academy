// This browser test is confined to the demo Firestore and synthetic student profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {setTimeout: pause} = require('node:timers/promises');
const {chromium} = require('playwright');
const {initializeTestEnvironment, assertFails} = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-bookmark-release';
const backupProjectId = 'demo-mnm-bookmark-restore';
const host = '127.0.0.1';
const port = Number(process.env.MNM_FIRESTORE_PORT || 18182);
const origin = 'http://' + host + ':' + port;
const root = path.resolve(__dirname, '..');
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const ownerUid = 'synthetic-bookmark-release-owner';
const classA = 'release-class-a', classB = 'release-class-b';
const studentA = 'release-student-a', studentB = 'release-student-b', studentC = 'release-student-c';
const courseId = 'release-middle-1-1', unapprovedId = 'release-middle-1-2';
const storedProgress = {tracks:[
  {id:'old-manual',courseId,book:'연산책',done:false,completedUnits:['소인수분해']},
  {id:'old-selected',courseId,book:'개념책',done:false,completedUnits:['문자와 식']},
  {id:'old-skipped',courseId,book:'익힘책',done:false,completedUnits:[]},
  {id:'old-done',courseId,book:'고쟁이',done:true,doneDate:'2026-11-19',rating:5,completedUnits:[]},
  {id:'no-approval',courseId:unapprovedId,book:'익힘책',done:false,completedUnits:[]},
], preserve:'existing metadata'};
const legacy = {book:'연산책',course:courseId,student:'이전 이름',studentId:studentA,color:'보라',
  rows:[{unit:'기존 단원',name:'기존 소분'}],createdAt:'2025-01-01T00:00:00Z'};
const oldDoneCard = {...legacy,book:'고쟁이',color:'빨강'};
const unassigned = {book:'교재용 익힘책',course:courseId,courseName:'중1-1',student:'',color:'파랑',
  rows:[{unit:'기존 단원',name:'기존 소분'}]};
let count=0;

function pass(label) { console.log('PASS '+ ++count +' '+label); }

async function openApp(browser) {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    const file=path.basename(url.pathname);
    if(url.origin===origin&&url.pathname==='/index.html'){
      const raw=await fs.readFile(path.join(root,'index.html'),'utf8');
      const body=raw.replace('firebase.initializeApp(firebaseConfig);','firebase.initializeApp({projectId:'+JSON.stringify(projectId)+'});')
        .replace(/const DIRECTOR_UID = '[^']+';/,'const DIRECTOR_UID = '+JSON.stringify(ownerUid)+';')
        .replace('const fsdb = firebase.firestore();','const fsdb = firebase.firestore(); fsdb.useEmulator("127.0.0.1",'+port+
          ',{mockUserToken:{sub:'+JSON.stringify(ownerUid)+'}});');
      assert.notEqual(body,raw);
      return route.fulfill({contentType:'text/html',body});
    }
    if(url.origin===origin&&/^\/[a-z-]+\.js$/.test(url.pathname)){
      try{return await route.fulfill({contentType:'application/javascript',body:await fs.readFile(path.join(root,file),'utf8')});}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    if(url.hostname==='www.gstatic.com'&&file.startsWith('firebase-')){
      const body=file==='firebase-auth-compat.js'?`
        const director={uid:${JSON.stringify(ownerUid)}};
        const authState=sessionStorage.getItem('test-bookmark-auth');
        const auth={
          currentUser:authState==='signed-out'?null:director,
          onAuthStateChanged(callback){
            if(authState)queueMicrotask(()=>callback(this.currentUser));
            return ()=>{};
          },
          async signInAnonymously(){return {user:this.currentUser={uid:'synthetic-anonymous',isAnonymous:true}};},
          async signInWithEmailAndPassword(){
            sessionStorage.setItem('test-bookmark-auth','signed-in');
            return {user:this.currentUser=director};
          },
          async signOut(){sessionStorage.setItem('test-bookmark-auth','signed-out');this.currentUser=null;}
        };
        firebase.auth=()=>auth;`:
        await fs.readFile(path.join(firebaseDir,file),'utf8');
      return route.fulfill({contentType:'application/javascript',body});
    }
    if(url.origin===origin)return route.continue();
    return route.abort();
  });
  await page.goto(origin+'/index.html');
  return {page,errors};
}

async function refresh(page,view='bookTracker'){
  await page.evaluate(async view=>{
    session={mode:'director'};
    for(const [name,value] of [['loadingScreen','none'],['appShell','block']])document.getElementById(name).style.display=value;
    const names=['students','courses','classes','practiceProgress'];
    const [settings,...collections]=await Promise.all([
      fsdb.doc('meta/settings').get(),...names.map(name=>fsdb.collection(name).get())
    ]);
    db.settings=settings.data();
    for(const [i,name] of names.entries()){
      const docs=collections[i].docs;
      db[name]=name==='practiceProgress'?
        Object.fromEntries(docs.map(doc=>[doc.id,doc.data()])):docs.map(doc=>({id:doc.id,...doc.data()}));
    }
    goto(view);
  },view);
}

async function popupFor(page,action){
  const [popup]=await Promise.all([page.waitForEvent('popup'),action()]);
  await popup.getByRole('button',{name:'인쇄 / PDF 저장'}).and(popup.locator('button:enabled')).waitFor();
  return popup;
}
async function confirmRemoval(page,count,accept=true){
  const dialog=page.locator('#modalBg');
  await dialog.waitFor({state:'visible'});
  assert.match(await dialog.locator('#modalBody').textContent(),new RegExp('에서 '+count+'건을 제거할까요'));
  await dialog.getByRole('button',{name:accept?'확인':'취소',exact:true}).click();
}
async function finishPrint(popup,count,accept=true){
  const confirmation=popup.waitForEvent('dialog').then(async dialog=>{
    assert.match(dialog.message(),new RegExp('인쇄가 끝난 '+count+'건을'));
    if(accept)await dialog.accept();else await dialog.dismiss();
  });
  await Promise.all([confirmation,popup.getByRole('button',{name:'인쇄 완료 처리'}).click()]);
}

async function main() {
  const fixture=JSON.parse(await fs.readFile(process.env.MNM_BOOKMARK_APPROVED_FIXTURE,'utf8'));
  const approvedIds=fixture.courses.flatMap(course=>course.units.flatMap(unit=>unit.areas.map(area=>area.id)));
  assert.equal(approvedIds.length,28);
  const rawRules=await fs.readFile(path.join(root,'firestore.rules'),'utf8');
  const originalUid=rawRules.match(/request\.auth\.uid == '([^']+)'/)?.[1];
  assert.ok(originalUid);
  const firestore={host,port,rules:rawRules.replaceAll(originalUid,ownerUid)};
  const env=await initializeTestEnvironment({projectId,firestore});
  const restored=await initializeTestEnvironment({projectId:backupProjectId,firestore});
  let browser;
  try{
    await Promise.all([env.clearFirestore(),restored.clearFirestore()]);
    const owner=env.authenticatedContext(ownerUid).firestore();
    const student=env.authenticatedContext('synthetic-student-session').firestore();
    const anon=env.unauthenticatedContext().firestore();
    const settings=owner.doc('meta/settings');
    const tracker=async()=>(await settings.get()).data().bookTrackerV1;
    const manualKey=encodeURIComponent(unapprovedId)+'|'+encodeURIComponent('익힘책');
    const manual={course:unapprovedId,book:'익힘책',verified:true,rows:[{unit:'초안 단원',name:'임의 소분'}]};
    await Promise.all([
      settings.set({bookTrackerV1:{templates:{[manualKey]:manual},cards:{bt_manual:legacy,'track_old-done':oldDoneCard,unassigned}},otherSetting:'preserve'}),
      owner.doc('practiceProgress/'+studentA).set(storedProgress),
      owner.doc('courses/'+courseId).set({name:'[중등] 중1-1학기',steps:[]}),
      owner.doc('courses/'+unapprovedId).set({name:'[중등] 중1-2학기',steps:[]}),
      owner.doc('classes/'+classA).set({name:'합성 A반',studentIds:[studentA,studentB]}),
      owner.doc('classes/'+classB).set({name:'합성 B반',studentIds:[studentB,studentC]}),
      ...[studentA,studentB,studentC].map((id,i)=>owner.doc('students/'+id).set({name:'합성학생 '+i,grade:i===1?'초6':'중1',status:'active'})),
    ]);
    await env.withSecurityRulesDisabled(async context=>{
      await context.firestore().doc('studentSessions/synthetic-student-session').set({studentId:studentA,code:'TEST-BOOKMARK'});
    });
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--no-proxy-server']});
    const {page,errors}=await openApp(browser);
    await refresh(page);
    await page.evaluate(({studentA})=>BTassigned(studentA,db.practiceProgress[studentA].tracks,{offerSetup:false}),{studentA});
    assert.deepEqual((await tracker()).cards,{bt_manual:legacy,'track_old-done':oldDoneCard,unassigned});
    pass('공통 승인판 등록 전 기본 소분·기존 수동 템플릿의 자동 생성 차단');

    const upload=async value=>page.getByLabel('승인 영역 JSON 불러오기').setInputFiles({
      name:'approved.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))
    });
    const invalid=structuredClone(fixture);
    invalid.courses[0].units[0].areas[0].status='draft';
    await upload(invalid);
    await page.getByText(/불러오기 실패.*승인된 학습 영역/).waitFor();
    assert.ok(!(await tracker()).approvedAreaVersion);
    page.once('dialog',dialog=>dialog.accept());
    await upload(fixture);
    await page.getByText('승인 영역 28개를 공통 기준으로 저장했습니다.').waitFor();
    const version=(await tracker()).approvedAreaVersion;
    const versionPath='meta/bookmark_'+version;
    assert.deepEqual((await owner.doc(versionPath).get()).data().courses[0].units.flatMap(unit=>unit.areas.map(a=>a.id)),approvedIds);
    await Promise.all([assertFails(student.doc(versionPath).get()),assertFails(anon.doc('meta/settings').get())]);
    pass('초안 거부, 승인 28개 ID 유지 및 원장 전용 저장');

    await refresh(page);
    await page.evaluate(course=>BT.choose(course,'개념책'),courseId);
    await page.getByText(/기존 진행 교재 책갈피 생성/).click();
    assert.equal(await page.locator('input[value="old-manual"],input[value="no-approval"],input[value="old-done"]').count(),0);
    await page.locator('input[value="old-selected"]').check();
    await page.getByRole('button',{name:'선택한 진행 교재 책갈피 생성'}).click();
    await page.getByText('선택한 교재의 책갈피 1개 생성').waitFor();
    assert.equal((await tracker()).cards['track_old-selected'].bookmarkVersionId,version);
    assert.equal((await tracker()).cards['track_old-skipped'],undefined);
    assert.deepEqual((await owner.doc('practiceProgress/'+studentA).get()).data(),storedProgress);
    pass('학습 중 교재는 선택한 항목만 생성하고 원본 진도 유지');

    await page.evaluate(({studentA,courseId})=>{
      currentSubState._newTrackDraft={[studentA]:{courseId,category:'심화회독',startDate:'2026-12-07',targetDate:'2027-01-30'}};
      currentSubState._addingTrack={};
      return confirmAddPresetBundle(studentA,0);
    },{studentA,courseId});
    assert.deepEqual((await owner.doc('practiceProgress/'+studentA).get()).data(),storedProgress);
    // Assign to a different student with an existing grade different from the course grade.
    await page.evaluate(({studentB,courseId})=>{
      currentSubState._newTrackDraft={[studentB]:{courseId,category:'심화회독',startDate:'2026-12-07',targetDate:'2027-01-30'}};
      return confirmAddPresetBundle(studentB,0);
    },{studentB,courseId});
    const individual=(await owner.doc('practiceProgress/'+studentB).get()).data().tracks[0];
    const originalCard=(await tracker()).cards['track_'+individual.id];
    assert.equal(originalCard.book,'고쟁이');
    assert.equal(originalCard.bookmarkVersionId,version);
    assert.equal(individual.startDate,'2026-12-07');
    assert.equal(individual.targetDate,'2027-01-30');
    pass('개별 신규 교재 배정의 자동 생성 및 날짜 저장');

    await refresh(page,'classes');
    await page.evaluate(id=>{currentSubState.classId=id;render();},classA);
    await page.locator('#bulkTrackCourseSel').selectOption(courseId);
    await page.locator('#bulkTrackCategorySel').selectOption('2회독');
    await page.locator('#bulkTrackBundleSel').selectOption('1');
    await page.locator('#bulkTrackTargetDate').fill('2027-02-12');
    await page.getByRole('button',{name:'반 전체 등록',exact:true}).click();
    const books=['익힘책 2회독','일품'];
    let progA,progB,batchReady=false;
    for(let retry=0;retry<35&&!batchReady;retry++){
      const [saved,first,second]=await Promise.all([
        tracker(),
        owner.doc('practiceProgress/'+studentA).get({source:'server'}),
        owner.doc('practiceProgress/'+studentB).get({source:'server'}),
      ]);
      progA=first.data();
      progB=second.data();
      batchReady=[progA,progB].every(record=>{
        const added=record?.tracks.filter(track=>books.includes(track.book))||[];
        return added.length===2&&added.every(track=>saved.cards['track_'+track.id]);
      });
      if(!batchReady)await pause(200);
    }
    assert.ok(batchReady,'반 일괄 배정의 진도 및 책갈피 트랜잭션 완료');
    const added=progB.tracks.slice(1);
    assert.equal(added.length,2);
    assert.ok(added.every(track=>track.targetDate==='2027-02-12'&&!track.startDate));
    assert.ok(added.every(track=>(progA.tracks||[]).some(row=>row.book===track.book)));
    assert.deepEqual(progA.tracks.slice(0,storedProgress.tracks.length),storedProgress.tracks);
    assert.equal(progA.preserve,storedProgress.preserve);
    pass('기존 반 일괄 배정으로 각 학생에 동일 기준을 연결하고 기존 진도 보존');

    await refresh(page);
    await page.evaluate(({studentA,studentB,individual})=>{
      const racing=db.practiceProgress[studentA].tracks.find(track=>track.id==='old-skipped');
      return Promise.all([
        BTassigned(studentA,[racing],{offerSetup:false}),
        BTassigned(studentA,[racing],{offerSetup:false}),
        BTassigned(studentB,[individual],{offerSetup:false}),
        BTassigned(studentA,db.practiceProgress[studentA].tracks.filter(track=>['old-manual','no-approval'].includes(track.id)),{offerSetup:false}),
      ]);
    },{studentA,studentB,individual});
    const cards=(await tracker()).cards;
    assert.deepEqual(cards['track_'+individual.id],originalCard);
    assert.deepEqual(cards.bt_manual,legacy);
    assert.deepEqual(cards['track_old-done'],oldDoneCard);
    assert.equal(Object.values(cards).filter(card=>card.studentId===studentA&&card.book==='익힘책').length,1);
    assert.ok(!cards['track_old-manual']&&!cards['track_no-approval']);
    assert.deepEqual((await tracker()).templates[manualKey],manual);
    pass('동시 재요청과 기존 수동 카드의 중복 방지 및 미승인 과정 차단');

    await page.reload();
    await refresh(page);
    await page.getByLabel('인쇄할 반').selectOption(classA);
    assert.equal(await page.getByLabel('인쇄할 학생').locator('option').count(),3);
    await page.getByLabel('표시된 책갈피 전체 선택').check();
    const classPrint=await popupFor(page,()=>page.getByRole('button',{name:'선택 카드 인쇄 미리보기',exact:true}).click());
    assert.equal(await classPrint.locator('.bt-card').count(),Object.values(cards).filter(card=>[studentA,studentB].includes(card.studentId)).length);
    assert.ok(await classPrint.locator('.bt-course').count()>0);
    assert.equal(await classPrint.getByText('교재용 익힘책',{exact:true}).count(),0);
    assert.ok((await classPrint.pdf({preferCSSPageSize:true,printBackground:true})).length>1000);
    await classPrint.close();
    pass('재접속 뒤 반별 선택이 해당 반 학생만 일괄 PDF 인쇄');

    await page.getByLabel('인쇄할 학생').selectOption(studentB);
    await page.getByLabel('표시된 책갈피 전체 선택').check();
    const individualPrint=await popupFor(page,()=>page.getByRole('button',{name:'선택 카드 인쇄 미리보기',exact:true}).click());
    assert.equal(await individualPrint.locator('.bt-card').count(),3);
    assert.ok((await individualPrint.locator('.bt-student .bt-field-value').allTextContents()).every(name=>name==='합성학생 1'));
    const printed=individualPrint.locator('.bt-card').filter({has:individualPrint.getByRole('heading',{name:'고쟁이',exact:true})});
    assert.equal(await printed.locator('.bt-course').textContent(),'중1-1');
    assert.equal(await printed.locator('.bt-start .bt-field-value').textContent(),'2026-12-07');
    assert.equal(await printed.locator('.bt-target .bt-field-value').textContent(),'2027-01-30');
    assert.deepEqual(await printed.locator('[data-area-id]').evaluateAll(areas=>areas.map(area=>area.dataset.areaId)),approvedIds);
    assert.deepEqual(await individualPrint.locator('.bt-finished .bt-field-value').allTextContents(),['','','']);
    assert.deepEqual(await individualPrint.locator('.bt-stars').allTextContents(),['☆☆☆☆☆','☆☆☆☆☆','☆☆☆☆☆']);
    await individualPrint.close();
    pass('학생별 출력에 등록값·승인 순서를 적용하고 완북일·별점 수기란 유지');

    await page.getByLabel('인쇄할 반').selectOption('');
    await page.getByLabel(/교재용 .*교재용 익힘책/).check();
    const emptyPrint=await popupFor(page,()=>page.getByRole('button',{name:'선택 카드 인쇄 미리보기',exact:true}).click());
    assert.equal(await emptyPrint.locator('.bt-student .bt-field-value').textContent(),'');
    await emptyPrint.close();
    assert.deepEqual((await tracker()).cards,cards);
    pass('미배정 이름 공란과 출력 전후 카드·ID 보존');

    const backup=JSON.parse(await page.evaluate(async()=>JSON.stringify(await buildFullBackupSnapshot())));
    assert.deepEqual(backup._backupMeta.failed,[]);
    assert.deepEqual(backup.practiceProgress[studentA],progA);
    assert.deepEqual(backup.meta.settings.bookTrackerV1.cards,cards);
    assert.ok(backup.meta['bookmark_'+version]);
    const copy=restored.authenticatedContext(ownerUid).firestore();
    const documents=[
      ['meta/settings',backup.meta.settings],
      [versionPath,backup.meta['bookmark_'+version]],
      ...Object.entries(backup.practiceProgress).map(([id,doc])=>['practiceProgress/'+id,doc]),
    ];
    await Promise.all(documents.map(([id,doc])=>copy.doc(id).set(doc)));
    for(const [id,doc] of documents)assert.deepEqual((await copy.doc(id).get()).data(),doc);
    pass('운영 앱의 JSON 백업 경로를 재현하고 다른 에뮬레이터 프로젝트에서 ID·연결 복원 대조');

    await refresh(page,'classes');
    await page.evaluate(id=>{currentSubState.classId=id;render();},classA);
    const trackButton=page.locator('button[onclick="BT.printTrack(\''+studentA+'\',\'old-skipped\')"]');
    const existingPreview=await popupFor(page,()=>trackButton.click());
    assert.equal(await existingPreview.locator('article[data-side=front] h2').textContent(),'익힘책');
    await existingPreview.close();
    const savedCard=(await tracker()).cards['track_old-skipped'];
    assert.ok(savedCard);
    const repeatPreview=await popupFor(page,()=>trackButton.click());
    await repeatPreview.close();
    assert.deepEqual((await tracker()).cards['track_old-skipped'],savedCard);
    assert.deepEqual((await owner.doc('practiceProgress/'+studentA).get()).data(),progA);
    pass('반 관리에서 진행 교재 즉시 생성 후 같은 책갈피 재인쇄 및 기존 진도 보존');

    await page.getByText('학생·교재 선택 인쇄',{exact:true}).click();
    const batch=page.locator('form').filter({has:page.getByRole('button',{name:'선택한 교재 책갈피 인쇄'})});
    const choose=(stu,id)=>batch.getByRole('checkbox').filter({visible:true}).and(batch.locator('input[name=track]'))
      .evaluateAll((inputs,key)=>inputs.findIndex(input=>input.value===key),JSON.stringify([stu,id]));
    for(const [stu,id] of [[studentA,'old-manual'],[studentA,'no-approval'],[studentB,individual.id]]){
      const index=await choose(stu,id);
      assert.ok(index>=0);
      await batch.locator('input[name=track]').nth(index).check();
    }
    const selectedPrint=await popupFor(page,()=>batch.getByRole('button',{name:'선택한 교재 책갈피 인쇄'}).click());
    assert.deepEqual((await selectedPrint.locator('article[data-side=front] h2').allTextContents()).sort(),['고쟁이','연산책']);
    assert.equal(await selectedPrint.getByText(/승인 소분이 없어 인쇄를 보류한 교재 1건/).count(),1);
    await selectedPrint.close();
    assert.ok(!(await tracker()).cards['track_no-approval']);
    assert.deepEqual((await tracker()).cards.bt_manual,legacy);
    pass('반 화면에서 학생·교재 선택 일괄 인쇄, 미승인 교재 안내, 기존 카드 재사용');

    await page.locator('#bulkTrackCourseSel').selectOption(courseId);
    await page.locator('#bulkTrackCategorySel').selectOption('2회독');
    await page.locator('#bulkTrackBundleSel').selectOption('1');
    const beforeBundle=(await tracker()).cards;
    const bundlePrint=await popupFor(page,()=>page.getByRole('button',{name:'배정된 묶음 책갈피 인쇄'}).click());
    assert.deepEqual((await bundlePrint.locator('article[data-side=front] h2').allTextContents()).sort(),['익힘책 2회독','익힘책 2회독','일품','일품']);
    await bundlePrint.close();
    assert.deepEqual((await tracker()).cards,beforeBundle);
    assert.deepEqual((await owner.doc('practiceProgress/'+studentB).get()).data(),progB);
    pass('반 전체 등록에 사용한 교재 묶음을 배정 수정 없이 바로 인쇄');

    const openAssignment=()=>page.evaluate(({studentB,courseId})=>{
      currentSubState._newTrackDraft={[studentB]:{courseId,category:'1회독'}};
      currentSubState._addingTrack={[studentB]:true};
      render();
    },{studentB,courseId});
    await openAssignment();
    const assignmentButton=page.getByRole('button',{name:'등록하고 책갈피 인쇄',exact:true});
    const newPrint=await popupFor(page,()=>assignmentButton.click());
    assert.deepEqual(await newPrint.locator('article[data-side=front] h2').allTextContents(),['개념책','익힘책','연산책']);
    await newPrint.close();
    const afterAssign=(await owner.doc('practiceProgress/'+studentB).get()).data();
    assert.deepEqual(afterAssign.tracks.slice(0,progB.tracks.length),progB.tracks);
    const afterAssignCards=(await tracker()).cards;
    await refresh(page,'classes');
    await page.evaluate(id=>{currentSubState.classId=id;render();},classA);
    await openAssignment();
    const reprintBundle=await popupFor(page,()=>assignmentButton.click());
    assert.equal(await reprintBundle.locator('article[data-side=front]').count(),3);
    await reprintBundle.close();
    assert.deepEqual((await owner.doc('practiceProgress/'+studentB).get()).data(),afterAssign);
    assert.deepEqual((await tracker()).cards,afterAssignCards);
    pass('교재 추가의 등록·인쇄와 같은 묶음 재시도에서 기존 진도·카드 ID 보존');

    const openClass=id=>page.evaluate(classId=>{currentSubState.classId=classId;render();},id);
    const queue=page.locator('#btPrintQueue');
    const countButton=n=>queue.getByRole('button',{name:'인쇄 대기함 '+n+'건',exact:true});
    const trackQueueButton=id=>page.locator('button[data-queue-label="인쇄 대기함에 담기"][onclick*="'+id+'"]');
    async function waitQueued(button,queued){
      await button.and(page.locator('[aria-pressed="'+queued+'"]')).waitFor();
      assert.equal(await button.textContent(),queued?'✓ 담기 완료':'인쇄 대기함에 담기');
    }
    const legacyButton=trackQueueButton('old-manual');
    await page.evaluate(()=>{
      window.restoreQueueStorage=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(key.startsWith('mnm_bookmark_print_queue_v1:'))throw new DOMException('Quota exceeded','QuotaExceededError');
        return window.restoreQueueStorage.call(this,key,value);
      };
    });
    await legacyButton.click();
    await page.locator('#actionToast').and(page.getByText(/인쇄 대기함에 저장하지 못했습니다/)).waitFor();
    await waitQueued(legacyButton,false);
    await countButton(0).waitFor();
    await page.evaluate(()=>{Storage.prototype.setItem=window.restoreQueueStorage;});
    pass('대기함 저장 실패를 안내하고 버튼과 건수는 저장 전 상태 유지');

    await legacyButton.click();
    await countButton(1).waitFor();
    await waitQueued(legacyButton,true);
    assert.equal(await legacyButton.evaluate(button=>getComputedStyle(button).backgroundColor),'rgb(228, 245, 232)');
    await page.locator('#actionToast').and(page.getByText('인쇄 대기함에 담았습니다',{exact:true})).waitFor();
    await page.evaluate(id=>BT.printTrack(id,'old-manual',true),studentA);
    await queue.getByText('이미 담긴 항목 1건.',{exact:false}).waitFor();
    await openClass(classB);
    await trackQueueButton(individual.id).click();
    await countButton(2).waitFor();
    await openClass(classA);
    await waitQueued(legacyButton,true);
    await page.reload();
    await refresh(page,'classes');
    await openClass(classB);
    await waitQueued(trackQueueButton(individual.id),true);
    await countButton(2).click();
    assert.equal(await queue.getByRole('checkbox').count(),2);
    assert.equal(await queue.getByText(/합성학생 0 .*연산책/).count(),1);
    assert.equal(await queue.getByText(/합성학생 1 .*고쟁이/).count(),1);
    pass('다른 반·학생·교재의 대기함 공유, 새로고침 보존, 중복 방지');

    await queue.getByRole('checkbox',{name:/합성학생 0 .*연산책/}).check();
    const canceled=await popupFor(page,()=>queue.getByRole('button',{name:'선택 인쇄',exact:true}).click());
    assert.deepEqual(await canceled.locator('.bt-card h2').allTextContents(),['연산책']);
    await canceled.evaluate(()=>{window.print=()=>window.dispatchEvent(new Event('afterprint'));});
    await canceled.getByRole('button',{name:'인쇄 / PDF 저장'}).click();
    assert.equal(await canceled.getByRole('checkbox').isChecked(),false);
    await canceled.close();
    await countButton(2).waitFor();
    pass('선택 미리보기 및 브라우저 인쇄 대화상자 취소 이후 대기 건수 유지');

    const whole=await popupFor(page,()=>queue.getByRole('button',{name:'전체 인쇄',exact:true}).click());
    assert.equal(await whole.locator('.bt-card[data-side="front"]').count(),2);
    await whole.evaluate(()=>{window.print=()=>window.dispatchEvent(new Event('afterprint'));});
    await whole.getByRole('button',{name:'인쇄 / PDF 저장'}).click();
    await whole.getByRole('checkbox',{name:/합성학생 0 .*연산책/}).check();
    await finishPrint(whole,1);
    await countButton(1).waitFor();
    await whole.getByText('1건의 인쇄 완료를 확인했습니다.').waitFor();
    await whole.close();
    await openClass(classA);
    await waitQueued(legacyButton,false);
    await legacyButton.click();
    await countButton(2).waitFor();
    await waitQueued(legacyButton,true);
    await legacyButton.click();
    await countButton(1).waitFor();
    await openClass(classB);
    await waitQueued(trackQueueButton(individual.id),true);
    assert.equal(await queue.getByText(/합성학생 1 .*고쟁이/).count(),1);
    const stale=await popupFor(page,()=>queue.getByRole('button',{name:'전체 인쇄',exact:true}).click());
    await stale.evaluate(()=>{window.print=()=>{};});
    await stale.getByRole('button',{name:'인쇄 / PDF 저장'}).click();
    await queue.getByRole('button',{name:'대기함에서 삭제'}).click();
    await confirmRemoval(page,1);
    await countButton(0).waitFor();
    await waitQueued(trackQueueButton(individual.id),false);
    await trackQueueButton(individual.id).click();
    await countButton(1).waitFor();
    await stale.getByRole('checkbox').check();
    await finishPrint(stale,1);
    await stale.getByText('0건의 인쇄 완료를 확인했습니다.').waitFor();
    await countButton(1).waitFor();
    await stale.close();
    await trackQueueButton(individual.id).click();
    await countButton(0).waitFor();
    await waitQueued(trackQueueButton(individual.id),false);
    assert.deepEqual((await tracker()).cards,afterAssignCards);
    assert.deepEqual((await owner.doc('practiceProgress/'+studentA).get()).data(),progA);
    assert.deepEqual((await owner.doc('practiceProgress/'+studentB).get()).data(),afterAssign);
    pass('실제 완료 확인 항목만 제거, 오래된 창은 다시 담은 항목 보호, 수동 삭제 후 카드·진도 보존');

    await page.evaluate(({studentC,courseId})=>{
      currentSubState._newTrackDraft={[studentC]:{courseId,category:'1회독'}};
      currentSubState._addingTrack={[studentC]:true};
      render();
    },{studentC,courseId});
    const registerQueue=page.locator('button[data-queue-label="등록하고 대기함에 담기"]');
    await registerQueue.click();
    await countButton(3).waitFor();
    await registerQueue.and(page.locator('[aria-pressed="true"]')).waitFor();
    const studentCTracks=(await owner.doc('practiceProgress/'+studentC).get()).data().tracks;
    assert.equal(studentCTracks.length,3);
    assert.deepEqual(studentCTracks.map(track=>track.book),['개념책','익힘책','연산책']);
    const registered=(await tracker()).cards;
    assert.ok(studentCTracks.every(track=>registered['track_'+track.id].bookmarkVersionId===version));
    await registerQueue.click();
    await registerQueue.and(page.locator('[aria-pressed="false"]')).waitFor();
    await countButton(0).waitFor();
    assert.deepEqual((await tracker()).cards,registered);
    assert.deepEqual((await owner.doc('practiceProgress/'+studentC).get()).data().tracks,studentCTracks);
    pass('신규 배정 버튼이 담기 완료로 변경되고 다시 누르면 대기함만 비움');

    await page.locator('#bulkTrackCourseSel').selectOption(courseId);
    await page.locator('#bulkTrackCategorySel').selectOption('1회독');
    const queuedBundle=page.locator('button[data-queue-label="배정된 묶음 대기함에 담기"]');
    const registerClassQueue=page.locator('button[data-queue-label="반 전체 등록 후 대기함에 담기"]');
    await queuedBundle.click();
    await countButton(6).waitFor();
    await queuedBundle.and(page.locator('[aria-pressed="true"]')).waitFor();
    await registerClassQueue.and(page.locator('[aria-pressed="true"]')).waitFor();
    await page.evaluate(()=>render());
    await queuedBundle.and(page.locator('[aria-pressed="true"]')).waitFor();
    await queuedBundle.click();
    await countButton(0).waitFor();
    await registerClassQueue.and(page.locator('[aria-pressed="false"]')).waitFor();
    await page.locator('#bulkTrackCategorySel').selectOption('심화회독');
    await registerClassQueue.click();
    await countButton(2).waitFor();
    await registerClassQueue.and(page.locator('[aria-pressed="true"]')).waitFor();
    await registerClassQueue.click();
    await countButton(0).waitFor();
    const newClassTrack=(await owner.doc('practiceProgress/'+studentC).get()).data().tracks.find(track=>track.book==='고쟁이');
    assert.ok(newClassTrack);
    pass('반 전체 신규 배정과 기존 교재 묶음에 완료·제거 상태를 적용');

    const pick=page.locator('button[data-queue-label="선택한 교재 대기함에 담기"]');
    const details=pick.locator('xpath=ancestor::details');
    if(!(await details.evaluate(node=>node.open)))await details.getByText('학생·교재 선택 인쇄',{exact:true}).click();
    const pickTrack=batch.locator('input[name="track"]').filter({visible:true});
    const keys=await pickTrack.evaluateAll(inputs=>inputs.map(input=>input.value));
    await pickTrack.nth(keys.indexOf(JSON.stringify([studentB,individual.id]))).check();
    await pickTrack.nth(keys.indexOf(JSON.stringify([studentC,newClassTrack.id]))).check();
    await pick.click();
    await countButton(2).waitFor();
    await pick.and(page.locator('[aria-pressed="true"]')).waitFor();
    await pick.click();
    await countButton(0).waitFor();
    await pick.and(page.locator('[aria-pressed="false"]')).waitFor();
    await page.evaluate(()=>{session={mode:'student',studentId:'release-student-c'};goto('studentHomework');});
    assert.equal(await queue.count(),0);
    pass('학생·교재 선택 담기와 버튼으로 제거 및 학생 화면 비노출');

    const originalTracker=await tracker();
    const originals=originalTracker.cards;
    const originalProgress=await Promise.all([studentA,studentB,studentC].map(async id=>(await owner.doc('practiceProgress/'+id).get()).data()));
    await refresh(page,'classes');
    await openClass(classB);
    await page.locator('#bulkTrackCourseSel').selectOption(courseId);
    await page.locator('#bulkTrackCategorySel').selectOption('1회독');
    await queuedBundle.click();
    await countButton(6).waitFor();
    if(await countButton(6).getAttribute('aria-expanded')==='false')await countButton(6).click();
    const queueSelectDelete=queue.getByRole('button',{name:'선택 삭제',exact:true});
    assert.equal(await queueSelectDelete.isEnabled(),false);
    await queue.getByRole('checkbox').nth(0).check();
    await queue.getByRole('checkbox').nth(1).check();
    await queueSelectDelete.click();
    await confirmRemoval(page,2,false);
    await countButton(6).waitFor();
    assert.equal(await queue.getByRole('checkbox').count(),6);
    await queueSelectDelete.click();
    await confirmRemoval(page,2);
    await countButton(4).waitFor();
    assert.equal(await queue.getByRole('checkbox').count(),4);
    const bulkPrinted=await popupFor(page,()=>queue.getByRole('button',{name:'전체 인쇄',exact:true}).click());
    await bulkPrinted.evaluate(()=>{window.print=()=>{};});
    await bulkPrinted.getByRole('button',{name:'인쇄 / PDF 저장'}).click();
    await bulkPrinted.getByRole('checkbox').nth(0).check();
    await bulkPrinted.getByRole('checkbox').nth(1).check();
    await finishPrint(bulkPrinted,2,false);
    await countButton(4).waitFor();
    await finishPrint(bulkPrinted,2);
    await countButton(2).waitFor();
    await bulkPrinted.getByText('2건의 인쇄 완료를 확인했습니다.').waitFor();
    await bulkPrinted.close();
    await queue.getByRole('button',{name:'전체 비우기',exact:true}).click();
    await confirmRemoval(page,2);
    await countButton(0).waitFor();
    assert.equal(await queue.getByRole('checkbox').count(),0);
    assert.deepEqual(await tracker(),originalTracker);
    pass('인쇄 대기함 선택 삭제·전체 비우기·인쇄 완료 일괄 처리의 건수 및 취소 검증');

    const readd=trackQueueButton(individual.id);
    const queueStorageKey='mnm_bookmark_print_queue_v1:'+ownerUid;
    const storedQueue=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]'),queueStorageKey);
    await waitQueued(readd,false);
    await readd.click();
    await countButton(1).waitFor();
    const [removed]=await storedQueue();
    assert.equal(removed.id,'track_'+individual.id);
    // Model a storage update that arrived before the displayed button was refreshed.
    await page.evaluate(key=>localStorage.setItem(key,'[]'),queueStorageKey);
    await waitQueued(readd,true);
    await readd.click();
    await page.waitForFunction(({key,oldToken})=>{
      const current=JSON.parse(localStorage.getItem(key)||'[]');
      return current.length===1&&current[0].token!==oldToken;
    },{key:queueStorageKey,oldToken:removed.token},{timeout:5000});
    const [queuedAgain]=await storedQueue();
    assert.equal(queuedAgain.id,removed.id);
    assert.notEqual(queuedAgain.token,removed.token);
    await waitQueued(readd,true);
    pass('다른 화면에서 삭제되어 담기 완료 표시가 남아 있어도 첫 클릭에 다시 담기');

    // A past duplicate must not leave a hidden membership after clearing the queue.
    await page.evaluate(({key,older,current})=>{
      localStorage.setItem(key,JSON.stringify([older,current]));
      window.dispatchEvent(new StorageEvent('storage',{key}));
    },{key:queueStorageKey,older:removed,current:queuedAgain});
    assert.equal(await queue.getByRole('checkbox').count(),1);
    await queue.getByRole('button',{name:'전체 비우기',exact:true}).click();
    await confirmRemoval(page,1);
    await countButton(0).waitFor();
    await waitQueued(readd,false);
    assert.deepEqual(await storedQueue(),[]);

    for(let cycle=0;cycle<3;cycle++){
      await readd.click();
      await countButton(1).waitFor();
      await waitQueued(readd,true);
      assert.deepEqual((await storedQueue()).map(entry=>entry.id),[removed.id]);
      if(cycle===1)await queue.getByRole('checkbox').check();
      await queue.getByRole('button',{name:['대기함에서 삭제','선택 삭제','전체 비우기'][cycle],exact:true}).click();
      await confirmRemoval(page,1);
      await countButton(0).waitFor();
      await waitQueued(readd,false);
    }
    assert.deepEqual(await tracker(),originalTracker);
    pass('예전 중복 대기 기록 정리와 동일 책갈피 담기·삭제·재담기 3회');

    await page.evaluate(id=>BT.printTrack(id,'old-manual',true),studentA);
    await countButton(1).waitFor();
    const [beforeArchiveDelete]=await storedQueue();
    await refresh(page);
    const archive=page.locator('#btOutputArchive');
    const archiveCount=n=>archive.getByRole('heading',{name:'출력 보관함 '+n+'건',exact:true});
    const archiveItem=id=>archive.locator('input[data-output-id="'+id+'"]');
    const allCount=Object.keys(originals).length;
    const removeSelected=archive.getByRole('button',{name:'선택 삭제',exact:true});
    const clearArchive=archive.getByRole('button',{name:'전체 비우기',exact:true});
    await archiveCount(allCount).waitFor();
    await archive.getByLabel('인쇄할 반').selectOption(classA);
    await archiveItem('bt_manual').check();
    await archiveItem('track_old-selected').check();
    await removeSelected.click();
    await confirmRemoval(page,2,false);
    await archiveCount(allCount).waitFor();
    await removeSelected.click();
    await confirmRemoval(page,2);
    await archiveCount(allCount-2).waitFor();
    await countButton(0).waitFor();
    assert.deepEqual(await storedQueue(),[]);
    assert.equal(await archiveItem('bt_manual').count(),0);
    assert.equal(await archiveItem('track_old-selected').count(),0);
    assert.deepEqual((await tracker()).cards,originals);
    await page.reload();
    await refresh(page);
    await archiveCount(allCount-2).waitFor();
    assert.equal(await archiveItem('bt_manual').count(),0);
    assert.equal(await archiveItem('unassigned').count(),1);
    pass('출력 보관함 선택 삭제는 해당 항목과 대기 상태만 지우고 재접속 후에도 유지');

    await archiveItem('track_'+individual.id).check();
    await archiveItem('unassigned').check();
    const archivePrint=await popupFor(page,()=>archive.getByRole('button',{name:'선택 카드 인쇄 미리보기'}).click());
    await archivePrint.evaluate(()=>{window.print=()=>window.dispatchEvent(new Event('afterprint'));});
    await archivePrint.getByRole('button',{name:'인쇄 / PDF 저장'}).click();
    await archiveCount(allCount-2).waitFor();
    await archivePrint.getByRole('button',{name:'모든 항목 선택'}).click();
    await finishPrint(archivePrint,2);
    await archiveCount(allCount-4).waitFor();
    await archivePrint.getByText('2건의 인쇄 완료를 확인했습니다.').waitFor();
    await archivePrint.close();
    await archive.getByLabel('인쇄할 반').selectOption(classA);
    await clearArchive.click();
    await confirmRemoval(page,allCount-4);
    await archiveCount(0).waitFor();
    await countButton(0).waitFor();
    await page.reload();
    await refresh(page);
    await archiveCount(0).waitFor();
    const cleared=await tracker();
    assert.deepEqual(cleared.cards,originals);
    assert.equal(Object.keys(cleared.outputArchive).length,allCount);
    assert.ok(Object.values(cleared.outputArchive).every(value=>value===false));
    assert.deepEqual(cleared.templates,originalTracker.templates);
    assert.equal(cleared.approvedAreaVersion,originalTracker.approvedAreaVersion);
    assert.deepEqual(await Promise.all([studentA,studentB,studentC].map(async id=>(await owner.doc('practiceProgress/'+id).get()).data())),originalProgress);
    pass('출력 보관함 일괄 완료·전체 비우기 이후 원본·승인 기준·학생 진도 보존');

    await page.evaluate(({courseId,studentA})=>{BT.choose(courseId,'연산책');BT.student(studentA);},{courseId,studentA});
    await page.getByRole('button',{name:'출력 보관함 추가'}).click();
    await archiveCount(1).waitFor();
    assert.equal(await archiveItem('bt_manual').count(),1);
    // A different device may still have an old unversioned queue entry.
    await page.evaluate(({key,entry})=>{
      const {id,token}=entry;
      localStorage.setItem(key,JSON.stringify([{id,token}]));
      window.dispatchEvent(new StorageEvent('storage',{key}));
    },{key:queueStorageKey,entry:beforeArchiveDelete});
    await countButton(0).waitFor();
    assert.deepEqual((await tracker()).cards,originals);
    const oldPrint=await popupFor(page,()=>archive.getByRole('button',{name:'선택 카드 인쇄 미리보기'}).click());
    await oldPrint.evaluate(()=>{window.print=()=>{};});
    await oldPrint.getByRole('button',{name:'인쇄 / PDF 저장'}).click();
    await oldPrint.getByRole('checkbox').check();
    await archive.getByRole('button',{name:'삭제',exact:true}).click();
    await confirmRemoval(page,1);
    await archiveCount(0).waitFor();
    await page.getByRole('button',{name:'출력 보관함 추가'}).click();
    await archiveCount(1).waitFor();
    await finishPrint(oldPrint,1);
    await oldPrint.getByText('0건의 인쇄 완료를 확인했습니다.').waitFor();
    await archiveCount(1).waitFor();
    await oldPrint.close();
    assert.deepEqual((await tracker()).cards,originals);
    await refresh(page,'classes');
    await openClass(classB);
    const reprintHidden=await popupFor(page,()=>page.locator('button[onclick*="'+individual.id+'"]').and(page.getByRole('button',{name:'책갈피 인쇄',exact:true})).click());
    assert.equal(await reprintHidden.locator('.bt-card h2').textContent(),'고쟁이');
    await reprintHidden.close();
    assert.deepEqual((await tracker()).cards,originals);
    pass('보관함에 다시 추가할 때 같은 원본 ID 재사용, 오래된 인쇄 창에서 재추가 항목 보호, 숨긴 카드 재인쇄');

    const beforeRelogin=await tracker();
    await countButton(0).waitFor();
    await page.evaluate(()=>{sessionStorage.setItem('test-bookmark-auth','signed-in');saveSessionLocal();});
    await page.reload();
    await countButton(0).waitFor();
    await page.getByRole('button',{name:'로그아웃',exact:true}).click();
    await page.getByPlaceholder('원장 이메일').fill('fixture@example.test');
    await page.getByPlaceholder('비밀번호를 입력해주세요').fill('synthetic-password');
    await page.getByRole('button',{name:'원장 모드로 입장'}).click();
    await countButton(0).waitFor();
    await page.locator('#navItems').getByText('반 관리').click();
    await openClass(classB);
    await waitQueued(readd,false);
    await readd.click();
    await countButton(1).waitFor();
    await waitQueued(readd,true);
    assert.deepEqual((await storedQueue()).map(entry=>entry.id),[removed.id]);
    const afterRelogin=await tracker();
    assert.equal(typeof afterRelogin.outputArchive[removed.id],'string');
    assert.deepEqual(afterRelogin,{...beforeRelogin,outputArchive:{...beforeRelogin.outputArchive,[removed.id]:afterRelogin.outputArchive[removed.id]}});
    assert.deepEqual(await Promise.all([studentA,studentB,studentC].map(async id=>(await owner.doc('practiceProgress/'+id).get()).data())),originalProgress);
    await refresh(page);
    await archive.getByLabel('인쇄할 반').selectOption('');
    await archiveItem(removed.id).waitFor();
    await archiveCount(2).waitFor();
    pass('전체 비우기와 재로그인 후 반별 페이지에서 다시 담으면 같은 ID가 출력 보관함에도 다시 나타남');

    for(const method of ['삭제','선택 삭제','전체 비우기']){
      const row=archiveItem(removed.id).locator('xpath=../..');
      if(method==='선택 삭제')await archiveItem(removed.id).check();
      if(method==='삭제')await row.getByRole('button',{name:method,exact:true}).click();
      else await archive.getByRole('button',{name:method,exact:true}).click();
      await confirmRemoval(page,method==='전체 비우기'?2:1);
      await archiveItem(removed.id).waitFor({state:'detached'});
      await countButton(0).waitFor();
      assert.ok(!(await storedQueue()).some(entry=>entry.id===removed.id));
      await refresh(page,'classes');
      await openClass(classB);
      await waitQueued(readd,false);
      await readd.click();
      await waitQueued(readd,true);
      await countButton(1).waitFor();
      await page.reload();
      await refresh(page);
      await archiveItem(removed.id).waitFor();
      assert.equal(await archiveItem(removed.id).count(),1);
    }
    assert.deepEqual((await tracker()).cards,originals);
    assert.deepEqual(await Promise.all([studentA,studentB,studentC].map(async id=>(await owner.doc('practiceProgress/'+id).get()).data())),originalProgress);
    pass('출력 보관함 개별·선택·전체 삭제 후 같은 책갈피를 반별 화면에서 3회 재등록, 새로고침과 기존 진도 보존');

    const allFixturePath=process.env.MNM_BOOKMARK_ALL_APPROVED_FIXTURE;
    if(allFixturePath){
      const allFixture=JSON.parse(await fs.readFile(allFixturePath,'utf8'));
      assert.equal(allFixture.courses.length,17);
      await refresh(page);
      page.once('dialog',dialog=>dialog.accept());
      await upload(allFixture);
      await page.getByText('승인 영역 519개를 공통 기준으로 저장했습니다.').waitFor();
      const beforeE3=await tracker();
      const allVersion=owner.doc('meta/bookmark_'+beforeE3.approvedAreaVersion);
      const approvedBefore=(await allVersion.get()).data();
      const term1='release-elementary-3-1', term2='release-elementary-3-2';
      await Promise.all([
        owner.doc('courses/'+term1).set({name:'[초등] 초3-1학기',steps:[]}),
        owner.doc('courses/'+term2).set({name:'초등학교 3학년·2학기',steps:[]}),
      ]);
      const gradeStudents=[studentA,studentC];
      const progressBefore=await Promise.all(gradeStudents.map(id=>owner.doc('practiceProgress/'+id).get().then(doc=>doc.data())));
      await refresh(page,'classes');
      for(const [index,stuId] of gradeStudents.entries()){
        const courseId=[term1,term2][index];
        await page.evaluate(({stuId,courseId})=>{
          currentSubState._newTrackDraft={[stuId]:{courseId,category:'1회독',startDate:'2026-12-10',targetDate:'2027-02-10'}};
          currentSubState._addingTrack={[stuId]:true};
          return confirmAddPresetBundle(stuId,0);
        },{stuId,courseId});
      }
      const afterE3=await tracker();
      const newTracks=await Promise.all(gradeStudents.map(async (studentId,index)=>{
        const after=(await owner.doc('practiceProgress/'+studentId).get()).data();
        const {tracks:oldTracks=[],...other}=progressBefore[index]||{};
        const {tracks,...updated}=after;
        assert.deepEqual(tracks.slice(0,oldTracks.length),oldTracks);
        assert.deepEqual(updated,other);
        const added=tracks.slice(oldTracks.length);
        assert.equal(added.length,3);
        for(const track of added){
          const card=afterE3.cards['track_'+track.id];
          assert.equal(card.studentId,studentId);
          assert.equal(card.student,index===0?'합성학생 0':'합성학생 2');
          assert.equal(card.bookmarkCourseId,'bm-e3-'+(index+1));
          assert.equal(card.bookmarkRevision,'e3-20261209');
          assert.equal(card.rows,undefined);
        }
        return added[0];
      }));
      assert.equal(Object.keys(afterE3.cards).length,Object.keys(beforeE3.cards).length+6);
      assert.deepEqual(Object.fromEntries(Object.keys(beforeE3.cards).map(id=>[id,afterE3.cards[id]])),beforeE3.cards);
      assert.equal(afterE3.approvedAreaVersion,beforeE3.approvedAreaVersion);
      assert.deepEqual((await allVersion.get()).data(),approvedBefore);
      pass('초3 두 학기 자동 생성 6건·학생명 연결, 기존 17개 과정 519개 승인판·기존 카드·진도 원형 보존');

      await refresh(page,'classes');
      for(const [i,classId] of [classA,classB].entries()){
        await openClass(classId);
        await trackQueueButton(newTracks[i].id).click();
        await waitQueued(trackQueueButton(newTracks[i].id),true);
      }
      await countButton(3).waitFor();
      await page.reload();
      await refresh(page);
      await countButton(3).waitFor();
      if(await countButton(3).getAttribute('aria-expanded')==='false')await countButton(3).click();
      const gradePrint=await popupFor(page,()=>queue.getByRole('button',{name:'전체 인쇄',exact:true}).click());
      for(const [index,studentName] of ['합성학생 0','합성학생 2'].entries()){
        const card=gradePrint.locator('article[data-side=front]').filter({hasText:studentName});
        assert.equal(await card.locator('.bt-course').textContent(),'초3-'+(index+1));
        assert.equal(await card.locator('.bt-start .bt-field-value').textContent(),'2026-12-10');
        assert.equal(await card.locator('.bt-target .bt-field-value').textContent(),'2027-02-10');
        const ids=await card.locator('[data-area-id]').evaluateAll(items=>items.map(item=>item.dataset.areaId));
        assert.equal(ids.length,28);
        assert.ok(ids.every(id=>id.startsWith('bm-e3-'+(index+1)+'-')));
        assert.ok(await card.locator('.bt-grid i').evaluateAll(dots=>dots.every(dot=>Math.abs(dot.getBoundingClientRect().width*25.4/96-10)<0.03)));
      }
      await gradePrint.close();
      assert.equal((await storedQueue()).length,3);
      assert.deepEqual(await tracker(),afterE3);
      pass('초3 두 반의 대기함 합산·재접속·혼합 인쇄, 양 학기 10mm와 날짜 및 기존 카드 재사용');
    }
    assert.deepEqual(errors,[]);
  }finally{
    if(browser)await browser.close();
    await Promise.all([env.cleanup(),restored.cleanup()]);
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
