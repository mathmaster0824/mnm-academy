/* Browser acceptance test with Firebase Auth + Firestore emulators and synthetic records. */
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {initializeTestEnvironment,assertFails} = require('@firebase/rules-unit-testing');

const projectId = 'demo-mnm-type-learning';
const director = 'synthetic-preview-director';
const studentId = 'synthetic-student';
const archive = process.env.MNM_TYPE_PREVIEW_DIR;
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
  let browser, tab;
  const browserErrors = [], authErrors = [];
  let step = 'seed';
  try {
    await env.clearFirestore();
    await createDirector();
    await env.withSecurityRulesDisabled(async context=>{
      const db = context.firestore();
      await Promise.all(Object.entries({
        ['students/'+studentId]:{name:'합성 학생',grade:'중1',classId:'class-synthetic',status:'active',code:'1001'},
        'classes/class-synthetic':{name:'합성 반',grade:'중1'},
        'studentSessions/synthetic-student-auth':{studentId,code:'1001',pin:'1234'},
        'studentCodes/1001':{studentId,status:'active'},
        'studentPins/1001':{pin:'1234'},
        ['practiceProgress/'+studentId]:oldProgress,
        'answerSubmissions/existing-assignment_synthetic-student':oldAnswer,
        'problems/verified-1':{status:'active',primaryTypeId:'A',problemText:'공개 저장소 문제: 5 + 6의 값을 구하세요.'},
        'problemKeys/verified-1':{verification:'director-confirmed-v1',verifiedAt:'2026-11-01',answer:'PRIVATE-ANSWER-11'},
        'problems/unverified-1':{status:'active',primaryTypeId:'A',problemText:'검수되지 않은 저장소 문제'},
        'problems/with-diagram':{status:'active',primaryTypeId:'A',problemText:'도형이 필요한 문제',cropKey:'private-crop'},
        'problemKeys/with-diagram':{verification:'director-confirmed-v1',verifiedAt:'2026-11-01',answer:'PRIVATE-ANSWER-DIAGRAM'}
      }).map(([id,value])=>db.doc(id).set(value)));
    });
    const db = env.authenticatedContext(director).firestore();
    const kid = env.authenticatedContext('synthetic-student-auth').firestore();
    const anon = env.unauthenticatedContext().firestore();
    browser = await chromium.launch({executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium',headless:true,
      args:['--no-sandbox','--disable-dev-shm-usage']});
    tab = await browser.newPage({serviceWorkers:'block', viewport:{width:1200,height:860}});
    tab.setDefaultTimeout(12000);
    tab.on('pageerror',error=>browserErrors.push(error.message));
    tab.on('console',message=>{ if(message.text().startsWith('Auth emulator diagnostic')) authErrors.push(message.text()); });
    await tab.route('**/*',async route=>{
      const url = new URL(route.request().url());
      const file = path.basename(url.pathname) || 'index.html';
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
    await form.getByRole('button',{name:'풀이 결과 저장'}).click();
    await status('이미 이 문항의 풀이 기록이 있습니다.');
    assert.equal((await people.collection('attempts').get()).size,3);
    pass('최초·오답 재시험·유사 풀이 각각 저장, 최초 풀이 중복 거부');

    step = 'reload and legacy regression';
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
    pass('브라우저 재접속, 기존 진도·답지 보존, 교재 서재·완북공작소 회귀');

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
  } catch(error) {
    console.error('Browser diagnostic',browserErrors,authErrors,await tab?.evaluate(()=>({
      loading:document.getElementById('loadingScreen')?.textContent.trim(),
      status:document.querySelector('#type-learning [role=status]')?.textContent,
      loginError:document.getElementById('pwErr')?.textContent
    })).catch(()=>null));
    throw new Error('Failed at '+step,{cause:error});
  } finally {
    await browser?.close();
    await env.cleanup();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
