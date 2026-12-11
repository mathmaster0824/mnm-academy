import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {Script} from 'node:vm';

const run = promisify(execFile);
const cloudflareEnv = {CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'synthetic-cloudflare-token'};
const activeDirector = 'synthetic-test-director';

function withMock(script, args, env, implementation) {
  const source = `globalThis.fetch = ${implementation.toString()};`;
  const mock = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  return run(process.execPath, ['--import',mock,script,...args], {env:{...process.env,...env}});
}

async function cloudflareFetch(url, options) {
  if (!url.startsWith(`https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/`) ||
      options.method || options.headers.authorization !== 'Bearer synthetic-cloudflare-token') {
    throw new Error('Unexpected Cloudflare request');
  }
  const path = new URL(url).pathname.split('/').slice(5).join('/');
  const results = {
    'workers/subdomain': {subdomain:process.env.MNM_MOCK_SUBDOMAIN || 'jihagondu'},
    'workers/scripts/mnm-textbook-test-api/settings': {bindings:[{type:'r2_bucket',name:'TEXTBOOK_BUCKET',
      bucket_name:process.env.MNM_MOCK_BUCKET || 'mnm-textbook-test'}]},
    'r2/buckets/mnm-textbook-test/domains/managed': {enabled:process.env.MNM_MOCK_PUBLIC === '1'},
    'r2/buckets/mnm-textbook-test/domains/custom': {domains:[]},
  };
  if (!(path in results)) throw new Error('Unexpected test API path');
  return Response.json({success:true,result:results[path]});
}

test('preflight accepts the existing test Worker and private test R2 bucket', async () => {
  await withMock('scripts/check-textbook-test-cloudflare.mjs',[],cloudflareEnv,cloudflareFetch);
});

test('preflight rejects another Worker account, bucket and public R2 URL', async () => {
  for (const scenario of [{MNM_MOCK_SUBDOMAIN:'another-account'},{MNM_MOCK_BUCKET:'another-bucket'},{MNM_MOCK_PUBLIC:'1'}]) {
    await assert.rejects(withMock('scripts/check-textbook-test-cloudflare.mjs',[],{...cloudflareEnv,...scenario},cloudflareFetch),
      error => error.code === 1 && /does not match|public URL disabled/.test(error.stderr));
  }
});

async function firebaseFetch(url, options) {
  if (url !== 'https://identitytoolkit.googleapis.com/v1/projects/mnm-textbook-test/accounts:lookup' ||
      options.method !== 'POST' || options.headers.authorization !== 'Bearer synthetic-google-token' ||
      JSON.parse(options.body).localId.join() !== 'synthetic-test-director') {
    throw new Error('Unexpected Firebase request');
  }
  return Response.json({users:[{localId:'synthetic-test-director',disabled:process.env.MNM_MOCK_DISABLED === '1'}]});
}

test('OIDC packager verifies an enabled test UID and leaves credentials out of the bundle', async t => {
  const scratch = await mkdtemp(join(tmpdir(),'mnm-ci-test-'));
  t.after(() => rm(scratch,{recursive:true,force:true}));
  const cli = join(scratch,'firebase');
  await writeFile(cli, `#!/usr/bin/env node
const [action,...args] = process.argv.slice(2);
if (args[args.indexOf('--project')+1] !== 'mnm-textbook-test' || process.env.MNM_FIREBASE_ACCESS_TOKEN) process.exit(7);
const appId = '1:1234:web:abcdef';
const result = action === 'apps:list' ? [{appId}] : {sdkConfig:{appId, projectId:'mnm-textbook-test',
  authDomain:'mnm-textbook-test.firebaseapp.com', apiKey:'AIza'+'Z'.repeat(35)}};
console.log(JSON.stringify({status:'success',result}));
`,{mode:0o700});
  const env = {MNM_FIREBASE_CLI:cli,MNM_TEST_DIRECTOR_UID:activeDirector,MNM_FIREBASE_ACCESS_TOKEN:'synthetic-google-token',
    MNM_TEST_DIRECTOR_EMAIL:'',MNM_TEST_DIRECTOR_PASSWORD:''};
  const bundle = join(scratch,'bundle');
  await withMock('scripts/prepare-textbook-test.mjs',[bundle],env,firebaseFetch);
  const rules = await readFile(join(bundle,'firebase/firestore.rules'),'utf8');
  const html = await readFile(join(bundle,'public/index.html'),'utf8');
  const worker = JSON.parse(await readFile(join(bundle,'wrangler.json'),'utf8'));
  assert.match(rules,new RegExp(activeDirector));
  assert.doesNotMatch(rules+html,/synthetic-google-token|math-master-6a888/);
  assert.match(rules,/coll != 'typeLearningPreview'/);
  assert.match(html,/<script src="type-learning-page\.js"><\/script>/);
  assert.match(html,/<script src="book-completion\.js"><\/script>/);
  assert.match(html,/await window\.BookCompletion\.complete\(stuId,trackId,date\)/);
  assert.match(html,/BACKUP_MAP_COLS=\['bookCompletionReports'/);
  assert.match(html,/<script src="exam-integration-page\.js"><\/script>/);
  assert.match(html,/<script src="school-exam-page\.js"><\/script>\s*<\/body>/);
  assert.match(html,/if\(v==='schoolAnalysis'\) addArray\('schoolExams'\)/);
  assert.match(rules,/\/schoolExamPapers\/\{paperId\} \{ allow read: if isDirector\(\)/);
  assert.match(html,/function problemPdfCompactChoiceAnswerTable\(/);
  assert.match(html,/function problemPdfExamRegionTop\(/);
  for (const [,inline] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(inline);
  assert.equal(worker.name,'mnm-textbook-test-api');
  assert.deepEqual(worker.r2_buckets,[{binding:'TEXTBOOK_BUCKET',bucket_name:'mnm-textbook-test'}]);
  await assert.rejects(withMock('scripts/prepare-textbook-test.mjs',[join(scratch,'rejected')],
    {...env,MNM_MOCK_DISABLED:'1'},firebaseFetch), error => error.code === 1 && /enabled user/.test(error.stderr));
});
