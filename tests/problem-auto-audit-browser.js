/* Uses Chromium and real local PDF.js. MNM_AUDIT_REAL_PDF optionally names the private CODI sample. */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox','--no-proxy-server'],
    ...(process.env.MNM_CHROMIUM?{executablePath:process.env.MNM_CHROMIUM}:{})});
  let count=0;
  const check=(name,result)=>{assert.ok(result,name);console.log('PASS',++count,name);};
  try{
    const page=await browser.newPage({serviceWorkers:'block',acceptDownloads:true});
    const pdfDir=process.env.PDFJS_DIST_DIR||path.join(path.dirname(require.resolve('pdfjs-dist/package.json')),'build');
    const app='http://localhost:19874';
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url()),name=path.basename(url.pathname);
      if(url.origin===app&&/^\/(?:preview\/)?[\w.-]+\.(?:html|js|css)$/.test(url.pathname)){
        let body=await fs.readFile(path.join(__dirname,'..',url.pathname.slice(1)),'utf8');
        if(name==='index.html')body=body.replace('\ninitFirebase();\n</script>','\n</script>');
        const contentType=name.endsWith('.html')?'text/html':name.endsWith('.css')?'text/css':'application/javascript';
        return route.fulfill({contentType,body});
      }
      if(url.host==='www.gstatic.com'&&name.startsWith('firebase-'))return route.fulfill({contentType:'application/javascript',
        body:'window.firebase={initializeApp(){},firestore(){return {enablePersistence:async()=>true}},auth(){return {}}};'});
      if(url.host==='cdnjs.cloudflare.com'&&/^pdf\.(?:worker\.)?min\.mjs$/.test(name))return route.fulfill({
        path:path.join(pdfDir,name),contentType:'application/javascript',headers:{'access-control-allow-origin':'*'}});
      if(url.host==='cdn.jsdelivr.net'&&name.endsWith('.bcmap'))return route.fulfill({
        path:path.join(pdfDir,'../cmaps',name),headers:{'access-control-allow-origin':'*'}});
      return route.abort();
    });
    await page.goto(app+'/index.html');
    await page.evaluate(()=>{session={mode:'director'};openProblemPdfAudit();});
    const fixture=name=>path.join(__dirname,'fixtures',name);
    await page.getByLabel('검수할 PDF').setInputFiles(fixture('sample-figure-ko.pdf'));
    await page.getByRole('button',{name:'전체 자동 검수'}).click();
    await page.getByText('전체 자동 검수 완료',{exact:true}).waitFor();
    check('기존 원본 비교 화면에서 전체 자동 검수 실행',await page.getByText(/대조 문항 \d+\/\d+건/).isVisible());
    const dlPromise=page.waitForEvent('download');
    await page.getByRole('button',{name:'검수 JSON 저장'}).click();
    const audit=JSON.parse(await fs.readFile(await (await dlPromise).path(),'utf8'));
    check('기존 JSON에 버전, 시간, 검수 결과 포함',audit.autoAudit.version==='pdf-evidence-v2'&&audit.autoAudit.counts.checked>0&&audit.autoAudit.ai.calls===0);
    const run=async (file,kind)=>page.evaluate(async ({base64,kind})=>{
      const bytes=Uint8Array.from(atob(base64),character=>character.charCodeAt(0)),time=performance.now();
      const analysis=await analyzeLocalProblemPdf(new Blob([bytes],{type:'application/pdf'}));
      try{
        const source=await runPdfEvidenceAudit(analysis);
        const inputs=await preparePdfEvidence(analysis);
        if(kind==='figure'){
          const sample=inputs.references.find(row=>row.evidence.some(part=>part.kind==='figure'));
          if(!sample)return {hasFigure:false};
          const crop=inputs.crops.find(row=>row.key===sample.key&&row.labelPage===sample.labelPage);
          const ink=sample.evidence.find(part=>part.kind==='figure');
          crop.rect={...crop.rect,bottom:Math.max(crop.rect.top+.01,ink.rect.top)};
          const result=auditPdfEvidence(inputs);
          return {hasFigure:true,detected:result.findings.some(row=>row.id===crop.id&&row.issues.includes('figure'))};
        }
        if(kind==='teacher'){
          const risky=inputs.references.filter(row=>{
            const crop={...row,rect:{...row.rect,bottom:Math.min(.93,row.rect.bottom+.045)}};
            return pdfAuditCropIssues(row,crop).issues.includes('exposure');
          });
          return {references:source.counts.references,baseline:source.findings.filter(row=>row.issues.includes('exposure')).length,exposed:risky.length};
        }
        if(kind!=='actual')return source;
        const sampleKeys=['예시-p3-1','예시-p5-2','예시-p8-1','유형07-대표','유형10-대표','유형13-대표','36','39','53','57','68','74'];
        const sample=inputs.references.filter(row=>sampleKeys.includes(row.key));
        const single={references:sample,crops:inputs.crops.filter(row=>sampleKeys.includes(row.key)),diagnostics:[]};
        const clean=auditPdfEvidence(single);
        const defects=[];
        single.crops.forEach((crop,index)=>{
          if(index%2===0){
            crop.rect={...crop.rect,bottom:crop.rect.top+(crop.rect.bottom-crop.rect.top)*.20};
            defects.push(crop.id);
          }
        });
        const injected=auditPdfEvidence(single);
        return {pages:analysis.plans.length,counts:source.counts,realBaselineWarnings:source.findings.map(row=>({key:row.key,page:row.page,issues:row.issues})),
          actualSample:sample.map(row=>[row.key,row.labelPage,row.page]),cleanWarnings:clean.findings.length,defects:defects.length,
          detected:defects.filter(id=>injected.findings.some(row=>row.id===id&&row.issues.includes('clipped'))).length,
          elapsedMs:Math.round(performance.now()-time),auditMs:source.durationMs};
      }finally{await analysis.pdf.destroy();}
    },{base64:(await fs.readFile(file)).toString('base64'),kind});
    const figure=await run(fixture('sample-figure-ko.pdf'),'figure');
    check('PDF 원본의 비텍스트 잉크 증거로 도형 쪽 잘림 탐지',figure.hasFigure&&figure.detected);
    const scan=await run(fixture('sample-scan.pdf'),'scan');
    check('이미지 전용 원본은 미확인 경고',scan.findings.some(row=>row.issues.includes('scan')));
    const teacher=await run(fixture('sample-fullchapter-teacher-ko.pdf'),'teacher');
    check('교사용 합성 PDF의 답안 영역이 섞인 crop을 탐지',teacher.references===12&&teacher.baseline===0&&teacher.exposed>0);
    if(process.env.MNM_AUDIT_REAL_PDF){
      const real=await run(process.env.MNM_AUDIT_REAL_PDF,'actual');
      console.log('REAL',JSON.stringify(real));
      check('실제 개념CODI 14쪽에서 기존 독립 집계 54문항과 원본 표본 12문항 대조',real.pages===14&&real.counts.references===54&&real.actualSample.length===12);
      check('실제 PDF 표본에 넣은 잘림 검출',real.defects===6&&real.detected===6);
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
