// Runs against a local Firestore emulator with the repository rules and synthetic records.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {Miniflare} = require('miniflare');
const {createMockUserToken} = require('@firebase/util');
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
const fridayKey = classId+'_2026-12-07';
const reservation = {needed:true,time:'18:00',note:'교사용 비공개 메모',tasksText:'재시험 준비'};
const replyDate = '2026-12-11T17:00:00+09:00';
const deadline = '2026-12-11T18:00:00+09:00';
const photo = {url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='};
const old = {title:'기존 과제',url:origin+'/older-video',done:true,photos:[photo]};
const recovered = {title:'학생 사본의 과제',url:origin+'/mirrored-video',done:true,photos:[photo]};
const current = {title:'새 영상 과제',url:origin+'/play-test-video',videoType:'개념',courseId:'course',unit:'단원'};
const pending = {title:'지난달 미완료 과제',url:origin+'/archived-video',done:false};
const fixturePhoto = Buffer.from(photo.url.split(',')[1], 'base64');
const errorLog = [];
const photoUploads = [];

async function openApp(browser,uid,clip,worker){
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
      if(!['/photo','/upload'].includes(url.pathname)) return route.abort();
      const headers=await request.allHeaders();
      const body=request.postDataBuffer();
      if(request.method()==='POST') photoUploads.push({headers,body});
      const result=await worker.dispatchFetch(url.href,{method:request.method(),headers,...(body?{body}:{})});
      return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});
    }
    if(url.origin===origin && /^\/[\w.-]+\.js$/.test(url.pathname)){
      try{return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(root,name))});}
      catch(e){if(e.code!=='ENOENT')throw e;}
    }
    if(url.hostname==='www.gstatic.com' && name.startsWith('firebase-')){
      const token=createMockUserToken({sub:uid,iat:Math.floor(Date.now()/1000)},projectId);
      const body=name==='firebase-auth-compat.js'
        ? 'firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'+JSON.stringify(uid)+',getIdToken:async()=>'+JSON.stringify(token)+'}});'
        : await readFile(path.join(firebaseDir,name));
      return route.fulfill({contentType:'application/javascript',body});
    }
    if(url.origin===origin) return route.continue();
    return route.abort();
  });
  context.on('page',page=>page.on('pageerror',e=>errorLog.push(e.message)));
  const page=await context.newPage();
  await page.clock.setFixedTime(new Date(replyDate));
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
      currentSubState={classId,classDate:date};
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
  const worker=new Miniflare({
    modules:true,scriptPath:path.join(root,'worker/mnm-photo-api.js'),compatibilityDate:'2026-01-01',
    r2Buckets:['PHOTOS'],bindings:{FIREBASE_PROJECT_ID:projectId},
    outboundService:async request=>{
      const url=new URL(request.url);
      if(url.origin!=='https://firestore.googleapis.com' || !url.pathname.startsWith('/v1/projects/'+projectId+'/')) return new Response('External requests disabled',{status:503});
      return fetch(origin+url.pathname,{headers:request.headers});
    },
  });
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
        db.doc('students/'+id).set(existingStudent),
        db.doc('students/'+other).set({name:'검증 학생 B',grade:'중1',classId,status:'active'}),
        db.doc('studentSessions/'+student).set({studentId:id,code:'SYNTH-A',pin:'1274'}),
        db.doc('studentCodes/SYNTH-A').set({studentId:id,status:'active'}),
        db.doc('studentPins/SYNTH-A').set({pin:'1274'}),
        db.doc('fridaySupp/'+fridayKey).set({[id]:reservation,[other]:{needed:true,time:'17:30',note:'다른 학생 메모'}}),
        db.doc('classRecords/'+key).set({[id]:{...retained,videoAssignments:[old]},[other]:retained}),
        db.doc('classRecords/'+previous).set({[id]:{videoAssignments:[...Array.from({length:10},(_,i)=>({...old,title:'직전 과제 '+i}))]}}),
        db.doc('classRecords/'+archived).set({[id]:{...retained,videoAssignments:[pending]}}),
        db.doc('studentRecords/'+archived+'_'+id).set({studentId:id,date:archived.slice(-10),classId,classKey:archived,rec:{...retained,videoAssignments:[pending]}}),
        db.doc(copyPath).set({studentId:id,date,classId,classKey:key,rec:{...retained,videoAssignments:[recovered]}}),
      ]);
    });
    const store=env.authenticatedContext(director).firestore();
    const studentStore=env.authenticatedContext(student).firestore();
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--no-proxy-server']});
    const page=await openApp(browser,director,clip,worker);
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

    const studentPage=await openApp(browser,student,clip,worker);
    await page.waitForFunction(classId=>currentSubState.videoFridayLoads?.[classId]?.ready,classId);
    const projected=()=>store.doc('students/'+id).get().then(doc=>doc.data().videoFridayLessons);
    assert.deepEqual(await projected(),{[fridayKey]:deadline});
    assert.deepEqual((await store.doc('fridaySupp/'+fridayKey).get()).data()[id],reservation);
    await assertFails(studentStore.doc('fridaySupp/'+fridayKey).get());
    await assertFails(studentStore.doc('students/'+other).get());
    console.log('PASS 기존 금요일 예약의 시간만 학생 본인에게 연결하고 원본 메모·타인 기록 보호');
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
    await link.locator('..').getByText('마감 12/11(금) 18:00',{exact:false}).waitFor();
    assert.equal(await link.locator('..').getByRole('checkbox',{name:'미인증'}).isDisabled(),true);
    assert.equal((await rows())[id].videoAssignments[2].assignedAt,'2026-12-11T08:00:00.000Z');
    assert.deepEqual((await store.doc('students/'+id).get()).data(),{...existingStudent,videoFridayLessons:{[fridayKey]:deadline}});
    assert.equal((await store.collection('submissions').get()).size,0);
    assert.equal((await rows())[id].videoAssignments[2].overdueAt,undefined);
    await page.evaluate(async ({fridayKey,id})=>await updateFriday(fridayKey,id,'needed',false),{fridayKey,id});
    assert.deepEqual(await projected(),{});
    await show(studentPage,true);
    await link.locator('..').getByText('마감 12/15(화) 16:30',{exact:false}).waitFor();
    await page.evaluate(async ({fridayKey,id})=>await updateFriday(fridayKey,id,'needed',true),{fridayKey,id});
    assert.deepEqual(await projected(),{[fridayKey]:deadline});
    await show(studentPage,true);
    await link.locator('..').getByText('마감 12/11(금) 18:00',{exact:false}).waitFor();
    console.log('PASS 학생별 보강 취소·복원과 반 휴강·보강이 다음 수업 마감에 반영');
    const [popup]=await Promise.all([studentPage.waitForEvent('popup'),link.click()]);
    await popup.locator('video').evaluate(video=>video.play());
    await popup.waitForFunction(()=>document.querySelector('video')?.currentTime>0.15);
    await popup.close();
    await page.clock.setFixedTime(new Date(deadline));
    await studentPage.clock.setFixedTime(new Date(deadline));
    await page.evaluate(()=>render());
    await studentPage.evaluate(()=>render());
    await card.getByText('기한 초과 이력 1건',{exact:true}).waitFor();
    await link.locator('..').getByText('기한 초과 · 12/11(금) 18:00',{exact:false}).waitFor();
    await assert.doesNotReject(async ()=>{
      for(let i=0;i<20;i++){
        if((await rows())[id].videoAssignments[2].overdueAt) return;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw new Error('기한 초과 기록이 저장되지 않았습니다.');
    });
    assert.equal((await rows())[id].videoAssignments[2].overdueAt,'2026-12-11T09:00:00.000Z');
    assert.equal((await studentStore.doc(copyPath).get()).data().rec.videoAssignments[2].overdueAt,'2026-12-11T09:00:00.000Z');
    console.log('PASS 수업 시작 시각에 원장·학생 화면과 두 Firestore 기록에 기한 초과 반영');
    const input=studentPage.locator('input[type=file][onchange*="stageVideoPhotos"][onchange*=",2)"]');
    await input.setInputFiles({name:'notes.png',mimeType:'image/png',buffer:fixturePhoto});
    await studentPage.getByText('1장 선택됨',{exact:true}).waitFor();
    assert.equal(photoUploads.length,0);
    assert.equal((await rows())[id].videoAssignments[2].done,false);
    await studentPage.getByRole('button',{name:'사진 인증 제출',exact:true}).click();
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[2]?.done,{key,id});
    const after=(await rows())[id];
    const savedPhoto=after.videoAssignments[2].photos[0];
    assert.match(savedPhoto.storageKey,/^mnm\/student-a\/general\//);
    const storedPhoto=await (await worker.getR2Bucket('PHOTOS')).get(savedPhoto.storageKey);
    assert.equal(storedPhoto.customMetadata.uploaderRole,'student');
    assert.deepEqual(Buffer.from(await storedPhoto.arrayBuffer()),fixturePhoto);
    assert.equal(after.videoAssignments[2].certifiedAt,'2026-12-11T09:00:00.000Z');
    assert.equal(after.videoAssignments[2].overdueAt,'2026-12-11T09:00:00.000Z');
    await link.locator('..').getByText('기한 후 인증 · 12/11(금) 18:00',{exact:true}).waitFor();
    const directorAssignment=card.locator('[data-assigned-video]').filter({hasText:'새 영상 과제'});
    await directorAssignment.getByText('기한 후 인증 · 12/11(금) 18:00',{exact:true}).waitFor();
    await directorAssignment.locator('.vphoto img').waitFor();
    assert.equal(await directorAssignment.getByRole('checkbox').isChecked(),true);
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
    assert.deepEqual((await store.doc('students/'+id).get()).data(),{...existingStudent,videoFridayLessons:{[fridayKey]:deadline}});
    assert.equal((await store.collection('submissions').get()).size,0);
    assert.deepEqual(errorLog,[]);
    console.log('PASS 학생 영상 재생·필기 인증 양쪽 저장·원장 화면 즉시 갱신·새로고침 후 유지');
  }finally{
    await browser?.close();
    await worker.dispose();
    await env.cleanup();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
