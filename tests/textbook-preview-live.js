/* Live acceptance test. Only uses synthetic PDFs and the named Cloudflare test Worker. */
const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const {existsSync} = require('node:fs');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

const origin = 'https://mnm-textbook-test-api.jihagondu.workers.dev';
const project = 'mnm-textbook-test';
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const fixture = filename => readFile(path.join(__dirname, 'fixtures', filename));
const runPrefix = '프리뷰 합성 인수 ' + randomUUID().slice(0, 8);
let stage = 'Chromium 시작';

async function newPage(browser) {
  const context = await browser.newContext({acceptDownloads:true, serviceWorkers:'block'});
  await context.route('**/*math-master-6a888**', route => route.abort());
  await context.route('https://mnm-photo-api.jihagondu.workers.dev/**', route => route.abort());
  return context.newPage();
}

async function probe(page) {
  stage = '공개 Worker 응답';
  const home = await page.goto(origin + '/', {waitUntil:'domcontentloaded'});
  assert.equal(new URL(page.url()).origin, origin);
  const info = await page.evaluate(async () => {
    const [health, imports] = await Promise.all([fetch('/health'), fetch('/pdf-imports')]);
    const parse = async response => (await response.json().catch(() => null));
    const body = await parse(health);
    return {healthStatus:health.status, importsStatus:imports.status,
      ready:body?.status==='ready' && body?.r2Binding===true,
      archive:body?.firebaseProject==='mnm-textbook-test' && body?.textbookArchiveOnly===true && body?.binding==='TEXTBOOK_BUCKET' && body?.ai===false};
  });
  assert.equal(info.healthStatus, 200);
  assert(info.ready);
  console.log(`공개 브라우저 확인 · / ${home.status()} · /health ${info.healthStatus} · /pdf-imports ${info.importsStatus} · R2 준비 응답`);
  const ready = info.archive && info.importsStatus===401 && (home.headers()['content-type']||'').startsWith('text/html');
  if (!ready) console.log('교재 서재와 인증이 적용된 PDF API의 배포 확인이 필요합니다.');
  return ready;
}

async function openApp(browser) {
  const page = await newPage(browser);
  await page.goto(origin + '/', {waitUntil:'domcontentloaded'});
  await page.waitForFunction(({project,origin}) => window.firebase?.apps.length && firebase.app().options.projectId===project &&
    typeof PHOTO_API_BASE!=='undefined' && PHOTO_API_BASE===origin, {project,origin});
  return page;
}

async function openDirector(browser) {
  const page = await openApp(browser);
  await page.locator('#loginScreen').waitFor();
  await page.locator('#emailInput').fill(process.env.MNM_TEST_DIRECTOR_EMAIL);
  await page.locator('#pwInput').fill(process.env.MNM_TEST_DIRECTOR_PASSWORD);
  await page.getByRole('button',{name:'원장 모드로 입장',exact:true}).click();
  await page.waitForFunction(() => fauth.currentUser?.uid===DIRECTOR_UID && session?.mode==='director');
  await page.locator('#navItems .nav-item').filter({hasText:'교재 서재'}).click();
  await page.waitForFunction(() => textbookShelf.loaded || textbookShelf.error);
  assert.equal(await page.evaluate(() => Boolean(textbookShelf.error)), false);
  return page;
}

function fileRow(page, filename) {
  return page.locator('#textbookShelfFiles li').filter({has:page.getByText(filename,{exact:true})});
}

async function upload(page, label, file, succeeds = true) {
  await page.getByLabel(label,{exact:true}).setInputFiles(file);
  await page.locator('#textbookShelfStatus').filter({hasText:succeeds ? /^1\/1/ : /^0\/1/}).waitFor();
}

async function downloadPreviewPath(page, filename) {
  const [result] = await Promise.all([page.waitForEvent('download'),fileRow(page,filename).getByRole('button',{name:'비공개 원본 받기'}).click()]);
  return result.path();
}

async function download(page, file) {
  const received = await readFile(await downloadPreviewPath(page,file.name));
  assert(received.equals(file.buffer) && sha256(received)===sha256(file.buffer));
}

async function runUploads(browser) {
  stage = '테스트 원장 로그인과 교재 서재 연결';
  let page = await openDirector(browser);
  await page.getByRole('button',{name:'교재 등록',exact:true}).click();
  await page.locator('form.textbook-form').getByLabel('교재명').fill(runPrefix);
  await page.getByRole('button',{name:'교재 정보 저장',exact:true}).click();
  const book = page.locator('#textbookShelfCards').getByRole('button',{name:new RegExp(runPrefix)});
  await book.waitFor();
  await page.getByText('PDF 원본 보관 모드',{exact:true}).waitFor();
  console.log('PASS 테스트 원장 로그인 및 교재 서재 등록');

  const file = (name, buffer) => ({name,mimeType:'application/pdf',buffer});
  const problems = file('preview-questions.pdf',await fixture('sample-cid-ko-noanswer.pdf'));
  const teacher = file('preview-teacher.pdf',await fixture('sample-teacher-annotations.pdf'));
  const answers = file('preview-answers.pdf',await fixture('sample-problems.pdf'));
  const questionLabel = '문제 PDF 일괄 등록', answerLabel = '정답 PDF 일괄 등록';
  stage = '학생용·교사용 PDF 개별 등록 및 중복 방지';
  await upload(page,questionLabel,problems);
  await page.getByLabel('정답 자료 형태',{exact:true}).selectOption('teacher');
  await upload(page,answerLabel,teacher);
  await page.getByLabel('정답 자료 형태',{exact:true}).selectOption('teacher');
  await upload(page,answerLabel,{...teacher,name:'preview-teacher-renamed.pdf'});
  assert.equal(await fileRow(page,'preview-teacher-renamed.pdf').count(),0);
  assert.match(await fileRow(page,problems.name).innerText(),/문제 PDF/);
  assert.match(await fileRow(page,teacher.name).innerText(),/교사용 PDF/);
  console.log('PASS 학생용·교사용 개별 보관, 파일명 변경 중복 방지');

  stage = '원본 조각 전송 중단 및 재시도';
  let failedJob;
  await page.route(`${origin}/pdf-imports/*/source-part/1`,async route => {
    failedJob = new URL(route.request().url()).pathname.split('/')[2];
    return route.fulfill({status:503,json:{ok:false,error:'Synthetic acceptance-test interruption'}});
  });
  await page.getByLabel('정답 자료 형태',{exact:true}).selectOption('answers');
  await upload(page,answerLabel,answers,false);
  assert.match(failedJob,/^[a-f0-9]{64}$/);
  const before = await page.evaluate(id => pdfBackgroundApi('/'+id),failedJob);
  assert.equal(before.job.sourceUploaded,false);
  await page.unroute(`${origin}/pdf-imports/*/source-part/1`);
  await upload(page,answerLabel,answers);
  const after = await page.evaluate(id => pdfBackgroundApi('/'+id),failedJob);
  assert(after.job.sourceUploaded && after.job.sourceFingerprintVerified && after.job.assetKind==='answers');
  console.log('PASS 전송 중단 후 실제 Worker에서 동일 작업 복구');

  stage = '새 브라우저 세션의 재다운로드 및 해시';
  await page.context().close();
  page = await openDirector(browser);
  await page.locator('#textbookShelfCards').getByRole('button',{name:new RegExp(runPrefix)}).click();
  for (const original of [problems,teacher,answers]) await download(page,original);
  const stored = await page.evaluate(() => {
    const bookId = textbookSelected().id;
    const teacher = textbookSources(bookId).find(source=>source.assetKind==='teacher');
    return {bookId, jobId:teacher.backgroundJobId, sourceId:teacher.id};
  });
  assert(stored.bookId && stored.jobId && stored.sourceId);
  console.log('PASS 재접속 후 원본 3개 바이트 및 SHA-256 일치');

  stage = '원장 전용 응답 및 비로그인 거부';
  const sourcePath = `/pdf-imports/${stored.jobId}/source`;
  const director = await page.evaluate(async pathname => {
    const token = await fauth.currentUser.getIdToken();
    const response = await fetch(pathname,{headers:{Authorization:`Bearer ${token}`}});
    return {status:response.status,cache:response.headers.get('cache-control')};
  },sourcePath);
  assert.equal(director.status,200);
  assert.match(director.cache,/private.*no-store/);
  assert.equal(await page.evaluate(async pathname => (await fetch(pathname)).status,sourcePath),401);
  console.log('PASS 교사용 원본 원장 허용, 비로그인 401, 비공개 캐시 정책');
  return stored;
}

async function checkStudent(browser, stored) {
  stage = '테스트 학생 로그인과 정답·교재 접근 거부';
  const page = await openApp(browser);
  await page.locator('#tabStudent').click();
  await page.locator('#codeInput').fill(process.env.MNM_TEST_STUDENT_CODE);
  await page.locator('#pinInput').fill(process.env.MNM_TEST_STUDENT_PIN);
  await page.getByRole('button',{name:'내 페이지 열기',exact:true}).click();
  await page.waitForFunction(() => session?.mode==='student' || document.querySelector('#pinSetupBox').style.display==='block');
  if (await page.locator('#pinConfirmInput').isVisible()) {
    await page.locator('#pinConfirmInput').fill(process.env.MNM_TEST_STUDENT_PIN);
    await page.getByRole('button',{name:'내 페이지 열기',exact:true}).click();
  }
  await page.waitForFunction(() => session?.mode==='student' && fauth.currentUser?.isAnonymous);
  const result = await page.evaluate(async ({bookId,jobId,sourceId}) => {
    const token = await fauth.currentUser.getIdToken();
    const status = async pathname => (await fetch(pathname,{headers:{Authorization:`Bearer ${token}`}})).status;
    const readDenied = async pathname => {
      try { await fsdb.doc(pathname).get({source:'server'}); return false; }
      catch (error) { return error.code==='permission-denied'; }
    };
    return Promise.all([status('/pdf-imports'),status(`/pdf-imports/${jobId}/source`),
      readDenied(`textbooks/${bookId}`),readDenied(`problemSources/${sourceId}`)]);
  },stored);
  assert.deepEqual(result,[403,403,true,true]);
  assert.equal(await page.locator('#navItems .nav-item').filter({hasText:'교재 서재'}).count(),0);
  console.log('PASS 학생의 Worker 정답 PDF와 Firestore 교재·원본 메타데이터 접근 차단');
}

function launchPreviewBrowser() {
  const executablePath = process.env.MNM_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  return chromium.launch({executablePath,args:['--no-sandbox'],
    ...(process.env.MNM_BROWSER_PROXY ? {proxy:{server:process.env.MNM_BROWSER_PROXY}} : {})});
}

module.exports = {launchPreviewBrowser,newPage,probe,openDirector,upload,downloadPreviewPath};

if (require.main === module) (async () => {
  const browser = await launchPreviewBrowser();
  try {
    const probePage = await newPage(browser);
    const ready = await probe(probePage);
    if (process.argv.includes('--require-type-learning')) {
      stage = '배포된 유형별 학습완성도 화면';
      await probePage.waitForFunction(() =>
        typeof window.typeLearningPage?.render === 'function' &&
        typeof window.TypeLearningCore?.makeWorksheet === 'function' &&
        document.querySelector('link[href="type-learning.css"]')?.sheet);
      console.log('PASS 테스트 Worker에서 학습완성도 화면과 스타일 로드');
    }
    if (process.argv.includes('--require-class-video')) {
      stage = '배포된 반별 동영상 과제 화면';
      await probePage.waitForFunction(() =>
        window.firebase?.apps[0]?.options.projectId === 'mnm-textbook-test' &&
        typeof openBulkVideoAssign === 'function' &&
        typeof renderClassVideoAssignments === 'function' &&
        typeof watchOwnClassRecords === 'function' &&
        renderClassDetail.toString().includes('동영상 과제 일괄 지정') &&
        renderClassDetail.toString().includes('renderClassVideoStatus'));
      console.log('PASS 테스트 Worker에서 반별 동영상 일괄 지정과 미완료 표시 코드 로드');
    }
    await probePage.context().close();
    if (process.argv.includes('--probe')) {
      if (!ready && process.argv.includes('--require-deployed')) process.exitCode = 1;
      return;
    }
    if (!ready || !process.env.MNM_TEST_DIRECTOR_EMAIL || !process.env.MNM_TEST_DIRECTOR_PASSWORD) {
      console.log('대기 · 테스트 Worker·Firebase 배포와 원장 로그인 연결 필요');
      process.exitCode = 2;
      return;
    }
    const stored = await runUploads(browser);
    if (!process.env.MNM_TEST_STUDENT_CODE || !process.env.MNM_TEST_STUDENT_PIN) {
      console.log('대기 · 테스트 학생 로그인 연결 필요');
      process.exitCode = 2;
      return;
    }
    await checkStudent(browser,stored);
  } finally { await browser.close(); }
})().catch(error => {
  // Browser errors may include supplied input text or request headers.
  const browserError = stage==='공개 Worker 응답' ? error.message?.match(/net::ERR_[A-Z_]+/)?.[0] : undefined;
  console.error(`실패 · ${stage} · ${browserError || error.name}`);
  process.exitCode = 1;
});
