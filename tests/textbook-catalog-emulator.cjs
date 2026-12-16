const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdtemp,readFile,rm,writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment,assertFails} = require('@firebase/rules-unit-testing');

const host='127.0.0.1', port=Number(process.env.MNM_FIRESTORE_PORT||19483);
const origin=`http://${host}:${port}`, projectId='demo-mnm-textbook-catalog';
const root=path.resolve(__dirname,'..'), sdk=path.dirname(require.resolve('firebase/package.json'));
const pdfSdk=path.dirname(require.resolve('pdfjs-dist/package.json'));
const owner='catalog-test-director', bookId='existing-book-unchanged', olderId='different-edition', highId='high-subject-edition';
const courseId='curriculum-course-id', highCourseId='custom-high-subject-id';
const book={courseId,title:'검증 익힘책',grade:'중2',semester:'1학기',publisher:'검증출판',curriculum:'2022 개정',edition:'2026 판',dailyPages:7,stages:[{name:'A',dailyPages:4}]};
const studentPdf={name:'검증-학생용.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nstudent edition fixture')};
const teacherPdf={name:'검증-교사용.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nteacher edition fixture')};
const title='검증 익힘책';

function sharedAnswerFixture(){
  const documents=[['개념북 정답표','1. ③','2. 12'],['익힘북 정답표','1. ⑤','2. 17','3. 9'],['정답표','3. 10']];
  const objects=['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 3 /Kids [5 0 R 7 0 R 9 0 R] >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [4 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /HYSMyeongJo-Medium /FontBBox [0 -148 1001 880] /Ascent 752 /Descent -271 /Flags 6 /ItalicAngle 0 /StemV 58 >> >>'];
  documents.forEach((lines,i)=>{
    const text=lines.map((line,j)=>{
      const encoded=Buffer.from(line,'utf16le').swap16().toString('hex');
      return `BT /F1 16 Tf 44 ${770-45*j} Td <${encoded}> Tj ET`;
    }).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6+i*2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let pdf='%PDF-1.7\n';
  const offsets=objects.map((object,i)=>{const offset=pdf.length;pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;return offset;});
  return Buffer.from(pdf+`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+
    offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
    `trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${pdf.length}\n%%EOF\n`);
}

async function main(){
  const rules=(await readFile(path.join(root,'firestore.rules'),'utf8')).replace(/request\.auth\.uid == '[^']+'/,`request.auth.uid == '${owner}'`);
  const env=await initializeTestEnvironment({projectId,firestore:{host,port,rules}});
  const fixtures=await mkdtemp(path.join(tmpdir(),'mnm-catalog-'));
  let browser,page;
  try{
    await env.clearFirestore();
    const admin=env.authenticatedContext(owner).firestore();
    const retained={
      ['textbooks/'+bookId]:book,
      ['textbooks/'+olderId]:{...book,edition:'2025 판'},
      ['textbooks/'+highId]:{...book,courseId:highCourseId,title:'고등 교재',grade:'',semester:'',publisher:'고등 출판사'},
      'practiceProgress/student':{tracks:[{id:'student-book-track-id',book:title,courseId,textbookId:bookId,completedUnits:['이미 완료한 단원']},
        {id:'old-name-only',book:'배정 목록 전용 교재',courseId,completedUnits:[]},
        {id:'another-old-track',book:'일괄 검증 개념책',courseId,completedUnits:['기존 진도']}]},
      'meta/lessonPlans_class':{students:{student:{tracks:{currentConcept:{courseId,textbook:{textbookId:bookId,trackId:'student-book-track-id',round:'concept'}}}}}},
      'assignments/existing':{studentIds:['student'],textbookId:bookId},
      'problems/original-problem-id':{problemText:'보존할 기존 문항',textbookId:bookId},
    };
    await Promise.all(Object.entries({
      ...retained,
      ['courses/'+courseId]:{name:'[중등] 중2-1학기',steps:[{id:'original-step',name:'기존 STEP'}]},
      ['courses/'+highCourseId]:{name:'[고등] 검증 과목',steps:[]},
    }).map(([id,row])=>admin.doc(id).set(row)));

    const jobs=new Map(), posted=[], uploads=new Map(), errors=[], requests=[], partRequests=[];
    let largeBlocked=true, resumeLarge;
    const largeHold=new Promise(resolve=>{resumeLarge=resolve;});
    browser=await chromium.launch({executablePath:process.env.MNM_CHROMIUM||chromium.executablePath(),args:['--no-sandbox','--no-proxy-server']});
    page=await browser.newPage({viewport:{width:390,height:840},isMobile:true,hasTouch:true});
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
      if(url.hostname==='cdnjs.cloudflare.com'&&/^pdf\.(worker\.)?min\.mjs$/.test(name))
        return route.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:await readFile(path.join(pdfSdk,'build',name))});
      if(url.hostname==='cdn.jsdelivr.net'&&name.endsWith('.bcmap'))
        return route.fulfill({contentType:'application/octet-stream',headers:{'access-control-allow-origin':'*'},body:await readFile(path.join(pdfSdk,'cmaps',name))});
      if(url.hostname==='mnm-photo-api.jihagondu.workers.dev'){
        const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'authorization,x-mnm-role,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};
        const json=data=>route.fulfill({headers,json:{ok:true,...data}});
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
        requests.push([req.method(),url.pathname]);
        if(url.pathname==='/health')return json({textbookArchiveOnly:true,textbookSeparatedRolesSupported:true,textbookDeferredPageCount:true});
        if(url.pathname==='/pdf-imports'){
          if(req.method()==='GET')return json({jobs:[...jobs.values()],cursor:null,schedulerReady:false,textbookArchiveOnly:true});
          const data=req.postDataJSON();
          const id=createHash('sha256').update(JSON.stringify([data.textbookId,data.assetKind,data.fileHash])).digest('hex');
          if(jobs.has(id))return json({job:jobs.get(id)});
          const job={...data,id,status:'uploading',sourceUploaded:false,sourceParts:[],problemCount:0,uploadedPages:[],donePages:[],failedPages:[],createdAt:'2026-12-14T00:00:00Z'};
          posted.push(data);
          jobs.set(id,job);
          return json({job});
        }
        const [, ,id,action]=url.pathname.split('/');
        const job=jobs.get(id);
        if(action==='source-part'){
          const part=Number(url.pathname.split('/').at(-1));
          partRequests.push({name:job.fileName,part});
          if(job.fileName.includes('대용량')&&part===2&&largeBlocked){
            await largeHold;
            return route.fulfill({headers,status:503,json:{ok:false,error:'부분 전송 실패 시험'}});
          }
          uploads.set(id,req.postDataBuffer());
          if(!job.sourceParts.includes(part))job.sourceParts.push(part);
          return json({job});
        }
        if(action==='archive-original'){
          Object.assign(job,{status:job.assetKind==='problems'?'stored':'archived',pageCount:job.fileName.includes('통합해설')?null:2,sourceUploaded:true});
          return json({job});
        }
        if(action==='source-pages'){
          job.pageCount=req.postDataJSON().pageCount;
          return json({job});
        }
        if(action==='source'&&req.method()==='GET')return route.fulfill({headers,contentType:'application/pdf',body:uploads.get(id)});
        if(action==='original-status')return json({stored:job.sourceUploaded});
        if(action==='resume')return json({job,sourceMeta:job.sourceMeta});
        return json({job});
      }
      if(url.origin===origin)return route.continue();
      return route.abort();
    });
    await page.goto(origin+'/index.html?intake=pdf');
    await page.evaluate(async()=>{
      session={mode:'director'};
      db.courses=(await fsdb.collection('courses').get()).docs.map(textbookRow);
      db.practiceProgress={student:(await fsdb.collection('practiceProgress').doc('student').get()).data()};
      document.getElementById('loginScreen').style.display='none';
      document.getElementById('appShell').style.display='block';
      currentView='textbookShelf';
      render();
    });
    await page.locator('[data-textbook-pdf-batch]').waitFor();
    await page.locator('#textbookBatch').getByRole('button',{name:'취소',exact:true}).click();
    assert.equal(await page.locator('[data-textbook-pdf-batch]').count(),0,'office intake opens once and can be dismissed');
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

    const inferred=await page.evaluate(()=>{
      const catalog=new Map([['m1',new Map([['개념책',{title:'개념책',editions:[]} ]])]]);
      const courses=[{id:'m1',name:'중1-1'}];
      return {
        revision:pdfFilenameEdition('디딤돌 중1-1 (22개정) 문제.pdf'),
        print:pdfFilenameEdition('중1-1 2026 1판 학생용.pdf'),
        ambiguous:pdfFilenameEdition('중1-1 15개정 22개정.pdf'),
        bare:pdfFilenameEdition('중1-1 2026 학생용.pdf'),
        suggestion:suggestTextbookPdf('중1-1 개념책 22개정 학생용.pdf',courses,catalog),
        common:pdfBatchCommonFields({edition:'2022 개정',publisher:'출판사',curriculum:'2022 개정'},{edition:'2022 개정',publisher:'',curriculum:''}),
        conflict:pdfBatchCommonFields({edition:'2022 개정',publisher:'출판사'},{edition:'2015 개정',publisher:''})
      };
    });
    assert.equal(await page.evaluate(()=>pdfKnownPublisher('디딤돌 개념북')),'디딤돌');
    assert.equal(await page.evaluate(()=>pdfKnownPublisher('디딤돌 쎈')),'');
    assert.equal(inferred.revision.edition,'2022 개정');
    assert.equal(inferred.print.edition,'2026 1판');
    assert.deepEqual(inferred.ambiguous,{});
    assert.equal(inferred.bare.edition,'');
    assert.equal(inferred.suggestion.bookId,'new');
    assert.equal(inferred.suggestion.edition,'2022 개정');
    assert.deepEqual(inferred.common,{publisher:'출판사',curriculum:'2022 개정'});
    assert.deepEqual(inferred.conflict,{});
    await open(true);
    const batch=page.locator('[data-textbook-pdf-batch]');
    const fileRow=label=>batch.locator('.textbook-pdf-row').filter({has:page.getByText(label,{exact:true})});
    const largeName='중2-1 검증 익힘책 2026 판 대용량 학생용.pdf';
    const newName='중학교 2학년 1학기 일괄 검증 개념책 학생용.pdf';
    const existingName='중2-1 검증 익힘책 2026 판 학생용.pdf';
    const ambiguousName='중2-1 검증 익힘책 학생용 확인필요.pdf';
    const duplicateName='중2-1 검증 익힘책 2025 판 학생용 복사.pdf';
    const wrongName='중2-1 검증 익힘책 정답해설지.pdf';
    const unmarkedName='중2-1 검증 익힘책 2026 판 추가 자료.pdf';
    const input=label=>({name:label,mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\n'+label)});
    const large=Buffer.alloc(16*1024*1024+17,32);
    (await readFile(path.join(root,'tests/fixtures/sample-problems-ko.pdf'))).copy(large);
    await writeFile(path.join(fixtures,largeName),large);
    const localFiles=[
      {...studentPdf,name:existingName},{...studentPdf,name:duplicateName},input(newName),
      input(ambiguousName),input(wrongName),input(unmarkedName),
    ];
    for(const file of localFiles)await writeFile(path.join(fixtures,file.name),file.buffer);
    await batch.getByLabel('학생용 PDF 여러 파일 선택').setInputFiles(path.join(fixtures,unmarkedName));
    await fileRow(unmarkedName).getByText(/학생용 원본인지 확인/).waitFor();
    const allStudent=batch.locator('[data-confirm-student]');
    await allStudent.check();
    assert.equal(await fileRow(unmarkedName).locator('[name=pdfStudent]').isChecked(),true);
    assert.equal(await fileRow(unmarkedName).locator('[data-pickers]').isVisible(),false);
    await batch.locator('[data-exceptions-only]').uncheck();
    assert.equal(await fileRow(unmarkedName).locator('[data-pickers]').isVisible(),true);
    await batch.locator('[data-exceptions-only]').check();
    await allStudent.uncheck();
    await batch.getByRole('button',{name:'확인한 PDF 원본 등록'}).click();
    await batch.getByRole('status').getByText('학생용 문제 원본 확인을 체크해 주세요.').waitFor();
    assert.equal(await fileRow(unmarkedName).getByLabel('판본',{exact:true}).inputValue(),bookId);
    assert.equal(posted.length,2,'role confirmation prevents sending the PDF');
    await page.locator('.textbook-card[data-id="'+bookId+'"]').click();
    await open(true);
    await fileRow(unmarkedName).getByText(/학생용 원본인지 확인/).waitFor();
    assert.equal(await fileRow(unmarkedName).getByLabel('판본',{exact:true}).inputValue(),bookId,'edition choice survives reopening the upload form');
    assert.equal(await page.locator('#pdfBackgroundJobs').count(),0,'textbook originals do not start the problem-workshop poller');
    await batch.getByLabel('학생용 PDF 여러 파일 선택').setInputFiles([largeName,...localFiles.map(file=>file.name).filter(name=>name!==unmarkedName)].map(name=>path.join(fixtures,name)));
    const expectedScope=await fileRow(largeName).getByLabel('과정',{exact:true}).inputValue();
    assert.equal(expectedScope,courseId);
    assert.equal(await fileRow(largeName).getByLabel('판본',{exact:true}).inputValue(),bookId);
    assert.equal(await fileRow(ambiguousName).getByLabel('판본',{exact:true}).inputValue(),'');
    await fileRow(duplicateName).getByText(/동일한 PDF/).waitFor();
    await fileRow(wrongName).getByText(/정답 PDF에서 추가/).waitFor();
    await fileRow(newName).getByLabel('판본',{exact:true}).selectOption('new');
    await fileRow(newName).getByLabel('새 판본명').fill('2026 1판');
    assert.equal(await fileRow(newName).getByLabel('출판사').isVisible(),false,'optional metadata starts collapsed');
    await fileRow(newName).getByText('추가 정보 (선택 사항)',{exact:true}).click();
    await fileRow(newName).getByLabel('출판사').fill('새 판본 출판사');
    assert.equal(posted.length,2,'파일 선택과 연결 미리보기에서는 원본 작업을 생성하지 않는다');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'모바일 화면에 가로 넘침이 없어야 한다');
    await batch.getByRole('button',{name:'확인한 PDF 원본 등록'}).click();
    await batch.getByRole('status').getByText(/등록 1\/3 · .*원본 전송 중 · 49%/).waitFor();
    await fileRow(largeName).getByText(/원본 전송 중 · 49%/).waitFor();
    resumeLarge();
    await fileRow(largeName).getByText(/실패 .*부분 전송 실패 시험 \(HTTP 503\)/).waitFor();
    await fileRow(existingName).getByText('기존 원본 재사용',{exact:true}).waitFor();
    await fileRow(newName).getByText('원본 보관 완료',{exact:true}).waitFor();
    await batch.getByRole('button',{name:'실패한 PDF만 다시 시도'}).waitFor();
    assert.equal(partRequests.filter(item=>item.name===existingName).length,0);
    assert.equal(posted.filter(item=>[wrongName,duplicateName,unmarkedName,ambiguousName].includes(item.fileName)).length,0);
    const editionRows=await admin.collection('textbooks').where('title','==','일괄 검증 개념책').get();
    assert.equal(editionRows.size,1);
    const editionData=editionRows.docs[0].data();
    assert.equal(editionData.courseId,courseId);
    assert.equal(editionData.edition,'2026 1판');
    assert.equal(editionData.publisher,'새 판본 출판사');
    assert.equal(posted.find(item=>item.fileName===newName).textbookId,editionRows.docs[0].id);
    assert.equal(await fileRow(largeName).getByLabel('판본',{exact:true}).inputValue(),bookId,'failed upload retains its edition');
    await page.locator('.textbook-card[data-id="'+bookId+'"]').click();
    await open(true);
    await fileRow(largeName).getByText(/부분 전송 실패 시험/).waitFor();
    largeBlocked=false;
    await batch.getByRole('button',{name:'실패한 PDF만 다시 시도'}).click();
    await fileRow(largeName).getByText('원본 보관 완료',{exact:true}).waitFor();
    await batch.getByRole('status').getByText('이번 등록 1/1개 완료',{exact:true}).waitFor();
    assert.deepEqual(partRequests.filter(item=>item.name===largeName).map(item=>item.part),[1,2,2,2,3]);
    assert.equal(partRequests.filter(item=>item.name===newName).length,1);
    assert.equal(posted.find(item=>item.fileName===largeName).assetKind,'problems');
    const partSize=8*1024*1024;
    const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
    const fingerprint=sha('mnm-pdf-parts-v1:'+large.length+':'+[0,partSize,partSize*2].map(off=>sha(large.subarray(off,off+partSize))).join(':'));
    assert.equal(posted.find(item=>item.fileName===largeName).fileHash,fingerprint);
    assert.equal((await admin.collection('problemSources').get()).size,4);
    await page.locator('#textbookBatch').getByRole('button',{name:'취소',exact:true}).click();
    await page.locator('.textbook-card').filter({has:page.getByText('일괄 검증 개념책',{exact:true})}).click();
    const laterAnswer=input('일괄 검증 개념책 정답해설지.pdf');
    await page.getByLabel('정답 PDF 일괄 등록',{exact:true}).setInputFiles(laterAnswer);
    await status.getByText(/1\/1개 접수/).waitFor();
    const answerPost=posted.find(item=>item.fileName===laterAnswer.name);
    assert.equal(answerPost.textbookId,editionRows.docs[0].id);
    assert.equal(answerPost.assetKind,'answers');
    assert.equal((await admin.collection('problemSources').get()).size,5);
    assert.ok(requests.every(([,endpoint])=>!/(?:\/analyze-problem|\/segment-problem-page|\/pages\/|\/start$)/.test(endpoint)));
    for(const [id,expected] of Object.entries(retained))assert.deepEqual((await admin.doc(id).get()).data(),expected);
    assert.deepEqual(errors,[]);
    console.log('PASS 390px 모바일 다중 선택, 기존 교재 판본 미리보기와 신규 판본, 역할·중복·미확정 차단, 16MB 분할 중단·실패 파일만 재개, AI 호출 없음');

    const concept='didimdol-concept-edition', workbook='didimdol-workbook-edition';
    const question=(id,no,extra={})=>({sourceId:id,problemNo:no,printedProblemNo:no,idSource:'printed-number',
      status:'review',answer:'',page:1,...extra});
    const retainedDraft=question('didimdol-concept-questions','02',{answer:'기존 정답',status:'saved',canonicalProblemId:'older-canonical'});
    await Promise.all(Object.entries({
      ['textbooks/'+concept]:{...book,title:'디딤돌 개념북'},
      ['textbooks/'+workbook]:{...book,title:'디딤돌 익힘북'},
      'problemSources/didimdol-concept-questions':{textbookId:concept,assetKind:'problems',fileName:'개념북 문제.pdf',sourceUploaded:true,pageCount:4},
      'problemSources/didimdol-workbook-questions':{textbookId:workbook,assetKind:'problems',fileName:'익힘북 문제.pdf',sourceUploaded:true,pageCount:4},
      'problemDrafts/concept-01':question('didimdol-concept-questions','01'),
      'problemDrafts/concept-approved':retainedDraft,
      'problemDrafts/workbook-01':question('didimdol-workbook-questions','01'),
      'problemDrafts/workbook-03':question('didimdol-workbook-questions','03'),
    }).map(([id,row])=>admin.doc(id).set(row)));
    await page.getByRole('button',{name:'새로고침',exact:true}).click();
    const card=label=>page.locator('.textbook-card').filter({has:page.getByText(label,{exact:true})});
    await card('디딤돌 개념북').click();
    await page.getByRole('button',{name:'통합 정답해설지 연결',exact:true}).click();
    const shared=page.locator('#textbookSharedAnswer');
    const combined={name:'디딤돌 통합해설 시험.pdf',mimeType:'application/pdf',buffer:sharedAnswerFixture()};
    const initialRequests=posted.length;
    await shared.getByLabel('새 통합 해설 PDF').setInputFiles(combined);
    await shared.getByText(/제목 후보 개념북 1쪽, 익힘북 2쪽/).waitFor();
    const scopes=shared.getByLabel('연결할 교재 판본',{exact:true});
    assert.equal(await scopes.nth(0).inputValue(),concept);
    assert.equal(await scopes.nth(1).inputValue(),workbook);
    assert.equal(posted.length,initialRequests);
    await shared.getByLabel('PDF 시작 쪽',{exact:true}).nth(1).fill('1');
    await shared.getByLabel('판본과 PDF 범위를 확인했습니다').check();
    await shared.getByRole('button',{name:'원본과 연결 저장'}).click();
    await shared.getByRole('status').getByText(/범위가 일치/).waitFor();
    assert.equal(posted.length,initialRequests);
    await shared.getByLabel('PDF 시작 쪽',{exact:true}).nth(1).fill('2');
    await shared.getByLabel('판본과 PDF 범위를 확인했습니다').check();
    await shared.getByRole('button',{name:'원본과 연결 저장'}).click();
    await shared.getByRole('status').getByText('통합 해설 원본 1개 · 구간 2개 연결 완료').waitFor();
    await shared.getByRole('button',{name:'닫기'}).click();
    assert.equal(posted.length,initialRequests+1);
    const originalHash=createHash('sha256').update(combined.buffer).digest('hex');
    const original=await admin.collection('problemSources').where('fileHash','==',originalHash).get();
    assert.equal(original.size,1);
    assert.deepEqual(original.docs[0].data().sharedAnswer.bindings.map(item=>[item.bookId,item.start,item.end]),[[concept,1,1],[workbook,2,3]]);
    const denied=env.authenticatedContext('not-director').firestore();
    await assertFails(denied.doc('problemSources/'+original.docs[0].id).get());
    for(const [label,answer,id] of [['디딤돌 개념북','③','concept-01'],['디딤돌 익힘북','⑤','workbook-01']]){
      await card(label).click();
      await page.getByRole('button',{name:'정답 대조',exact:true}).click();
      await shared.getByRole('button',{name:'문항 번호 대조'}).click();
      const choice=shared.getByLabel(new RegExp('문제 01 .*'+answer));
      await choice.check();
      assert.equal(await shared.getByLabel(new RegExp('문제 01 .*'+(answer==='③'?'⑤':'③'))).count(),0);
      if(id==='workbook-01')await shared.getByText(/확인 필요 1건/).waitFor();
      await shared.getByRole('button',{name:'선택한 정답을 검수 초안에 반영'}).click();
      await shared.getByRole('status').getByText(/검수 초안 1개/).waitFor();
      await shared.getByRole('button',{name:'닫기'}).click();
      const stored=(await admin.doc('problemDrafts/'+id).get()).data();
      assert.equal(stored.answer,answer);
      assert.equal(stored.sharedAnswerRef.sourceId,original.docs[0].id);
      assert.equal(stored.status,'review');
    }
    assert.deepEqual((await admin.doc('problemDrafts/concept-approved').get()).data(),retainedDraft);
    assert.equal((await admin.doc('problemDrafts/workbook-03').get()).data().answer,'');
    await page.getByRole('button',{name:'통합 정답해설지 연결',exact:true}).click();
    await shared.getByLabel('새 통합 해설 PDF').setInputFiles({...combined,name:'디딤돌 통합해설 원본 복사.pdf'});
    await shared.getByRole('status').getByText('기존 비공개 해설 원본을 사용합니다.').waitFor();
    await shared.getByLabel('판본과 PDF 범위를 확인했습니다').check();
    await shared.getByRole('button',{name:'원본과 연결 저장'}).click();
    await shared.getByRole('status').getByText('통합 해설 원본 1개 · 구간 2개 연결 완료').waitFor();
    assert.equal(posted.length,initialRequests+1);
    assert.equal(requests.filter(([verb,endpoint])=>verb==='GET'&&endpoint.endsWith('/source')).length,0,'parsed PDF is reused in this session');
    assert.ok(requests.every(([,endpoint])=>!/(?:\/analyze-problem|\/segment-problem-page|\/pages\/|\/start$)/.test(endpoint)));
    assert.deepEqual(errors,[]);
    console.log('PASS 통합 해설 PDF 1건·2판본 연결, 같은 01번 분리, 반복 번호와 승인 정답 보호, 중복 원본 및 분석 재사용, 학생 접근 차단');
  }catch(error){
    if(page)console.error(await page.locator('#mainArea').innerText().catch(()=>''),await page.locator('dialog[open]').allTextContents().catch(()=>[]));
    throw error;
  }finally{
    await browser?.close();
    await env.cleanup();
    await rm(fixtures,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
