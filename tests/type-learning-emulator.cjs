/* Browser acceptance test with Firebase Auth + Firestore emulators and synthetic records. */
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFile} = require('node:fs/promises');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment,assertFails} = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-type-learning';
const director = 'synthetic-preview-director';
const studentId = 'synthetic-student';
const archive = process.env.MNM_TYPE_PREVIEW_DIR;
const schoolPdf = process.env.MNM_SCHOOL_EXAM_PDF;
const output = process.env.MNM_TYPE_PDF_OUTPUT;
const host = '127.0.0.1';
const firestorePort = Number(process.env.MNM_TYPE_FIRESTORE_PORT || '18183');
const authPort = Number(process.env.MNM_TYPE_AUTH_PORT || '19183');
const origin = `http://${host}:${firestorePort}`;
const authOrigin = `http://${host}:${authPort}`;
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
let checks = 0;
const pass = report => console.log('PASS',++checks,report);

const courseId = 'M1-1';
const records = [
  {id:'A',kind:'type',name:'합성 개념',stage:'개념',skillIds:['S'],bookmarkAreaIds:['bm-synthetic'],prerequisiteTypeIds:['B'],
    representativeQuestion:{reviewStatus:'approved',prompt:'공개 예제: 2 + 3의 값을 구하세요.',answer:'PRIVATE-ANSWER-42',solutionCheck:'PRIVATE-SOLUTION'}},
  {id:'B',kind:'type',name:'합성 유형',stage:'유형',prerequisiteSkillIds:['S'],
    representativeQuestion:{reviewStatus:'approved',prompt:'공개 예제: 3 × 4의 값을 구하세요.'}},
  {id:'C',kind:'type',name:'합성 심화',stage:'심화',
    representativeQuestion:{reviewStatus:'pending',prompt:'검수되지 않은 예제'}},
  {id:'S',kind:'skill',name:'합성 선수기술'}
].map(record=>({...record,courseId,status:'approved'}));
const catalog = {dataset:'mnm-taxonomy-approved-transfer',schemaVersion:1,productionApproved:false,
  sourceRevision:'integration-candidate-1-'+Array.from({length:17},()=> 'a'.repeat(64)).join('.'),
  courses:[{id:courseId,name:'합성 중1-1'}],records,mergedIds:{}};
const email = 'preview-director@example.invalid';
const password = 'synthetic-emulator-password-123';
const oldProgress = {studentId, tracks:[{id:'existing-track',completedUnits:['existing-unit'],bookTrackerCardId:'existing-bookmark'}]};
const oldAnswer = {studentId,assignmentId:'existing-assignment',originalAnswers:['existing'],wrongReasons:{}};
const originalExam = {status:'active',materialKind:'exam',pastExam:true,primaryTypeId:'A',type:'short',
  problemText:'7 + 8의 값을 구하시오.',sourceName:'합성 기출 PDF',sourcePage:1,sourceProblemNo:'01',updatedAt:'2026-12-04'};
const examBox = {left:.1,top:.2,right:.7,bottom:.4};

async function createDirector() {
  const response = await fetch(authOrigin+'/identitytoolkit.googleapis.com/v1/projects/'+projectId+'/accounts',{
    method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},
    body:JSON.stringify({localId:director,email,password})
  });
  if (!response.ok) assert.equal((await response.json()).error.message,'DUPLICATE_LOCAL_ID');
}

async function main() {
  assert(archive && output,'Set MNM_TYPE_PREVIEW_DIR and MNM_TYPE_PDF_OUTPUT');
  const rules = await readFile(path.join(archive,'firebase/firestore.rules'),'utf8');
  const config = JSON.parse(await readFile(path.join(archive,'wrangler.json'),'utf8'));
  assert.equal(config.vars.FIREBASE_PROJECT_ID,projectId);
  const env = await initializeTestEnvironment({projectId,firestore:{host,port:firestorePort,rules}});
  let browser, tab, worker;
  const browserErrors = [], authErrors = [];
  let step = 'seed';
  try {
    await env.clearFirestore();
    await createDirector();
    await env.withSecurityRulesDisabled(async context=>{
      const db = context.firestore();
      await Promise.all(Object.entries({
        ['students/'+studentId]:{name:'합성 학생',grade:'중1',classId:'class-synthetic',status:'active',code:'1001'},
        'students/synthetic-second-student':{name:'두 번째 합성 학생',grade:'중1',classId:'class-synthetic',status:'active'},
        'classes/class-synthetic':{name:'합성 반',grade:'중1'},
        'studentSessions/synthetic-student-auth':{studentId,code:'1001',pin:'1234'},
        'studentCodes/1001':{studentId,status:'active'},
        'studentPins/1001':{pin:'1234'},
        ['practiceProgress/'+studentId]:oldProgress,
        'answerSubmissions/existing-assignment_synthetic-student':oldAnswer,
        'problems/verified-1':{status:'active',primaryTypeId:'A',problemText:'공개 저장소 문제: 5 + 6의 값을 구하세요.',
          materialKind:'textbook',sourceName:'합성 비교 교재',sourcePage:19,sourceProblemNo:'05',solutionSkills:['S']},
        'problemKeys/verified-1':{verification:'director-confirmed-v1',verifiedAt:'2026-11-01',answer:'PRIVATE-ANSWER-11'},
        'problems/unverified-1':{status:'active',primaryTypeId:'A',problemText:'검수되지 않은 저장소 문제'},
        'problems/with-diagram':{status:'active',primaryTypeId:'A',problemText:'도형이 필요한 문제',cropKey:'private-crop'},
        'problemKeys/with-diagram':{verification:'director-confirmed-v1',verifiedAt:'2026-11-01',answer:'PRIVATE-ANSWER-DIAGRAM'}
      }).map(([id,value])=>db.doc(id).set(value)));
    });
    const db = env.authenticatedContext(director).firestore();
    const kid = env.authenticatedContext('synthetic-student-auth').firestore();
    const anon = env.unauthenticatedContext().firestore();
    const configFile = path.join(archive,'wrangler.json');
    if (schoolPdf) {
      const {Miniflare} = require('miniflare');
      worker=new Miniflare({modules:true,scriptPath:path.join(archive,config.main),modulesRoot:archive,
        compatibilityDate:config.compatibility_date,bindings:config.vars,
        r2Buckets:Object.fromEntries(config.r2_buckets.map(row=>[row.binding,row.bucket_name])),
        outboundService:request=>{
          const url=new URL(request.url);
          assert.equal(url.origin,'https://firestore.googleapis.com');
          assert.ok(url.pathname.startsWith('/v1/projects/'+projectId+'/'));
          return fetch(origin+url.pathname,{headers:request.headers});
        }});
      assert.equal(JSON.parse(await readFile(configFile,'utf8')).vars.TEXTBOOK_ARCHIVE_ONLY,'1');
    }
    browser = await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',headless:true,
      args:['--no-sandbox','--disable-dev-shm-usage']});
    tab = await browser.newPage({serviceWorkers:'block', viewport:{width:1200,height:860}});
    tab.setDefaultTimeout(12000);
    tab.on('dialog',dialog=>dialog.accept());
    tab.on('pageerror',error=>browserErrors.push(error.message));
    tab.on('console',message=>{ if(message.text().startsWith('Auth emulator diagnostic')) authErrors.push(message.text()); });
    await tab.route('**/*',async route=>{
      const url = new URL(route.request().url());
      const file = path.basename(url.pathname) || 'index.html';
      if (worker&&url.origin===origin&&url.pathname.startsWith('/pdf-imports/exam-files/')) {
        const request=route.request();
        const response=await worker.dispatchFetch(url.href,{method:request.method(),headers:await request.allHeaders(),body:request.postDataBuffer()||undefined});
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      }
      if (schoolPdf&&url.hostname==='cdnjs.cloudflare.com'&&/^pdf(?:\.worker)?\.min\.mjs$/.test(file)) {
        return route.fulfill({path:path.join(process.env.PDFJS_DIST_DIR,file),contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}});
      }
      if (schoolPdf&&url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('/cmaps/')) {
        return route.fulfill({path:path.join(process.env.PDFJS_DIST_DIR,'..','cmaps',file),contentType:'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'}});
      }
      if (url.origin===origin && (url.pathname==='/' || /^\/[\w.-]+\.(js|css|png)$/.test(url.pathname))) {
        const asset = path.join(archive,'public',file);
        if (file!=='index.html') return route.fulfill({path:asset});
        const html = (await readFile(asset,'utf8')).replace('const fauth = firebase.auth();',
          `const fauth = firebase.auth(); fsdb.useEmulator('${host}',${firestorePort}); fauth.useEmulator('${origin}',{disableWarnings:true});`)
          .replace("showFatalError('로그인 서버", "console.error('Auth emulator diagnostic',e.code,e.message); showFatalError('로그인 서버");
        return route.fulfill({contentType:'text/html',body:html});
      }
      if (url.hostname==='www.gstatic.com' && /^firebase-[\w-]+-compat\.js$/.test(file)) {
        return route.fulfill({path:path.join(firebaseDir,file),contentType:'text/javascript'});
      }
      if (url.origin===origin && /^\/(identitytoolkit|securetoken)\.googleapis\.com\//.test(url.pathname)) {
        const request = route.request();
        const response = await fetch(authOrigin+url.pathname+url.search,
          {method:request.method(),headers:{'content-type':await request.headerValue('content-type') || 'application/json'},
            body:request.postDataBuffer() || undefined});
        return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
      }
      if (url.origin===origin) return route.continue();
      return route.abort();
    });

    const nav = label => tab.locator('#navItems .nav-item').filter({hasText:label}).click();
    const status = text => tab.locator('#type-learning [role=status]').filter({hasText:text}).waitFor();
    const chooseStudent = async () => {
      await tab.locator('#tl-student option[value="'+studentId+'"]').waitFor({state:'attached'});
      await tab.locator('#tl-student').selectOption(studentId);
    };
    const light = name => tab.getByRole('button',{name:new RegExp('^'+name+' ')});
    const form = tab.locator('.tl-record');
    const field = name => form.locator('select[name="'+name+'"]');
    const submit = async (kind,index,outcome,related=false) => {
      await field('item').selectOption(String(index));
      await field('kind').selectOption(kind);
      await field('outcome').selectOption(outcome);
      if (related) await field('related').selectOption(related);
      if (kind==='similar') await form.getByLabel('원문항과의 유사 관계 확인').check();
      await form.getByRole('button',{name:'풀이 결과 저장'}).click();
      await status('풀이 결과를 저장했습니다.');
    };

    step = 'emulator auth login';
    await tab.goto(origin);
    await tab.locator('#emailInput').fill(email);
    await tab.locator('#pwInput').fill(password);
    await tab.getByRole('button',{name:'원장 모드로 입장',exact:true}).click();
    await nav('유형별 학습완성도');
    await status('통합 검수 페이지에서 승인 분류 JSON을 내보내세요.');
    await tab.getByLabel('승인 분류 JSON 불러오기').setInputFiles({name:'approved.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(catalog))});
    await status('승인 분류를 저장했습니다.');
    const pointer = await db.doc('typeLearningPreview/catalog').get();
    const oldVersion = pointer.data().versionId;
    await tab.getByLabel('승인 분류 JSON 불러오기').setInputFiles({name:'approved-copy.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(catalog))});
    await status('승인 분류를 저장했습니다.');
    assert.equal((await db.collection('typeLearningPreview/catalog/versions').get()).size,1);
    assert.equal((await db.doc('typeLearningPreview/catalog').get()).data().versionId,oldVersion);
    const rejected={...catalog,records:catalog.records.map((row,i)=>i===0?{...row,status:'candidate'}:row)};
    await tab.getByLabel('승인 분류 JSON 불러오기').setInputFiles({name:'rejected.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(rejected))});
    await status('승인 상태, 학습 단계, 과정 ID를 확인하세요.');
    assert.equal((await db.doc('typeLearningPreview/catalog').get()).data().versionId,oldVersion);
    pass('실제 Auth 에뮬레이터 로그인과 승인 JSON 중복 없는 저장');

    step = 'stage, prerequisites and unauthorized draft';
    await chooseStudent();
    for (const stage of ['개념','유형','심화']) await tab.getByRole('heading',{name:stage,exact:true}).waitFor();
    await light('합성 개념').click();
    await tab.getByText('공개 예제: 2 + 3의 값을 구하세요.').waitFor();
    await tab.getByText('SKILL · 합성 선수기술').waitFor();
    await tab.getByText('합성 개념 → 합성 유형 → 합성 선수기술',{exact:false}).waitFor();
    assert.match(await light('합성 개념').innerText(),/미학습/);
    await tab.locator('#tl-color').selectOption('weak');
    await status('테스트 판정을 저장했습니다.');
    assert.match(await light('합성 개념').innerText(),/취약 · 원장 판정/);
    await tab.locator('#tl-color').selectOption('');
    await status('테스트 판정을 저장했습니다.');
    await light('합성 심화').click();
    await tab.getByText('승인된 대표 문항 없음').waitFor();
    pass('개념·유형·심화, 대표 문항 승인, 수동 색상, 선수학습 경로');

    step = 'worksheet shortage and print';
    await tab.getByRole('checkbox',{name:'합성 개념 학습지에 선택'}).check();
    await tab.getByRole('checkbox',{name:'합성 유형 학습지에 선택'}).check();
    await tab.getByLabel('합성 개념 문항 수').fill('3');
    await tab.getByRole('button',{name:'학습지 만들기'}).click();
    await status('필요한 문항 수를 확보하지 못했습니다.');
    await tab.getByText('합성 개념 · 요청 3문항 · 확보 2문항').waitFor();
    const people = db.collection('typeLearningPreview/history/students').doc(studentId);
    assert.equal((await people.collection('worksheets').get()).size,0);
    await tab.getByLabel('합성 개념 문항 수').fill('2');
    await tab.getByRole('button',{name:'학습지 만들기'}).click();
    await status('학습지를 저장했습니다.');
    const snapshot = await people.collection('worksheets').get();
    assert.equal(snapshot.size,1);
    const sheet = snapshot.docs[0].data();
    assert.equal(new Set(sheet.items.map(i=>i.problemId)).size,3);
    assert.deepEqual(sheet.items.map(i=>i.typeId),['A','A','B']);
    const [popup] = await Promise.all([tab.waitForEvent('popup'),tab.getByRole('button',{name:'학습지 인쇄'}).click()]);
    await popup.getByText('학생 합성 학생').waitFor();
    const print = await popup.locator('body').innerText();
    assert.equal(await popup.locator('li').count(),3);
    assert.doesNotMatch(print,/PRIVATE-|검수되지 않은|도형이 필요한/);
    await popup.pdf({path:output,preferCSSPageSize:true});
    assert.match(execFileSync('pdfinfo',[output],{encoding:'utf8'}),/Page size:.*\(A4\)/);
    const printed = execFileSync('pdftotext',[output,'-'],{encoding:'utf8'});
    for (const prompt of sheet.items.map(item=>item.prompt)) assert(printed.includes(prompt));
    assert.doesNotMatch(printed,/PRIVATE-|검수되지 않은|도형이 필요한/);
    await popup.close();
    pass('문항 부족 표시, 검증 문항 2+1개 배치, Chromium A4 PDF');

    step = 'append-only learning attempts';
    await light('합성 개념').click();
    await submit('first',0,'wrong');
    assert.match(await light('합성 개념').innerText(),/근거 부족/);
    const firstId = (await people.collection('attempts').get()).docs[0].id;
    await submit('retest',0,'correct',firstId);
    await submit('similar',1,'correct',firstId);
    const attempts = await people.collection('attempts').get();
    const events = new Map(attempts.docs.map(doc=>[doc.data().kind,doc.data()]));
    assert.equal(attempts.size,3);
    assert.equal(events.get('first').outcome,'wrong');
    assert.equal(events.get('retest').relatedAttemptId,events.get('first').id);
    assert.equal(events.get('similar').relatedAttemptId,events.get('first').id);
    assert.equal(events.get('first').classId,'class-synthetic');
    assert.deepEqual(events.get('first').skillIds,['S']);
    assert.deepEqual(events.get('first').bookmarkAreaIds,['bm-synthetic']);
    assert.notEqual(events.get('similar').problemId,events.get('first').problemId);
    assert.equal(events.get('similar').relationEvidence,'director-confirmed');
    await field('item').selectOption('0');
    await field('outcome').selectOption('correct');
    await tab.evaluate(()=>render());
    assert.equal(await field('outcome').inputValue(),'correct');
    await form.getByRole('button',{name:'풀이 결과 저장'}).click();
    await status('이미 이 문항의 풀이 기록이 있습니다.');
    assert.equal((await people.collection('attempts').get()).size,3);
    pass('최초·오답 재시험·유사 풀이 각각 저장, 최초 풀이 중복 거부');

    step = 'reload and legacy regression';
    await tab.locator('#tl-student').selectOption('synthetic-second-student');
    await tab.getByText('이 학생의 저장된 학습지가 없습니다.').waitFor();
    await light('합성 개념').click();
    await tab.getByText('이 기능에 저장된 풀이가 없습니다.').waitFor();
    assert.equal(await tab.locator('#tl-sheet').count(),0);
    await tab.reload();
    await nav('유형별 학습완성도');
    await chooseStudent();
    await light('합성 개념').click();
    const detail = await tab.locator('#tl-detail').innerText();
    for (const label of ['최초 풀이','오답 재시험','유사 문제 풀이']) assert.match(detail,new RegExp(label));
    assert.deepEqual((await db.doc('practiceProgress/'+studentId).get()).data(),oldProgress);
    assert.deepEqual((await db.doc('answerSubmissions/existing-assignment_synthetic-student').get()).data(),oldAnswer);
    await nav('교재 서재');
    await tab.getByText('교재 서재',{exact:true}).last().waitFor();
    await nav('완북공작소');
    await tab.getByText('완북공작소',{exact:true}).last().waitFor();
    assert.deepEqual(browserErrors,[]);
    pass('두 학생의 학습지·풀이 분리, 브라우저 재접속, 기존 진도·답지·서재·완북공작소 회귀');

    if(process.env.MNM_TAXONOMY_SYSTEM_TEST==='1'){
      step='approved textbook occurrence, daily test and monthly evidence';
      await Promise.all([
        db.doc('problems/legacy-textbook-occurrence').set({status:'active',problemText:'합성 교재 문항',
          sourceOccurrences:[{textbookId:'bk-fixture',textbookLearning:{typeIds:['B'],skillIds:['S']}}]}),
        db.doc('problemDrafts/legacy-textbook-draft').set({status:'saved',canonicalProblemId:'legacy-textbook-occurrence',
          textbookLearning:{typeIds:['B'],skillIds:['S']}}),
        db.doc('problemKeys/legacy-textbook-occurrence').set({verification:'director-confirmed-v1',verifiedAt:'2026-11-01',answer:'private'})
      ]);
      const matches=await tab.evaluate(async()=>{
        const store=openTypeLearningStore(fsdb,firebase);
        const catalog=await store.currentCatalog();
        return store.candidates(['B'],catalog.data);
      });
      assert.equal(matches.find(problem=>problem.id==='legacy-textbook-occurrence').typeIds[0],'B');
      assert.ok(matches.every(problem=>!Object.hasOwn(problem,'answer')));
      await db.doc('classes/class-synthetic').set({studentIds:[studentId]},{merge:true});
      await nav('반 관리');
      await tab.locator('button[data-student='+studentId+']').filter({hasText:'일일테스트용 학습지'}).click();
      await status('일일테스트에 사용할 승인 TYPE과 문항 수를 선택하세요.');
      assert.equal(await tab.locator('#tl-student').inputValue(),studentId);
      const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'})
        .format(events.get('first').recordedAt.toDate());
      await nav('월말 리포트');
      await tab.locator('input[type=month]').fill(month);
      await tab.locator('[onclick="mrOpen(\''+studentId+'\')"]').click();
      await tab.getByRole('button',{name:'이 학생의 유형 기록 조회'}).click();
      const summary=tab.getByRole('row').filter({hasText:'합성 개념'});
      await summary.waitFor();
      assert.deepEqual(await summary.locator('td').allTextContents(),['O 0 · X 1','O 1 · X 0','O 1 · X 0']);
      assert.equal((await db.collection('monthlyReports').get()).size,0);
      assert.deepEqual((await db.doc('practiceProgress/'+studentId).get()).data(),oldProgress);
      assert.deepEqual(browserErrors,[]);
      pass('기존 교재 출처 TYPE 조회, 반 관리 일일테스트 학습지 연결, 월별 최초·재시험·유사 기록 읽기');
    }

    step = 'security boundary';
    const session = (await kid.doc('studentSessions/synthetic-student-auth').get()).data();
    assert.equal(session.studentId,studentId);
    assert.deepEqual((await kid.doc('studentCodes/'+session.code).get()).data(),{studentId,status:'active'});
    assert.equal((await db.doc('studentPins/'+session.code).get()).data().pin,session.pin);
    assert.equal((await kid.doc('students/'+studentId).get()).data().name,'합성 학생');
    for (const actor of [kid,anon]) {
      await assertFails(actor.doc('typeLearningPreview/catalog').get());
      await assertFails(actor.doc(snapshot.docs[0].ref.path).get());
      await assertFails(actor.doc(attempts.docs[0].ref.path).get());
      await assertFails(actor.doc(attempts.docs[0].ref.path).update({outcome:'correct'}));
    }
    await assertFails(db.doc(attempts.docs[0].ref.path).update({outcome:'correct'}));
    await assertFails(db.doc(snapshot.docs[0].ref.path).delete());
    pass('학생·비로그인 접근 차단, 원장도 기존 풀이 수정 및 학습지 삭제 차단');

    if (process.env.MNM_EXAM_INTEGRATION_TEST==='1') {
      step = 'exam restoration with existing records';
      await Promise.all(Object.entries({
        'problemSources/exam-source':{materialKind:'exam',sourceType:'pdf',title:'합성 기출 PDF',
          school:'합성중학교',examYear:2026,problemCount:2,pageCount:1,fileHash:'1'.repeat(64)},
        'problemDrafts/exam-original-1':{sourceId:'exam-source',status:'saved',imageSourceVerified:true,
          canonicalProblemId:'official-exam-1',originalPrintedLabel:'01',page:1,originalRegion:examBox,points:3},
        'problemDrafts/exam-original-2':{sourceId:'exam-source',status:'saved',imageSourceVerified:true,
          canonicalProblemId:'official-exam-2',originalPrintedLabel:'02',page:1,originalRegion:examBox,points:4},
        'problems/official-exam-1':originalExam,
        'problems/official-exam-2':{...originalExam,primaryTypeId:'B',problemText:'9 + 2의 값을 구하시오.',sourceProblemNo:'02'},
        'problemKeys/official-exam-1':{verification:'director-confirmed-v1',verifiedAt:'2026-12-04',answer:'15'}
      }).map(([id,data])=>db.doc(id).set(data)));
      await nav('시험지 만들기');
      const panel = tab.locator('#exam-integration-panel');
      const feedback = phrase => panel.locator('[role=status]').filter({hasText:phrase}).waitFor();
      await panel.locator('select[name=source] option[value=exam-source]').waitFor({state:'attached'});
      await panel.locator('select[name=source]').selectOption('exam-source');
      await panel.locator('input[name=expected]').fill('3');
      await panel.getByRole('button',{name:'복원 가능 문항 확인'}).click();
      await panel.getByText('3번 · 번호 누락').waitFor();
      assert.equal(await panel.getByRole('button',{name:'새 시험지에 복원'}).count(),0);
      await panel.locator('input[name=expected]').fill('2');
      await panel.getByRole('button',{name:'복원 가능 문항 확인'}).click();
      await panel.getByRole('button',{name:'새 시험지에 복원'}).click();
      await tab.getByRole('button',{name:'시험지 저장',exact:true}).click();
      await panel.locator('#exam-integration-item').waitFor();
      const examId = await tab.evaluate(()=>examMakerStore.selectedExamId);
      const examRef = db.doc('exams/'+examId);
      const exam = (await examRef.get()).data();
      assert.equal(exam.restoration.status,'complete');
      assert.equal(exam.restoration.sourceId,'exam-source');
      assert.equal(exam.totalPoints,7);
      const items = await db.collection('exam_items').where('examId','==',examId).get();
      assert.equal(items.size,2);
      const firstItem = items.docs.find(doc=>doc.data().problemId==='official-exam-1').data();
      assert.deepEqual(firstItem.problemSnapshot.examOrigin,{
        sourceId:'exam-source',draftId:'exam-original-1',sourcePage:1,originalNumber:'01',region:examBox});
      const [restoredPrint] = await Promise.all([tab.waitForEvent('popup'),tab.getByRole('button',{name:'학생용 미리보기',exact:true}).click()]);
      await restoredPrint.locator('.questions article').first().waitFor();
      const examPdf = path.join(path.dirname(output),'restored-exam.pdf');
      await restoredPrint.pdf({path:examPdf,preferCSSPageSize:true});
      const stripSpace = value=>value.replace(/\s+/g,'');
      const examText = stripSpace(execFileSync('pdftotext',['-layout',examPdf,'-'],{encoding:'utf8'}));
      assert(examText.includes(stripSpace(originalExam.problemText)));
      assert(examText.includes(stripSpace('9 + 2의 값을 구하시오.')));
      assert(!examText.includes('정답및해설'));
      assert.match(execFileSync('pdfinfo',[examPdf],{encoding:'utf8'}),/Page size:.*\(A4\)/);
      await restoredPrint.close();
      pass('문항 누락 확인, 기존 원본·문항 ID와 원본 좌표로 시험지 복원');

      step = 'exam analysis and comparison';
      await panel.locator('#exam-integration-item').selectOption('official-exam-1');
      await panel.getByText('계산 검산 일치',{exact:false}).waitFor();
      await panel.locator('select[name=typeId]').selectOption('A');
      await panel.getByRole('checkbox',{name:'합성 선수기술'}).check();
      await panel.locator('select[name=difficulty]').selectOption('3');
      await panel.locator('textarea[name=intent]').fill('덧셈의 이해');
      await panel.getByRole('button',{name:'분석 저장',exact:true}).click();
      await feedback('문항 분석을 저장했습니다.');
      const review = (await examRef.collection('itemAnalysis').doc('official-exam-1').get()).data();
      assert.equal(review.typeId,'A');
      assert.deepEqual(review.skillIds,['S']);
      assert.equal(review.answerCheck,'matched');
      assert.equal(review.difficulty,3);
      await panel.getByRole('button',{name:'같은 TYPE 문제 비교'}).click();
      await panel.getByText('공개 저장소 문제: 5 + 6의 값을 구하세요.').waitFor();
      pass('승인 TYPE·SKILL·난이도 저장과 원본 검산, 문제저장소 비교');

      step = 'teacher similarity evidence';
      const comparison = panel.locator('form[data-id="verified-1"]');
      await comparison.locator('[name=level]').selectOption('B');
      await comparison.locator('[name=conditions]').fill('두 항의 수가 다릅니다.');
      await comparison.locator('[name=method]').fill('두 자연수의 합을 구하는 과정이 같습니다.');
      await comparison.locator('[name=sourcesChecked]').check();
      await comparison.getByRole('button',{name:'교재 비교 검수 저장'}).click();
      await feedback('교재 비교 검수 결과를 저장했습니다.');
      const comparisonRef=examRef.collection('itemAnalysis').doc('official-exam-1').collection('textbookComparisons').doc('verified-1');
      const savedComparison=(await comparisonRef.get()).data();
      assert.deepEqual(savedComparison.origin,{book:'합성 비교 교재',number:'05',page:19});
      assert.deepEqual(savedComparison.sharedSkillIds,['S']);
      assert.equal(savedComparison.level,'B');
      assert.equal((await comparisonRef.collection('revisions').get()).size,1);
      await assertFails(kid.doc(comparisonRef.path).get());
      pass('출처와 검수 근거를 포함한 A–E 수동 평가 기록 및 학생 접근 차단');

      step = 'exam variant sandbox';
      await panel.getByRole('button',{name:'수치 변형 생성'}).click();
      await feedback('수치 변형 후보를 만들었습니다.');
      await panel.getByRole('button',{name:'비공개 변형안 저장'}).click();
      await feedback('변형안을 비공개 검수에 저장했습니다.');
      const variants = db.collection('problemDrafts').where('variantExamId','==',examId);
      const pending = (await variants.get()).docs[0];
      assert.equal(pending.data().status,'exam-variant-review');
      assert.equal((await db.collection('problems').where('sourceType','==','exam-variant').get()).size,0);
      await assertFails(kid.doc(pending.ref.path).get());
      await panel.getByRole('button',{name:'검산 수치 변형 승인'}).click();
      await feedback('검산 변형을 문제저장소에 등록했습니다.');
      const promotedId = (await pending.ref.get()).data().canonicalProblemId;
      const publicVariant = (await db.doc('problems/'+promotedId).get()).data();
      assert.equal(publicVariant.examVariant.originalProblemId,'official-exam-1');
      assert.equal(publicVariant.primaryTypeId,'A');
      assert.equal(publicVariant.pastExam,false);
      assert.equal(publicVariant.answer,undefined);
      const privateKey = db.doc('problemKeys/'+promotedId);
      assert.equal((await privateKey.get()).data().answer,'16');
      await assertFails(kid.doc(privateKey.path).get());
      await panel.locator('select[name=kind]').selectOption('condition');
      await panel.locator('textarea[name=prompt]').fill('두 양의 정수의 합이 15일 때 가능한 경우를 쓰시오.');
      await panel.locator('input[name=answer]').fill('7가지');
      await panel.getByRole('button',{name:'비공개 변형안 저장'}).click();
      await feedback('변형안을 비공개 검수에 저장했습니다.');
      assert.equal(await panel.getByRole('button',{name:'검산 수치 변형 승인'}).count(),0);
      assert.equal((await variants.get()).docs.find(doc=>doc.data().variantKind==='condition').data().verification,'pending');
      assert.deepEqual((await db.doc('problems/official-exam-1').get()).data(),originalExam);
      assert.deepEqual((await db.doc('practiceProgress/'+studentId).get()).data(),oldProgress);
      pass('변형 검수 전 비공개, 승인 후 원본 연결·정답 분리, 수동 변형 대기, 기존 기록 보존');

      step='comparison report from existing school exam';
      await db.doc('students/'+studentId).update({school:'합성중학교'});
      await db.doc('schoolExams/comparison-qa').set({school:'합성중학교',grade:1,examName:'2학기 기말고사',date:'2026-12-05',range:'합성 검수 범위'});
      await nav('내신분석소');
      await tab.locator('[data-period=semester]').selectOption('2');
      await tab.locator('[data-period=kind]').selectOption('final');
      await tab.getByRole('button',{name:'공통 시험 자료',exact:true}).click();
      const schoolDialog=tab.getByRole('dialog');
      await schoolDialog.getByLabel('시험지 만들기의 저장된 복원본').selectOption(examId);
      await schoolDialog.getByLabel('판본 구분',{exact:true}).fill('합성 검수 판본');
      await schoolDialog.getByRole('checkbox',{name:/학교·학년·범위/}).check();
      await schoolDialog.getByRole('button',{name:'공통 시험지 연결',exact:true}).click();
      await schoolDialog.getByRole('status').filter({hasText:'공통 판본을 연결했습니다.'}).waitFor();
      const [comparisonPrint]=await Promise.all([tab.waitForEvent('popup'),schoolDialog.getByRole('button',{name:'교재 유사문항 분석'}).click()]);
      await comparisonPrint.getByText('합성 비교 교재 · PDF 19쪽 · 05번',{exact:true}).waitFor();
      const comparisonPdf=path.join(path.dirname(output),'comparison-08-synthetic.pdf');
      await comparisonPrint.pdf({path:comparisonPdf,preferCSSPageSize:true});
      assert.match(execFileSync('pdfinfo',[comparisonPdf],{encoding:'utf8'}),/Page size:.*\(A4\)/);
      await comparisonPrint.close();
      await db.doc('problems/verified-1').update({updatedAt:'2026-12-06T00:00:00Z'});
      const [stalePrint]=await Promise.all([tab.waitForEvent('popup'),schoolDialog.getByRole('button',{name:'교재 유사문항 분석'}).click()]);
      await schoolDialog.getByRole('alert').filter({hasText:'현재 원문과 분류로 검수한 교재 비교 기록이 없습니다.'}).waitFor();
      assert.equal(stalePrint.isClosed(),true);
      assert.equal((await comparisonRef.get()).data().level,'B');
      await schoolDialog.getByRole('button',{name:'닫기',exact:true}).click();
      pass('08 A4 비교 보고서에서 검수 문항만 출력하고 변경된 원문은 보류하며 검수 기록 보존');
    }
    if (schoolPdf) {
      step='school exam directory and private archive';
      await require('./helpers/school-exam-flow.cjs')({tab,browser,db,kid,anon,worker,origin,pdf:schoolPdf,studentId,pass,output});
      assert.deepEqual(browserErrors,[]);
    }
  } catch(error) {
    console.error('Browser diagnostic',browserErrors,authErrors,await tab?.evaluate(()=>({
      loading:document.getElementById('loadingScreen')?.textContent.trim(),
      school:document.getElementById('school-exam-analysis')?.innerText.slice(0,1100),
      schoolDialog:document.getElementById('se-dialog')?.innerText.slice(0,850),
      status:document.querySelector('#type-learning [role=status]')?.textContent,
      loginError:document.getElementById('pwErr')?.textContent
    })).catch(()=>null));
    throw new Error('Failed at '+step,{cause:error});
  } finally {
    await browser?.close();
    await worker?.dispose();
    await env.cleanup();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
