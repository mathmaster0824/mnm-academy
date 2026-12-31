// 실제 Chrome에서 office 모듈을 돌리는 통합 시험(실제 PDF). 운영 데이터·네트워크 없음. 실행: node tests/office-e2e.test.mjs
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.join(here,'..'),req=createRequire(import.meta.url);
const DIR=process.env.PDF_DIR||'/mnt/user-data/uploads/';
const F={A:DIR+'001833b0-22___________1______.pdf',B:DIR+'60c0b96a-22__________1______1.pdf',S:DIR+'_22개정__에이급원리해설__에이급출판사__중1-1_본문_교사용__스캔본_.pdf'};
if(!fs.existsSync(F.A)){console.log('SKIP (실제 PDF 없음)');process.exit(0)}
const PDFJS=process.env.PDFJS_DIR||path.dirname(req.resolve('pdfjs-dist/package.json'))+'/build';
const {chromium}=req(process.env.PLAYWRIGHT||'playwright');
const mime={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.json':'application/json','.pdf':'application/pdf'};
const srv=http.createServer((rq,rs)=>{const u=decodeURIComponent(rq.url.split('?')[0]);let f;
  if(u.startsWith('/pdfjs/'))f=path.join(PDFJS,u.slice(7));else if(u.startsWith('/pdf/'))f=F[u.slice(5)];else f=path.join(root,u==='/'?'tests/office-harness.html':u);
  if(!f||!fs.existsSync(f)||fs.statSync(f).isDirectory()){rs.writeHead(404);return rs.end()}
  rs.writeHead(200,{'content-type':mime[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(rs)}).listen(0);
await new Promise(r=>srv.on('listening',r));const port=srv.address().port;
const br=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox','--js-flags=--max-old-space-size=3000']});
const pg=await br.newPage();pg.on('pageerror',e=>console.log('PAGEERR',e.message));
await pg.goto('http://127.0.0.1:'+port+'/tests/office-harness.html');await pg.waitForFunction(()=>window.__ready,null,{timeout:30000});
const urls={A:'/pdf/A',B:'/pdf/B'};if(fs.existsSync(F.S)&&!process.env.NO_SCAN)urls.S='/pdf/S';
const out=await pg.evaluate(u=>window.runE2E(u),urls);
out.forEach(l=>console.log(l));
await br.close();srv.close();process.exit(out.some(l=>l.startsWith('FAIL'))?1:0);
