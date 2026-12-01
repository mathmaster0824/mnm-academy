import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run = promisify(execFile);
const project = 'mnm-textbook-test';
const workerName = 'mnm-textbook-test-api';
const appName = 'Mnm Textbook Test';
const builder = fileURLToPath(new URL('./build-textbook-preview.mjs', import.meta.url));

async function firebase(cwd, env, action, ...args) {
  try {
    const {stdout} = await run(process.env.MNM_FIREBASE_CLI || 'firebase', [action, ...args,
      '--project', project, '--json', '--non-interactive'], {cwd, env, timeout:90000});
    const result = JSON.parse(stdout);
    if (result.status !== 'success') throw new Error();
    return result.result;
  } catch {
    throw new Error(`Firebase ${action} failed. Check the CLI and its permissions in ${project}.`);
  }
}

async function firebaseEnvironment(scratch) {
  const {
    MNM_TEST_DIRECTOR_EMAIL, MNM_TEST_DIRECTOR_PASSWORD, MNM_TEST_STUDENT_CODE, MNM_TEST_STUDENT_PIN,
    MNM_FIREBASE_ACCESS_TOKEN, CLOUDFLARE_API_TOKEN, MNM_FIREBASE_SERVICE_ACCOUNT_JSON: credentials, ...env
  } = process.env;
  if (!credentials || env.GOOGLE_APPLICATION_CREDENTIALS) return env;
  let account;
  try { account = JSON.parse(credentials); }
  catch { throw new Error('The Firebase service account secret must contain valid JSON.'); }
  if (account?.type !== 'service_account' || account.project_id !== project || !account.client_email || !account.private_key) {
    throw new Error('Use a service account from the test Firebase project.');
  }
  const file = join(scratch,'firebase-credentials.json');
  await writeFile(file, credentials, {mode:0o600,flag:'wx'});
  return {...env,GOOGLE_APPLICATION_CREDENTIALS:file};
}

async function directorUid(config, email, password) {
  const url = new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword');
  url.searchParams.set('key', config.apiKey);
  const response = await fetch(url, {method:'POST', redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{'content-type':'application/json'}, body:JSON.stringify({email,password,returnSecureToken:true})});
  if (!response.ok) throw new Error(`Test director sign-in failed (HTTP ${response.status}).`);
  let localId, claims;
  try {
    const identity = await response.json();
    localId = identity.localId;
    claims = JSON.parse(Buffer.from(identity.idToken.split('.')[1], 'base64url').toString());
  } catch { throw new Error('Firebase did not return a usable test director session.'); }
  if (claims.aud !== project || claims.iss !== `https://securetoken.google.com/${project}` || claims.sub !== localId) {
    throw new Error('The director login does not belong to the test Firebase project.');
  }
  return localId;
}

async function verifyDirectorUid(uid, accessToken) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid) || !accessToken) {
    throw new Error('Set the test director UID and the short-lived Google access token.');
  }
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{authorization:`Bearer ${accessToken}`,'content-type':'application/json'},
    body:JSON.stringify({localId:[uid]}),
  });
  if (!response.ok) throw new Error(`Firebase test director lookup failed (HTTP ${response.status}).`);
  const {users} = await response.json().catch(() => ({}));
  if (users?.length !== 1 || users[0].localId !== uid || users[0].disabled) {
    throw new Error('The director UID must belong to an enabled user in the test project.');
  }
  return uid;
}

async function prepare(output, createApp) {
  const requestedUid = process.env.MNM_TEST_DIRECTOR_UID;
  const accessToken = process.env.MNM_FIREBASE_ACCESS_TOKEN;
  const email = process.env.MNM_TEST_DIRECTOR_EMAIL;
  const password = process.env.MNM_TEST_DIRECTOR_PASSWORD;
  if (!requestedUid && (!email || !password)) {
    throw new Error('Set the test director UID for OIDC or connect the test director login.');
  }
  const scratch = await mkdtemp(join(tmpdir(), 'mnm-textbook-test-config-'));
  try {
    const verifiedUid = requestedUid ? await verifyDirectorUid(requestedUid, accessToken) : null;
    const env = await firebaseEnvironment(scratch);
    const apps = await firebase(scratch,env,'apps:list','WEB');
    let app = apps.find(entry => entry.displayName === appName);
    if (!app && apps.length === 1) app = apps[0];
    if (!app && createApp) app = await firebase(scratch,env,'apps:create','WEB',appName);
    if (!app?.appId) throw new Error('No unambiguous test Web app. Use --create-web-app to register one in the test project.');
    const {sdkConfig: config} = await firebase(scratch,env,'apps:sdkconfig','WEB',app.appId);
    if (config?.projectId !== project || config.appId !== app.appId || !config.apiKey) {
      throw new Error('Firebase returned settings for an unexpected Web app or project.');
    }
    const uid = verifiedUid ?? await directorUid(config,email,password);
    const input = join(scratch,'config.json');
    await writeFile(input, JSON.stringify({firebase:config,directorUid:uid,workerName,bucketName:project}), {mode:0o600,flag:'wx'});
    const target = resolve(output);
    try {
      const {GOOGLE_APPLICATION_CREDENTIALS, FIREBASE_TOKEN, ...buildEnv} = env;
      await run(process.execPath, [builder,input,target], {env:buildEnv});
    } catch {
      throw new Error('The archive preview build rejected the Firebase settings or output path.');
    }
    console.log(`Built the textbook test bundle at ${target}`);
  } finally {
    await rm(scratch,{recursive:true,force:true});
  }
}

const [output, flag, ...extra] = process.argv.slice(2);
try {
  if (!output || output.startsWith('-') || (flag && flag !== '--create-web-app') || extra.length) {
    throw new Error('Usage: node scripts/prepare-textbook-test.mjs <new-output-dir> [--create-web-app]');
  }
  await prepare(output,flag === '--create-web-app');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
