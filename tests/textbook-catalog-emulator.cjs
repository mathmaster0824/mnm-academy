const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment,assertFails} = require('@firebase/rules-unit-testing');

const host='127.0.0.1', port=Number(process.env.MNM_FIRESTORE_PORT||19483);
const origin=`http://${host}:${port}`, projectId='demo-mnm-textbook-catalog';
const root=path.resolve(__dirname,'..'), sdk=path.dirname(require.resolve('firebase/package.json'));
const owner='catalog-test-director', bookId='existing-book-unchanged', olderId='different-edition', highId='high-subject-edition';
const courseId='curriculum-course-id', highCourseId='custom-high-subject-id';
const book={courseId,title:'검증 익힘책',grade:'중2',semester:'1학기',publisher:'검증출판',curriculum:'2022 개정',edition:'2026 판',dailyPages:7,stages:[{name:'A',dailyPages:4}]};
const studentPdf={name:'검증-학생용.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nstudent edition fixture')};
const teacherPdf={name:'검증-교사용.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nteacher edition fixture')};
const title='검증 익힘책';

async function main(){
  const rules=(await readFile(path.join(root,'firestore.rules'),'utf8')).replace(/request\.auth\.uid == '[^']+'/,`request.auth.uid == '${owner}'`);
  const env=await initializeTestEnvironment({projectId,firestore:{host,port,rules}});
  let browser,page;
  try{
    await env.clearFirestore();
    const admin=env.authenticatedContext(owner).firestore();
    const retained={
      ['textbooks/'+bookId]:book,
      ['textbooks/'+olderId]:{...book,edition:'2025 판'},
      ['textbooks/'+highId]:{...book,courseId:highCourseId,title:'고등 교재',grade:'',semester:'',publisher:'고등 출판사'},
      'practiceProgress/student':{tracks:[{id:'student-book-track-id',book:title,courseId,textbookId:bookId,completedUnits:['이미 완료한 단원']},
        {id:'old-name-only',book:'배정 목록 전용 교재',courseId,completedUnits:[]}]},
      'meta/lessonPlans_class':{students:{student:{tracks:{currentConcept:{courseId,textbook:{textbookId:bookId,trackId:'student-book-track-id',round:'concept'}}}}}},
      'assignments/existing':{studentIds:['student'],textbookId:bookId},
      'problems/original-problem-id':{problemText:'보존할 기존 문항',textbookId:bookId},
    };
    await Promise.all(Object.entries({
      ...retained,
      ['courses/'+courseId]:{name:'[중등] 중2-1학기',steps:[{id:'original-step',name:'기존 STEP'}]},
      ['courses/'+highCourseId]:{name:'[고등] 검증 과목',steps:[]},
    }).map(([id,row])=>admin.doc(id).set(row)));

    const jobs=new Map(), posted=[], uploads=new Map(), errors=[];
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--no-proxy-server']});
    page=await browser.newPage({viewport:{width:390,height:840}});
    page.setDefaultTimeout(12000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), name=path.basename(url.pathname);
      if(url.origin===origin&&name==='index.html'){
        const html=(await readFile(path.join(root,name),'utf8')).replace('firebase.initializeApp(firebaseConfig);',`firebase.initializeApp({projectId:'${projectId}'});`)
          .replace('const fsdb = firebase.firestore();',`const fsdb = firebase.firestore(); fsdb.useEmulator('${host}',${port},{mockUserToken:{sub:'${owner}'}});`);
        return route.fulfill({contentType:'text/html',body:html});
      }
      if(url.origin===origin&&/^\/[\w.-]+\.js$/.test(url.pathname)){
        try{return await route.fulfill({contentType:'application/javascript',body:await readFile(path.join(root,name))});}
        catch(error){if(error.code!=='ENOENT')throw error;}
      }
      if(url.hostname==='www.gstatic.com'&&name.startsWith('firebase-')){
        const body=name==='firebase-auth-compat.js'?`firebase.auth=()=>({onAuthStateChanged:()=>{},currentUser:{uid:'${owner}',getIdToken:async()=> 'test-token'}});`:await readFile(path.join(sdk,name));
        return route.fulfill({contentType:'application/javascript',body});
      }
      if(url.hostname==='mnm-photo-api.jihagondu.workers.dev'){
        const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'authorization,x-mnm-role,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};
        const json=data=>route.fulfill({headers,json:{ok:true,...data}});
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(url.pathname==='/health')return json({textbookArchiveOnly:true,textbookSeparatedRolesSupported:true,textbookDeferredPageCount:true});
        if(url.pathname==='/pdf-imports'){
          if(req.method()==='GET')return json({jobs:[...jobs.values()],cursor:null,schedulerReady:false,textbookArchiveOnly:true});
          const data=req.postDataJSON();
          const id=createHash('sha256').update(JSON.stringify([data.textbookId,data.assetKind,data.fileHash])).digest('hex');
          const job={...data,id,status:'uploading',sourceUploaded:false,sourceParts:[],problemCount:0,donePages:[],failedPages:[],createdAt:'2026-12-14T00:00:00Z'};
          posted.push(data);
          jobs.set(id,job);
          return json({job});
        }
        const [, ,id,action]=url.pathname.split('/');
        const job=jobs.get(id);
        if(action==='source-part'){
          uploads.set(id,req.postDataBuffer());
          return json({job});
        }
        if(action==='archive-original'){
          Object.assign(job,{status:job.assetKind==='problems'?'stored':'archived',pageCount:2,sourceUploaded:true});
          return json({job});
        }
        if(action==='original-status')return json({stored:job.sourceUploaded});
        if(action==='resume')return json({job,sourceMeta:job.sourceMeta});
        return json({job});
      }
      if(url.origin===origin)return route.continue();
      return route.abort();
    });
    await page.goto(origin+'/index.html');
    await page.evaluate(async()=>{
      session={mode:'director'};
      db.courses=(await fsdb.collection('courses').get()).docs.map(textbookRow);
      db.practiceProgress={student:(await fsdb.collection('practiceProgress').doc('student').get()).data()};
      document.getElementById('loginScreen').style.display='none';
      document.getElementById('appShell').style.display='block';
      currentView='textbookShelf';
      render();
    });
    const open=async batch=>{
      await page.getByRole('button',{name:batch?'교재 일괄 등록':'교재 등록',exact:true}).click();
      const form=page.locator(batch?'#textbookBatch':'#textbookSingle');
      await form.waitFor();
      return form;
    };
    const choose=async (row,level,course,name,id)=>{
      await row.getByLabel('학년군',{exact:true}).selectOption(level);
      await row.getByLabel('학년·학기 / 과목',{exact:true}).selectOption(course);
      await row.getByLabel('교재명',{exact:true}).selectOption(name);
      await row.getByLabel('판본',{exact:true}).selectOption(id);
    };
    const entry=form=>form.locator('[data-registration-row]');
    const status=page.locator('#textbookShelfStatus');
    const submit=form=>form.getByRole('button',{name:'교재와 원본 등록',exact:true}).click();
    let form=await open(false),row=entry(form);
    assert.equal(await row.locator('input[name=title]').count(),0);
    await choose(row,'중',courseId,title,bookId);
    assert.equal(await row.getByLabel('출판사',{exact:true}).inputValue(),book.publisher);
    assert.equal(await row.getByLabel('교육과정',{exact:true}).inputValue(),book.curriculum);
    assert.equal(await row.getByLabel('출판사',{exact:true}).getAttribute('readonly'),'');
    await row.getByLabel('문제 PDF',{exact:true}).setInputFiles(studentPdf);
    await page.evaluate(()=>render());
    assert.equal(await row.getByLabel('판본',{exact:true}).inputValue(),bookId);
    assert.equal(await row.getByLabel('문제 PDF',{exact:true}).evaluate(el=>el.files[0].name),studentPdf.name);
    await submit(form);
    await status.getByText(/교재 1\/1건 처리 완료/).waitFor();
    assert.equal(posted.length,1);
    assert.equal(posted[0].textbookId,bookId);
    assert.equal(posted[0].sourceMeta.courseId,courseId);
    assert.equal(posted[0].sourceMeta.edition,book.edition);
    assert.equal(posted[0].fileHash,createHash('sha256').update(studentPdf.buffer).digest('hex'));
    assert.deepEqual([...uploads.values()][0],studentPdf.buffer);
    assert.equal((await admin.collection('textbooks').get()).size,3);
    console.log('PASS 개별 등록에서 커리큘럼과 판본 ID 선택, 자동 표시, 재렌더 후 파일 유지, 기존 ID로 원본 접수');

    form=await open(true);
    await form.getByRole('button',{name:'교재 항목 추가',exact:true}).click();
    await choose(entry(form).nth(0),'중',courseId,title,bookId);
    await entry(form).nth(0).getByLabel('문제 PDF',{exact:true}).setInputFiles(studentPdf);
    await choose(entry(form).nth(1),'고',highCourseId,'고등 교재',highId);
    await entry(form).nth(1).getByLabel('정답 자료 형태',{exact:true}).selectOption('teacher');
    await entry(form).nth(1).getByLabel('정답 PDF',{exact:true}).setInputFiles(teacherPdf);
    await submit(form);
    await status.getByText(/교재 2\/2건 처리 완료/).waitFor();
    assert.equal(posted.length,2);
    assert.equal(posted[1].textbookId,highId);
    assert.equal(posted[1].assetKind,'teacher');
    assert.equal((await admin.collection('problemSources').get()).size,2);
    console.log('PASS 일괄 등록의 독립 판본 선택, 고등 실제 과목, 자료 역할 구분 및 동일 원본 재사용');

    form=await open(false);row=entry(form);
    await choose(row,'중',courseId,title,olderId);
    await row.getByLabel('문제 PDF',{exact:true}).setInputFiles(studentPdf);
    await submit(form);
    await status.getByText(/같은 PDF가 다른 교재 판본에 연결/).waitFor();
    assert.equal(posted.length,2);
    assert.equal((await admin.collection('problemSources').where('textbookId','==',olderId).get()).size,0);
    form=await open(false);row=entry(form);
    await choose(row,'중',courseId,title,bookId);
    await admin.doc('textbooks/'+bookId).update({curriculum:'선택 직후 수정'});
    await submit(form);
    await status.getByText(/교재 또는 판본 정보가 변경/).waitFor();
    assert.equal(posted.length,2);
    await admin.doc('textbooks/'+bookId).set(book);
    await page.getByRole('button',{name:'새로고침',exact:true}).click();
    console.log('PASS 다른 판본의 동일 PDF와 선택 이후 변경된 판본의 저장 차단');

    form=await open(false);row=entry(form);
    await row.getByLabel('학년군',{exact:true}).selectOption('중');
    await row.getByLabel('학년·학기 / 과목',{exact:true}).selectOption(courseId);
    await row.getByLabel('교재명',{exact:true}).selectOption('배정 목록 전용 교재');
    await row.getByText(/등록된 판본은 아직 없습니다/).waitFor();
    assert.equal(await row.locator('input[name=title]').count(),0);
    await row.getByRole('button',{name:'신규 교재 직접 입력',exact:true}).click();
    assert.equal(await row.locator('input[name=title]').inputValue(),'배정 목록 전용 교재');
    assert.equal(await row.getByLabel('학년',{exact:true}).inputValue(),'중2');
    await row.getByLabel('출판사',{exact:true}).fill('신규 출판사');
    await row.locator('[data-book-fields] input[name=edition]').fill('2026 신규');
    await submit(form);
    await status.getByText(/교재 1\/1건 처리 완료/).waitFor();
    const saved=await admin.collection('textbooks').where('title','==','배정 목록 전용 교재').get();
    assert.equal(saved.size,1);
    assert.equal(saved.docs[0].data().courseId,courseId);
    const concurrent=await page.evaluate(async book=>{
      const repeated=await Promise.all([registerTextbook(book),registerTextbook(book)]);
      return repeated.map(row=>row.id);
    },saved.docs[0].data());
    assert.deepEqual(concurrent,[saved.docs[0].id,saved.docs[0].id]);
    for(const [id,expected] of Object.entries(retained))assert.deepEqual((await admin.doc(id).get()).data(),expected);
    await assertFails(env.authenticatedContext('not-director').firestore().doc('textbooks/'+bookId).set({title:'허용되지 않음'}));
    assert.deepEqual(errors,[]);
    assert.notEqual(await page.evaluate(book=>textbookIdentity(book),{...book,courseId:'UPPER-case'}),
      await page.evaluate(book=>textbookIdentity(book),{...book,courseId:'upper-case'}));
    console.log('PASS 명시적 신규 입력, 기존 과정 ID 유지, 동일 교재 중복 방지, 배정·예정진도·과제·문항 원본 보존');
  }catch(error){
    if(page)console.error(await page.locator('#mainArea').innerText().catch(()=>''));
    throw error;
  }finally{
    await browser?.close();
    await env.cleanup();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
