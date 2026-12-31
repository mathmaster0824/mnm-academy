// Runs against a local Firestore emulator with the repository rules and synthetic records.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment, assertFails} = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-video-hotfix';
const host = '127.0.0.1';
const port = Number(process.env.MNM_FIRESTORE_PORT || 18206);
const origin = 'http://' + host + ':' + port;
const root = path.resolve(__dirname,'..');
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const director = 'video-fix-director', student = 'video-fix-student';
const classId = 'video_fix_class', date = '2026-12-11', id = 'student-a', other = 'student-b';
const key = classId+'_'+date, previous = classId+'_2026-12-10';
const archived = classId+'_2026-11-10';
const copyPath = 'studentRecords/'+key+'_'+id;
const photo = {url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='};
const old = {title:'기존 과제',url:origin+'/older-video',done:true,photos:[photo]};
const recovered = {title:'학생 사본의 과제',url:origin+'/mirrored-video',done:true,photos:[photo]};
const current = {title:'새 영상 과제',url:origin+'/play-test-video',videoType:'개념',courseId:'course',unit:'단원'};
const pending = {title:'지난달 미완료 과제',url:origin+'/archived-video',done:false};
const otherTask = {...current,done:false};
const fixturePhoto = Buffer.from(photo.url.split(',')[1], 'base64');
const errorLog = [];
const photoUploads = [];

async function openApp(browser,uid,clip){
  const context=await browser.newContext();
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    const name=path.basename(url.pathname);
    if(url.origin===origin && name==='index.html'){
      const html=await readFile(path.join(root,name),'utf8');
      const body=html.replace('firebase.initializeApp(firebaseConfig);','firebase.initializeApp({projectId:'+JSON.stringify(projectId)+'});')
        .replace('const fsdb = firebase.firestore();','const fsdb = firebase.firestore(); fsdb.useEmulator("127.0.0.1",'+port+
          ',{mockUserToken:{sub:'+JSON.stringify(uid)+'}});');
      assert.notEqual(html,body);
      return route.fulfill({contentType:'text/html',body});
    }
    if(url.origin===origin && name==='play-test-video'){
      return route.fulfill({contentType:'text/html',body:'<video controls muted src="/clip.webm"></video>'});
    }
    if(url.origin===origin && name==='clip.webm') return route.fulfill({contentType:'video/webm',body:clip});
    if(url.hostname==='mnm-photo-api.jihagondu.workers.dev'){
      const request=route.request();
      const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'authorization, x-mnm-role'};
      if(request.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if(url.pathname==='/photo') return route.fulfill({headers,contentType:'image/png',body:fixturePhoto});
      if(url.pathname==='/upload' && request.method()==='POST'){
        photoUploads.push({headers:request.headers(),body:request.postDataBuffer()});
        return route.fulfill({headers,json:{photo:{storageKey:'emulator-certification',url:'/photo?key=emulator-certification',contentType:'image/png'}}});
      }
      return route.abort();
    }
    if(url.origin===origin && /^\/[\w.-]+\.js$/.test(url.pathname)){
      try{return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(root,name))});}
      catch(e){if(e.code!=='ENOENT')throw e;}
    }
    if(url.hostname==='www.gstatic.com' && name.startsWith('firebase-')){
      const body=name==='firebase-auth-compat.js'
        ? 'firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'+JSON.stringify(uid)+',getIdToken:async()=>"local-test-token"}});'
        : await readFile(path.join(firebaseDir,name));
      return route.fulfill({contentType:'application/javascript',body});
    }
    if(url.origin===origin) return route.continue();
    return route.abort();
  });
  context.on('page',page=>page.on('pageerror',e=>errorLog.push(e.message)));
  const page=await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-11T17:00:00+09:00'));
  await page.goto(origin+'/index.html');
  return page;
}

async function show(page,studentMode){
  await page.evaluate(async ({classId,date,id,studentMode})=>{
    window.todayISO=()=>date;
    window.academicTodayISO=()=>date;
    session=studentMode?{mode:'student',studentId:id}:{mode:'director'};
    document.getElementById('loginScreen').style.display='none';
    document.getElementById('appShell').style.display='block';
    if(studentMode){
      const doc=await fsdb.doc('students/'+id).get();
      db.students=[{id,...doc.data()}];
      const cls=await fsdb.doc('classes/'+classId).get();
      db.classes=[{id:classId,...cls.data()}];
      attachRoleListeners();
      currentView='studentHomework';
    }else{
      const cols=['students','classes','courses','videos'];
      const snaps=await Promise.all(cols.map(col=>fsdb.collection(col).get()));
      cols.forEach((col,i)=>{db[col]=snaps[i].docs.map(doc=>({id:doc.id,...doc.data()}));});
      currentView='classes';
      currentSubState={classId,classDate:date,_classDateLoaded:{[classId+'_'+date]:true}};
      await ensureClassDateData(classId,date,true);
    }
    render();
  },{classId,date,id,studentMode});
}

async function main(){
  const clip=await readFile(process.env.MNM_TEST_CLIP);
  const rules=await readFile(path.join(root,'firestore.rules'),'utf8');
  const owner=rules.match(/request\.auth\.uid == '([^']+)'/)[1];
  const env=await initializeTestEnvironment({projectId,firestore:{host,port,rules:rules.replaceAll(owner,director)}});
  let browser;
  try{
    await env.clearFirestore();
    const retained={attendance:'지각',note:'보존할 진도',dailyTestScore:93};
    const existingStudent={name:'검증 학생 A',grade:'중1',classId,status:'active',warnings:[{reason:'기존 기록'}]};
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await Promise.all([
        db.doc('classes/'+classId).set({name:'검증반',dayGroup:'mon-wed',studentIds:[id,other]}),
        db.doc('courses/course').set({name:'중1-1',steps:[]}),
        db.doc('videos/clip').set(current),
        db.doc('videos/old').set({...current,title:'제목이 바뀐 기존 과제',url:old.url}),
        db.doc('videos/historical').set({...current,title:'지난달 영상 다시 선택',url:pending.url}),
        db.doc('students/'+id).set(existingStudent),
        db.doc('students/'+other).set({name:'검증 학생 B',grade:'중1',classId,status:'active'}),
        db.doc('studentSessions/'+student).set({studentId:id,code:'SYNTH-A',pin:'1274'}),
        db.doc('studentCodes/SYNTH-A').set({studentId:id,status:'active'}),
        db.doc('studentPins/SYNTH-A').set({pin:'1274'}),
        db.doc('classRecords/'+key).set({[id]:{...retained,videoAssignments:[old]},[other]:retained}),
        db.doc('classRecords/'+previous).set({[id]:{videoAssignments:[...Array.from({length:10},(_,i)=>({...old,title:'직전 과제 '+i}))]},[other]:{videoAssignments:[otherTask]}}),
        db.doc('classRecords/'+archived).set({[id]:{...retained,videoAssignments:[pending]}}),
        db.doc('studentRecords/'+archived+'_'+id).set({studentId:id,date:archived.slice(-10),classId,classKey:archived,rec:{...retained,videoAssignments:[pending]}}),
        db.doc(copyPath).set({studentId:id,date,classId,classKey:key,rec:{...retained,videoAssignments:[recovered]}}),
      ]);
    });
    const store=env.authenticatedContext(director).firestore();
    const studentStore=env.authenticatedContext(student).firestore();
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--no-proxy-server']});
    const page=await openApp(browser,director,clip);
    await page.evaluate(async previous=>{
      session={mode:'director'};
      const historical=await fsdb.doc('classRecords/'+previous).get();
      db.classRecords[previous]=historical.data();
    },previous);
    await show(page,false);
    const card=page.locator('.class-record-box').filter({has:page.getByRole('heading',{name:/동영상 과제/})}).first();
    await card.locator('[data-video-total]').getByText('11/12 완료').waitFor();
    await card.locator('[data-assigned-video]').filter({hasText:pending.title}).getByText('미인증',{exact:true}).waitFor();
    assert.equal(await page.evaluate(key=>!!db.classRecords[key],archived),false);
    console.log('PASS 원장 화면은 한 달 지난 미완료 과제를 빨간 미인증과 합계에 포함');
    await page.waitForFunction(()=>!['idle','loading'].includes(yjPool.state));
    await page.getByText('동영상 과제 수업 일정',{exact:true}).click();
    await page.locator('input[name=time]').fill('17:30');
    await page.locator('textarea[name=breaks]').fill('2026-12-14');
    await page.locator('textarea[name=extras]').fill('2026-12-15 16:30');
    await page.getByRole('button',{name:'동영상 수업 일정 저장',exact:true}).click();
    await page.getByText('일정을 저장했습니다.',{exact:true}).waitFor();
    assert.deepEqual((await store.doc('classes/'+classId).get()).data().videoLessonSchedule,{
      time:'17:30',breaks:[{start:'2026-12-14',end:'2026-12-14'}],extras:[{date:'2026-12-15',time:'16:30'}],
    });
    await page.getByRole('button',{name:'동영상 저장 확인',exact:true}).click();
    await page.locator('[data-video-check]').getByText(/원장 기록 1건.*학생 사본 1건.*차이 1명/).waitFor();
    await page.getByRole('button',{name:'기존 과제 학생 화면에 복구',exact:true}).click();
    await page.locator('[data-video-check]').getByText(/원장 기록 2건.*학생 사본 2건.*차이 0명/).waitFor();
    const rows=async()=>(await store.doc('classRecords/'+key).get()).data();
    assert.deepEqual((await rows())[id].videoAssignments,[old,recovered]);
    assert.deepEqual((await rows())[other],retained);
    console.log('PASS 실제 규칙에서 양쪽 기존 과제와 사진을 보존하며 차이 복구');

    const studentPage=await openApp(browser,student,clip);
    await show(studentPage,true);
    await studentPage.getByRole('link',{name:'기존 과제',exact:true}).waitFor();
    await studentPage.getByRole('link',{name:pending.title,exact:true}).waitFor();
    assert.equal(await studentPage.evaluate(key=>!!db.classRecords[key],archived),false);
    const duplicate=card.getByRole('checkbox',{name:'제목이 바뀐 기존 과제',exact:true});
    await duplicate.check();
    await card.getByRole('checkbox',{name:'새 영상 과제',exact:true}).check();
    await card.getByRole('button',{name:/선택한 영상 2개/}).click();
    await card.getByText(/과제 1건을 추가했습니다.*이미 부여된 1건/).waitFor();
    await card.locator('[data-assigned-videos]').getByText('새 영상 과제',{exact:true}).waitFor();
    assert.equal((await rows())[id].videoAssignments.length,3);
    assert.equal((await store.doc(copyPath).get()).data().rec.videoAssignments.length,3);
    console.log('PASS 개별 과제 추가 즉시 표시·동일 URL 중복 방지·Firestore 양쪽 저장');

    const link=studentPage.getByRole('link',{name:'새 영상 과제',exact:true});
    await link.waitFor();
    await link.locator('..').getByText('마감 12/15(화) 16:30',{exact:false}).waitFor();
    assert.equal(await link.locator('..').getByRole('checkbox',{name:'미인증'}).isDisabled(),true);
    assert.equal((await rows())[id].videoAssignments[2].assignedAt,'2026-12-11T08:00:00.000Z');
    assert.deepEqual((await store.doc('students/'+id).get()).data(),existingStudent);
    assert.equal((await store.collection('submissions').get()).size,0);
    console.log('PASS 원장 저장 휴강·보강이 학생 마감에 반영되고 일반 숙제·경고에 쓰기 없음');
    const [popup]=await Promise.all([studentPage.waitForEvent('popup'),link.click()]);
    await popup.locator('video').evaluate(video=>video.play());
    await popup.waitForFunction(()=>document.querySelector('video')?.currentTime>0.15);
    await popup.close();
    const input=studentPage.locator('input[type=file][onchange*="stageVideoPhotos"][onchange*=",2)"]');
    await input.setInputFiles({name:'notes.png',mimeType:'image/png',buffer:fixturePhoto});
    await studentPage.getByText('1장 선택됨',{exact:true}).waitFor();
    assert.equal(photoUploads.length,0);
    assert.equal((await rows())[id].videoAssignments[2].done,false);
    await studentPage.getByRole('button',{name:'사진 인증 제출',exact:true}).click();
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[2]?.done,{key,id});
    const after=(await rows())[id];
    assert.equal(after.videoAssignments[2].photos[0].storageKey,'emulator-certification');
    assert.equal(after.videoAssignments[2].certifiedAt,'2026-12-11T08:00:00.000Z');
    assert.equal(photoUploads.length,1);
    assert.equal(photoUploads[0].headers['x-mnm-role'],'student');
    assert.ok(photoUploads[0].body.includes(Buffer.from('name="file"')));
    assert.deepEqual(after.videoAssignments.slice(0,2),[old,recovered]);
    assert.equal(after.note,retained.note);
    assert.deepEqual((await studentStore.doc(copyPath).get()).data().rec,after);
    await assertFails(studentStore.doc('classRecords/'+key).get());
    await studentPage.reload();
    await show(studentPage,true);
    await studentPage.getByRole('link',{name:'새 영상 과제',exact:true}).waitFor();
    await studentPage.getByRole('link',{name:pending.title,exact:true}).waitFor();
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[2]?.done,{key,id});
    assert.deepEqual((await store.doc('classRecords/'+archived).get()).data()[id].videoAssignments,[pending]);
    assert.deepEqual((await store.doc('students/'+id).get()).data(),existingStudent);
    console.log('PASS 학생 목록 실시간 갱신·실제 영상 재생·필기 인증 양쪽 저장·새로고침 후 유지');

    // 같은 화면에서 원장에게는 미인증 삭제 버튼만 표시한다.
    await show(page,false);
    const picker=card.locator('.vid-add-btn').locator('..');
    const modal=page.locator('#modalBg');
    const okay=modal.getByRole('button',{name:'확인',exact:true});
    const cancel=modal.getByRole('button',{name:'취소',exact:true});
    const archiveDelete=card.getByRole('button',{name:pending.title+' 과제 삭제',exact:true});
    const allowReview=picker.getByRole('button',{name:'선택한 중복 영상 복습으로 재배정',exact:true});
    const assigned=card.locator('[data-assigned-videos]');
    const reviewRow=assigned.locator('[data-assigned-video]').filter({hasText:'복습 재배정'});
    const allVideoLinks=studentPage.getByRole('link',{name:current.title,exact:true});
    assert.equal(await card.getByRole('button',{name:current.title+' 과제 삭제',exact:true}).count(),0);
    assert.equal(await studentPage.getByRole('button',{name:/과제 삭제$/}).count(),0);
    const staleChoice=picker.getByRole('checkbox',{name:'지난달 영상 다시 선택',exact:true});
    await staleChoice.check();
    await picker.getByRole('button',{name:'선택한 영상 1개 과제로 추가',exact:true}).click();
    await picker.getByRole('status').getByText('과제 0건을 추가했습니다. 이미 부여된 1건은 유지했습니다.').waitFor();
    assert.deepEqual((await rows())[id],after);
    await staleChoice.uncheck();
    console.log('PASS 과거 날짜의 동일 링크를 중복으로 안내하고 학생·인증 과제에는 삭제 버튼 미노출');

    const repeatChoice=picker.getByRole('checkbox',{name:current.title,exact:true});
    async function openReview(){
      await repeatChoice.check();
      await picker.getByRole('button',{name:'선택한 영상 1개 과제로 추가',exact:true}).click();
      await allowReview.click();
      await modal.getByText('복습 과제를 다시 배정할까요?',{exact:true}).waitFor();
    }
    await openReview();
    await cancel.click();
    assert.deepEqual((await rows())[id],after);
    await allowReview.click();
    await okay.click();
    await reviewRow.waitFor();
    await studentPage.waitForFunction(title=>[...document.querySelectorAll('a.link')].filter(a=>a.textContent===title).length===2,current.title);
    const review=(await rows())[id].videoAssignments[3];
    assert.equal(review.review,true);
    assert.notEqual(review.assignmentId,after.videoAssignments[2].assignmentId);
    assert.equal(review.photos,undefined);
    assert.deepEqual((await rows())[id].videoAssignments.slice(0,3),after.videoAssignments);
    console.log('PASS 확인한 복습 배정에 별도 ID를 부여하고 원래 인증 사진과 기록을 유지');

    await reviewRow.getByRole('button',{name:current.title+' 과제 삭제',exact:true}).click();
    const reviewInput=studentPage.locator('input[type=file][onchange*="stageVideoPhotos"][onchange*=",3)"]');
    await reviewInput.setInputFiles({name:'review-notes.png',mimeType:'image/png',buffer:fixturePhoto});
    await studentPage.getByRole('button',{name:'사진 인증 제출',exact:true}).click();
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[3]?.done,{key,id});
    await okay.click();
    await assigned.getByRole('status').getByText('인증 또는 학습 기록이 있어 이 과제를 보존했습니다.').waitFor();
    assert.ok((await rows())[id].videoAssignments[3].photos.length);
    assert.equal(await reviewRow.getByRole('button',{name:current.title+' 과제 삭제',exact:true}).count(),0);
    console.log('PASS 확인창이 열린 동안 제출된 인증도 삭제 트랜잭션에서 보호');

    const certifiedRecords=(await rows())[id].videoAssignments;
    await openReview();
    await okay.click();
    await studentPage.waitForFunction(title=>[...document.querySelectorAll('a.link')].filter(a=>a.textContent===title).length===3,current.title);
    await reviewRow.getByRole('button',{name:current.title+' 과제 삭제',exact:true}).click();
    await okay.click();
    await studentPage.waitForFunction(title=>[...document.querySelectorAll('a.link')].filter(a=>a.textContent===title).length===2,current.title);
    assert.deepEqual((await rows())[id].videoAssignments,certifiedRecords);
    assert.deepEqual((await studentStore.doc(copyPath).get()).data().rec.videoAssignments,certifiedRecords);
    console.log('PASS 같은 제목과 주소의 당일 복습 중 선택한 미인증 과제만 삭제');

    await archiveDelete.click();
    await modal.getByText(pending.title+' 과제를 검증 학생 A의 과제 목록에서 삭제합니다.',{exact:true}).waitFor();
    await cancel.click();
    await studentPage.getByRole('link',{name:pending.title,exact:true}).waitFor();
    assert.deepEqual((await store.doc('classRecords/'+archived).get()).data()[id].videoAssignments,[pending]);
    await archiveDelete.click();
    await okay.click();
    await assigned.getByRole('status').getByText('동영상 과제 1건을 삭제했습니다.').waitFor();
    await archiveDelete.waitFor({state:'detached'});
    await studentPage.getByRole('link',{name:pending.title,exact:true}).waitFor({state:'detached'});
    assert.deepEqual((await store.doc('classRecords/'+archived).get()).data()[id],{...retained,videoAssignments:[]});
    assert.deepEqual((await store.doc('studentRecords/'+archived+'_'+id).get()).data().rec,{...retained,videoAssignments:[]});
    await page.evaluate(archived=>syncStudentRecordsForClassKey(archived),archived);
    await studentPage.reload();
    await show(studentPage,true);
    await allVideoLinks.first().waitFor();
    assert.equal(await studentPage.getByRole('link',{name:pending.title,exact:true}).count(),0);
    assert.equal(await allVideoLinks.count(),2);
    assert.deepEqual((await store.doc('classRecords/'+previous).get()).data()[other].videoAssignments,[otherTask]);
    assert.equal((await store.doc('videos/historical').get()).data().url,pending.url);
    assert.deepEqual((await store.doc('videos/clip').get()).data(),current);
    assert.deepEqual((await rows())[id].videoAssignments.slice(0,3),after.videoAssignments);
    console.log('PASS 삭제 취소와 개별 삭제·학생 즉시 반영·새로고침 및 사본 동기화 후 보존');

    await openReview();
    await okay.click();
    const newest=assigned.locator(`[data-assigned-video="${key}|4"]`);
    await newest.waitFor();
    const direct=newest.getByRole('button',{name:'원장 직접 확인',exact:true});
    const undo=newest.getByRole('button',{name:'직접 확인 취소',exact:true});
    const original=(await rows())[id].videoAssignments;
    const schedule=(await store.doc('classes/'+classId).get()).data().videoLessonSchedule;
    await direct.click();
    await undo.waitFor();
    await studentPage.getByText('원장 직접 확인',{exact:true}).waitFor();
    assert.equal(await studentPage.getByRole('button',{name:'원장 직접 확인',exact:true}).count(),0);
    assert.deepEqual((await rows())[id].videoAssignments,original);
    assert.equal((await rows())[id].videoAssignmentReviews[0].events[0].by,director);
    assert.equal((await rows())[id].videoAssignmentReviews[0].events[0].at,'2026-12-11T08:00:00.000Z');
    const projected=(await studentStore.doc(copyPath).get()).data().rec.videoAssignmentReviews;
    assert.deepEqual(projected[0].events,[{confirmed:true,at:'2026-12-11T08:00:00.000Z'}]);
    await assertFails(studentStore.doc(copyPath).update({'rec.videoAssignmentReviews':[]}));
    await assertFails(studentStore.doc('classRecords/'+key).update({[id+'.videoAssignmentReviews']:[]}));
    const reports=await page.evaluate(async ({key,id,date,classId})=>{
      const row=(await fsdb.doc('classRecords/'+key).get()).data()[id];
      const student=studentById(id);
      return {daily:buildDailyReportText(student,date,row,'mon-wed',classId),
        monthly:mrBuildMonthlyReport({month:date.slice(0,7),student,records:[{clsId:classId,date,rec:row}]})};
    },{key,id,date,classId});
    assert.match(reports.daily,/동영상 숙제: 5\/5 완료 · 원장 직접 확인 1건 · 필기사진 인증 4건/);
    assert.match(reports.monthly.text,/동영상 숙제: 5\/5 완료 · 원장 직접 확인 1건 · 필기사진 인증 4건/);
    assert.deepEqual(reports.monthly.data.videoHomework,{total:5,completed:5,direct:1,photo:4});
    await studentPage.reload();
    await show(studentPage,true);
    await studentPage.getByText('원장 직접 확인',{exact:true}).waitFor();
    await undo.click();
    await direct.waitFor();
    await studentPage.getByText('원장 직접 확인',{exact:true}).waitFor({state:'detached'});
    assert.equal(await newest.getByText('미인증',{exact:true}).count(),1);
    assert.deepEqual((await rows())[id].videoAssignments,original);
    assert.equal(await newest.getByRole('button',{name:current.title+' 과제 삭제',exact:true}).count(),0);

    await direct.click();
    await studentPage.getByText('원장 직접 확인',{exact:true}).waitFor();
    await studentPage.locator('input[type=file][onchange*="stageVideoPhotos"][onchange*=",4)"]').setInputFiles({name:'verified-notes.png',mimeType:'image/png',buffer:fixturePhoto});
    await studentPage.getByRole('button',{name:'사진 인증 제출',exact:true}).click();
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[4]?.done,{key,id});
    const certified=(await rows())[id].videoAssignments;
    await undo.click();
    await direct.waitFor();
    await newest.getByText('필기사진 인증',{exact:true}).waitFor();
    const final=(await rows())[id];
    assert.deepEqual(final.videoAssignments,certified);
    assert.deepEqual(final.videoAssignmentReviews[0].events.map(e=>e.confirmed),[true,false,true,false]);
    await page.evaluate(key=>syncStudentRecordsForClassKey(key),key);
    assert.deepEqual((await studentStore.doc(copyPath).get()).data().rec.videoAssignmentReviews[0].events,[]);
    const backedUp=await page.evaluate(async ({key,id})=>{
      const backup=await buildFullBackupSnapshot();
      return backup.classRecords[key][id].videoAssignmentReviews;
    },{key,id});
    assert.deepEqual(backedUp,final.videoAssignmentReviews);
    assert.deepEqual((await rows())[other],retained);
    assert.deepEqual((await store.doc('classes/'+classId).get()).data().videoLessonSchedule,schedule);
    assert.deepEqual((await store.doc('students/'+id).get()).data(),existingStudent);
    assert.equal((await store.collection('submissions').get()).size,0);
    assert.deepEqual(errorLog,[]);
    console.log('PASS 사진 없는 직접 확인·취소·재확인, 원장 전용 이력, 학생 재접속, 일일·월말 집계와 필기사진 보존');
  }finally{
    await browser?.close();
    await env.cleanup();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
