import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const workerName = 'mnm-photo-api';
const subdomain = 'jihagondu';
const bucketName = 'mnm-private-photos';
const firebaseProject = 'math-master-6a888';
const workerPath = `/workers/scripts/${workerName}`;
const bucketPath = `/r2/buckets/${bucketName}`;
const healthUrl = `https://${workerName}.${subdomain}.workers.dev`;
const moduleName = 'mnm-photo-api.js';
const versionIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function sameConfiguration(actual, expected, message) {
  // Avoid logging binding values, including any existing plain-text variables.
  assert(JSON.stringify(actual) === JSON.stringify(expected), message);
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
  }
  return value;
}

function versionConfiguration(version) {
  const {bindings, script_runtime: runtime} = version?.resources || {};
  assert(Array.isArray(bindings) && bindings.some(binding =>
    binding.name === 'PHOTOS' && binding.type === 'r2_bucket' && binding.bucket_name === bucketName),
  'The version must use the existing PHOTOS R2 binding.');
  assert(bindings.some(binding => binding.name === 'AI' && binding.type === 'ai'),
    'The existing Workers AI binding is missing.');
  assert(bindings.every(binding => typeof binding.name === 'string' && binding.name) &&
    new Set(bindings.map(binding => binding.name)).size === bindings.length, 'The version binding list is incomplete.');
  assert(/^\d{4}-\d{2}-\d{2}$/.test(runtime?.compatibility_date || ''),
    'Cloudflare did not report the existing runtime compatibility date.');
  assert(!runtime.migration_tag, 'The Worker has a migration history and requires its own deployment configuration.');
  return {
    bindings: bindings.toSorted((a, b) => a.name.localeCompare(b.name)).map(sortKeys),
    runtime: sortKeys({...runtime, compatibility_flags: (runtime.compatibility_flags || []).toSorted()}),
  };
}

export async function deployPhotoWorker({account, token, operation, source, request = fetch, log = console.log, sleep = pause}) {
  assert(/^[0-9a-f]{32}$/i.test(account || '') && token,
    'Set the production account ID and API token in the mnm-photo-production environment.');
  assert(['verify', 'deploy'].includes(operation), 'Choose verify or deploy.');
  const workerVersion = source.toString().match(/^const PDF_JOB_VERSION = '([a-z0-9-]+)';$/m)?.[1];
  assert(workerVersion, 'The release source must declare its Worker version.');
  const release = `mnm-academy Worker SHA-256 ${createHash('sha256').update(source).digest('hex')}`;

  const apiBase = `https://api.cloudflare.com/client/v4/accounts/${account}`;
  const api = async (path, options = {}) => {
    const response = await request(apiBase + path, {
      ...options,
      headers: {...options.headers, authorization: `Bearer ${token}`},
      redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    const body = await response.json().catch(() => null);
    const code = body?.errors?.[0]?.code;
    assert(response.ok && body?.success === true, `Cloudflare ${options.method || 'GET'} ${path} failed (HTTP ${response.status}${Number.isInteger(code) ? `, API ${code}` : ''}).`);
    return body.result;
  };

  const getVersion = id => api(`${workerPath}/versions/${id}`);
  const active = async () => {
    const result = await api(`${workerPath}/deployments`);
    const deployment = result?.deployments?.[0];
    const versions = deployment?.versions;
    assert(deployment?.id && versions?.length === 1 && versions[0].percentage === 100 &&
      versionIdPattern.test(versions[0].version_id), 'The production Worker must have a single active version on 100% of traffic.');
    return {id: deployment.id, version: versions[0].version_id};
  };

  async function serviceConfiguration() {
    const [accountDomain, routes, crons, managed, custom, lifecycle] = await Promise.all([
      api('/workers/subdomain'), api(`${workerPath}/subdomain`), api(`${workerPath}/schedules`),
      api(`${bucketPath}/domains/managed`), api(`${bucketPath}/domains/custom`), api(`${bucketPath}/lifecycle`),
    ]);
    assert(accountDomain?.subdomain === subdomain && routes?.enabled === true, 'The operating workers.dev address does not match.');
    assert(Array.isArray(crons?.schedules) && crons.schedules.length && crons.schedules.every(schedule => schedule.cron),
      'The existing PDF processing schedule could not be verified.');
    assert(managed?.enabled === false && Array.isArray(custom?.domains) && custom.domains.every(domain => domain.enabled === false),
      'The R2 bucket must have its public URL and any custom domains disabled.');
    assert(Array.isArray(lifecycle?.rules), 'The R2 lifecycle could not be verified.');
    const archivePrefixes = ['_pdf-import/jobs/', '_pdf-import/covers/', '_pdf-import/textbook-roles/', 'mnm/director/pdf-import/'];
    assert(!lifecycle.rules.some(rule => {
      if (rule.enabled === false || !rule.deleteObjectsTransition) return false;
      const prefix = rule.conditions?.prefix || '';
      return archivePrefixes.some(archive => archive.startsWith(prefix) || prefix.startsWith(archive));
    }), 'An R2 expiration rule applies to archived originals or their metadata.');
    return sortKeys({routes, schedule: crons.schedules.map(schedule => schedule.cron).sort(), managed, custom, lifecycle});
  }

  const publicGet = path => request(healthUrl + path, {cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000)});
  async function health(expected) {
    const response = await publicGet('/health');
    const body = await response.json().catch(() => null);
    assert(response.ok && body?.ok === true && body.service === workerName && body.firebaseProject === firebaseProject &&
      body.storage === 'R2' && body.binding === 'PHOTOS' && body.ai === true && body.authRequired === true &&
      body.pdfSchedulerReady === true && body.pdfBackgroundSupported === true && body.pdfMultipartSupported === true &&
      typeof body.workerVersion === 'string', 'The production health check failed.');
    if (expected) assert(body.workerVersion === expected, 'The expected Worker version is not serving yet.');
    return body;
  }

  async function smoke() {
    const [body, jobs, original, photo, ...locked] = await Promise.all([
      health(workerVersion), publicGet('/pdf-imports'), publicGet(`/pdf-imports/${'0'.repeat(64)}/source`),
      publicGet('/photo?key=mnm%2Fdirector%2Fpdf-import%2Fdeployment-probe%2Fsource.pdf'),
      ...['problem-bank%2Fproblem-crop%2Fprobe.png', 'problem-bank%2Fproblem-solution%2Fprobe.png', 'office%2Foffice-pdf%2Fprobe.pdf',
        'director%2Fpdf-import%2Fprobe%2Fcrops%2F1.png'].map(key => publicGet('/photo?key=mnm%2F' + key)),
    ]);
    assert(body.textbookArchiveOnly === true && body.textbookSeparatedRolesSupported === true && body.textbookDeferredPageCount === true,
      'The production Worker does not advertise textbook archiving.');
    assert(jobs.status === 401 && original.status === 401 && photo.status === 400,
      'Unauthenticated access to the original PDF or PDF job list was not blocked.');
    assert(locked.every(response => response.status === 401), 'Textbook, problem or answer images open without a login.');
    // 유료 AI 차단은 별도 승인 사항이다. 이 배포로 켜지면 되돌린다.
    assert(body.aiPolicy === 'UNSET' || oldHealth.aiPolicy === body.aiPolicy, 'This release changed the AI policy.');
  }

  async function waitFor(check) {
    for (let attempt = 0; ; attempt++) {
      try { return await check(); }
      catch (error) {
        if (attempt === 9) throw error;
        await sleep(6000);
      }
    }
  }

  const [before, routes, oldHealth] = await Promise.all([active(), serviceConfiguration(), health()]);
  const oldVersion = await getVersion(before.version);
  const previous = versionConfiguration(oldVersion);
  log(`Verified production schedule, existing bindings, private R2 and current Worker version ${before.version}.`);
  if (operation === 'verify') return;
  if (oldVersion.annotations?.['workers/message'] === release) {
    await smoke();
    log('The current source is already deployed and passed the production smoke checks.');
    return;
  }
  assert(oldHealth.workerVersion !== workerVersion, 'Give changed Worker code a new PDF_JOB_VERSION before deploying.');

  const form = new FormData();
  const explicitBindingTypes = new Set(['ai', 'r2_bucket', 'plain_text', 'json']);
  form.set('metadata', JSON.stringify({
    main_module: moduleName,
    ...previous.runtime,
    bindings: previous.bindings.map(binding => explicitBindingTypes.has(binding.type) ? binding :
      {name: binding.name, type: 'inherit', version_id: before.version}),
    annotations: {'workers/message': release},
  }));
  form.set(moduleName, new Blob([source], {type: 'application/javascript+module'}), moduleName);
  const candidate = await api(`${workerPath}/versions?bindings_inherit=strict`, {method: 'POST', body: form});
  assert(versionIdPattern.test(candidate?.id) && candidate.id !== before.version, 'Cloudflare did not return a new Worker version ID.');
  sameConfiguration(versionConfiguration(await getVersion(candidate.id)), previous,
    'The staged version did not preserve the existing bindings or runtime configuration.');
  sameConfiguration(await serviceConfiguration(), routes, 'Production routing, schedule or R2 settings changed during staging.');
  sameConfiguration(await active(), before, 'Production traffic changed during staging. Review the current deployment first.');

  const publish = (id, message) => api(`${workerPath}/deployments`, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({strategy: 'percentage', versions: [{version_id: id, percentage: 100}],
      annotations: {'workers/message': message}}),
  });
  const previousId = before.version;
  log(`Deploying Worker version ${candidate.id}. Previous version for rollback: ${previousId}.`);
  let deployment;
  try {
    deployment = await publish(candidate.id, release);
    await waitFor(async () => {
      assert((await active()).version === candidate.id, 'The staged Worker version is not active yet.');
      await smoke();
    });
    sameConfiguration(await serviceConfiguration(), routes, 'Production routing, schedule or R2 settings changed after deploy.');
    assert((await active()).version === candidate.id, 'Production traffic changed after the deployment checks.');
  } catch (error) {
    const current = await active();
    if (current.version === candidate.id && (!deployment?.id || current.id === deployment.id)) {
      await publish(previousId, 'Restore the previous Worker after a failed production deployment check');
      await waitFor(async () => {
        assert((await active()).version === previousId, 'Rollback version is not active yet.');
        await health(oldHealth.workerVersion);
      });
      log(`Restored previous Worker version ${previousId}.`);
    } else if (current.id !== before.id) {
      log(`Another deployment is active. Review before restoring previous Worker version ${previousId}.`);
    }
    throw error;
  }
  log(`Production Worker ${candidate.id} passed health and unauthenticated access checks. No application data was written by the deployment checks.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await deployPhotoWorker({
      account: process.env.MNM_PROD_CLOUDFLARE_ACCOUNT_ID,
      token: process.env.MNM_PROD_CLOUDFLARE_API_TOKEN,
      operation: process.env.MNM_PROD_WORKER_OPERATION,
      source: await readFile(new URL(`../worker/${moduleName}`, import.meta.url)),
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
