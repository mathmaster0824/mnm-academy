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
    const courses=await page.evaluate(input=>{
      const data=bookTrackerAreas.readApproved(input);
      return data.courses.map(course=>({courseName:course.name,rows:bookTrackerAreas.rowsFor(data,course.id)}));
    },approved);
    const rows=courses.find(course=>course.courseName==='중1-1').rows;
    assert.equal(rows.length,28);
    function sixCards(areas){
      return ['개념책','익힘책','연산책','익힘책 2회독','최상위라이트','일품'].map((book,index)=>({
        book,rows:areas,courseName:'중1-1',student:'검증용 '+(index+1),
        ink:['#465A9E','#5796D5','#A477C5','#5796D5','#65AE70','#B58A16'][index],
      }));
    }
    async function verify(name,records){
      const result=await page.evaluate(async records=>{
        const screen=await bookTrackerPrint.render(document,records);
        const sheets=[...document.querySelectorAll('.bt-paper')];
        const mm=px=>px*25.4/96;
        const layout=sheets.map(sheet=>{
          const page=sheet.getBoundingClientRect();
          return {side:sheet.dataset.side,width:mm(page.width),height:mm(page.height),cards:[...sheet.children].map(card=>{
            const bounds=card.getBoundingClientRect();
            const dots=[...card.querySelectorAll('.bt-grid i')];
            const boxes=dots.map(dot=>dot.getBoundingClientRect());
            const labels=[...card.querySelectorAll('.bt-grid span')].map(label=>({font:getComputedStyle(label).fontSize,text:label.textContent}));
            const gaps=boxes.slice(1).flatMap((box,i)=>box.top===boxes[i].top&&box.left>boxes[i].left?[mm(box.left-boxes[i].right)]:[]);
            const last=card.querySelector('.bt-footer')||card.querySelector('.bt-units');
            return {index:Number(card.dataset.cardIndex),x:mm(bounds.left-page.left),y:mm(bounds.top-page.top),
              width:mm(bounds.width),height:mm(bounds.height),ids:[...card.querySelectorAll('[data-area-id]')].map(el=>el.dataset.areaId),
              diameters:boxes.map(box=>mm(box.width)),gaps,labels,
              clipped:Boolean(last&&last.getBoundingClientRect().bottom>bounds.bottom)||
                card.scrollHeight>card.clientHeight+1||card.scrollWidth>card.clientWidth+1};
          })};
        });
        return {screen,layout};
      },records);
      const {screen,layout}=result;
      const front=layout.filter(sheet=>sheet.side==='front').flatMap(sheet=>sheet.cards);
      const back=layout.filter(sheet=>sheet.side==='back').flatMap(sheet=>sheet.cards);
      assert.equal(front.length,records.length);
      assert.equal(screen.counts[4]+screen.counts[6],records.length);
      assert.equal(layout.length,screen.sheets);
      assert.equal(screen.papers,layout.filter(sheet=>sheet.side==='front').length);
      assert.ok(layout.every(sheet=>Math.abs(sheet.width-297)<0.03&&Math.abs(sheet.height-210)<0.03));
      for(const sheet of layout){
        const sorted=sheet.cards.toSorted((a,b)=>a.x-b.x);
        assert.ok(sorted.every((card,i)=>card.x>=8.45&&card.x+card.width<=288.55&&
          (!i||card.x-sorted[i-1].x-sorted[i-1].width>=3.95)));
      }
      if(screen.duplexCards){
        assert.equal(back.length,records.length);
        for(let i=0;i<layout.length;i+=2){
          const pair=layout.slice(i,i+2);
          assert.deepEqual(pair.map(sheet=>sheet.side),['front','back']);
          for(const f of pair[0].cards){
            const b=pair[1].cards.find(card=>card.index===f.index);
            assert.ok(b);
            assert.ok(Math.abs(f.x+b.x+f.width-297)<0.08,'back column mirrors the front');
            assert.ok(Math.abs(b.y-f.y)<0.02);
            assert.ok(Math.abs(b.width-f.width)<0.02);
            assert.ok(Math.abs(b.height-f.height)<0.02);
          }
        }
      }else assert.equal(back.length,0);
      for(const [i,record] of records.entries()){
        const sides=[front.find(card=>card.index===i),...back.filter(card=>card.index===i)];
        assert.deepEqual(sides.flatMap(card=>card.ids),record.rows.map(row=>row.areaId));
        assert.deepEqual(sides.flatMap(card=>card.labels.map(label=>label.text)),record.rows.map(row=>row.label||row.name));
        for(const card of sides){
          assert.ok(!card.clipped);
          assert.ok(card.diameters.every(mm=>Math.abs(mm-10)<0.03));
          assert.ok(card.gaps.every(mm=>Math.abs(mm-2)<0.03));
          assert.ok(card.labels.every(label=>Math.abs(parseFloat(label.font)*.75-8)<0.03));
          assert.ok(Math.abs(card.height-195)<0.03);
        }
      }
      const file=path.join(output,name+'.pdf');
      await page.pdf({path:file,preferCSSPageSize:true,printBackground:true});
      const info=execFileSync('pdfinfo',[file],{encoding:'utf8'});
      assert.match(info,new RegExp('Pages:\\s+'+screen.sheets+'\\b'));
      assert.match(info,/Page size:\s+84[12][.\d]* x 59[45][.\d]* pts/);
      const text=execFileSync('pdftotext',['-raw',file,'-'],{encoding:'utf8'});
      assert.ok(text.replace(/\s/g,'').includes(records[0].book.replace(/\s/g,'')));
      assert.ok(!text.includes('실제 크기(100%)'));
      console.log(JSON.stringify({name,sheets:screen.sheets,physical:screen.counts,duplex:screen.duplexCards,file}));
      return screen;
    }
    const compact=await verify('a4-six-cards',sixCards(rows.slice(0,8)));
    assert.equal(compact.sheets,1);
    assert.equal(compact.counts[6],6);
    const same=await verify('middle1-1-approved-areas',sixCards(rows));
    assert.equal(same.counts[4],6);
    const long=Array.from({length:35},(_,i)=>({
      unit:'긴 항목 '+(Math.floor(i/8)+1),name:'긴 학습 영역과 조건 확인 '+(i+1),
      areaId:'test-print-'+i,unitId:'test-unit-'+Math.floor(i/8),
    }));
    const dense={...sixCards([])[0],book:'긴 영역 인쇄 시험',rows:long};
    const mixed=await verify('mixed-duplex-sheets',[...sixCards(rows.slice(0,8)),dense]);
    assert.deepEqual([mixed.papers,mixed.sheets,mixed.duplexCards],[2,4,1]);
    assert.deepEqual(mixed.counts,{4:1,6:6});
    const fullSheet=await verify('mixed-single-sheet',[dense,{...dense,rows},...sixCards(rows.slice(0,8)).slice(0,3)]);
    assert.deepEqual([fullSheet.papers,fullSheet.sheets,fullSheet.duplexCards],[1,2,1]);
    assert.deepEqual(fullSheet.counts,{4:2,6:3});
    if(courses.length>1){
      assert.equal(courses.length,17);
      assert.equal(courses.reduce((n,course)=>n+course.rows.length,0),519);
      const catalog=await verify('all-17-courses',courses.map(course=>({...course,book:'검증용 교재 '+course.courseName,student:'검증용 학생'})));
      assert.ok(catalog.papers<=5);
    }
    const grade3=await page.evaluate(()=>bookTrackerAreas.grade3Approved.courses.map(course=>({
      book:'검증용 '+course.name+' 개념책',courseName:course.name,student:'검증용 학생',ink:'#465A9E',
      rows:bookTrackerAreas.rowsFor(bookTrackerAreas.grade3Approved,course.id),
    })));
    assert.deepEqual(grade3.map(course=>course.rows.length),[28,28]);
    assert.equal(new Set(grade3.flatMap(course=>course.rows.map(row=>row.areaId))).size,56);
    const elementary=await verify('grade3-56-approved-areas',grade3);
    assert.equal(elementary.papers,1);
    await assert.rejects(page.evaluate(record=>bookTrackerPrint.render(document,[record]),{
      ...dense,rows:[...long,...long,...long],
    }),/한 장의 양면에 들어가지 않습니다/);
    console.log('PASS 한 권 한 장, 양면 위치 대조, 10mm 원, 8pt 글자, 전체 영역 보존');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
