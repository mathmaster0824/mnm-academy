// Chromium + real Firestore emulator and rules. All records are synthetic.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment, assertFails} = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-class-video';
const host = '127.0.0.1';
const port = Number(process.env.MNM_FIRESTORE_PORT || process.env.FIRESTORE_EMULATOR_HOST?.split(':').at(-1) || 18198);
const origin = `http://${host}:${port}`;
const root = path.resolve(__dirname, '..');
const appRoot = process.env.MNM_BULK_VIDEO_APP_ROOT || root;
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const ownerUid = 'synthetic-video-director';
const studentUid = 'synthetic-video-student-login';
const classId = 'synthetic_class';
const date = '2026-12-07', nextClass = '2026-12-09', laterClass = '2026-12-23';
const key = classId+'_'+date;
const studentA = 'student-a', studentB = 'student-b', studentC = 'student-c';
const roster = [studentA,studentB,studentC];
const previousPhoto = {url:'data:image/png;base64,aA=='};
const legacy = {title:'이전 제목',url:'https://example.com/video/a',done:true,photos:[previousPhoto]};
const videos = [
  {id:'a',title:'정수 개념',url:legacy.url,videoType:'개념',courseId:'course',unit:'정수'},
  {id:'b',title:'분수 유형',url:'https://example.com/video/b',videoType:'유형',courseId:'course',unit:'분수',book:'익힘책'},
  {id:'c',title:'비례식 개념',url:'https://example.com/video/c',videoType:'개념',courseId:'course',unit:'비례식'},
];
const log = label=>console.log('PASS '+label);

async function openApp(browser,uid){
  const page=await browser.newPage({viewport:{width:900,height:800}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(msg.type()==='warning' && msg.text().startsWith('[동영상')) console.warn(msg.text());});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    const file=path.basename(url.pathname);
    if(url.origin===origin && file==='index.html'){
      const raw=await readFile(path.join(appRoot,file),'utf8');
      const body=raw.replace('firebase.initializeApp(firebaseConfig);',
        'firebase.initializeApp({projectId:'+JSON.stringify(projectId)+'});').replace('const fsdb = firebase.firestore();',
        'const fsdb = firebase.firestore(); fsdb.useEmulator("127.0.0.1",'+port+', {mockUserToken:{sub:'+JSON.stringify(uid)+'}});');
      assert.notEqual(raw,body);
      return route.fulfill({contentType:'text/html',body});
    }
    if(url.origin===origin && /^\/[\w.-]+\.js$/.test(url.pathname)){
      try{return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(appRoot,file))});}
      catch(e){if(e.code!=='ENOENT')throw e;}
    }
    if(url.hostname==='www.gstatic.com' && file.startsWith('firebase-')){
      const body=file==='firebase-auth-compat.js'
        ? 'firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'+JSON.stringify(uid)+'}});'
        : await readFile(path.join(firebaseDir,file));
      return route.fulfill({contentType:'application/javascript',body});
    }
    if(url.origin===origin) return route.continue();
    return route.abort();
  });
  await page.goto(origin+'/index.html');
  return {page,errors};
}

async function showClass(page,day){
  await page.evaluate(async ({classId,day})=>{
    session={mode:'director'};
    document.getElementById('loginScreen').style.display='none';
    document.getElementById('appShell').style.display='block';
    const names=['students','classes','courses','videos'];
    const snaps=await Promise.all(names.map(name=>fsdb.collection(name).get()));
    names.forEach((name,i)=>{db[name]=snaps[i].docs.map(d=>({id:d.id,...d.data()}));});
    currentView='classes';
    currentSubState={classId,classDate:day};
    await ensureClassDateData(classId,day,true);
    render();
  },{classId,day});
  await page.waitForFunction(({classId,day})=>classVideoWatch?.key===classId+'_'+day &&
    !classVideoWatch.pending.size && !classVideoWatch.failed.size,{classId,day});
}

async function main(){
  const original=await readFile(path.join(root,'firestore.rules'),'utf8');
  const productionUid=original.match(/request\.auth\.uid == '([^']+)'/)[1];
  const env=await initializeTestEnvironment({projectId,firestore:{host,port,rules:original.replaceAll(productionUid,ownerUid)}});
  let browser;
  try{
    await env.clearFirestore();
    const owner=env.authenticatedContext(ownerUid).firestore();
    const student=env.authenticatedContext(studentUid).firestore();
    const parent=owner.doc('classRecords/'+key);
    const readRows=async()=>(await parent.get()).data();
    const mirrorPath=id=>'studentRecords/'+key+'_'+id;
    const retained={attendance:'지각',note:'기존 수업 기록',dailyTestScore:93};
    const recent=Array.from({length:10},(_,i)=>({title:'기존 주간 영상 '+(i+1),url:'https://example.com/recent/'+i,
      done:i<4,...(i<4?{photos:[previousPhoto]}:{})}));
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await Promise.all([
        db.doc('classes/'+classId).set({name:'검증 월수반',dayGroup:'mon-wed',studentIds:roster}),
        db.doc('classes/parallel').set({name:'보조반',dayGroup:'tue-thu',studentIds:[studentC]}),
        db.doc('courses/course').set({name:'중1-1',steps:[]}),
        db.doc('studentSessions/'+studentUid).set({studentId:studentA,code:'SYNTH-A',pin:'1274'}),
        db.doc('studentCodes/SYNTH-A').set({studentId:studentA,status:'active'}),
        db.doc('studentPins/SYNTH-A').set({pin:'1274'}),
        db.doc('practiceProgress/'+studentA).set({preserve:'학습 진도 보존'}),
        ...roster.map((id,i)=>db.doc('students/'+id).set({name:'학생 '+(i+1),grade:'중1',classId,status:'active'})),
        ...videos.map(({id,...record})=>db.doc('videos/'+id).set(record)),
        db.doc('classRecords/'+key).set({[studentA]:{...retained,videoAssignments:[legacy]},[studentB]:retained,[studentC]:retained}),
        db.doc('classRecords/'+classId+'_2026-12-01').set({[studentC]:{videoAssignments:recent}}),
        db.doc('classRecords/parallel_2026-12-03').set({[studentC]:{videoAssignments:[{...recent[9],title:'보조반 기존 영상'}]}}),
        db.doc('classRecords/other_2026-12-07').set({[studentA]:{videoAssignments:[{...legacy,done:false,dueDate:nextClass}]}}),
      ]);
    });
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--no-proxy-server']});
    const {page,errors}=await openApp(browser,ownerUid);
    await showClass(page,date);
    const studentCard=id=>page.locator(`[data-class-video-student="${id}"]`);
    const cCard=studentCard(studentC);
    await cCard.locator('[data-video-total]').getByText('4/11 완료').waitFor();
    assert.equal(await cCard.locator('[data-video-assignment]').count(),11);
    assert.equal(await cCard.locator('[data-video-assigned] .vphoto img').count(),4);
    await cCard.getByText('보조반 기존 영상',{exact:false}).waitFor();
    await cCard.locator('select').nth(0).selectOption('개념');
    await cCard.locator('select').nth(1).selectOption('course');
    await cCard.locator('select').nth(2).selectOption('정수');
    assert.equal(await cCard.locator('[data-video-assignment]').count(),11);
    assert.equal(await cCard.locator('[data-video-total]').innerText(),'4/11 완료');
    log('선택일에 과제가 없을 때 직전 7일의 11건·인증 사진과 완료 수가 필터와 독립적으로 일치');
    const open=()=>page.getByRole('button',{name:'동영상 과제 일괄 지정',exact:true}).click();
    const dialog=page.getByRole('dialog');
    const notice=page.locator('[data-class-video-status]');
    const pick=(id)=>dialog.locator(`[name=video][value="${id}"]`).check();
    const submit=()=>dialog.getByRole('button',{name:'과제 지정',exact:true}).click();
    const waitResult=async text=>{
      await dialog.waitFor({state:'hidden',timeout:12000}).catch(async e=>{
        throw new Error((await dialog.locator('[data-message]').innerText()) || e.message,{cause:e});
      });
      await notice.getByText(text).waitFor();
    };

    await open();
    assert.equal(await dialog.getByLabel('마감일').inputValue(),nextClass);
    assert.equal(await page.evaluate(date=>nextVideoLessonDate({dayGroup:'tue-thu'},date),'2026-12-10'),'2026-12-15');
    assert.equal(await dialog.getByLabel('반 전체').isChecked(),true);
    await dialog.getByLabel('반 전체').uncheck();
    await dialog.getByLabel('학생 1',{exact:true}).check();
    await dialog.getByLabel('학생 2',{exact:true}).check();
    await dialog.getByLabel('영상 검색').fill('정수');
    await pick('a');
    await dialog.getByLabel('영상 검색').fill('익힘책');
    await pick('b');
    await dialog.getByText('학생 2명 · 영상 2개').waitFor();
    await submit();
    await waitResult('과제 3건을 지정했습니다. 이미 지정된 1건은 건너뛰었습니다.');
    let rows=await readRows();
    assert.deepEqual(rows[studentA].videoAssignments[0],legacy);
    assert.deepEqual(rows[studentB].videoAssignments.map(v=>v.videoId),['a','b']);
    assert.equal(rows[studentC].videoAssignments,undefined);
    log('다중 선택, 기본 마감, 일부 학생, 제목이 달라진 기존 영상 중복 방지 및 기존 필기 보존');

    await open();
    await dialog.getByLabel('마감일').fill(laterClass);
    await pick('c');
    await submit();
    await waitResult('과제 3건을 지정했습니다.');
    await open();
    await pick('c');
    await submit();
    await waitResult('과제 0건을 지정했습니다. 이미 지정된 3건은 건너뛰었습니다.');
    rows=await readRows();
    assert.equal(rows[studentB].videoAssignments.find(v=>v.videoId==='c').dueDate,laterClass);
    assert.equal(rows[studentC].videoAssignments.length,1);
    log('반 전체 지정, 마감 수정, 같은 과제 재시도 시 원래 마감 유지');

    const {page:studentPage,errors:studentErrors}=await openApp(browser,studentUid);
    async function showStudent(){
      await studentPage.evaluate(async ({studentA,classId})=>{
        session={mode:'student',studentId:studentA};
        window.todayISO=()=> '2026-12-07';
        const profile=await fsdb.doc('students/'+studentA).get();
        db.students=[{id:studentA,...profile.data()}];
        currentView='studentHomework';
        document.getElementById('loginScreen').style.display='none';
        document.getElementById('appShell').style.display='block';
        watchOwnClassRecords(studentA,[classId],'2026-11-30');
        render();
      },{studentA,classId});
      await studentPage.getByRole('heading',{name:'개념동영상학습'}).waitFor();
    }
    await showStudent();
    await studentPage.getByRole('link',{name:'분수 유형',exact:true}).waitFor();
    const aCard=studentCard(studentA);
    await aCard.locator('select').nth(1).selectOption('course');
    await aCard.getByText('비례식 개념',{exact:true}).first().waitFor();
    await aCard.locator('select').nth(2).selectOption('비례식');
    await aCard.getByRole('checkbox',{name:'비례식 개념',exact:true}).check();
    await aCard.getByRole('button',{name:/선택한 영상 1개/}).click();
    await waitResult('과제 0건을 지정했습니다. 이미 지정된 1건은 건너뛰었습니다.');
    assert.equal(await aCard.locator('[data-video-assignment]').count(),3);
    log('기존 개별 추가에서 이미 저장된 과제도 목록에 표시하고 중복을 늘리지 않음');

    await studentPage.evaluate(async ({studentA,key})=>{
      await saveVideoAssignments(key,studentA,1,localVideoAssignments(key,studentA)[1],(items,index)=>{
        items[index]={...items[index],done:true,photos:[{url:'data:image/png;base64,Yg=='}]};
      });
    },{studentA,key});
    assert.equal((await readRows())[studentA].videoAssignments[1].done,true);
    assert.equal((await student.doc(mirrorPath(studentA)).get()).data().rec.videoAssignments[1].photos.length,1);
    await aCard.locator('[data-video-assignment]').filter({hasText:'분수 유형'}).locator('.vphoto img').waitFor();
    await assertFails(student.doc(mirrorPath(studentB)).get());
    await assertFails(student.doc('classRecords/'+key).get());
    await assertFails(student.doc(mirrorPath(studentB)).update({'rec.videoAssignments':[]}));
    log('학생 본인 완료·필기 동시 저장 및 다른 학생 자료 차단');

    await page.reload();
    await showClass(page,nextClass);
    await notice.getByText(/마감 미완료 1명.*학생 2/).waitFor();
    assert.doesNotMatch(await notice.innerText(),/학생 1|학생 3/);
    const b=page.locator(`[data-vid-prev="${studentB}"]`);
    await b.getByLabel(/분수 유형/).check();
    await page.waitForFunction(({key,studentB})=>db.classRecords[key][studentB].videoAssignments[1].done,{key,studentB});
    await notice.getByText(/마감 미완료 1명.*학생 2/).waitFor();
    await b.getByLabel(/정수 개념/).check();
    await page.waitForFunction(()=>!document.querySelector('[data-class-video-status]').textContent.includes('마감 미완료'));
    assert((await readRows())[studentB].videoAssignments.slice(0,2).every(v=>v.done));
    log('새로고침 후 다음 수업 자동 표시, 완료 즉시 해제, 다른 반의 과제 제외');

    await page.reload();
    await showClass(page,laterClass);
    await notice.getByText(/마감 미완료 3명/).waitFor();
    await showClass(page,date);
    const aRow=page.locator('div.class-record-box').filter({has:page.getByRole('heading',{name:/동영상 과제/})}).nth(0);
    page.once('dialog',d=>d.accept());
    await aRow.getByRole('button',{name:'과제 삭제'}).first().click();
    await page.waitForFunction(({key,studentA})=>db.classRecords[key][studentA].videoAssignments[0].removed,{key,studentA});
    assert.deepEqual((await readRows())[studentA].videoAssignments[0],{...legacy,removed:true});
    await aCard.locator('select').nth(1).selectOption('course');
    await aCard.locator('select').nth(2).selectOption('정수');
    await aCard.getByRole('checkbox',{name:'정수 개념',exact:true}).check();
    await aCard.getByRole('button',{name:/선택한 영상 1개/}).click();
    await waitResult('과제 1건을 지정했습니다.');
    await aCard.locator('[data-video-assigned]').getByText('정수 개념',{exact:false}).waitFor();
    assert.equal(await aCard.locator('[data-video-total]').innerText(),'1/3 완료');
    rows=await readRows();
    assert.equal(rows[studentA].videoAssignments.at(-1).videoId,'a');
    assert.equal(rows[studentB].videoAssignments.length,3);
    assert.equal(rows[studentA].dailyTestScore,retained.dailyTestScore);
    assert.equal(rows[studentA].note,retained.note);
    assert.equal((await owner.doc('practiceProgress/'+studentA).get()).data().preserve,'학습 진도 보존');
    assert.deepEqual((await owner.doc(mirrorPath(studentA)).get()).data().rec,rows[studentA]);
    await studentPage.getByRole('link',{name:'정수 개념',exact:true}).waitFor();
    await studentPage.reload();
    await showStudent();
    await studentPage.getByRole('link',{name:'정수 개념',exact:true}).waitFor();
    assert.deepEqual([...errors,...studentErrors],[]);
    log('7일 이후 마감 표시, 학생별 삭제·재지정, 기존 출석·진도·완료와 인증 사진 보존');

    const parallel=await page.evaluate(async ({classId,studentC,nextClass,laterClass})=>Promise.all([
      assignClassVideos(classId,nextClass,[studentC],['a','b'],laterClass),
      assignClassVideos(classId,nextClass,[studentC],['b','c'],laterClass),
    ]),{classId,studentC,nextClass,laterClass});
    assert.equal(parallel.reduce((sum,item)=>sum+item.assigned,0),3);
    assert.equal(parallel.reduce((sum,item)=>sum+item.skipped,0),1);
    const saved=await owner.doc('classRecords/'+classId+'_'+nextClass).get();
    assert.deepEqual(saved.data()[studentC].videoAssignments.map(v=>v.videoId).sort(),['a','b','c']);
    log('동시 지정에서 중복 1건을 건너뛰고 나머지 3건을 모두 유지');
  }finally{
    await browser?.close();
    await env.cleanup();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
