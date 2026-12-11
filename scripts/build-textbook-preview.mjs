import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const repo = fileURLToPath(new URL('../', import.meta.url));
const revision = 'c8112b7d6df42848b1d2d74bdd08c5cda359a31c';
const productionProject = 'math-master-6a888';
const productionWorker = 'mnm-photo-api';
const productionBucket = 'mnm-private-photos';
const previewBinding = 'TEXTBOOK_BUCKET';
const previewAssets = new Set(['book-tracker.js','book-tracker-areas.js','book-tracker-print.js',
  'textbook-shelf.js','textbook-catalog.js','textbook-answer-material.js','pdf-background-import.js','problem-auto-audit.js']);
const typeLearningScripts = ['type-learning-core.js','type-learning-store.js','type-learning-page.js'];
const examIntegrationScripts = ['exam-integration-core.js','exam-integration-store.js','exam-integration-page.js'];
const schoolExamScripts = ['school-exam-core.js','school-exam-store.js','school-exam-print.js','school-exam-page.js'];
const previewScripts = [...typeLearningScripts,'book-completion.js',...examIntegrationScripts,...schoolExamScripts];
const storageName = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const webFields = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId'];
const run = promisify(execFile);

async function source(file) {
  const { stdout } = await run('git', ['show', `${revision}:${file}`], { cwd: repo, encoding: 'buffer' });
  return stdout;
}

async function build(configPath, outputPath) {
  const { firebase, directorUid, workerName, bucketName } = JSON.parse(readFileSync(configPath, 'utf8'));
  const projectId = firebase?.projectId;
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || projectId === productionProject) {
    throw new Error('Set a separate Firebase test project ID.');
  }
  if (typeof workerName !== 'string' || !storageName.test(workerName) || workerName === productionWorker ||
      typeof bucketName !== 'string' || !storageName.test(bucketName) || bucketName === productionBucket) {
    throw new Error('Set a separate Worker name and R2 bucket name.');
  }
  if (typeof directorUid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(directorUid)) {
    throw new Error('Set the Firebase test director UID.');
  }

  const html = await source('index.html');
  const workerBuffer = readFileSync(resolve(repo,'worker/mnm-photo-api.js'));
  const index = html.toString();
  const liveIndex = readFileSync(resolve(repo,'index.html'),'utf8');
  const applicationSections = [
    /async function ensureClassDateData\([\s\S]*?(?=async function setClassDate\()/,
    /function attachRoleListeners\(\)\{[\s\S]*?(?=  \/\/ 숙제: 원장은 학생별)/,
    /function clearViewListeners\(\)\{[\s\S]*?(?=function attachDirectorViewListeners\()/,
    /async function syncStudentRecordsForClassKey\([\s\S]*?(?=\/\/ 예전 기록 전부 옮기기)/,
    /\/\/ 학생(?:: 자기 사본|은 본인 사본만 구독한다)[\s\S]*?(?=\/\* ---------------- RENDER DISPATCH)/,
    /async function seedDefaultAttendance\([\s\S]*?(?=function renderClassDetail\()/,
    /function renderClassRow\([\s\S]*?(?=async function assignStudent\()/,
    /function renderStudentDetail\([\s\S]*?(?=\/\/ ===== 영상 숙제 필기)/,
    /\/\/ ===== 영상 숙제 필기[\s\S]*?(?=\/\* ---------------- 엽전\(온라인\))/,
    /function renderStudentHomeworkPage\([\s\S]*?(?=\/\/ 숙제 인증은 "이번 주 숙제")/,
    /  <div class="card">\n    <h3[^>]*>📖 반 전체 교재 일괄 등록<\/h3>[\s\S]*?(?=\n\n  <div class="card">)/,
    /function renderAddTrackForm\(stuId\)\{[\s\S]*?(?=async function toggleTrackUnit\()/,
    /function renderPracticeTracks\(stuId, date\)\{[\s\S]*?(?=function renderOneTrack\()/,
    /function renderOneTrack\(stuId, track, date\)\{[\s\S]*?(?=\/\/ 교재 묶음)/,
    /async function markTrackDone\(stuId, trackId, date\)\{[\s\S]*?(?=function removeTrack\()/,
    /async function applyBulkTrack\(clsId, btn\)\{[\s\S]*?(?=async function applyBulk\()/,
    /function startNewExamMaker\(\)\{[\s\S]*?(?=function printExamPaper\()/,
    /function renderSchoolExamHistoryTable\(stuId,[\s\S]*?(?=function normalizeSchoolExamDate\()/,
    /function (?:problemPdfExamRegionTop\(plan,label\)\{[\s\S]*?\nfunction )?problemPdfBuildRegions\(plans\)\{[\s\S]*?(?=function problemPdfConceptExamples\()/,
    /async function problemPdfPagePlan\(page,pageNo\)\{[\s\S]*?(?=async function problemPdfPlanDocument\()/,
    /function problemPdfGroupAnswerRows\(items\)\{[\s\S]*?(?=\/\/ 한 칸의 답이 여러 text item)/,
    /async function problemPdfExtractAnswerCandidates\(pdf,[\s\S]*?(?=function problemPdfPairedRole\()/,
    /const ANSWER_WRONG_REASONS = [\s\S]*?(?=function renderStudentHomeworkPage\()/,
  ];
  let assignmentIndex = index;
  for (const section of applicationSections) {
    const current = liveIndex.match(section)?.[0];
    if (!current || !section.test(index)) throw new Error(`A preview application section is missing (${section.source}).`);
    assignmentIndex = assignmentIndex.replace(section, () => current);
  }
  const bookmarkScripts = liveIndex.match(/<script src="book-tracker-areas\.js"><\/script>\n<script src="book-tracker-print\.js[^"]*"><\/script>\n<script src="book-tracker\.js[^"]*"><\/script>/)?.[0];
  if (!bookmarkScripts) throw new Error('The current bookmark scripts are missing.');
  const productionWebPattern = /const firebaseConfig = \{[\s\S]*?\n\};/;
  const productionWeb = index.match(productionWebPattern)?.[0];
  const productionUid = index.match(/const DIRECTOR_UID = '([^']+)';/)?.[1];
  const productionApi = index.match(/const PHOTO_API_BASE = '(https:\/\/[^']+)';/)?.[1];
  if (!productionWeb || !productionUid || !productionApi || directorUid === productionUid) {
    throw new Error('The preview needs its own director UID and the pinned application configuration.');
  }
  if (firebase.authDomain !== `${projectId}.firebaseapp.com` ||
      !/^AIza[a-zA-Z0-9_-]{35}$/.test(firebase.apiKey) ||
      !/^1:\d+:web:[a-f0-9]+$/.test(firebase.appId)) {
    throw new Error('Use the Firebase test Web app configuration from Project settings.');
  }
  if (firebase.messagingSenderId && firebase.messagingSenderId !== firebase.appId.split(':')[1]) {
    throw new Error('Firebase test app ID and sender ID must identify the same project number.');
  }
  if (firebase.storageBucket && ![`${projectId}.appspot.com`, `${projectId}.firebasestorage.app`].includes(firebase.storageBucket)) {
    throw new Error('Omit the optional storageBucket or use the Firebase test project bucket.');
  }
  const webConfig = Object.fromEntries(webFields.filter(key => typeof firebase[key] === 'string').map(key => [key, firebase[key]]));
  const productionValues = [...productionWeb.matchAll(/:\s*"([^"]+)"/g)].map(match => match[1]);
  if (productionValues.includes(firebase.appId.split(':')[1]) ||
      Object.values(webConfig).some(value => productionValues.includes(value))) {
    throw new Error('The Firebase Web app settings contain a production value.');
  }

  const safeWebConfig = JSON.stringify(webConfig, null, 2).replaceAll('<', '\\u003c');
  const navAnchor = "  {id:'bookTracker',";
  const viewAnchor = "      case 'bookTracker':";
  const examView = "      case 'examMaker': html+=renderExamMaker(); break;";
  if (![navAnchor,viewAnchor,examView].every(anchor=>assignmentIndex.includes(anchor))) {
    throw new Error('The preview Type learning navigation target is missing.');
  }
  const app = assignmentIndex
    .replace(productionWebPattern, () => `const firebaseConfig = ${safeWebConfig};`)
    .replace(`const DIRECTOR_UID = '${productionUid}';`, `const DIRECTOR_UID = '${directorUid}';`)
    .replace(`const PHOTO_API_BASE = '${productionApi}';`, 'const PHOTO_API_BASE = window.location.origin;')
    .replace(/<script src="textbook-shelf\.js[^\"]*"><\/script>/,
      '<script src="textbook-shelf.js?v=20261208-metadata"></script>\n<script src="textbook-catalog.js?v=20261208-metadata"></script>')
    .replace('<script src="problem-auto-audit.js"></script>', '<script src="problem-auto-audit.js?v=20261208-batch-review"></script>')
    .replace('<script src="textbook-answer-material.js"></script>', '<script src="textbook-answer-material.js?v=20261208-evidence"></script>')
    .replace(/<script src="pdf-background-import\.js[^\"]*"><\/script>/, '<script src="pdf-background-import.js?v=2026-12-02-archive"></script>')
    .replace(/<script src="book-tracker\.js[^"]*"><\/script>/, () => bookmarkScripts)
    .replace('  const unassigned = db.students.filter(s=>!(cls.studentIds||[]).includes(s.id)',
      '  const videoStatus = renderClassVideoStatus(cls,date,students);\n  const unassigned = db.students.filter(s=>!(cls.studentIds||[]).includes(s.id)')
    .replace('        <button class="btn sm outline" onclick="toggleDayGroup(',
      () => '        <button type="button" class="btn sm gold" onclick="openBulkVideoAssign(\'${cls.id}\',\'${date}\')">동영상 과제 일괄 지정</button>\n        <button class="btn sm outline" onclick="toggleDayGroup(')
    .replace(/(onclick="promptNewStudentToClass[^\n]+\n    <\/div>)/, '$1\n    ${videoStatus}')
    .replace(navAnchor, `  {id:'typeLearning', label:'유형별 학습완성도', icon:'🚦', group:'자료'},\n${navAnchor}`)
    .replace(viewAnchor, `      case 'typeLearning': html+=window.typeLearningPage?.render() || ''; break;\n${viewAnchor}`)
    .replace("case 'monthlyReport': html+=renderMonthlyReports(); break;",
      "case 'monthlyReport': html+=renderMonthlyReports()+(window.typeLearningPage?.renderMonthlyEvidence(mrState().open,mrState().month)||''); break;")
    .replace(/const BACKUP_MAP_COLS=\[/, "const BACKUP_MAP_COLS=['bookCompletionReports',")
    .replace(/(<div class="class-field"><label>일일테스트<\/label>.*?)<\/div>/,
      '$1<button type="button" class="btn sm outline" data-student="${escapeHtml(s.id)}" onclick="typeLearningPage.openForDaily(this.dataset.student)">일일테스트용 학습지</button></div>')
    .replace(examView, "      case 'examMaker': html+=renderExamMaker()+(window.examIntegration?.render() || ''); break;")
    .replace(/(  \{id:'schoolExams',[^\n]+\n)/, "$1  {id:'schoolAnalysis', label:'내신분석소', icon:'▤', group:'기록 · 보고'},\n")
    .replace("      case 'schoolExams': html+=renderSchoolExams(); break;", "      case 'schoolExams': html+=renderSchoolExams(); break;\n      case 'schoolAnalysis': html+=window.schoolExamAnalysis?.render() || ''; break;")
    .replace(/(  if\(v==='schoolExams' \|\| v==='students' \|\| v==='feedback'\)\{[^}]+\n  \})/, "$1\n  if(v==='schoolAnalysis') addArray('schoolExams');")
    .replace(/(async function logout\(\)\{)/, '$1\n  window.schoolExamAnalysis?.reset();')
    .replace('</head>', '<link rel="stylesheet" href="type-learning.css">\n<link rel="stylesheet" href="exam-integration.css">\n<link rel="stylesheet" href="school-exam.css">\n</head>')
    .replace(/<\/body>\s*<\/html>\s*$/, end =>
      previewScripts.map(file=>`<script src="${file}"></script>`).join('\n')+'\n'+end);
  const workerSource = workerBuffer.toString();
  const jobTextbook = "const textbookId=body.textbookId||'';";
  if (!workerSource.includes(jobTextbook)) throw new Error('The pinned Worker textbook route is missing.');
  const worker = workerSource
    .replaceAll(productionUid, directorUid)
    .replaceAll(productionProject, projectId)
    .replace(`R2 버킷 ${productionBucket}, AI = Workers AI, (선택) FIREBASE_PROJECT_ID`, `테스트 R2 버킷 ${bucketName}, FIREBASE_PROJECT_ID`)
    .replaceAll('PHOTOS', previewBinding)
    .replace(`binding: "${previewBinding}",`, `binding: "${previewBinding}",\n        r2Binding: true,\n        status: 'ready',`)
    .replace(jobTextbook, `${jobTextbook}\n    if(!textbookId)return json({ok:false,error:'교재 서재에서 원본을 등록해주세요.'},400,corsHeaders);`);
  const fallbackRule = '    match /{coll}/{rest=**} {\n      allow read, write: if isDirector();\n    }';
  const testRules = readFileSync(resolve(repo,'firestore.rules'),'utf8').replaceAll(productionUid,directorUid);
  if (!testRules.includes(fallbackRule)) throw new Error('The preview Firestore fallback rule has changed.');
  const previewTypeRules = readFileSync(resolve(repo,'preview/type-learning.rules'),'utf8');
  const rules = testRules.replace(fallbackRule, () => previewTypeRules +
    fallbackRule.replace('if isDirector();', "if coll != 'typeLearningPreview' && isDirector();"));
  const wrapper = `import archive from './mnm-photo-api.mjs';

const expectedProject = ${JSON.stringify(projectId)};

export default {
  async fetch(request, env) {
    if (env.FIREBASE_PROJECT_ID !== expectedProject || env.TEXTBOOK_ARCHIVE_ONLY !== '1' || !env.${previewBinding} || env.AI) {
      return Response.json({ ok: false, error: 'Invalid textbook preview bindings' }, { status: 503 });
    }
    const path = new URL(request.url).pathname;
    if (path === '/health' && request.method === 'GET') return archive.fetch(request, env);
    if (path === '/pdf-imports' || path.startsWith('/pdf-imports/')) {
      if (request.method === 'POST' && /^\\/pdf-imports\\/[^/]+\\/(?:pages|start|retry-pages|retry|imported)(?:\\/|$)/.test(path)) {
        return Response.json({ ok: false, code: 'textbook_archive_only' }, { status: 409 });
      }
      return archive.fetch(request, env);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
`;

  for (const content of [app, worker, rules, wrapper]) {
    if ([...productionValues, productionUid, productionApi, productionBucket].some(value => content.includes(value))) {
      throw new Error('A production connection remains in the preview bundle.');
    }
  }
  const output = resolve(outputPath);
  const files = {
    'public/index.html': app,
    'firebase/firestore.rules': rules,
    'firebase/firebase.json': JSON.stringify({
      firestore: { rules: 'firestore.rules' },
      emulators: { firestore: { host: '127.0.0.1', port: 18199 } },
    }, null, 2) + '\n',
    'firebase/.firebaserc': JSON.stringify({ projects: { default: projectId } }, null, 2) + '\n',
    'mnm-photo-api.mjs': worker,
    'preview-worker.mjs': wrapper,
    'wrangler.json': JSON.stringify({
      name: workerName,
      main: 'preview-worker.mjs',
      compatibility_date: '2026-01-01',
      workers_dev: true,
      preview_urls: false,
      assets: { directory: './public', binding: 'ASSETS', run_worker_first: true },
      r2_buckets: [{ binding: previewBinding, bucket_name: bucketName }],
      vars: { FIREBASE_PROJECT_ID: projectId, TEXTBOOK_ARCHIVE_ONLY: '1' },
    }, null, 2) + '\n',
  };
  const assets = [...app.matchAll(/<script src="([\w.-]+\.js)(?:\?[^"\s]+)?"/g)].map(match => match[1]);
  const assetFiles = await Promise.all([...new Set([...assets, 'thumb_base.png'])].map(async file =>
    [`public/${file}`, previewScripts.includes(file) ? readFileSync(resolve(repo,'preview',file)) :
      previewAssets.has(file) ? readFileSync(resolve(repo,file)) : await source(file)]));
  for (const file of ['type-learning.css','exam-integration.css','school-exam.css']) {
    assetFiles.push([`public/${file}`,readFileSync(resolve(repo,'preview',file))]);
  }
  mkdirSync(output);
  mkdirSync(resolve(output, 'public'));
  mkdirSync(resolve(output, 'firebase'));
  for (const [file, content] of [...Object.entries(files), ...assetFiles]) writeFileSync(resolve(output, file), content, { flag: 'wx' });
}

const [configPath, outputPath, ...extra] = process.argv.slice(2);
try {
  if (!configPath || !outputPath || extra.length) {
    throw new Error('Usage: node scripts/build-textbook-preview.mjs <test-config.json> <new-output-directory>');
  }
  await build(configPath, outputPath);
  console.log(`Textbook archive preview candidate built at ${resolve(outputPath)}`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
