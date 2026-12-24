/* Monthly schedule: real Chromium rendering and PNG export, using isolated fixture data. */
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright');
const core=require('../monthly-schedule.js');
const make=(ym,start,end,name,lessons={})=>core.normalize({lessons,events:[
  {id:'special',type:'special',title:name,start,end,weekdays:true},
  ...(ym==='2027-01'?[{id:'private',type:'personal',title:'개별 일정',start:'2027-01-07',end:'2027-01-07'}]:[])
]});
const jan=make('2027-01','2027-01-06','2027-01-29','1월 특강',{
  'mon-wed':core.generate('2027-01','mon-wed','2027-01-04'),
  'tue-thu':core.generate('2027-01','tue-thu','2027-01-05')
});
const feb=make('2027-02','2027-02-10','2027-02-26','2월 특강');
(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox']});
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1000},acceptDownloads:true});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:\/\//,r=>r.abort());
    const css=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
    await page.setContent('<meta charset="utf-8"><style>'+css+'</style><main id="app" style="padding:12px;width:100%;min-width:0"></main>');
    await page.evaluate(datasets=>{
      window.session={mode:'director'};window.currentView='monthlySchedule';window.currentSubState={scheduleMonth:'2027-01'};
      window.todayISO=()=> '2026-12-24';window.fmtDate=s=>s;window.escapeHtml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
      window.db={schoolExams:[]};window.loadedViewData=new Set(['schoolExams']);
      window.fsdb={collection(){return {doc(key){return {get:async()=>({exists:true,data:()=>datasets[key.slice(-7)]})}}}}};
      window.scheduleRender=()=>document.getElementById('app').innerHTML=MonthlySchedule.render();
      window.render=scheduleRender;
    },{'2027-01':jan,'2027-02':feb});
    await page.addScriptTag({path:path.join(__dirname,'../monthly-schedule.js')});
    await page.evaluate(()=>scheduleRender());
    await page.locator('.ms-special-label').waitFor();
    assert.equal(await page.locator('.ms-special-label').count(),1);
    assert.equal(await page.locator('.ms-special-edge').count(),18);
    assert.equal(await page.locator('.ms-chip[data-id="special"]').count(),0);
    assert.equal(await page.locator('.ms-chip[data-kind="lesson"]').count(),16);
    assert.equal(await page.locator('.ms-chip[data-id="private"]').count(),1);
    const cell=date=>page.locator('.ms-day').filter({has:page.locator('button.ms-add[onclick*="'+date+'"]')});
    assert.equal(await cell('2027-01-09').locator('.ms-special-edge').count(),0);
    const borders=el=>{const s=getComputedStyle(el);return [s.borderTopWidth,s.borderRightWidth,s.borderBottomWidth,s.borderLeftWidth];};
    assert.deepEqual(await cell('2027-01-06').locator('.ms-special-edge').evaluate(borders),['2px','0px','0px','2px']);
    assert.deepEqual(await cell('2027-01-13').locator('.ms-special-edge').evaluate(borders),['0px','0px','0px','0px']);
    assert.deepEqual(await cell('2027-01-29').locator('.ms-special-edge').evaluate(borders),['0px','2px','2px','0px']);
    assert.equal(await page.locator('.ms-payment').count(),2);
    for(const d of ['2027-01-27','2027-01-28']){
      const footer=cell(d).locator('.ms-payment');
      assert.equal(await footer.innerText(),'수강료 납부일');
      assert.equal(await footer.evaluate(el=>getComputedStyle(el).color),'rgb(180, 35, 46)');
      const delta=await footer.evaluate(el=>el.parentElement.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom);
      assert.ok(delta>=0&&delta<=10,'payment footer is pinned at the bottom: '+delta);
      assert.doesNotMatch(await cell(d).locator('.ms-chip[data-kind="lesson"]').innerText(),/납부일/);
    }
    await page.locator('.ms-special-label').click();
    assert.equal(await page.locator('#ms-event-start').inputValue(),'2027-01-06');
    assert.equal(await page.locator('#ms-event-end').inputValue(),'2027-01-29');
    await page.evaluate(()=>MonthlySchedule.close());
    const pending=page.waitForEvent('download');
    await page.getByText('캘린더 이미지 저장',{exact:true}).click();
    const dl=await pending;
    assert.match(dl.suggestedFilename(),/2027-01/);
    const png=page.locator('img[alt="수업일정 이미지"]');
    await png.waitFor();
    const colors=await png.evaluate(async img=>{
      await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const a=ctx.getImageData(0,0,c.width,c.height).data;
      let purple=0,red=0;for(let i=0;i<a.length;i+=4){
        if(a[i]===119&&a[i+1]===81&&a[i+2]===173)purple++;
        if(a[i]===180&&a[i+1]===35&&a[i+2]===46)red++;
      }return {purple,red,width:c.width};
    });
    assert.equal(colors.width,1400);assert.ok(colors.purple>100,'PNG purple outline');assert.ok(colors.red>100,'PNG red tuition text');
    await page.evaluate(()=>MonthlySchedule.close());
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('.ms-special-label').count(),1);
    assert.equal(await page.locator('.ms-grid').evaluate(el=>el.parentElement.scrollWidth>el.parentElement.clientWidth),true);
    await page.evaluate(()=>MonthlySchedule.setMonth('2027-02'));
    await page.getByRole('button',{name:'2월 특강',exact:true}).waitFor();
    assert.equal(await page.locator('.ms-special-edge').count(),13);
    assert.equal(await page.locator('.ms-payment').count(),0);
    assert.deepEqual(errors,[]);
    console.log('MONTHLY SCHEDULE ✔ Jan/Feb outlines, weekends, existing lesson and private events, red payment footer, editing, PNG colors, mobile scrolling');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
