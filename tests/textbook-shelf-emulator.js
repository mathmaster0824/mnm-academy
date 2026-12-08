/* Integration test with synthetic PDFs and a demo Firestore project.
 * Requires Playwright, firebase (compat), @firebase/rules-unit-testing, Miniflare, PDF.js 4.10.38,
 * and a running Firestore Emulator. Run from the repo root.
 */
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');
const { Miniflare } = require('miniflare');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const { createMockUserToken } = require('@firebase/util');
const { gradeInitialAnswerSubmission } = require('../functions/answerGradingCore');

const projectId = 'demo-mnm-textbooks';
const preview = process.env.MNM_TEXTBOOK_PREVIEW_DIR && path.resolve(process.env.MNM_TEXTBOOK_PREVIEW_DIR);
const archiveRelease = process.env.MNM_ARCHIVE_RELEASE_ROOT && path.resolve(process.env.MNM_ARCHIVE_RELEASE_ROOT);
const publicDir = preview ? path.join(preview, 'public') : archiveRelease||'.';
const firestore = '127.0.0.1:' + (process.env.MNM_FIRESTORE_PORT || '18181');
const fixture = name => path.join(__dirname, 'fixtures', name);
const appHost = 'http://' + firestore;
const workerHost = preview ? appHost : 'https://mnm-photo-api.jihagondu.workers.dev';
const pdfDir = process.env.PDFJS_DIST_DIR || path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build');
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const archiveOnly = process.env.MNM_ARCHIVE_ONLY_TEST === '1';
const authHeaders = token => ({Authorization: 'Bearer ' + token});
let count = 0;
function check(label, ok, detail) {
  assert.ok(ok, label + (detail ? ' · ' + detail : ''));
  console.log('PASS ' + ++count + ' ' + label);
}
function pdfAnswerTable() {
  const text = 'BT /F1 14 Tf 60 710 Td (1. 7) Tj 0 -30 Td (2. Answer: 1/2) Tj 0 -18 Td (Solution: Divide both terms.) Tj 0 -30 Td (3. \\(1, 2\\)) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 780] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + text.length + ' >>\nstream\n' + text + '\nendstream',
  ];
  let output = '%PDF-1.4\n', offsets = [];
  for (const [i, obj] of objs.entries()) {
    offsets.push(output.length);
    output += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  }
  return Buffer.from(output + 'xref\n0 6\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + output.length + '\n%%EOF\n');
}

(async () => {
  const config = preview && JSON.parse(await fs.readFile(path.join(preview, 'wrangler.json'), 'utf8'));
  if (preview) {
    assert.ok(archiveOnly && config.vars.FIREBASE_PROJECT_ID === projectId && config.vars.TEXTBOOK_ARCHIVE_ONLY === '1');
    assert.equal(config.triggers, undefined);
    assert.deepEqual(config.r2_buckets.map(item => item.binding), ['TEXTBOOK_BUCKET']);
  }
  const rules = await fs.readFile(path.join(publicDir,preview?'../firebase/firestore.rules':'firestore.rules'),'utf8');
  const director = rules.match(/request\.auth\.uid == '([^']+)'/)[1];
  const student = 'test-student-uid';
  const [host, port] = firestore.split(':');
  const env = await initializeTestEnvironment({projectId, firestore:{host,port:Number(port),rules}});
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'mnm-textbook-r2-'));
  const iat = Math.floor(Date.now()/1000);
  const token = createMockUserToken({sub:director,iat}, projectId);
  const stuToken = createMockUserToken({sub:student,iat}, projectId);
  let worker, browser, page;
  let aiCalls = 0;
  const startWorker = () => new Miniflare({
    modules:true, scriptPath:preview ? path.join(preview, config.main) : path.join(publicDir,'worker/mnm-photo-api.js'),
    modulesRoot:preview || archiveRelease || undefined,
    compatibilityDate:config?.compatibility_date || '2026-01-01',
    r2Buckets:preview ? Object.fromEntries(config.r2_buckets.map(item => [item.binding, item.bucket_name])) : ['PHOTOS'],
    r2Persist:storage, bindings:preview ? config.vars : {FIREBASE_PROJECT_ID:projectId,TEXTBOOK_ARCHIVE_ONLY:archiveOnly?'1':'0'},
    outboundService:async request => {
      const url = new URL(request.url);
      if (url.origin !== 'https://firestore.googleapis.com' || !url.pathname.startsWith('/v1/projects/'+projectId+'/')) {
        aiCalls++;
        return new Response('External requests disabled', {status:503});
      }
      return fetch('http://' + firestore + url.pathname, {headers:request.headers});
    },
  });
  const request = async (pathname, auth=token, method='GET', body) => {
    const url=workerHost+pathname,headers=auth?authHeaders(auth):{};
    if(body instanceof FormData){
      const encoded=new Request(url,{method,body});
      headers['Content-Type']=encoded.headers.get('Content-Type');
      body=await encoded.arrayBuffer();
    }
    return worker.dispatchFetch(url,{method,headers,body});
  };
  const post = async (pathname, body) => {
    const response = await request(pathname,token,'POST',typeof body==='object' && !Buffer.isBuffer(body)?JSON.stringify(body):body);
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };
  const tick = async () => {
    if (preview) return;
    const result = await (await worker.getWorker()).scheduled();
    assert.equal(result.outcome,'ok');
  };
  async function openBrowser() {
    const context = await browser.newContext({acceptDownloads:true, serviceWorkers:'block'});
    const tab = await context.newPage();
    tab.on('console', msg => {if (msg.type()==='error' && !msg.text().startsWith('Failed to load resource')) console.error(msg.text());});
    tab.on('pageerror',error=>console.error('Browser error:',error));
    await tab.route('**/*',async route => {
      const req = route.request(), url = new URL(req.url()), filename = path.basename(url.pathname);
      if (url.origin === appHost && /^\/(?:preview\/)?[a-z0-9.-]+\.(js|html|css)$/.test(url.pathname)) {
        const file=path.join(publicDir,url.pathname.slice(1));
        let body = await fs.readFile(file,'utf8');
        if(filename==='index.html') body = body.replace('firebase.initializeApp(firebaseConfig);',
          'firebase.initializeApp({projectId:' + JSON.stringify(projectId) + '});').replace('const fsdb = firebase.firestore();',
          'const fsdb=firebase.firestore(); fsdb.useEmulator("127.0.0.1",' + port + ',{mockUserToken:{sub:' + JSON.stringify(director) + '}});');
        const contentType=filename.endsWith('.js')?'application/javascript':filename.endsWith('.css')?'text/css':'text/html';
        return route.fulfill({contentType,body});
      }
      if (url.host==='www.gstatic.com' && filename.startsWith('firebase-')) {
        const body = filename === 'firebase-auth-compat.js' ?
          'firebase.auth=()=>({onAuthStateChanged:()=>()=>{},currentUser:{getIdToken:async()=>' + JSON.stringify(token) + '}});' :
          await fs.readFile(path.join(firebaseDir,filename),'utf8');
        return route.fulfill({contentType:'application/javascript',body});
      }
      if (url.host==='cdnjs.cloudflare.com' && /^pdf\.(worker\.)?min\.mjs$/.test(filename)) {
        return route.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},path:path.join(pdfDir,filename)});
      }
      if (url.host==='cdn.jsdelivr.net' && filename.endsWith('.bcmap')) {
        return route.fulfill({headers:{'access-control-allow-origin':'*'},path:path.join(pdfDir,'../cmaps',filename)});
      }
      if (url.origin===workerHost && (!preview || /^\/(?:pdf-imports|health)(?:\/|$)/.test(url.pathname))) {
        const response=await worker.dispatchFetch(req.url(),{method:req.method(),headers:req.headers(),body:req.postDataBuffer()||undefined});
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      }
      if (url.host===firestore) return route.continue();
      return route.abort();
    });
    await tab.goto(appHost+'/index.html');
    await tab.evaluate(() => {
      session={mode:'director'};
      document.getElementById('loadingScreen').style.display='none';
      document.getElementById('appShell').style.display='block';
      goto('textbookShelf');
    });
    await tab.locator('#textbookShelfCards').waitFor();
    await tab.waitForFunction(() => textbookShelf.loaded || textbookShelf.error);
    assert.equal(await tab.evaluate(()=>textbookShelf.error),'');
    return tab;
  }
  const waitUpload = tab => tab.waitForFunction(() => !textbookShelf.busy);
  const uploadTeacher=async (tab,file)=>{
    await tab.getByLabel('정답 자료 형태',{exact:true}).selectOption('teacher');
    await tab.getByLabel('정답 PDF 일괄 등록').setInputFiles(file);
  };
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
      const db=ctx.firestore();
      await Promise.all([
        db.doc('studentSessions/'+student).set({studentId:'synthetic-student',code:'42',pin:'1234'}),
        db.doc('studentCodes/42').set({studentId:'synthetic-student',status:'active'}),
        db.doc('studentPins/42').set({pin:'1234'}),
        db.doc('students/synthetic-student').set({name:'합성 학생'}),
        db.doc('problems/legacy001').set({problemNo:'1',solutionAssetIds:['handwriting001']}),
        db.doc('solutionPhotos/handwriting001').set({problemId:'legacy001'}),
      ]);
    });
    const owner=env.authenticatedContext(director).firestore(), kid=env.authenticatedContext(student).firestore(), anon=env.unauthenticatedContext().firestore();
    worker=startWorker();
    if (preview) {
      const health=await (await request('/health',null)).json();
      check('프리뷰 Worker의 명시적 테스트 Firebase 바인딩, 원본 보관 모드 및 AI·예약 처리 미사용',
        health.firebaseProject===projectId&&health.binding==='TEXTBOOK_BUCKET'&&health.r2Binding===true&&health.status==='ready'&&
        health.textbookArchiveOnly&&!health.ai&&!health.pdfSchedulerReady);
      const legacy=await request('/pdf-imports',token,'POST',JSON.stringify({fileName:'legacy.pdf',fileHash:'a'.repeat(64),pageCount:1}));
      check('원본 보관 프리뷰에서 기존 공작소 업로드와 사진 저장 API 차단',
        legacy.status===400&&(await request('/upload',token,'POST','no files')).status===404);
    }
    await tick();
    browser=await chromium.launch({args:['--no-sandbox','--no-proxy-server'],...(process.env.MNM_CHROMIUM?{executablePath:process.env.MNM_CHROMIUM}:{})});
    page=await openBrowser();
    if(process.env.MNM_BOOKMARK_APPROVED_FIXTURE){
      await require('./bookmark-approved-integration.cjs')({page,owner,kid,anon,assertFails,check});
      return;
    }
    await page.getByRole('button',{name:'교재 등록',exact:true}).click();
    for(const [label,value] of Object.entries({교재명:'합성 교재',학년:'중2',학기:'1학기',출판사:'검증 출판',시리즈:'검증 시리즈',교육과정:'2022 개정',개정판:'2026', '단계별 기본 분량':'A=5\nB=4'})){
      await page.locator('form').getByLabel(label,{exact:true}).fill(value);
    }
    await page.getByRole('button',{name:'교재 정보 저장'}).click();
    await waitUpload(page);
    assert.equal(await page.evaluate(()=>textbookShelf.error),'');
    await page.getByRole('button',{name:/합성 교재/}).waitFor();
    const books = await owner.collection('textbooks').get(), bookId=books.docs[0]?.id;
    check('브라우저 교재 등록을 Firestore에서 읽음', books.size===1 && books.docs[0].data().stages[1].dailyPages===4&&books.docs[0].data().curriculum==='2022 개정');
    if(process.env.MNM_TRACK_LINK_TEST==='1'){
      const sid='synthetic-student',courseId='link-course';
      const track={id:'original-track',book:'기존 표시 교재',courseId,startDate:'2026-12-01',completedUnits:['기존 단원'],done:false};
      const progress={tracks:[track],otherData:{attempts:['prior-attempt']}};
      await Promise.all([owner.doc('practiceProgress/'+sid).set(progress),owner.doc('textbooks/'+bookId).update({courseId}),
        owner.doc('textbooks/different-course').set({title:'다른 학년 교재',courseId:'other-course'})]);
      await page.evaluate(async ({sid,track,progress})=>{
        db.practiceProgress[sid]=progress;
        const host=document.createElement('div');host.id='track-link-test-host';host.innerHTML=renderOneTrack(sid,track,todayISO());
        document.body.append(host);
      },{sid,track,progress});
      await page.getByRole('button',{name:'교재 서재 연결',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'배정 교재에 서재 연결'});
      const picker=dialog.getByLabel('연결할 교재');
      await picker.selectOption(bookId);
      check('반 관리 링크에서 같은 과정의 기존 교재만 제시',await picker.locator('option').count()===2);
      await dialog.getByRole('button',{name:'교재 연결 저장'}).click();
      await dialog.waitFor({state:'hidden'});
      const linked=(await owner.doc('practiceProgress/'+sid).get()).data();
      check('교재 ID 연결 시 교재 배정 ID, 진행·시도 정보, 시작일과 표시명 보존',
        JSON.stringify(linked.otherData)===JSON.stringify(progress.otherData)&&
        Object.entries({...track,textbookId:bookId}).every(([key,value])=>JSON.stringify(linked.tracks[0][key])===JSON.stringify(value)));
      await page.evaluate(({sid,track})=>openTextbookTrackLink(sid,track.id),{sid,track});
      await picker.selectOption('');
      await dialog.getByRole('button',{name:'교재 연결 저장'}).click();
      await dialog.waitFor({state:'hidden'});
      check('연결 해제는 교재 관계만 제거하고 기존 진도와 소속 배정 유지',
        !(await owner.doc('practiceProgress/'+sid).get()).data().tracks[0].textbookId);
      return;
    }
    if(process.env.MNM_GRADING_TEST==='1'){
      const assignmentId='private-set',studentId='synthetic-student';
      const assignments=owner.collection('assignments'),submissions=owner.collection('answerSubmissions');
      const problems=[{problemId:'choice',type:'mc',points:2},{problemId:'power',type:'short'},
        {problemId:'candidate',type:'short'},{problemId:'missing',type:'short'},{type:'constructed'},{problemId:'fraction',type:'short'},{problemId:'compound',type:'short'}];
      const assignment={source:'problem-repository',status:'open',studentIds:[studentId],problems,classId:'grading-class'};
      await owner.doc('classes/grading-class').set({name:'채점 검증반',studentIds:[studentId]});
      await assignments.doc(assignmentId).set(assignment);
      await assignments.doc('other-set').set({...assignment,studentIds:['different-student']});
      await assignments.doc('legacy-set').set({...assignment,source:'manual-test',problems:[{type:'short',answer:'16'}]});
      for(const [id,answer,verified] of [['choice','③',true],['power','x²',true],['candidate','2',false],['fraction','−3/2',true],['compound','ᄀ, ᄃ',true]]){
        await owner.doc('problemKeys/'+id).set({answer,...(verified?{verification:'director-confirmed-v1'}:{})});
      }
      const studentSets=kid.collection('assignments');
      const visible=await studentSets.where('studentIds','array-contains',studentId).where('source','in',['problem-repository','manual-private-v1']).limit(20).get();
      check('학생 목록에는 본인 배정의 공개 필드만 제공',visible.size===1&&!visible.docs[0].data().problems.some(problem=>problem.answer));
      await assertFails(studentSets.doc('legacy-set').get());await assertFails(kid.doc('problemKeys/choice').get());
      check('공개 배정에 포함된 레거시 테스트 정답과 원장 정답키 접근 거부',true);
      const subId=assignmentId+'_'+studentId,studentSub=kid.doc('answerSubmissions/'+subId),ref=submissions.doc(subId);
      const original={assignmentId,studentId,gradingSchema:'private-v1',originalAnswers:['3','x2','2','4','','-3/2','ㄱ,ㄷ'],wrongReasons:{},submittedAt:'2026-11-30T00:00:00Z'};
      await assertFails(studentSub.set({...original,autoResults:[{state:'correct'}]}));
      await assertFails(kid.doc('answerSubmissions/other-set_'+studentId).set({...original,assignmentId:'other-set'}));
      await studentSub.set(original);
      check('학생은 자기 배정에 최초 답안만 제출 가능',true);
      const attempts=await Promise.all([gradeInitialAnswerSubmission(owner,ref),gradeInitialAnswerSubmission(owner,ref)]);
      check('같은 제출 이벤트를 재실행해도 최초 채점 기록 1건',attempts.filter(Boolean).length===1&&(await ref.collection('gradingEvents').get()).size===1);
      const studentResult=(await studentSub.get()).data().autoResults;
      check('검증한 키만 서버 채점하고 결과는 OX·확인중 상태만 전송',studentResult.map(x=>x.state).join()==='correct,wrong,pending,pending,pending,correct,correct'&&
        studentResult.every(r=>Object.keys(r).join()==='state'));
      await assertFails(studentSub.update({autoResults:[{state:'correct'}]}));
      await assertFails(studentSub.update({originalAnswers:['3']}));
      await assertFails(kid.doc('answerSubmissions/'+subId+'/gradingEvents/initial').get());
      await studentSub.update({wrongReasons:{1:'계산실수'}});
      check('학생의 결과·최초 답안 수정은 금지하고 오답 사유 입력은 유지',true);
      await page.evaluate(async ({assignmentId,studentId})=>{
        await Promise.all([assignWrongAnswerRetest(assignmentId,studentId),assignWrongAnswerRetest(assignmentId,studentId)]);
      },{assignmentId,studentId});
      const retests=await assignments.where('parentSubmissionId','==',subId).get();
      assert.equal(retests.size,1);
      const retest=retests.docs[0];
      const retestData=(await studentSets.doc(retest.id).get()).data();
      check('같은 오답을 중복 배정하지 않고 채점 완료된 원본 오답만 2회독으로 연결',
        retestData.attemptKind==='retest'&&retestData.parentAssignmentId===assignmentId&&retestData.problems.length===1&&
        retestData.problems[0].problemId==='power'&&retestData.problems[0].originalNo===2&&!Object.hasOwn(retestData.problems[0],'answer'));
      const retestSubmission='answerSubmissions/'+retest.id+'_'+studentId;
      await kid.doc(retestSubmission).set({...original,assignmentId:retest.id,originalAnswers:['x²']});
      await gradeInitialAnswerSubmission(owner,owner.doc(retestSubmission));
      check('2회독 응답을 원본과 독립 채점하고 다른 학생의 배정과 최초 답안을 보존',
        (await kid.doc(retestSubmission).get()).data().autoResults[0].state==='correct'&&
        (await studentSub.get()).data().originalAnswers[1]==='x2'&&
        (await assignments.doc('other-set').get()).data().studentIds.join()==='different-student');
      const learningCore=require('../preview/type-learning-core');
      globalThis.TypeLearningCore=learningCore;
      require('../preview/type-learning-store');
      await owner.doc('problems/power').set({primaryTypeId:'approved-type',skillIds:['approved-skill','draft-skill']});
      const catalog={mergedIds:{},records:[
        {id:'approved-type',kind:'type',courseId:'test-course',stage:'유형',status:'approved'},
        {id:'approved-skill',kind:'skill',courseId:'test-course',status:'approved'},
      ]};
      const store=globalThis.openTypeLearningStore(owner,{});
      const learned=await store.learning(studentId,catalog);
      check('기존 Firestore 답지와 재시험을 승인 TYPE·SKILL 이력에 중복 없이 조회',
        learned.attempts.length===2&&learned.attempts.some(row=>row.kind==='first'&&row.outcome==='wrong')&&
        learned.attempts.some(row=>row.kind==='retest'&&row.outcome==='correct')&&
        learned.attempts.every(row=>row.typeId==='approved-type'&&row.skillIds.join()==='approved-skill')&&
        learningCore.signalFor(learned.attempts,null).status==='insufficient');
      await page.evaluate(async ({subId,original})=>{
        const sub={...original};
        const results=original.originalAnswers.map(()=>({state:'correct',earnedPoints:1,maxPoints:1}));
        await saveDirectorAnswerGrade(subId,sub,results,true);
        results[0]={state:'wrong',earnedPoints:.5,maxPoints:1};
        await saveDirectorAnswerGrade(subId,sub,results,true);
      },{subId,original});
      const history=(await ref.collection('gradingEvents').get()).docs.map(doc=>doc.data());
      check('원장 수동 채점과 재채점은 최초 채점과 별개 이력으로 저장',history.some(row=>row.kind==='auto-initial')&&
        history.some(row=>row.kind==='manual-review')&&history.some(row=>row.kind==='manual-regrade')&&
        (await studentSub.get()).data().review.finalResults[0].state==='wrong');
      const legacyId='legacy-set_'+studentId;
      await submissions.doc(legacyId).set({assignmentId:'legacy-set',studentId,originalAnswers:['16'],wrongReasons:{}});
      await page.evaluate(async()=>{window.confirm=()=>true;await privatizeLegacyAnswerAssignment('legacy-set');});
      const migrated=(await studentSets.doc('legacy-set').get()).data();
      await assertFails(studentSets.doc('legacy-set').collection('privateKeys').doc('1').get());
      check('레거시 테스트의 세트·제출 ID 유지 및 이전 키 미검증 상태 보존',!migrated.problems[0].answer&&
        (await kid.doc('answerSubmissions/'+legacyId).get()).exists&&!(await assignments.doc('legacy-set').collection('privateKeys').doc('1').get()).data().verification);
      return;
    }
    if(archiveOnly){
      const real=process.env.MNM_ARCHIVE_REAL_PDF;
      const realProblems=process.env.MNM_ARCHIVE_REAL_PROBLEMS_PDF;
      const teacher=await fs.readFile(real||fixture('sample-teacher-annotations.pdf'));
      const teacherName=real ? path.basename(real) : 'private-teacher.pdf';
      const problems=await fs.readFile(realProblems||fixture('sample-cid-ko-noanswer.pdf'));
      const file=(name,buffer)=>({name,mimeType:'application/pdf',buffer});
      const upload=async(label,asset)=>{
        await page.getByLabel(label).setInputFiles(asset);
        await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.startsWith('1/1'));
      };
      await upload('문제 PDF 일괄 등록',realProblems||file('problems.pdf',problems));
      const firstSources=(await owner.collection('problemSources').get()).docs;
      check('학생용 문제 원본만 먼저 보관',firstSources.length===1&&firstSources[0].data().assetKind==='problems');
      await upload('정답 PDF 일괄 등록',file('answers.pdf',Buffer.concat([problems,Buffer.from('\n% archive fixture\n')])));
      await uploadTeacher(page,real||file(teacherName,teacher));
      await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.startsWith('1/1'));
      await upload('정답 PDF 일괄 등록',file('renamed-teacher.pdf',teacher));
      const listing=async()=>(await (await request('/pdf-imports')).json());
      const before=await listing();
      check('세 종류 원본 보관 및 동일 파일명 변경 재등록 중복 방지',before.textbookArchiveOnly&&before.jobs.length===3&&
        before.jobs.every(j=>j.sourceFingerprintVerified&&j.sourceUploaded&&!j.uploadedPages.length));
      const teacherJob=before.jobs.find(job=>job.assetKind==='teacher'), problemJob=before.jobs.find(job=>job.assetKind==='problems');
      if(!archiveRelease){
        const problemSource=(await owner.collection('problemSources').get()).docs.find(doc=>doc.data().assetKind==='problems');
        const outlinePath=`textbooks/${bookId}/catalog/outline`;
        const course='catalog-integration-course', alias='분류 연동 교재';
        await owner.doc(`textbooks/${bookId}`).update({courseId:course});
        await problemSource.ref.collection('pages').doc('1').set({textbookId:bookId,pdfPage:1,unit:'다항식',subunit:'전개',printedPage:'11'});
        await page.evaluate(({course,alias})=>{
          db.courses.push({id:course,name:'[중등] 중3-1',steps:[]});
          db.practiceProgress['synthetic-student']={tracks:[{id:'existing-catalog-track',courseId:course,book:alias}]};
        },{course,alias});
        await page.getByRole('button',{name:'새로고침',exact:true}).click();
        await page.waitForFunction(id=>textbookSelected()?.courseId===id,course);
        await page.getByRole('button',{name:'분류·소분',exact:true}).click();
        const catalog=page.locator('#textbookCatalog');
        await catalog.getByRole('button',{name:'페이지 구조에서 초안 만들기'}).click();
        await page.waitForFunction(()=>document.querySelector('#textbookCatalog input[name=concept]')?.value==='전개');
        await catalog.getByLabel('TYPE ID',{exact:true}).fill('M3-1-T01');
        await catalog.getByLabel('TYPE 이름',{exact:true}).fill('다항식 전개');
        await catalog.getByLabel('SKILL ID (쉼표 구분)',{exact:true}).fill('SK-01, SK-02, SK-01');
        await catalog.getByLabel('소분 검수 완료').check();
        await catalog.getByRole('button',{name:'분류 저장'}).click();
        await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.catalog?.revision===1);
        const outline=(await owner.doc(outlinePath).get()).data();
        await Promise.all([assertFails(kid.doc(outlinePath).get()),assertFails(anon.doc(outlinePath).get())]);
        check('기존 PDF 페이지에서 교재 단원·개념·TYPE·SKILL을 저장하고 학생에게 숨김',outline.sourceId===problemSource.id&&
          outline.reviewed&&outline.rows[0].typeId==='M3-1-T01'&&outline.rows[0].skillIds.join()==='SK-01,SK-02'&&outline.rows[0].printedRange==='11');

        const templateKey=encodeURIComponent(course)+'|'+encodeURIComponent(alias);
        const manual={course,book:alias,rows:[{unit:'기존',name:'원장 소분'}],verified:true};
        const settings=owner.doc('meta/settings');
        await settings.set({bookTrackerV1:{templates:{[templateKey]:manual}}});
        await catalog.getByLabel('배정 화면 교재명').selectOption(alias);
        await catalog.getByRole('button',{name:'책갈피 교재에 연결'}).click();
        await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.error.includes('별도 책갈피'));
        check('기존 원장 책갈피 설정을 덮어쓰지 않음',(await settings.get()).data().bookTrackerV1.templates[templateKey].rows[0].name==='원장 소분');
        await settings.set({bookTrackerV1:{templates:{},cards:{priorBookmark:{student:'기존'}}}});
        await catalog.getByLabel('배정 화면 교재명').selectOption(alias);
        await catalog.getByRole('button',{name:'책갈피 교재에 연결'}).click();
        await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.includes('새 배정'));
        await page.evaluate(async ({course,alias})=>{
          db.settings={...db.settings,...(await fsdb.doc('meta/settings').get()).data()};
          db.students.push({id:'synthetic-student',name:'합성 학생'});
          const newTrack={id:'new-catalog-track',courseId:course,book:alias};
          await window.BTassigned('synthetic-student',[newTrack]);
          const before=(await fsdb.doc('meta/settings').get()).data().bookTrackerV1.cards['track_new-catalog-track'];
          await window.BTassigned('synthetic-student',[newTrack]);
          const after=(await fsdb.doc('meta/settings').get()).data().bookTrackerV1.cards['track_new-catalog-track'];
          if (JSON.stringify(before)!==JSON.stringify(after)) throw new Error('Existing card changed on retry');
        },{course,alias});
        const tracker=(await settings.get()).data().bookTrackerV1;
        check('검수한 소분으로 새 배정의 책갈피를 자동 생성하고 기존 책갈피 보존',tracker.templates[templateKey].catalogTextbookId===bookId&&
          tracker.cards['track_new-catalog-track']?.rows[0].range==='11'&&tracker.cards.priorBookmark.student==='기존'&&
          !tracker.cards['track_existing-catalog-track']);
      }
      if (preview||archiveRelease) {
        const sourcePath=(await owner.collection('problemSources').get()).docs.find(doc=>doc.data().assetKind==='teacher')?.ref.path;
        assert.ok(sourcePath);
        await Promise.all([kid,anon].flatMap(db=>[assertFails(db.doc('textbooks/'+bookId).get()),assertFails(db.doc(sourcePath).get())]));
        check('Firestore 교재와 교사용 원본 메타데이터를 학생과 비로그인 세션에서 읽을 수 없음',true);
        const wrongProjectToken=createMockUserToken({sub:director,iat},'demo-other-project');
        check('다른 Firebase 프로젝트의 토큰으로 같은 원장 UID를 사용해도 원본 저장소에 접근할 수 없음',
          (await request('/pdf-imports',wrongProjectToken)).status===401);
      }
      const crossRole=await request('/pdf-imports',token,'POST',JSON.stringify({fileName:'same.pdf',fileHash:teacherJob.fileHash,pageCount:teacherJob.pageCount,textbookId:bookId,assetKind:'problems'}));
      check('같은 원본의 문제·정답 역할 중복을 서버에서 거부',crossRole.status===409);
      const route='/pdf-imports/'+teacherJob.id, issue='/pdf-imports/'+problemJob.id;
      await tick();
      check(preview ? '프리뷰가 분리 시작과 전처리 API를 차단하고 분석 대기열을 만들지 않음' :
        '보관 모드는 분리 시작과 전처리 API를 차단하고 예약 실행 뒤에도 대기열 비어 있음',
        (await request(issue+'/start',token,'POST','{}')).status===409&&
        (await request(issue+'/pages/1',token,'POST','{}')).status===409&&
        (await listing()).jobs.every(j=>['stored','archived'].includes(j.status)&&!j.donePages.length));
      await page.context().close();
      await worker.dispose();
      worker=startWorker();
      page=await openBrowser();
      await page.getByText('PDF 원본 보관 모드',{exact:true}).waitFor();
      check('재접속 시 서재에서 분리·정답 추출·제거 버튼을 숨김',
        await page.getByRole('button',{name:/문항 분리 시작|정답·해설 후보 확인|정답 제거 검수/}).count()===0);
      if(!archiveRelease){
        await page.evaluate(()=>goto('problemWorkshop'));
        const workshopReview=page.locator('[data-local-teacher-review]');
        check('공작소의 교사용 제거 검수도 원본 모드에서는 숨김',await workshopReview.count()===1&&await workshopReview.isHidden());
        await page.evaluate(()=>goto('textbookShelf'));
      }
      const original=page.locator('#textbookShelfFiles li').filter({hasText:teacherName});
      await original.getByRole('button',{name:'원본 열람'}).click();
      await page.locator('#textbookOriginal canvas').waitFor();
      check('브라우저 안에서 원장 전용 정답 원본을 열람',await page.locator('#textbookOriginal canvas').isVisible());
      await page.locator('#textbookOriginal').getByRole('button',{name:'닫기'}).click();
      const [download]=await Promise.all([page.waitForEvent('download'),original.getByRole('button',{name:'비공개 원본 받기'}).click()]);
      const downloaded=await fs.readFile(await download.path());
      check('재다운로드한 PDF의 전체 바이트와 SHA-256 일치',downloaded.equals(teacher)&&
        createHash('sha256').update(downloaded).digest('hex')===teacherJob.fileHash);
      const savedProblem=Buffer.from(await (await request(issue+'/source')).arrayBuffer());
      check('문제 PDF의 전체 바이트와 SHA-256 일치',savedProblem.equals(problems)&&
        createHash('sha256').update(savedProblem).digest('hex')===problemJob.fileHash);
      const legacyFile=Buffer.concat([problems,Buffer.from('\n% legacy reference only\n')]);
      const legacyHash=createHash('sha256').update(legacyFile).digest('hex');
      await owner.doc('problemSources/legacy-role-check').set({textbookId:bookId,assetKind:'problems',fileHash:legacyHash,
        fileName:'이전 분리 자료.pdf',backgroundImportState:'complete',sourceUploaded:false,pageCount:1});
      await page.getByLabel('정답 PDF 일괄 등록').setInputFiles(file('wrong-role.pdf',legacyFile));
      await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.error.includes('다른 역할'));
      check('서버 작업 등록 이전의 기존 Firestore 출처와도 역할 중복을 방지',
        !(await listing()).jobs.some(job=>job.fileHash===legacyHash)&&
        (await owner.doc('problemSources/legacy-role-check').get()).data().assetKind==='problems');
      check('원장 이외의 원본 접근 거부',(await request(route+'/source',null)).status===401&&(await request(route+'/source',stuToken)).status===403);
      if(archiveRelease){
        const bucket=await worker.getR2Bucket('PHOTOS');
        const record=await (await bucket.get('_pdf-import/jobs/'+director+'/'+teacherJob.id+'.json')).json();
        const media='/photo?key='+encodeURIComponent(record.mediaPrefix+'/source.pdf');
        check('운영 후보에서는 비공개 원본의 공개 사진 경로 읽기와 삭제를 함께 차단',
          (await request(media,null)).status===400&&(await request(media,token,'DELETE')).status===400);
      }
      check('기존 문항 ID·자필 연결·학생 기록 유지',(await owner.doc('problems/legacy001').get()).data().solutionAssetIds[0]==='handwriting001'&&
        (await owner.doc('solutionPhotos/handwriting001').get()).data().problemId==='legacy001'&&
        (await owner.doc('students/synthetic-student').get()).exists&&(await owner.collection('problemDrafts').get()).empty);
      const forged=await post('/pdf-imports',{fileName:'changed.pdf',fileHash:'a'.repeat(64),pageCount:1,textbookId:bookId,assetKind:'teacher'});
      const forgedPath='/pdf-imports/'+forged.job.id;
      await post(forgedPath+'/source-init',{size:problems.length});
      const chunk=await request(forgedPath+'/source-part/1',token,'POST',problems);
      check('크기가 같은 변경 전송을 SHA 검증에서 거부',chunk.ok&&
        (await request(forgedPath+'/source-complete',token,'POST','{}')).status===422&&
        (await request(forgedPath+'/source',token)).status===404);
      const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
      const large=Buffer.alloc(8*1024*1024+37,32);problems.copy(large);
      const parts=[large.subarray(0,-37),large.subarray(-37)];
      const manifest=sha(`mnm-pdf-parts-v1:${large.length}:${parts.map(sha).join(':')}`);
      const multipart=await post('/pdf-imports',{fileName:'multipart.pdf',fileHash:manifest,pageCount:1,textbookId:bookId,assetKind:'answers',verifyOriginal:true});
      const multiPath='/pdf-imports/'+multipart.job.id;
      await post(multiPath+'/source-init',{size:large.length});
      assert.ok((await request(multiPath+'/source-part/1',token,'POST',parts[0])).ok);
      const recorded=await post(multiPath+'/source-init',{size:large.length});
      assert.ok((await request(multiPath+'/source-part/2',token,'POST',parts[1])).ok);
      const complete=await post(multiPath+'/source-complete',{});
      check('8 MiB 초과 조각 전송 이어받기와 순서별 SHA 검증',recorded.job.sourceParts.join()==='1'&&complete.job.sourceFingerprintVerified&&
        Buffer.from(await (await request(multiPath+'/source')).arrayBuffer()).equals(large));
      await page.getByRole('button',{name:'교재 일괄 등록'}).click();
      const batch=page.locator('#textbookBatch');
      await batch.getByRole('button',{name:'교재 항목 추가'}).click();
      await batch.getByRole('group',{name:'교재 1'}).getByLabel('교재명').fill('일괄 합성 A');
      await batch.getByRole('group',{name:'교재 2'}).getByLabel('교재명').fill('일괄 합성 B');
      await batch.getByRole('group',{name:'교재 1'}).getByLabel('문제 PDF',{exact:true}).setInputFiles(file('batch-problems.pdf',problems));
      await batch.getByRole('group',{name:'교재 2'}).getByLabel('정답 PDF',{exact:true}).setInputFiles(file('batch-answers.pdf',problems));
      let dropped=false;
      await page.route(workerHost+'/pdf-imports',async route=>{
        if(!dropped&&route.request().method()==='POST'&&route.request().postDataJSON().fileName==='batch-answers.pdf'){
          dropped=true;
          return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"error":"synthetic upload interruption"}'});
        }
        return route.fallback();
      });
      await batch.getByRole('button',{name:'교재와 원본 등록'}).click();
      await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.startsWith('교재 1/2'));
      const firstJob=(await listing()).jobs.find(job=>job.fileName==='batch-problems.pdf');
      await page.getByRole('button',{name:'일괄 등록 실패 항목만 다시 시도'}).click();
      await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.startsWith('교재 1/1')&&!textbookShelf.batchFailures.length);
      const added=(await owner.collection('textbooks').get()).docs.filter(doc=>doc.data().title.startsWith('일괄 합성'));
      check('여러 교재와 역할별 PDF를 한 번에 등록',added.length===2&&(await listing()).jobs.some(job=>job.textbookId===added.find(doc=>doc.data().title.endsWith('A')).id&&job.assetKind==='problems')&&
        (await listing()).jobs.some(job=>job.textbookId===added.find(doc=>doc.data().title.endsWith('B')).id&&job.assetKind==='answers'));
      check('일괄 등록 중 실패한 파일만 재시도해 성공 파일의 ID 유지',dropped&&firstJob&&(await listing()).jobs.some(job=>job.id===firstJob.id));
      const interruptedName='metadata-recovery.pdf';
      const recoverable=Buffer.concat([problems,Buffer.from('\n% metadata retry fixture\n')]);
      await page.evaluate(()=>{
        window.originalPdfOpener=openBackgroundPdf;
        openBackgroundPdf=async()=>{throw new Error('Synthetic PDF parser outage');};
      });
      await upload('정답 PDF 일괄 등록',file(interruptedName,recoverable));
      const pending=(await listing()).jobs.find(job=>job.fileName===interruptedName);
      const pendingPath='/pdf-imports/'+pending.id;
      const pendingSource=owner.doc('problemSources/pdfjob_'+pending.id);
      check('PDF 해석 실패 뒤에도 원본이 검증된 채 보관되고 페이지 확인만 대기',
        pending.pageCount===null&&pending.sourceFingerprintVerified&&pending.status==='archived'&&
        (await pendingSource.get()).data().pageCount===null&&
        Buffer.from(await (await request(pendingPath+'/source')).arrayBuffer()).equals(recoverable));
      await page.evaluate(()=>{openBackgroundPdf=window.originalPdfOpener;delete window.originalPdfOpener;});
      const pendingRow=page.locator('#textbookShelfFiles li').filter({hasText:interruptedName});
      await pendingRow.getByRole('button',{name:'페이지 정보 다시 확인'}).click();
      await page.waitForFunction(name=>textbookShelf.sources.some(row=>row.fileName===name&&row.pageCount>0),interruptedName);
      const resolved=(await listing()).jobs.find(job=>job.fileName===interruptedName);
      check('보관 원본에서 페이지 정보만 복구하고 기존 파일과 작업 ID 유지',
        resolved.id===pending.id&&resolved.fileHash===pending.fileHash&&resolved.pageCount>0&&
        (await pendingSource.get()).data().pageCount===resolved.pageCount);
      const temporarilyUnlinked='catalog-recovery.pdf';
      const retained=Buffer.concat([problems,Buffer.from('\n% catalog retry fixture\n')]);
      await page.evaluate(()=>{
        window.originalFirestoreTransaction=fsdb.runTransaction;
        fsdb.runTransaction=async()=>{throw new Error('Synthetic Firestore write outage');};
      });
      await page.getByLabel('정답 PDF 일괄 등록').setInputFiles(file(temporarilyUnlinked,retained));
      await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.startsWith('0/1'));
      const unlinked=(await listing()).jobs.find(job=>job.fileName===temporarilyUnlinked);
      const unlinkedSource=owner.doc('problemSources/pdfjob_'+unlinked.id);
      check('Firestore 연결 실패 뒤에도 R2 보관과 원본 바이트 유지',unlinked.sourceFingerprintVerified&&
        !(await unlinkedSource.get()).exists&&
        Buffer.from(await (await request('/pdf-imports/'+unlinked.id+'/source')).arrayBuffer()).equals(retained));
      await page.evaluate(()=>{fsdb.runTransaction=window.originalFirestoreTransaction;delete window.originalFirestoreTransaction;});
      await page.getByRole('button',{name:'진행 확인',exact:true}).click();
      await page.waitForFunction(name=>textbookShelf.sources.some(row=>row.fileName===name&&row.sourceUploaded),temporarilyUnlinked);
      check('원본 재전송 없이 작업 목록에서 교재 서재 연결 복구',
        (await unlinkedSource.get()).data().backgroundJobId===unlinked.id&&
        (await listing()).jobs.filter(job=>job.fileName===temporarilyUnlinked).length===1);
      check('원본만 보관할 때 AI 호출 0건',aiCalls===0);
      return;
    }
    await page.getByLabel('문제 PDF 일괄 등록').setInputFiles([fixture('sample-cid-ko-noanswer.pdf'),fixture('sample-scan.pdf')]);
    await page.waitForFunction(() => textbookShelf.notice?.startsWith('2/2'),{},{timeout:30000});
    const savedOnly = (await (await request('/pdf-imports')).json()).jobs;
    await tick();
    const notQueued = (await (await request('/pdf-imports')).json()).jobs;
    check('일괄 등록 시 원본만 보관하고 분리는 시작하지 않음',savedOnly.length===2&&notQueued.every(job=>job.status==='stored'&&job.sourceUploaded&&job.uploadedPages.length===0));
    await page.waitForFunction(() => document.querySelector('[data-textbook-cover]')?.naturalWidth>0);
    check('문제 PDF 첫 쪽에서 비공개 표지 자동 생성',(await owner.doc('textbooks/'+bookId).get()).data().coverSource==='pdf-first-page');
    const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XvHsAAAAASUVORK5CYII=','base64');
    await page.getByLabel('표지 이미지').setInputFiles({name:'cover.png',mimeType:'image/png',buffer:cover});
    await page.waitForFunction(() => textbookSelected()?.coverSource==='manual'&&!textbookShelf.busy);
    const coverPath='/pdf-imports/covers/'+bookId;
    const automaticResponse=await post(coverPath+'?automatic=1',cover);
    check('이미 설정한 표지는 자동 확보가 덮어쓰지 않음',!automaticResponse.automatic&&Buffer.from(await (await request(coverPath)).arrayBuffer()).equals(cover));
    for(const file of ['sample-cid-ko-noanswer.pdf','sample-scan.pdf']){
      const button=page.locator('#pdfBackgroundJobs > div > div').filter({has:page.getByText(file,{exact:true})}).getByRole('button',{name:'문항 분리 시작'});
      await button.click();
      await page.waitForFunction(() => !pdfBackgroundState.uploading);
    }
    const before = (await (await request('/pdf-imports')).json()).jobs;
    check('원장이 시작한 작업만 기존 서버 대기열에 들어감',before.length===2 && before.every(job=>job.status==='queued'));
    await page.context().close();
    await worker.dispose();
    worker=startWorker();
    await tick();
    const recovered = (await (await request('/pdf-imports')).json()).jobs;
    check('브라우저 종료 및 R2 재시작 뒤 서버 작업 완료',recovered.every(job=>job.status==='ready'));
    const scanJob=recovered.find(job=>job.fileName==='sample-scan.pdf'), txtJob=recovered.find(job=>job.fileName==='sample-cid-ko-noanswer.pdf');
    check('이미지 전용 쪽이 분리 후보 없이 수동 검수에 남음',scanJob.problemCount===0&&scanJob.unsegmentedPages.length===1);
    check('실제 PDF.js로 합성 텍스트 PDF 3문항 분리',txtJob.problemCount===3,JSON.stringify(txtJob));
    page=await openBrowser();
    await page.waitForFunction(() => textbookShelf.sources.length===2 && textbookShelf.sources.every(source=>source.backgroundImportState==='complete'),{},{timeout:30000});
    const sourceId='pdfjob_'+txtJob.id;
    const expected = await fs.readFile(fixture('sample-cid-ko-noanswer.pdf'));
    const mediaResponse=await request('/pdf-imports/'+txtJob.id+'/source');
    check('새 세션에서 비공개 PDF 원본 바이트가 같음',mediaResponse.status===200&&Buffer.from(await mediaResponse.arrayBuffer()).equals(expected));

    await page.getByLabel('문제 PDF 일괄 등록').setInputFiles({name:'renamed.pdf',mimeType:'application/pdf',buffer:expected});
    await page.waitForFunction(() => textbookShelf.notice?.startsWith('1/1'));
    check('같은 PDF의 다른 파일명 재등록은 기존 ID 사용',(await (await request('/pdf-imports')).json()).jobs.length===2);
    await page.locator('#textbookShelfFiles li').filter({hasText:'sample-cid-ko-noanswer.pdf'}).getByRole('button',{name:'페이지 구조'}).click();
    await page.getByLabel('인쇄 교재 쪽').fill('17');
    await page.getByLabel('단원',{exact:true}).fill('합성 단원');
    await page.getByLabel('소단원',{exact:true}).fill('합성 소단원');
    await page.getByLabel('학습 단계').selectOption('B');
    await page.getByLabel('숙제 범위에서 PASS').check();
    await page.getByRole('button',{name:'페이지 구조 저장'}).click();
    await waitUpload(page);
    const saved = (await owner.doc('problemSources/'+sourceId+'/pages/1').get()).data();
    check('PDF 쪽과 인쇄 쪽, 단원, 단계, PASS가 함께 저장',saved.pdfPage===1&&saved.printedPage==='17'&&saved.stage==='B'&&saved.pass===true&&saved.subunit==='합성 소단원');
    await owner.doc('problemSources/'+sourceId+'/pages/1').update({pass:false});

    const auditDrafts=await owner.collection('problemDrafts').where('sourceId','==',sourceId).get();
    const auditDraft=auditDrafts.docs[0],pristine=auditDraft.data();
    const short={...pristine.originalRegion,right:pristine.originalRegion.left+(pristine.originalRegion.right-pristine.originalRegion.left)*.015};
    await auditDraft.ref.update({originalRegion:short,updatedAt:new Date().toISOString()});
    const auditRow=page.locator('#textbookShelfFiles li').filter({hasText:'sample-cid-ko-noanswer.pdf'});
    await auditRow.getByRole('button',{name:'자동 검수',exact:true}).click();
    await page.waitForFunction(() => !textbookShelf.busy && textbookShelf.autoAudit?.id);
    const firstRun=await page.evaluate(()=>textbookShelf.autoAudit);
    check('등록 PDF 전체 검수에서 의도적으로 자른 문항에 수정안 제안',firstRun.counts.checked===3&&firstRun.repairs.some(row=>row.id===auditDraft.id&&row.remaining.length===0),JSON.stringify(firstRun.findings));
    const journal=owner.doc('problemSources/'+sourceId+'/auditRuns/'+firstRun.id);
    check('검수 결과는 원장 전용 경로에 기록',(await journal.get()).exists);
    await assertFails(kid.doc(journal.path).get());
    const modified=firstRun.repairs.find(row=>row.id===auditDraft.id);
    const mark=firstRun.targets.find(target=>target.key!==modified.key||target.page!==modified.labelPage);
    await page.getByLabel('교차 검수 JSON 가져오기').setInputFiles({name:'cross-check.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({schema:'mnm-pdf-audit-second-opinion-v1',runId:firstRun.id,version:firstRun.version,
        method:'ocr',model:'synthetic reviewer',apiUsd:0,tokens:0,findings:[{...mark,issues:['formula']}]}))});
    await page.getByText(/synthetic reviewer/).waitFor();
    check('독립 검수 JSON과 탐지 내용을 저장',(await journal.collection('opinions').get()).size===1);
    await page.getByRole('button',{name:'수정안 일괄 반영 및 재검수'}).click();
    await page.waitForFunction(id => !textbookShelf.busy && textbookShelf.autoAudit?.parentRunId===id,firstRun.id);
    const fixed=(await auditDraft.ref.get()).data(),change=(await journal.collection('changes').doc(auditDraft.id).get()).data();
    check('수정 초안과 재검수 기록을 이어서 저장하며 기존 정답은 재확인 대기',change?.priorCropKey===pristine.cropKey&&change.newCropKey===fixed.cropKey&&
      fixed.originalRegion.right===pristine.originalRegion.right&&fixed.answerNeedsRecheck===true&&
      (await request('/photo?key='+encodeURIComponent(pristine.cropKey),null)).status===200);
    const latest=await page.evaluate(()=>textbookShelf.autoAudit);
    check('재검수에서 수정한 문항의 잘림 경고가 사라짐',!latest.findings.some(row=>row.id===auditDraft.id&&row.issues.includes('clipped')));
    const normal=await page.evaluate(()=>pdfAuditClearCandidates(textbookShelf.autoAudit));
    assert.ok(normal.length,'일괄 확인 가능한 깨끗한 문항이 있어야 합니다.');
    const sample=normal.find(row=>row.id!==auditDraft.id)||normal[0];
    const sampleRef=owner.doc('problemDrafts/'+sample.id);
    const beforeReview=(await sampleRef.get()).data();
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:/이미지·출처 \d+건 일괄 확인/}).click();
    await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.includes('건 확인'));
    const afterReview=(await sampleRef.get()).data();
    check('정상 이미지·출처를 일괄 확인해도 답·정답 검증·확정 유형은 보존',
      afterReview.imageSourceVerified===true&&afterReview.imageSourceAuditId===latest.id&&
      ['answer','answerMethod','answerNeedsRecheck','taxonomyReviewStatus'].every(key=>beforeReview[key]===afterReview[key])&&
      (await owner.doc('problemSources/'+sourceId+'/auditRuns/'+latest.id+'/approvals/'+sample.id).get()).exists);
    await page.getByRole('button',{name:'수정 전 검수 결과 보기'}).click();
    await page.waitForFunction(id=>textbookShelf.autoAudit?.id===id,firstRun.id);
    check('수정 전 교차 검수 결과를 다시 열 수 있음',await page.getByText(/synthetic reviewer/).isVisible());
    await page.getByLabel('정답 PDF 일괄 등록').setInputFiles({name:'answers.pdf',mimeType:'application/pdf',buffer:pdfAnswerTable()});
    await page.waitForFunction(() => textbookShelf.sources.some(row=>row.backgroundImportState==='archived'));
    await waitUpload(page);
    const archived = (await (await request('/pdf-imports')).json()).jobs.find(job=>job.status==='archived');
    check('정답 PDF는 R2에 보관되며 분리와 AI를 실행하지 않음',archived.uploadedPages.length===0 && aiCalls===0);
    await page.locator('select[name=questionSource]').selectOption(sourceId);
    await page.locator('select[name=answerSource]').selectOption('pdfjob_'+archived.id);
    await page.getByRole('button',{name:'정답·해설 후보 확인'}).click();
    await page.getByText('3문항 중 3건 매칭').waitFor();
    const tableMeasure=await page.evaluate(()=>textbookShelf.answerPreview);
    const standaloneExpected={'01':'7','02':'1/2','03':'(1,2)'};
    check('일반 정답·해설 PDF 3개 정답과 표기된 해설 추출',tableMeasure.matches.every(row=>row.suggestion.value.replace(/\s/g,'')===standaloneExpected[row.key])&&
      tableMeasure.matches.find(row=>row.key==='02').suggestion.explanation==='Divide both terms.',JSON.stringify(tableMeasure.matches));
    console.log('MEASURE',JSON.stringify({format:'standalone',expectedAnswers:3,answers:3,expectedExplanations:1,explanations:1,parseAndMatchMs:tableMeasure.elapsedMs,readMs:tableMeasure.readMs}));
    const currentEvidence=tableMeasure.matches.find(row=>row.key==='02').evidence.find(row=>row.sourceId===sourceId);
    const evidencePage=owner.doc(`problemSources/${sourceId}/pages/${currentEvidence.page}`);
    const originalEvidence=(await evidencePage.get()).data();
    await evidencePage.set({pass:true},{merge:true});
    await page.getByRole('button',{name:'검수 후보로 저장'}).click();
    await page.waitForFunction(()=>!textbookShelf.busy&&textbookShelf.notice.includes('자료가 바뀐'));
    check('검수 화면을 연 뒤 PASS 또는 페이지 대응이 바뀌면 이전 후보 저장을 보류',
      !(await owner.doc('problemDrafts/'+tableMeasure.matches.find(row=>row.key==='02').id).get()).data().answerSuggestion);
    await page.locator('select[name=questionSource]').selectOption(sourceId);
    await page.locator('select[name=answerSource]').selectOption('pdfjob_'+archived.id);
    await page.getByRole('button',{name:'정답·해설 후보 확인'}).click();
    await page.waitForFunction(()=>Array.isArray(textbookShelf.answerPreview?.matches));
    check('PASS로 표시한 학생용 페이지는 다시 대조해도 후보에서 제외',
      !await page.evaluate(()=>textbookShelf.answerPreview.matches.some(row=>row.key==='02')));
    if(originalEvidence)await evidencePage.set(originalEvidence);else await evidencePage.delete();
    await page.locator('select[name=questionSource]').selectOption(sourceId);
    await page.locator('select[name=answerSource]').selectOption('pdfjob_'+archived.id);
    await page.getByRole('button',{name:'정답·해설 후보 확인'}).click();
    await page.waitForFunction(()=>textbookShelf.answerPreview?.matches.length===3&&!textbookShelf.busy);
    await page.getByRole('button',{name:'검수 후보로 저장'}).click();
    await waitUpload(page);
    const drafts=(await owner.collection('problemDrafts').where('sourceId','==',sourceId).get()).docs;
    const candidate=drafts.find(doc=>doc.data().answerSuggestion?.value==='1/2');
    check('정답 후보와 입력 형식을 확인용으로만 저장',candidate?.data().answerSuggestion.format==='분수'&&!candidate.data().answer&&!(await owner.doc('problemKeys/'+candidate.id).get()).exists);
    await page.locator('#textbookShelfFiles li').filter({hasText:'sample-cid-ko-noanswer.pdf'}).getByRole('button',{name:'공작소에서 검수'}).click();
    const card=page.locator('[data-problem-draft]').filter({hasText:'1/2'});
    await card.getByRole('button',{name:'입력란에 복사'}).click();
    check('공작소에서 후보 복사는 DB 정답을 확정하지 않음',await card.getByLabel('검토 정답').inputValue()==='1/2'&&!(await candidate.ref.get()).data().answer);
    await card.getByRole('button',{name:'정답 확인 저장'}).click();
    await page.waitForFunction(id=>problemStore.ingest.drafts.find(d=>d.id===id)?.answerMethod==='director-review',candidate.id);
    check('원장 확정에 정답 PDF 출처 저장',(await candidate.ref.get()).data().answerSourceId==='pdfjob_'+archived.id);
    check('기존 문항과 자필 풀이 ID 보존',(await owner.doc('problems/legacy001').get()).data().solutionAssetIds[0]==='handwriting001'&&(await owner.doc('solutionPhotos/handwriting001').get()).data().problemId==='legacy001');

    await assertFails(kid.doc('textbooks/'+bookId).get());
    await assertFails(kid.doc('problemSources/'+sourceId+'/pages/1').set({pass:false}));
    await assertFails(kid.doc('problemSources/pdfjob_'+archived.id).get());
    await assertFails(kid.doc(candidate.ref.path).get());
    await assertFails(anon.doc('textbooks/'+bookId).get());
    check('실제 Firestore 규칙이 학생·비로그인 교재/후보 접근을 거부',true);
    const originalPath='/pdf-imports/'+archived.id+'/source';
    check('Worker 비로그인 원본 거부',(await request(originalPath,null)).status===401);
    check('Worker 학생 원본·표지 거부',(await request(originalPath,stuToken)).status===403&&(await request('/pdf-imports/covers/'+bookId,stuToken)).status===403);
    check('공개 사진 경로에서 표지·원본 접근 차단',
      (await request('/photo?key='+encodeURIComponent('_pdf-import/covers/'+director+'/'+bookId),null)).status===400);
    const uploadBytes=Buffer.alloc(9*1024*1024);
    uploadBytes.write('%PDF-1.7');uploadBytes[uploadBytes.length-1]=31;
    const uploadJob=(await post('/pdf-imports',{textbookId:bookId,assetKind:'answers',fileHash:'b'.repeat(64),fileName:'chunks.pdf',pageCount:1})).job;
    const upload='/pdf-imports/'+uploadJob.id;
    await post(upload+'/source-init',{size:uploadBytes.length});
    await post(upload+'/source-part/1',uploadBytes.subarray(0,8*1024*1024));
    await worker.dispose();
    worker=startWorker();
    const checkpoint=(await post(upload+'/source-init',{size:uploadBytes.length})).job;
    check('R2 재시작 뒤 완료 조각을 다시 보내지 않고 복구',checkpoint.sourceParts.length===1&&checkpoint.sourceParts[0]===1);
    await post(upload+'/source-part/2',uploadBytes.subarray(8*1024*1024));
    await post(upload+'/source-complete',{});
    await post(upload+'/start',{});
    check('이어받은 R2 원본의 전체 바이트 검증',Buffer.from(await (await request(upload+'/source')).arrayBuffer()).equals(uploadBytes));

    const bucket=await worker.getR2Bucket('PHOTOS');
    const pdfJobKey=id=>'_pdf-import/jobs/'+director+'/'+id+'.json';
    const jobInfo=await (await bucket.get(pdfJobKey(txtJob.id))).json();
    const pageImage=await (await bucket.get(jobInfo.mediaPrefix+'/pages/1.png')).arrayBuffer();
    const pageMeta=await (await bucket.get(jobInfo.mediaPrefix+'/pages/1.json')).json();
    const retryJob=(await post('/pdf-imports',{fileHash:'c'.repeat(64),fileName:'기존 합성 교재 오류.pdf',pageCount:2})).job;
    const retry='/pdf-imports/'+retryJob.id;
    await post(retry+'/source',expected);
    for(const n of [1,2]){
      const form=new FormData();
      form.append('file',new Blob([pageImage],{type:'image/png'}),'page.png');
      form.append('meta',JSON.stringify({...pageMeta,width:pageMeta.width+(n===2?1:0)}));
      const response=await request(retry+'/pages/'+n,token,'POST',form);
      assert.equal(response.status,200,await response.text());
    }
    await tick();
    await post(retry+'/start',{});
    await tick();
    const failed=(await (await request(retry)).json()).job;
    check('한 쪽 실패 시 성공한 쪽의 체크포인트 보존',failed.status==='error'&&failed.donePages.join()==='1'&&failed.failedPages.join()==='2');
    const retryInfo=await (await bucket.get(pdfJobKey(retryJob.id))).json();
    const firstPageKey=retryInfo.mediaPrefix+'/results/1.json',firstTag=(await bucket.head(firstPageKey)).etag;
    await page.evaluate(() => goto('textbookShelf'));
    await page.getByLabel('기존 PDF 작업 파일명').fill('기존 합성');
    await page.getByRole('button',{name:'기존 PDF 작업 찾기'}).click();
    await page.getByRole('button',{name:'서버 원본 확인'}).click();
    await page.getByText(/원본 보관 확인.*바이트/).waitFor();
    const head=(await (await request(retry+'/original-status')).json());
    check('원본 조회는 R2 실물과 바이트 수로 확인',head.stored&&head.bytes===expected.length&&(await request(retry+'/original-status',stuToken)).status===403);
    await page.getByRole('button',{name:'이 교재에 연결'}).click();
    const linkedId='pdfjob_'+retryJob.id;
    await page.waitForFunction(id=>textbookShelf.sources.some(source=>source.id===id&&source.backgroundImportState==='partial'),linkedId);
    const finishedDraft=owner.doc('problemDrafts/'+linkedId+'_1_1');
    check('실패한 기존 작업 연결 시 먼저 성공한 문항 반영',(await finishedDraft.get()).exists&&(await owner.doc('problemSources/'+linkedId).get()).data().textbookId===bookId);
    await finishedDraft.update({testDirectorEdit:true});
    await page.getByRole('button',{name:'실패한 쪽만 AI 없이 다시 분리'}).click();
    await page.waitForFunction(() => !pdfBackgroundState.uploading);
    await tick();
    const retried=(await (await request(retry)).json()).job;
    check('브라우저에서 개선된 알고리즘으로 실패한 쪽만 재시도',retried.status==='ready'&&retried.donePages.join()==='1,2'&&(await bucket.head(firstPageKey)).etag===firstTag);
    await page.getByRole('button',{name:'진행 확인',exact:true}).click();
    await page.waitForFunction(id=>textbookShelf.sources.some(source=>source.id===id&&source.backgroundImportState==='complete'),linkedId);
    check('완료 반영 뒤에도 성공 문항 ID와 원장 수정 보존',(await finishedDraft.get()).data().testDirectorEdit===true);
    const existingSource=owner.doc('problemSources/'+sourceId);
    const {FieldValue}=require('firebase/compat/app').firestore;
    await existingSource.update({textbookId:FieldValue.delete(),assetKind:FieldValue.delete()});
    await owner.doc('problems/legacy001').update({sourceId});
    const jobCount=(await (await request('/pdf-imports')).json()).jobs.length;
    await page.evaluate(() => goto('textbookShelf'));
    await page.getByLabel('문제 PDF 일괄 등록').setInputFiles({name:'기존 PDF 연결.pdf',mimeType:'application/pdf',buffer:expected});
    await page.waitForFunction(() => textbookShelf.notice?.startsWith('1/1') && !textbookShelf.busy);
    check('유일한 기존 PDF를 같은 출처·문항·자필 풀이 ID에 연결',
      (await existingSource.get()).data().textbookId===bookId&&
      (await owner.doc('problems/legacy001').get()).data().sourceId===sourceId&&
      (await owner.doc('solutionPhotos/handwriting001').get()).data().problemId==='legacy001'&&
      (await (await request('/pdf-imports')).json()).jobs.length===jobCount);
    const priorDraftCount=(await owner.collection('problemDrafts').get()).size;
    const teacherName='sample-fullchapter-teacher-ko.pdf',studentName='sample-fullchapter-student-ko.pdf';
    await uploadTeacher(page,fixture(teacherName));
    await page.waitForFunction(() => !textbookShelf.busy && textbookShelf.sources.some(row=>row.assetKind==='teacher'));
    const teacherJob=(await (await request('/pdf-imports')).json()).jobs.find(job=>job.assetKind==='teacher');
    check('교사용 PDF 단독 등록은 원본만 원장 전용으로 보관',teacherJob.status==='archived'&&teacherJob.donePages.length===0&&teacherJob.problemCount===0&&(await owner.collection('problemDrafts').get()).size===priorDraftCount);
    const teacherId='pdfjob_'+teacherJob.id,teacherPath='/pdf-imports/'+teacherJob.id;
    const scanCandidates=await page.evaluate(async id=>{
      const start=performance.now(),pdf=await openStoredBackgroundPdf(id);
      try{return {size:(await extractTextbookAnswerMaterial(pdf,true)).size,ms:Math.round(performance.now()-start)};}
      finally{await pdf.destroy();}
    },scanJob.id);
    check('이미지 전용 교사용 자료는 문항이나 답을 추정하지 않음',scanCandidates.size===0);
    console.log('MEASURE',JSON.stringify({format:'image-only',autoCandidates:0,readAndParseMs:scanCandidates.ms}));
    await page.locator('select[name=answerSource]').selectOption(teacherId);
    await page.getByRole('button',{name:'정답·해설 후보 확인'}).click();
    await page.waitForFunction(() => textbookShelf.answerPreview?.teacher);
    const teacherOnly=await page.evaluate(()=>textbookShelf.answerPreview);
    const expectedTeacher={'01':'x=3','02':'12','03':'최댓값 7, 최솟값 1','04':'5','05':'제3사분면','06':'제1, 2사분면','07':'4','08':'8','유형01-대표':'④','유형02-대표':'④','유형03-대표':'④','유형04-대표':'④'};
    const teacherAnswered=teacherOnly.matches.filter(row=>row.suggestion.value===expectedTeacher[row.key]).length;
    const teacherExplained=teacherOnly.matches.filter(row=>row.suggestion.explanation.includes(row.key.startsWith('유형')?'가상 풀이':'가상 풀이 과정')).length;
    console.log('MEASURE',JSON.stringify({format:'teacher-inline',expectedAnswers:12,answers:teacherAnswered,expectedExplanations:12,explanations:teacherExplained,parseMs:teacherOnly.elapsedMs,readMs:teacherOnly.readMs}));
    check('교사용 원본의 정답과 해설을 분리해 출처 쪽을 기록',teacherOnly.matches.length===12&&teacherAnswered===12&&teacherExplained===12&&teacherOnly.matches.every(row=>[3,4].includes(row.suggestion.explanationPage)),JSON.stringify(teacherOnly.matches));
    await page.getByRole('button',{name:'검수 후보로 저장'}).click();
    await waitUpload(page);
    const privateCandidate=owner.doc('problemSources/'+teacherId+'/materialCandidates/item_01');
    check('교사용 단독 후보는 기존 출처 아래 미검증으로 유지',(await privateCandidate.get()).data().state==='unverified'&&(await owner.collection('problemDrafts').get()).size===priorDraftCount);
    await assertFails(kid.doc(privateCandidate.path).get());
    await assertFails(anon.doc(privateCandidate.path).get());
    check('교사용 원본과 후보는 학생·비로그인 접근 거부',(await request(teacherPath+'/source',stuToken)).status===403&&(await request(teacherPath+'/source',null)).status===401);
    await page.locator('#textbookShelfFiles li').filter({hasText:teacherName}).getByRole('button',{name:'저장한 후보 보기'}).click();
    await page.getByText('원장 전용 후보 12건',{exact:true}).waitFor();
    check('교사용 단독 후보를 다시 열어도 비공개 상태', (await privateCandidate.get()).data().state==='unverified');

    await page.getByLabel('문제 PDF 일괄 등록').setInputFiles(fixture(studentName));
    await page.waitForFunction(() => !textbookShelf.busy && textbookShelf.sources.some(row=>row.fileName==='sample-fullchapter-student-ko.pdf'));
    const studentJob=(await (await request('/pdf-imports')).json()).jobs.find(job=>job.fileName===studentName);
    const studentSource='pdfjob_'+studentJob.id;
    await page.getByRole('button',{name:'문항 분리 시작'}).click();
    await page.waitForFunction(() => !pdfBackgroundState.uploading);
    await tick();
    await page.getByRole('button',{name:'진행 확인',exact:true}).click();
    await page.waitForFunction(id=>textbookShelf.sources.some(row=>row.id===id&&row.backgroundImportState==='complete'),studentSource);
    await page.locator('select[name=questionSource]').selectOption(studentSource);
    await page.locator('select[name=answerSource]').selectOption(teacherId);
    await page.getByRole('button',{name:'정답·해설 후보 확인'}).click();
    await page.waitForFunction(id => textbookShelf.answerPreview?.sourceId===id,studentSource);
    const paired=await page.evaluate(()=>textbookShelf.answerPreview);
    console.log('MEASURE',JSON.stringify({format:'teacher-student-pair',expectedMatches:12,matches:paired.matches.length,parseAndMatchMs:paired.elapsedMs,readMs:paired.readMs}));
    check('학생용·교사용 동일 문항 12개를 발문과 번호로 매칭',paired.matches.length===12,JSON.stringify(paired.matches.map(row=>row.key)));
    const appendixBytes=await fs.readFile(fixture('sample-fullchapter-teacher-appendix-ko.pdf'));
    const appendix=await page.evaluate(async ({base64,id})=>{
      const raw=Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
      const drafts=(await fsdb.collection('problemDrafts').where('sourceId','==',id).get()).docs.map(textbookRow);
      const pdf=await openBackgroundPdf(new Blob([raw],{type:'application/pdf'})),start=performance.now();
      try{
        const candidates=await extractTextbookAnswerMaterial(pdf,true);
        const matches=matchTextbookAnswerMaterial(drafts,candidates,true);
        return {size:candidates.size,answers:[...candidates].map(([key,item])=>({key,answer:item.answer,explanation:item.explanation,explanationPage:item.explanationPage})),matches:matches.length,parseAndMatchMs:Math.round(performance.now()-start)};
      }finally{await pdf.destroy();}
    },{base64:appendixBytes.toString('base64'),id:studentSource});
    const appendixAnswers=appendix.answers.filter(row=>row.answer===expectedTeacher[row.key]).length;
    const appendixExplanations=appendix.answers.filter(row=>row.explanation==='합성 해설 '+Number(row.key)&&row.explanationPage===6).length;
    console.log('MEASURE',JSON.stringify({format:'teacher-appendix',expectedAnswers:12,answers:appendixAnswers,expectedExplanations:8,explanations:appendixExplanations,expectedMatches:12,matches:appendix.matches,parseAndMatchMs:appendix.parseAndMatchMs}));
    check('뒤쪽 정답표·해설이 있는 교사용 PDF도 별도 출처 쪽으로 연결',appendixAnswers===12&&appendixExplanations===8&&appendix.matches===12,JSON.stringify(appendix));
    const different=await page.evaluate(() => {
      const draft={problemNo:'01',rawText:'가상 문제 001 의 값을 구하시오.',status:'review'};
      const item={answer:'x=3',proof:textbookQuestionProof(draft.rawText)};
      const map=new Map([['01',item]]);
      return matchTextbookAnswerMaterial([{...draft,rawText:'다른 조건에서 함수의 값을 구하시오.'}],map,true).length+
        matchTextbookAnswerMaterial([draft,{...draft}],map,true).length;
    });
    check('같은 번호의 다른 발문과 중복 번호를 자동 연결하지 않음',different===0);
    const exponent=await page.evaluate(()=>{
      const region={x0:0,x1:600,y0:90,y1:150,markerX:10,markerY:100,markerPrefixLen:2};
      const text=problemPdfRegionText([{str:'1. x²의 값을 구하시오.',transform:[1,0,0,1,10,700]}],region,800);
      return text.includes('x²')&&textbookQuestionProof(text)!==textbookQuestionProof(text.replace('²','2'));
    });
    check('번호와 붙어 있는 발문에서 위첨자를 보존해 다른 식을 구분',exponent);
    await page.getByRole('button',{name:'검수 후보로 저장'}).click();
    await waitUpload(page);
    const draftRef=owner.doc('problemDrafts/'+paired.matches.find(row=>row.key==='01').id);
    check('짝지은 정답·해설도 미확정 상태로만 저장',(await draftRef.get()).data().answerSuggestion.sourceId===teacherId&&
      !(await draftRef.get()).data().answer&&!(await owner.doc('problemKeys/'+draftRef.id).get()).exists);
    await page.locator('#textbookShelfFiles li').filter({hasText:studentName}).getByRole('button',{name:'공작소에서 검수'}).click();
    const teacherCard=page.locator('[data-problem-draft]').filter({hasText:'x=3'});
    await teacherCard.getByText('미검증 해설 후보',{exact:false}).click();
    await teacherCard.getByRole('button',{name:'해설 확인 저장'}).click();
    await page.waitForFunction(id=>problemStore.ingest.drafts.find(row=>row.id===id)?.verifiedMaterialExplanation,draftRef.id);
    check('해설과 정답은 별도로 확인하며 해설 확인만으로 채점되지 않음',(await draftRef.get()).data().verifiedMaterialExplanation.text==='가상 풀이 과정'&&!(await draftRef.get()).data().answer);
    await teacherCard.getByRole('button',{name:'입력란에 복사'}).click();
    await teacherCard.getByRole('button',{name:'정답 확인 저장'}).click();
    await page.waitForFunction(id=>problemStore.ingest.drafts.find(row=>row.id===id)?.answerMethod==='director-review',draftRef.id);
    const originalDraft=(await draftRef.get()).data();
    const classifiedAt=new Date().toISOString();
    await draftRef.update({imageSourceVerified:true,grade:'중2',semester:'1학기',majorUnit:'합성',middleUnit:'합성',curriculumId:'fixture',
      primaryUnitId:'fixture-unit',primaryTypeId:'fixture-type',problemTypeName:'합성',difficultyConfirmed:'2',
      taxonomyReviewStatus:'confirmed',taxonomyReviewedAt:classifiedAt,updatedAt:classifiedAt,solutionSkills:['합성 풀이'],
      textbookLearning:{typeIds:['fixture-type'],skillIds:['fixture-skill'],stageId:'fixture-stage',learningAreaIds:['fixture-area']}});
    await page.waitForFunction(() => !problemStore.ingest.loading);
    const publication=await page.evaluate(async id=>{
      await loadProblemIngestQueue(true);
      const draft=problemStore.ingest.drafts.find(row=>row.id===id);
      if(!draft||problemDraftStatus(draft)!=='ready')return {draft,draftIssues:draft?problemDraftMissing(draft):['초안 없음']};
      return saveProblemDraft(id,{silent:true});
    },draftRef.id);
    assert.ok(publication.ok,JSON.stringify(publication));
    const canonical=(await draftRef.get()).data().canonicalProblemId;
    const keyRef=owner.doc('problemKeys/'+canonical),publicProblem=(await owner.doc('problems/'+canonical).get()).data(),privateKey=(await keyRef.get()).data();
    check('검수 완료 후 확정한 해설과 출처만 원장 전용 정답키에 저장',privateKey.answer==='x=3'&&privateKey.teacherExplanation==='가상 풀이 과정'&&
      privateKey.teacherExplanationSource.sourceId===teacherId&&privateKey.teacherExplanationSource.page===3&&
      privateKey.verification==='director-confirmed-v1'&&privateKey.answerEvidence.page===privateKey.answerSourcePage&&
      !Object.hasOwn(publicProblem,'teacherExplanation')&&!Object.hasOwn(publicProblem,'answerSuggestion')&&!Object.hasOwn(publicProblem,'verifiedMaterialExplanation')&&
      !Object.hasOwn(publicProblem,'answer')&&!Object.hasOwn(publicProblem,'answerEvidence'));
    const [occurrence]=publicProblem.sourceOccurrences;
    check('정식 문항에 초안 ID, 교재 ID, 원본 쪽·번호·좌표와 전달받은 학습 영역 ID 보존',
      occurrence.occurrenceId===draftRef.id&&occurrence.textbookId===bookId&&occurrence.sourcePage===originalDraft.page&&
      occurrence.sourceProblemNo===originalDraft.originalPrintedLabel&&occurrence.originalRegion.left===originalDraft.originalRegion.left&&
      occurrence.originalRegion.bottom===originalDraft.originalRegion.bottom&&occurrence.textbookLearning.typeIds[0]==='fixture-type'&&
      occurrence.textbookLearning.skillIds[0]==='fixture-skill'&&occurrence.textbookLearning.stageId==='fixture-stage'&&
      occurrence.textbookLearning.learningAreaIds[0]==='fixture-area');
    await assertFails(kid.doc(keyRef.path).get());
    await page.evaluate(()=>goto('textbookShelf'));
    const colorFixture='sample-teacher-annotations.pdf';
    await uploadTeacher(page,fixture(colorFixture));
    await page.waitForFunction(name=>!textbookShelf.busy&&textbookShelf.sources.some(row=>row.fileName===name),colorFixture);
    const colorSource=await page.evaluate(name=>textbookShelf.sources.find(row=>row.fileName===name).id,colorFixture);
    const draftCountBeforeRules=(await owner.collection('problemDrafts').get()).size;
    const dialog=page.locator('#teacherAnnotationReview');
    await page.locator('#textbookShelfFiles li').filter({hasText:colorFixture}).getByText('이전 교사용 검수 도구').click();
    await page.locator('#textbookShelfFiles li').filter({hasText:colorFixture}).getByRole('button',{name:'정답 제거 검수'}).click();
    await dialog.getByRole('button',{name:'제거 전후 검사'}).click();
    await dialog.getByText(/독립 픽셀 대조 완료/).waitFor();
    await dialog.getByLabel(/이 쪽의 제거 범위/).check();
    await dialog.getByRole('button',{name:'출판사·시리즈 규칙 저장'}).click();
    await dialog.getByText(/검수 이력을 저장했습니다/).waitFor();
    const rule=(await owner.collection('teacherAnnotationRules').get()).docs[0];
    const evidence=(await rule.ref.collection('versions').doc(rule.data().latestVersionId).get());
    check('검수한 규칙과 원본 출처 및 전후 대조 이력을 함께 저장',rule.data().patterns[0].marker==='answer'&&
      evidence.data().sourceId===colorSource&&evidence.data().page===1&&evidence.data().audit.passed&&evidence.data().splitFormula===0);
    await dialog.getByLabel('PDF 쪽',{exact:true}).fill('9');
    await dialog.getByRole('button',{name:'제거 전후 검사'}).click();
    await dialog.getByText(/보류 중 분수 의심 1개/).waitFor();
    check('원장 화면에서 분수 표기 전체를 보류하고 원본을 표시',await dialog.locator('canvas').count()===1&&
      await dialog.getByRole('button',{name:'출판사·시리즈 규칙 저장'}).isHidden());
    await dialog.getByRole('button',{name:'전체 쪽 검사'}).click();
    await dialog.getByText(/전체 검사 완료/).waitFor();
    const runRef=owner.doc('problemSources/'+colorSource).collection('teacherAnnotationRuns');
    const run=(await runRef.get()).docs[0];
    check('전체 쪽 검수 보류 목록을 저장하고 학생 접근을 거부',run.data().pageCount===9&&run.data().flags.some(flag=>flag.page===9));
    await assertFails(kid.doc(run.ref.path).get());
    await assertFails(kid.doc(rule.ref.path).get());
    await assertFails(anon.doc(evidence.ref.path).get());
    check('교사용 시리즈 규칙과 이력이 학생·비로그인에 비공개',true);
    await dialog.getByRole('button',{name:'닫기'}).click();

    await page.getByRole('button',{name:'교재 등록',exact:true}).click();
    for(const [label,value] of Object.entries({교재명:'후속 합성 교재',학년:'중3',학기:'2학기',출판사:'검증 출판',시리즈:'검증 시리즈',개정판:'2027'})){
      await page.locator('form').getByLabel(label,{exact:true}).fill(value);
    }
    await page.getByRole('button',{name:'교재 정보 저장'}).click();
    await page.waitForFunction(() => !textbookShelf.busy&&textbookSelected()?.title==='후속 합성 교재');
    const sequel=await fs.readFile(fixture(colorFixture));
    await uploadTeacher(page,{name:'synthetic-followup.pdf',mimeType:'application/pdf',
      buffer:Buffer.concat([sequel,Buffer.from('\n% synthetic follow-up\n')])});
    await page.locator('#textbookShelfFiles li').filter({hasText:'synthetic-followup.pdf'}).getByText('이전 교사용 검수 도구').click();
    await page.locator('#textbookShelfFiles li').filter({hasText:'synthetic-followup.pdf'}).getByRole('button',{name:'정답 제거 검수'}).click();
    await dialog.getByText(/저장한 시리즈 규칙을 불러왔습니다/).waitFor();
    await dialog.getByRole('button',{name:'제거 전후 검사'}).click();
    await dialog.getByText(/시리즈 규칙 일치 1개/).waitFor();
    check('다른 교재·원본에서도 같은 출판사와 시리즈 규칙을 재사용',await dialog.locator('canvas').count()===2);
    check('제거 미리보기·규칙 저장은 기존 문항 초안을 바꾸지 않음',(await owner.collection('problemDrafts').get()).size===draftCountBeforeRules);
    await dialog.getByRole('button',{name:'닫기'}).click();
    check('유료 AI 및 외부 서비스 호출 없음',aiCalls===0);
  } catch (error) {
    if(page && !page.isClosed()) console.error(await page.evaluate(()=>({
      view:currentView,shelfStatus:textbookShelf.error||textbookShelf.notice,
      loaded:textbookShelf.loaded,viewStatus:document.getElementById('problemPdfAutoStatus')?.textContent,
    })).catch(()=>null));
    throw error;
  } finally {
    await browser?.close();
    await worker?.dispose();
    await env.cleanup();
    await fs.rm(storage,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
