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
const copyPath = 'studentRecords/'+key+'_'+id;
const photo = {url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='};
const old = {title:'기존 과제',url:origin+'/older-video',done:true,photos:[photo]};
const recovered = {title:'학생 사본의 과제',url:origin+'/mirrored-video',done:true,photos:[photo]};
const current = {title:'새 영상 과제',url:origin+'/play-test-video',videoType:'개념',courseId:'course',unit:'단원'};
const errorLog = [];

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
    if(url.origin===origin && /^\/[\w.-]+\.js$/.test(url.pathname)){
      try{return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(root,name))});}
      catch(e){if(e.code!=='ENOENT')throw e;}
    }
    if(url.hostname==='www.gstatic.com' && name.startsWith('firebase-')){
      const body=name==='firebase-auth-compat.js'
        ? 'firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'+JSON.stringify(uid)+'}});'
        : await readFile(path.join(firebaseDir,name));
      return route.fulfill({contentType:'application/javascript',body});
    }
    if(url.origin===origin) return route.continue();
    return route.abort();
  });
  context.on('page',page=>page.on('pageerror',e=>errorLog.push(e.message)));
  const page=await context.newPage();
  await page.goto(origin+'/index.html');
  return page;
}

async function show(page,studentMode){
  await page.evaluate(async ({classId,date,id,studentMode})=>{
    window.todayISO=()=>date;
    session=studentMode?{mode:'student',studentId:id}:{mode:'director'};
    document.getElementById('loginScreen').style.display='none';
    document.getElementById('appShell').style.display='block';
    if(studentMode){
      const doc=await fsdb.doc('students/'+id).get();
      db.students=[{id,...doc.data()}];
      attachRoleListeners();
      currentView='studentHomework';
      window.storePhotoFile=async()=>({storageKey:'emulator-certification',url:'data:image/png;base64,iVBORw0KGgo=',contentType:'image/png'});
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
  let browser;
  try{
    await env.clearFirestore();
    const retained={attendance:'지각',note:'보존할 진도',dailyTestScore:93};
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await Promise.all([
        db.doc('classes/'+classId).set({name:'검증반',dayGroup:'mon-wed',studentIds:[id,other]}),
        db.doc('courses/course').set({name:'중1-1',steps:[]}),
        db.doc('videos/clip').set(current),
        db.doc('videos/old').set({...current,title:'제목이 바뀐 기존 과제',url:old.url}),
        db.doc('students/'+id).set({name:'검증 학생 A',grade:'중1',classId,status:'active'}),
        db.doc('students/'+other).set({name:'검증 학생 B',grade:'중1',classId,status:'active'}),
        db.doc('studentSessions/'+student).set({studentId:id,code:'SYNTH-A',pin:'1274'}),
        db.doc('studentCodes/SYNTH-A').set({studentId:id,status:'active'}),
        db.doc('studentPins/SYNTH-A').set({pin:'1274'}),
        db.doc('classRecords/'+key).set({[id]:{...retained,videoAssignments:[old]},[other]:retained}),
        db.doc('classRecords/'+previous).set({[id]:{videoAssignments:[...Array.from({length:10},(_,i)=>({...old,title:'직전 과제 '+i}))]}}),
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
    await card.locator('[data-video-total]').getByText('11/11 완료').waitFor();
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
    const [popup]=await Promise.all([studentPage.waitForEvent('popup'),link.click()]);
    await popup.locator('video').evaluate(video=>video.play());
    await popup.waitForFunction(()=>document.querySelector('video')?.currentTime>0.15);
    await popup.close();
    const input=studentPage.locator('input[type=file][onchange*="uploadVideoPhotos"][onchange*=",2)"]');
    await input.setInputFiles({name:'notes.png',mimeType:'image/png',buffer:Buffer.from(photo.url.split(',')[1],'base64')});
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[2]?.done,{key,id});
    const after=(await rows())[id];
    assert.equal(after.videoAssignments[2].photos[0].storageKey,'emulator-certification');
    assert.deepEqual(after.videoAssignments.slice(0,2),[old,recovered]);
    assert.equal(after.note,retained.note);
    assert.deepEqual((await studentStore.doc(copyPath).get()).data().rec,after);
    await assertFails(studentStore.doc('classRecords/'+key).get());
    await studentPage.reload();
    await show(studentPage,true);
    await studentPage.getByRole('link',{name:'새 영상 과제',exact:true}).waitFor();
    await studentPage.waitForFunction(({key,id})=>db.classRecords[key]?.[id]?.videoAssignments?.[2]?.done,{key,id});
    assert.deepEqual(errorLog,[]);
    console.log('PASS 학생 목록 실시간 갱신·실제 영상 재생·필기 인증 양쪽 저장·새로고침 후 유지');
  }finally{
    await browser?.close();
    await env.cleanup();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
