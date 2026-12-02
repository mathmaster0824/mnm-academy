const {createReadStream} = require('node:fs');
const {realpath, stat} = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {launchPreviewBrowser,newPage,probe,openDirector,upload,downloadPreviewPath} = require('../tests/textbook-preview-live');
const partBytes = 8*1024*1024;

class TransferError extends Error {}

async function fileDigests(filename, verifyPdf = false) {
  const full = createHash('sha256');
  const chunks = [];
  let size = 0, partSize = 0, part = createHash('sha256');
  for await (const buffer of createReadStream(filename,{highWaterMark:partBytes})) {
    if (size === 0 && verifyPdf && buffer.subarray(0,5).toString() !== '%PDF-') {
      throw new TransferError('The attachment does not contain a PDF header.');
    }
    full.update(buffer);
    size += buffer.length;
    for (let offset = 0; offset < buffer.length;) {
      const length = Math.min(partBytes-partSize, buffer.length-offset);
      part.update(buffer.subarray(offset,offset+length));
      partSize += length;
      offset += length;
      if (partSize === partBytes) {
        chunks.push(part.digest('hex'));
        part = createHash('sha256');
        partSize = 0;
      }
    }
  }
  if (partSize) chunks.push(part.digest('hex'));
  const sha256 = full.digest('hex');
  const fingerprint = size <= partBytes ? sha256 : createHash('sha256').update(`mnm-pdf-parts-v1:${size}:${chunks.join(':')}`).digest('hex');
  return {size,sha256,fingerprint};
}

async function transfer(role, input, title) {
  if (!['problems','teacher','answers'].includes(role) || !input || !title?.trim() || title.length > 120) {
    throw new TransferError('Usage: node scripts/transfer-textbook-attachment.js <problems|teacher|answers> <attachment.pdf> <book title>');
  }
  const root = await realpath('/workspace/.codex-attachments');
  const filename = await realpath(input);
  if (!filename.startsWith(root+path.sep) || path.extname(filename).toLowerCase() !== '.pdf') {
    throw new TransferError('Select a PDF already attached to this conversation.');
  }
  const fileInfo = await stat(filename);
  if (!fileInfo.isFile() || fileInfo.size < 5 || fileInfo.size > 512*1024*1024) throw new TransferError('Select a regular PDF up to 512 MiB.');
  if (!process.env.MNM_TEST_DIRECTOR_EMAIL || !process.env.MNM_TEST_DIRECTOR_PASSWORD) {
    throw new TransferError('Connect the test director login before transferring the attachment.');
  }

  const browser = await launchPreviewBrowser();
  try {
    const publicPage = await newPage(browser);
    const ready = await probe(publicPage);
    await publicPage.context().close();
    if (!ready) throw new TransferError('Deploy and validate the named test preview first.');
    const page = await openDirector(browser);
    const bookButton = page.locator('#textbookShelfCards button').filter({has:page.getByText(title,{exact:true})});
    const matches = await bookButton.count();
    if (matches !== 1) throw new TransferError('Select a unique book title already registered in the test shelf.');
    await bookButton.click();
    const original = await fileDigests(filename,true);
    if (role !== 'problems') await page.getByLabel('정답 자료 형태',{exact:true}).selectOption(role);
    await upload(page,role === 'problems' ? '문제 PDF 일괄 등록' : '정답 PDF 일괄 등록',filename);
    const stored = await page.evaluate(({fingerprint,role}) => textbookSources(textbookSelected().id).find(row => row.fileHash === fingerprint &&
      row.assetKind === role && row.sourceUploaded && row.backgroundJobId)?.fileName || null,{fingerprint:original.fingerprint,role});
    if (!stored) throw new TransferError('Could not verify a matching archived original in the selected book.');
    const received = await fileDigests(await downloadPreviewPath(page,stored));
    if (received.size !== original.size || received.sha256 !== original.sha256) throw new TransferError('The downloaded PDF differs from the attachment.');
    console.log(`Verified archived PDF size and SHA-256 (${role}, ${original.size} bytes).`);
  } finally { await browser.close(); }
}

transfer(...process.argv.slice(2)).catch(error => {
  // Browser errors can contain login form input and must not be printed in full.
  console.error(error instanceof TransferError ? error.message : `Attachment transfer failed (${error.name}).`);
  process.exitCode = 1;
});
