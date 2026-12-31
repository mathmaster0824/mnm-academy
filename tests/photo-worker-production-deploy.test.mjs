import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {deployPhotoWorker} from '../scripts/deploy-photo-worker-production.mjs';

const source = await readFile(new URL('../worker/mnm-photo-api.js', import.meta.url));
const version = source.toString().match(/const PDF_JOB_VERSION = '([^']+)'/)[1];
const old = 'ee91ca1d-0374-4ee9-90a3-0ffb9d21769f';
const next = 'ccdf2a12-a3d0-4416-acdb-97c5becc4545';
const concurrent = '1f54c29b-d2fd-43f5-9597-ba7f5f7d2ecd';
const fixtures = {
  bindings: [
    {name: 'AI', type: 'ai'},
    {name: 'PHOTOS', type: 'r2_bucket', bucket_name: 'mnm-private-photos'},
    {name: 'EXISTING_SECRET', type: 'secret_text'},
  ],
  script_runtime: {compatibility_date: '2026-11-14', compatibility_flags: ['nodejs_compat'], usage_model: 'standard'},
};

function simulate({publicBucket = false, publicCustom = false, expires = false, authDenied = false,
  mismatch = false, race = false, broken = false, unlocked = false, aiPolicy = 'UNSET', changeDuringSmoke = false, alreadyLive = false} = {}) {
  let deployed = alreadyLive ? next : old;
  let number = 0;
  const writes = [];
  const published = [];
  const calls = [];
  const logs = [];
  const api = result => Response.json({success: true, result});
  const token = 'this-is-a-synthetic-token';
  const opts = {
    account: '3'.repeat(32), token, source, operation: 'deploy', log: message => logs.push(message), sleep: async () => {},
    async request(url, options) {
      const {origin, pathname, search} = new URL(url);
      const method = options.method || 'GET';
      calls.push({origin, pathname, method});
      assert.equal(options.redirect, 'error');
      if (origin === 'https://mnm-photo-api.jihagondu.workers.dev') {
        assert.equal(options.headers, undefined);
        if (pathname === '/health') {
          return Response.json({ok: true, service: 'mnm-photo-api', firebaseProject: 'math-master-6a888',
            binding: 'PHOTOS', storage: 'R2', ai: true, authRequired: true, pdfSchedulerReady: true,
            pdfBackgroundSupported: true, pdfMultipartSupported: true,
            workerVersion: deployed === old ? 'old-worker' : version,
            textbookArchiveOnly: deployed !== old, textbookSeparatedRolesSupported: deployed !== old,
            textbookDeferredPageCount: deployed !== old, ...(deployed !== old && {aiPolicy})});
        }
        if (changeDuringSmoke && deployed === next) { deployed = concurrent; number++; }
        if (pathname === '/photo') return new Response(null, {status: broken ? 404 : /source\.pdf$/.test(search) ? 400 : unlocked ? 404 : 401});
        assert.match(pathname, /^\/pdf-imports(?:\/[0-9]{64}\/source)?$/);
        return new Response(null, {status: 401});
      }
      assert.equal(origin, 'https://api.cloudflare.com');
      assert.equal(options.headers.authorization, `Bearer ${token}`);
      assert(pathname.startsWith(`/client/v4/accounts/${opts.account}/`));
      const route = pathname.split(`/accounts/${opts.account}`)[1];
      const worker = '/workers/scripts/mnm-photo-api';
      const bucket = '/r2/buckets/mnm-private-photos';
      if (method !== 'GET') writes.push({route, options});
      if (route === '/workers/subdomain') return api({subdomain: 'jihagondu'});
      if (route === `${worker}/subdomain`) return api({enabled: true, previews_enabled: false});
      if (route === `${worker}/schedules`) return api({schedules: [{cron: '* * * * *'}]});
      if (route === `${bucket}/domains/managed`) {
        if (authDenied) return Response.json({success: false, errors: [{code: 10000, message: token}]}, {status: 403});
        return api({enabled: publicBucket});
      }
      if (route === `${bucket}/domains/custom`) return api({domains: publicCustom ? [{enabled: true}] : []});
      if (route === `${bucket}/lifecycle`) return api({rules: expires ? [{enabled: true, conditions: {prefix: '_pdf-import/'},
        deleteObjectsTransition: {condition: {type: 'Age', maxAge: 300}}}] : []});
      if (route === `${worker}/versions` && method === 'POST') {
        assert.equal(search, '?bindings_inherit=strict');
        return api({id: next});
      }
      if (route === `${worker}/versions/${old}`) return api({id: old, resources: fixtures});
      if (route === `${worker}/versions/${next}`) {
        if (race) { deployed = concurrent; number++; }
        const resources = mismatch ? {...fixtures, bindings: fixtures.bindings.slice(0, 2)} : fixtures;
        return api({id: next, resources, annotations: alreadyLive ? {'workers/message':
          `mnm-academy Worker SHA-256 ${createHash('sha256').update(source).digest('hex')}`} : {}});
      }
      if (route === `${worker}/deployments`) {
        if (method === 'POST') {
          const payload = JSON.parse(options.body);
          assert.equal(search, '');
          assert.equal(payload.strategy, 'percentage');
          assert.equal(payload.versions[0].percentage, 100);
          deployed = payload.versions[0].version_id;
          published.push(deployed);
          return api({id: `deployment-${++number}`});
        }
        return api({deployments: [{id: `deployment-${number}`, versions: [{version_id: deployed, percentage: 100}]}]});
      }
      assert.fail(`Unexpected endpoint ${route}`);
    },
  };
  return {opts, writes, published, calls, logs};
}

test('verification checks existing Worker, cron and private R2 without writes', async () => {
  const run = simulate();
  await deployPhotoWorker({...run.opts, operation: 'verify'});
  assert.equal(run.writes.length, 0);
  assert(run.calls.some(call => call.pathname.endsWith('/lifecycle')));
});

test('deployment stages the exact repo module, copies declared bindings and inherits existing secrets', async () => {
  const run = simulate();
  await deployPhotoWorker(run.opts);
  assert.deepEqual(run.published, [next]);
  assert.equal(run.writes.length, 2);
  const form = run.writes[0].options.body;
  assert.deepEqual(Buffer.from(await form.get('mnm-photo-api.js').arrayBuffer()), source);
  const metadata = JSON.parse(form.get('metadata'));
  assert.equal(metadata.compatibility_date, fixtures.script_runtime.compatibility_date);
  assert.deepEqual(metadata.bindings, [fixtures.bindings[0],
    {name: 'EXISTING_SECRET', type: 'inherit', version_id: old}, fixtures.bindings[1]]);
});

test('public R2, applicable expiration or missing permission blocks all writes', async () => {
  for (const [flag, message] of [
    ['publicBucket', /public URL/], ['publicCustom', /custom domains/], ['expires', /expiration rule/],
    ['authDenied', /HTTP 403, API 10000/],
  ]) {
    const run = simulate({[flag]: true});
    await assert.rejects(deployPhotoWorker(run.opts), error => message.test(error.message) && !error.message.includes(run.opts.token));
    assert.equal(run.writes.length, 0);
  }
});

test('a changed binding or concurrent traffic shift blocks promotion', async () => {
  for (const [flag, message] of [['mismatch', /staged version did not preserve/], ['race', /traffic changed/]]) {
    const run = simulate({[flag]: true});
    await assert.rejects(deployPhotoWorker(run.opts), message);
    assert.deepEqual(run.published, []);
  }
});

test('a failed public protection check restores the previous Worker version', async () => {
  const run = simulate({broken: true});
  await assert.rejects(deployPhotoWorker(run.opts), /Unauthenticated access/);
  assert.deepEqual(run.published, [next, old]);
  assert(run.logs.some(message => message.includes(`Restored previous Worker version ${old}`)));
});

test('open textbook images or a changed AI policy restore the previous Worker version', async () => {
  for (const [state, message] of [[{unlocked: true}, /open without a login/], [{aiPolicy: 'OFF'}, /changed the AI policy/]]) {
    const run = simulate(state);
    await assert.rejects(deployPhotoWorker(run.opts), message);
    assert.deepEqual(run.published, [next, old]);
  }
});

test('rollback leaves a deployment from another actor in place', async () => {
  const run = simulate({changeDuringSmoke: true, broken: true});
  await assert.rejects(deployPhotoWorker(run.opts), /not active yet/);
  assert.deepEqual(run.published, [next]);
});

test('rerunning an already deployed source verifies without creating another version', async () => {
  const run = simulate({alreadyLive: true});
  await deployPhotoWorker(run.opts);
  assert.equal(run.writes.length, 0);
});
