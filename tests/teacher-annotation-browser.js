/* Real PDF.js and Chromium, with CDN dependencies served locally.
 * MNM_TEACHER_REAL_PDF optionally runs the user-provided blue-ink sample first.
 */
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
    const page=await browser.newPage({serviceWorkers:'block'});
    const pdfDir=process.env.PDFJS_DIST_DIR||path.join(path.dirname(require.resolve('pdfjs-dist/package.json')),'build');
    const app='http://localhost:19875';
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url()),name=path.basename(url.pathname);
      if(url.origin===app&&/^[\w.-]+\.(?:html|js)$/.test(name)){
        let body=await fs.readFile(path.join(__dirname,'..',name),'utf8');
        if(name==='index.html')body=body.replace('\ninitFirebase();\n</script>','\n</script>');
        return route.fulfill({contentType:name.endsWith('.html')?'text/html':'application/javascript',body});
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
    const run=async (file,pages,learn)=>page.evaluate(async ({base64,pages,learn})=>{
      const data=Uint8Array.from(atob(base64),x=>x.charCodeAt(0));
      const pdf=await openBackgroundPdf(new Blob([data],{type:'application/pdf'}));
      const reports=[];
      let rule=null;
      try{
        for(const n of pages){
          const {before,after,report}=await reviewTeacherPdfPage(pdf,n,rule);
          let changedBody=0,colorBody=0;
          if(after){
            const {width,height}=before;
            const pixels=before.getContext('2d').getImageData(0,0,width,Math.floor(height*.60)).data;
            const clean=after.getContext('2d').getImageData(0,0,width,Math.floor(height*.60)).data;
            for(let i=0;i<pixels.length;i+=4){
              if(pixels[i]!==clean[i]||pixels[i+1]!==clean[i+1]||pixels[i+2]!==clean[i+2])changedBody++;
              if(Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2])>55)colorBody++;
            }
          }
          reports.push({...report,changedBody,colorBody});
          if(learn&&!rule&&report.removed)rule={patterns:report.patterns};
        }
      }finally{await pdf.destroy();}
      return reports;
    },{base64:(await fs.readFile(file)).toString('base64'),pages,learn});
    if(process.env.MNM_TEACHER_REAL_PDF){
      const real=await run(process.env.MNM_TEACHER_REAL_PDF,[3,9,19,41,140,44],true);
      console.log('REAL',JSON.stringify(real));
      if(!process.env.MNM_TEACHER_PROBE){
        check('실제 파란색 정답 3·9·19쪽의 명시 정답 행 제거 및 독립 재검수',real.slice(0,3).every(row=>row.removed===2&&row.audit?.passed));
        check('실제 같은 색 본문 수식·조건 및 도형 영역 보존',real.slice(0,3).every(row=>row.shared>0&&row.colorBody>0&&row.changedBody===0));
        check('같은 실교재의 후속 쪽에 학습한 스타일 재사용',real.slice(1).some(row=>row.matchedRule>0));
        check('실교재 140쪽에서 분수가 별도 행인 정답을 통째로 보류',real[4].splitFormula>0&&real[4].unresolved>=real[4].splitFormula&&real[4].removed>0);
        check('실교재 44쪽의 풀이 중간에 들어간 근호 분수도 영역 전체를 보류',real[5].splitFormula>0&&real[5].unresolved>=real[5].splitFormula&&real[5].removed>0);
      }
    }
    if(!process.env.MNM_TEACHER_PROBE){
      const fixture=path.join(__dirname,'fixtures','sample-teacher-annotations.pdf');
      const synthetic=await run(fixture,[1,2,3,4,5,6,7,8,9],true);
      console.log('SYNTHETIC',JSON.stringify(synthetic));
      check('파랑·빨강·검정에서 색과 무관하게 정답만 제거',synthetic.slice(0,3).every(row=>row.method==='mask'&&row.removed===1&&row.audit?.passed));
      check('세 페이지에서 실제 잉크 색상 프로필을 서로 구별',new Set(synthetic.slice(0,3).map(row=>row.patterns[0].color)).size===3);
      check('같은 색 수식·조건·벡터 도형의 원본 픽셀 보존',synthetic.slice(0,3).every(row=>row.shared>=2&&row.changedBody===0));
      check('현재 쪽에서 실제 쓰인 정답 레이어만 제거 및 규칙 증거에 기록',synthetic[3].method==='layer'&&synthetic[3].audit?.passed&&
        synthetic[3].removed===1&&synthetic[3].layerNames.join('|')==='Teacher answers');
      check('같은 레이어의 조건까지 사라지면 제거 보류',synthetic[4].rejectedLayer&&synthetic[4].removed===0&&synthetic[4].audit?.protectedChanged>0);
      check('교차하는 도형이 있는 답 표식은 이미지에서 제거 보류',synthetic[5].removed===0&&synthetic[5].unresolved>0);
      const withoutRule=(await run(fixture,[7],false))[0];
      check('검증된 규칙은 앞 문항이 먼 후속 쪽에서도 명시 정답 표식을 뒷받침',withoutRule.removed===0&&
        synthetic[6].removed===1&&synthetic[6].matchedRule===1&&synthetic[6].audit?.passed);
      check('표식과 실제 값이 다른 행이면 표식만 삭제해서 성공 처리하지 않음',synthetic[7].removed===0&&synthetic[7].unresolved>0);
      check('빨간 분자와 분모가 다른 행이면 빈칸만 남기지 않고 표시 전체를 보류',synthetic[8].splitFormula===1&&synthetic[8].removed===0&&synthetic[8].unresolved===1);
      const proof=await page.evaluate(()=>{
        const before=new ImageData(8,6);
        before.data.fill(255);
        const allowed={left:1,top:1,right:4,bottom:4},protect={left:5,top:1,right:7,bottom:4};
        const mark=(image,x,y,value)=>{const n=(y*image.width+x)*4;image.data.set([value,value,value,255],n);};
        for(let y=1;y<3;y++)for(let x=1;x<3;x++)mark(before,x,y,0);
        mark(before,5,2,0);
        const intact=new ImageData(before.data.slice(),8,6);
        for(let y=1;y<3;y++)for(let x=1;x<3;x++)mark(intact,x,y,255);
        const clean=auditTeacherRedaction(before,intact,[allowed],[protect],[[allowed]]);
        mark(intact,5,2,255);
        const corrupted=auditTeacherRedaction(before,intact,[allowed],[protect],[[allowed]]);
        mark(intact,5,2,0);mark(intact,1,1,0);mark(intact,1,2,0);mark(intact,2,2,0);
        const residual=auditTeacherRedaction(before,intact,[allowed],[protect],[[allowed]]);
        return clean.passed&&!corrupted.passed&&corrupted.protectedChanged===1&&!residual.passed&&residual.remaining===1;
      });
      check('픽셀 재검수가 보호 내용의 인위적 삭제와 정답 잔존을 각각 탐지',proof);
      const retryProtection=await page.evaluate(()=>{
        const frame=new ImageData(18,12);frame.data.fill(255);
        const pixel=(x,y,values)=>frame.data.set([...values,255],(y*frame.width+x)*4);
        const box={left:3,top:2,right:14,bottom:10},ink=teacherColorDirection('1d4ed8');
        pixel(5,5,[29,78,216]);
        const clean=teacherRetryRasterCheck(frame,box,ink,[]);
        pixel(8,6,[22,22,22]);
        const mixed=teacherRetryRasterCheck(frame,box,ink,[]);
        pixel(8,6,[29,78,216]);
        const sameInkGuard=teacherRetryRasterCheck(frame,box,ink,[{left:6,right:10,top:3,bottom:9,baseline:7,fontPx:6}]);
        pixel(14,5,[29,78,216]);
        return clean&&!mixed&&!sameInkGuard&&!teacherRetryRasterCheck(frame,box,ink,[]);
      });
      check('재처리 영역 내부의 다른 색·같은 색 보호 글자와 경계를 넘는 획을 보존',retryProtection);
      const scoped=await page.evaluate(()=>{
        const first='다음 식의 값을 구하시오.';
        const second='다항식을 전개하여 정리하시오.';
        const drafts=[{id:'first',printedProblemNo:'001',rawText:first},{id:'second',printedProblemNo:'001',rawText:second}];
        const number=problemPdfAnswerNoKey('001');
        const material=new Map([['PART 1 · 001',{number,proof:textbookQuestionProof(first),answer:'2'}],
          ['PART 2 · 001',{number,proof:textbookQuestionProof(second),answer:'3'}]]);
        const matched=matchTextbookAnswerMaterial(drafts,material,true);
        const ambiguous=matchTextbookAnswerMaterial([...drafts,{...drafts[0],id:'duplicate'}],material,true);
        return matched.map(row=>row.item.answer).join(',')==='2,3'&&ambiguous.length===1&&ambiguous[0].draft.id==='second';
      });
      check('단원 간 같은 번호를 발문으로 구분하고 발문 중복은 보류',scoped);
      const sectioned=await page.evaluate(()=>{
        const plan=(pageNo,part)=>{
          const make=(str,x,y,width)=>({str,transform:[12,0,0,12,x,y],width,height:12});
          const items=[make('PART '+part,50,710,70)];
          for(const [index,y] of [640,530,420].entries()){
            items.push(make(String(index+1).padStart(3,'0'),50,y,24),make('Find the value.',100,y,70));
          }
          return {pageNo,items,width:600,height:800,candidates:problemPdfDetectNumberItems(items,{width:600,height:800})};
        };
        const split=textbookBuildSectionedRegions([plan(1,1),plan(2,2)]);
        return split?.regions.filter(region=>region.originalPrintedLabel==='001').map(region=>region.numberingSection).join();
      });
      check('학생용 PDF의 단원별 번호 초기화를 각각 분리',sectioned==='PART 1,PART 2');
      const evidence=await page.evaluate(()=>{
        const student={id:'draft',printedProblemNo:'001',page:2,rawText:'다음 식의 값을 구하시오.',numberingSection:'PART 1'};
        const key=problemPdfAnswerNoKey('001'),item={number:key,part:1,answerPage:40,problemPage:6,answer:'7',proof:textbookQuestionProof(student.rawText)};
        const known=new Map([['part1',item]]);
        const context={studentSourceId:'student',answerSourceId:'teacher',studentPages:new Map([[2,{unit:'제곱근',counterpartSourceId:'teacher',counterpartPage:6}]]),
          answerPages:new Map([[6,{unit:'제곱근'}]])};
        const accepted=matchTextbookAnswerMaterial([student],known,true,context).length===1;
        const repeated=new Map([...known,['part2',{...item,part:2,answer:'5'}]]);
        const separated=matchTextbookAnswerMaterial([student,{...student,id:'second',numberingSection:'PART 2'}],repeated,true).length===2;
        const wrongPart=matchTextbookAnswerMaterial([{...student,numberingSection:'PART 3'}],known,true,context).length===0;
        context.studentPages.get(2).counterpartPage=7;
        const wrongPage=matchTextbookAnswerMaterial([student],known,true,context).length===0;
        context.studentPages.get(2).counterpartPage=6;context.answerPages.get(6).unit='다항식';
        return accepted&&separated&&wrongPart&&wrongPage&&matchTextbookAnswerMaterial([student],known,true,context).length===0;
      });
      check('교재의 명시 단원과 상대 PDF 쪽이 충돌하면 정답 후보 연결 보류',evidence);
      const compound=await page.evaluate(()=>{
        const item=(text,x,y,w,h=7.4)=>({text,x,y,w,h});
        return textbookFormulaCells([item('x=',2,10,10,8.5),item('3 ±',14,13.5,14),item('√',29,13.9,7,7.9),
          item('6',36,13.5,4),item('3',25,4.5,5)],10,8.5).replace(/\s/g,'');
      });
      check('여러 조각으로 나뉜 근호 포함 분자를 괄호로 복원',compound==='x=(3±√6)/3');
      const allCandidates=await page.evaluate(()=>{
        const list=document.createElement('div');
        textbookShelf.answerPreview={matches:Array.from({length:24},(_,i)=>({number:`문항 ${i+1}`,suggestion:{value:'1',answerPage:1,sourceId:'synthetic'}}))};
        list.innerHTML=renderTextbookAnswerPreview();
        const first=list.querySelectorAll('[data-region]').length===20;
        textbookShelf.answerPreview.page=2;list.innerHTML=renderTextbookAnswerPreview();
        const last=list.querySelectorAll('[data-region]').length===4&&list.textContent.includes('문항 24');
        textbookShelf.answerPreview=null;
        return first&&last;
      });
      check('20건 뒤의 정답 후보와 원본 열람도 다음 페이지에서 제공',allCandidates);
      await page.evaluate(()=>{session={mode:'director'};openTeacherAnnotationReview();});
      await page.getByLabel('로컬 교사용 PDF').setInputFiles(fixture);
      await page.getByRole('button',{name:'제거 전후 검사'}).click();
      await page.getByText(/독립 픽셀 대조 완료/).waitFor();
      check('원장 화면에서 원본과 검수 미리보기 두 장 표시',await page.locator('#teacherAnnotationReview canvas').count()===2);
      await page.getByRole('button',{name:'전체 쪽 검사'}).click();
      await page.getByText(/전체 검사 완료/).waitFor();
      await page.getByLabel('검수 필요 PDF 쪽').selectOption('9');
      await page.getByText(/보류 중 분수 의심 1개/).waitFor();
      check('전체 검사에서 보류된 쪽을 선택하면 원본을 바로 열 수 있음',await page.locator('#teacherAnnotationReview canvas').count()===1);
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
