const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const firestoreStub = require('./helpers/firestore-stub.js');

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ acceptDownloads: true, isMobile: true, hasTouch: true, viewport: { width: 800, height: 1280 } });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const origin = 'http://localhost:19897';
    const root = path.resolve(__dirname, '..');
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'www.gstatic.com' && url.pathname.includes('/firebasejs/')) {
        return route.fulfill({ contentType: 'application/javascript', body: firestoreStub });
      }
      if (url.origin === origin && /^\/(index\.html|[a-z-]+\.js)$/.test(url.pathname)) {
        return route.fulfill({ path: path.join(root, url.pathname) });
      }
      return route.abort();
    });
    await page.goto(`${origin}/index.html`);
    await page.evaluate(() => {
      const fixture = window.__store;
      fixture.students = { 'student-1': { name: '시험 학생' } };
      fixture.practiceProgress = { 'student-1': { tracks: [{ id: 'old-track', completedUnits: ['소인수분해'] }] } };
      fixture.textbooks = { 'book-1': { title: '합성 교재', courseId: 'course-1' } };
      fixture.meta = {
        settings: { adminPassword: 'synthetic-secret', bookTrackerV1: { approvedAreaVersion: 'v1', cards: [{ bookmarkVersionId: 'v1' }] } },
        bookmark_v1: { rows: [{ id: 'area-1', name: '소인수분해' }] }
      };
      fixture.problems = Object.fromEntries(Array.from({ length: 4271 }, (_, i) => [`question-${i}`, { text: '√2 + ⅓ = ?', memo: '가상문항'.repeat(80) }]));
      const collection = fsdb.collection;
      window.backupReads = [];
      fsdb.collection = name => {
        const query = collection(name);
        const get = query.get;
        query.get = async options => {
          window.backupReads.push([name, options?.source]);
          if (name === 'meta' && window.holdMeta) await new Promise(resolve => { window.releaseMeta = resolve; });
          if (name === window.failCollection) throw new Error('synthetic read failure');
          return get(options);
        };
        return query;
      };
      session = { mode: 'director' };
      document.getElementById('loadingScreen').style.display = 'none';
      document.getElementById('appShell').style.display = 'block';
      currentView = 'backup';
      window.holdMeta = true;
      render();
    });

    const status = page.locator('#backupStatus');
    const save = page.getByRole('button', { name: '2. 파일로 저장하기' });
    await page.getByRole('button', { name: '1. 백업 준비하기' }).click();
    await page.waitForFunction(() => Boolean(window.releaseMeta));
    assert.match(await status.textContent(), /33\/33 \(meta\)/);
    await page.getByRole('button', { name: '텍스트로 보기' }).click();
    const preview = page.locator('#backupTextContent');
    assert.match(await preview.inputValue(), /33\/33 \(meta\)/);
    await page.evaluate(() => { scheduleRender(); window.releaseMeta(); });
    await page.waitForFunction(() => /준비 완료.*4,276/.test(document.querySelector('#backupStatus').textContent));
    assert.equal(await save.isVisible(), true, 'Firestore render must not hide the finished download button');
    await page.evaluate(() => scheduleRender());
    assert.equal(await save.isVisible(), true);
    console.log('PASS save button survives a render during and after preparation');

    await page.getByRole('button', { name: '텍스트로 보기' }).click();
    await page.evaluate(() => scheduleRender());
    assert.equal(await preview.isVisible(), true);
    assert.match(await preview.inputValue(), /"_backupMeta"/);
    assert.equal(await page.locator('#backupTextNote').isVisible(), true);
    assert.equal(await page.evaluate(() => window.backupReads.length), 33);
    assert.equal(await page.evaluate(() => window.backupReads.every(([, source]) => source === 'server')), true);
    console.log('PASS text preview reuses the prepared data and survives a render');

    const downloading = page.waitForEvent('download');
    await save.click();
    const download = await downloading;
    assert.match(download.suggestedFilename(), /^mnm_backup_\d{4}-\d{2}-\d{2}\.json$/);
    const bytes = await fs.readFile(await download.path());
    const snapshot = JSON.parse(bytes);
    assert.equal(snapshot._backupMeta.docCount, 4276);
    assert.deepEqual(snapshot._backupMeta.failed, []);
    assert.equal(Object.values(snapshot).slice(1).reduce((count, collection) => count + Object.keys(collection).length, 0), 4276);
    assert.deepEqual(snapshot.textbooks['book-1'],{title:'합성 교재',courseId:'course-1'});
    assert.deepEqual(snapshot.students, [{ id: 'student-1', name: '시험 학생' }]);
    assert.equal(snapshot.problems['question-4270'].text, '√2 + ⅓ = ?');
    assert.equal(snapshot.practiceProgress['student-1'].tracks[0].id, 'old-track');
    const tracker = snapshot.meta.settings.bookTrackerV1;
    assert.equal(snapshot.meta[`bookmark_${tracker.approvedAreaVersion}`].rows[0].id, 'area-1');
    assert.equal(tracker.cards[0].bookmarkVersionId, 'v1');
    assert.equal(Object.hasOwn(snapshot.meta.settings, 'adminPassword'), false);
    const sha = createHash('sha256').update(bytes).digest('hex');
    console.log(`PASS downloaded and parsed ${bytes.length} bytes with 4276 documents`);

    const file = page.locator('#backupVerifyFile');
    const verifyStatus = page.locator('#backupVerifyStatus');
    const select = buffer => file.setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer });
    await select(bytes);
    await page.waitForFunction(() => document.querySelector('#backupVerifyStatus').textContent.includes('무결성 검사 통과'));
    assert.ok((await verifyStatus.textContent()).includes(sha));
    const changed = Buffer.from(bytes);
    changed[changed.indexOf('question-4270')] = 'X'.charCodeAt(0);
    assert.doesNotThrow(() => JSON.parse(changed));
    await select(changed);
    await page.waitForFunction(() => document.querySelector('#backupVerifyStatus').textContent.includes('SHA-256 불일치'));
    await select(bytes.subarray(0, bytes.length - 1));
    await page.waitForFunction(() => document.querySelector('#backupVerifyStatus').textContent.includes('파일 크기 불일치'));
    console.log('PASS local SHA-256 verification accepts the exact file and rejects same-size and truncated changes');

    await page.evaluate(() => { window.holdMeta = false; window.failCollection = 'meta'; });
    await page.getByRole('button', { name: '1. 백업 준비하기' }).click();
    await page.waitForFunction(() => /부분 백업.*meta/.test(document.querySelector('#backupStatus').textContent));
    const partialDownloading = page.waitForEvent('download');
    await page.getByRole('button', { name: '부분 백업 파일 저장' }).click();
    const partial = await partialDownloading;
    const partialBytes = await fs.readFile(await partial.path());
    assert.deepEqual(JSON.parse(partialBytes)._backupMeta.failed, ['meta']);
    await select(partialBytes);
    await page.waitForFunction(() => /부분 백업이라/.test(document.querySelector('#backupVerifyStatus').textContent));
    await page.evaluate(() => { window.failCollection = null; });
    await page.getByRole('button', { name: '1. 백업 준비하기' }).click();
    await page.waitForFunction(() => /준비 완료.*4,276/.test(document.querySelector('#backupStatus').textContent));
    assert.equal(await save.isVisible(), true);
    console.log('PASS partial reads cannot pass full-backup verification and a fresh attempt recovers');

    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
