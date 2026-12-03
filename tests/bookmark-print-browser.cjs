const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {chromium} = require('playwright');

async function main(){
  const approved=JSON.parse(await fs.readFile(process.env.MNM_BOOKMARK_APPROVED_FIXTURE,'utf8'));
  const output=process.env.MNM_BOOKMARK_PRINT_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'mnm-bookmark-print-'));
  await fs.mkdir(output,{recursive:true});
  const browser=await chromium.launch({args:['--no-sandbox','--no-proxy-server'],executablePath:process.env.MNM_CHROMIUM||'/usr/bin/chromium'});
  try{
    const page=await browser.newPage({viewport:{width:1400,height:1100}});
    await page.addScriptTag({path:'book-tracker-areas.js'});
    await page.addScriptTag({path:'book-tracker-print.js'});
    const rows=await page.evaluate(approved=>bookTrackerAreas.rowsFor(bookTrackerAreas.readApproved(approved),'bm-m1-1'),approved);
    assert.equal(rows.length,28);
    function sixCards(areas){
      return ['개념책','익힘책','연산책','익힘책 2회독','최상위라이트','일품'].map((book,index)=>({
        book,rows:areas,courseName:'중1-1',student:'검증용 '+(index+1),
        ink:['#465A9E','#5796D5','#A477C5','#5796D5','#65AE70','#B58A16'][index],
      }));
    }
    async function verify(name,records){
      const layout=await page.evaluate(async records=>{
        const screen=await bookTrackerPrint.render(document,records);
        const dots=[...document.querySelectorAll('.bt-grid i')];
        const boxes=dots.map(dot=>dot.getBoundingClientRect());
        const labels=[...document.querySelectorAll('.bt-grid span')].map(label=>({font:getComputedStyle(label).fontSize,text:label.textContent}));
        const cards=[...document.querySelectorAll('.bt-card')];
        const clipped=cards.some(card=>card.scrollWidth>card.clientWidth+1||card.scrollHeight>card.clientHeight+1||
          card.querySelector('.bt-units').getBoundingClientRect().bottom>card.querySelector('footer').getBoundingClientRect().top);
        const mm=px=>px*25.4/96;
        const gaps=boxes.slice(1).flatMap((box,i)=>box.top===boxes[i].top&&box.left>boxes[i].left?[mm(box.left-boxes[i].right)]:[]);
        const dimensions=cards.map(card=>{
          const bounds=card.getBoundingClientRect();
          return {width:mm(bounds.width),height:mm(bounds.height),capacity:Number(card.dataset.capacity)};
        });
        return {screen,dotCount:dots.length,diameters:boxes.map(box=>mm(box.width)),labels,clipped,
          gaps:gaps.filter(gap=>gap<3),dimensions};
      },records);
      assert.equal(layout.dotCount,records.reduce((n,record)=>n+record.rows.length,0));
      assert.ok(layout.diameters.every(value=>Math.abs(value-10)<.03));
      assert.ok(layout.labels.every(value=>Math.abs(parseFloat(value.font)*.75-8)<.03));
      assert.deepEqual(layout.labels.map(value=>value.text),records.flatMap(record=>record.rows.map(row=>row.label||row.name)));
      assert.equal(layout.clipped,false);
      assert.ok(layout.gaps.length&&layout.gaps.every(gap=>Math.abs(gap-2)<.03));
      assert.ok(layout.dimensions.every(({width,height,capacity})=>
        Math.abs(height-195)<.03&&Math.abs(width-(capacity===6?130/3:67))<.03));
      const file=path.join(output,name+'.pdf');
      await page.pdf({path:file,preferCSSPageSize:true,printBackground:true});
      const info=execFileSync('pdfinfo',[file],{encoding:'utf8'});
      assert.match(info,new RegExp('Pages:\\s+'+layout.screen.sheets+'\\b'));
      assert.match(info,/Page size:\s+84[12][.\d]* x 59[45][.\d]* pts/);
      const text=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
      assert.ok(text.includes(records[0].book));
      assert.ok(!text.includes('실제 크기(100%)'));
      console.log(JSON.stringify({name,sheets:layout.screen.sheets,cards:layout.screen.counts,dots:layout.dotCount,file}));
      return {screen:layout.screen,text};
    }
    const compact=await verify('a4-six-cards',sixCards(rows.slice(0,8)));
    assert.equal(compact.screen.sheets,1);
    assert.equal(compact.screen.counts[6],6);
    const standard=await verify('middle1-1-approved-areas',sixCards(rows));
    assert.match(standard.text,/G\.L의/);
    assert.match(standard.text,/활용/);
    assert.equal(standard.screen.counts[4],6);
    const mixed=await verify('mixed-bookmark-batch',[...sixCards(rows.slice(0,8)).slice(0,3),...sixCards(rows)]);
    assert.deepEqual(mixed.screen.counts,{4:9,6:0});
    const long=Array.from({length:68},(_,i)=>({
      unit:'긴 항목 검증 '+(Math.floor(i/15)+1),name:'긴 학습 영역 이름을 줄이지 않는지 확인합니다 '.repeat(3)+(i+1),
      areaId:'test-print-'+i,unitId:'test-unit-'+Math.floor(i/15),
    }));
    const dense=await verify('dense-bookmark-continuation',[{...sixCards([])[0],book:'긴 영역 인쇄 시험',rows:long}]);
    assert.ok(dense.screen.counts[4]>1);
    assert.match(dense.text,/이어지는 책갈피 2/);
    console.log('PASS A4 배치, 10mm 원, 8pt 글자, 실제 승인 28개 및 긴 목록 연속 인쇄');
  }finally{await browser.close();}
}

main().catch(error=>{console.error(error);process.exitCode=1;});
