'use strict';

const pdfCatalogText=value=>textbookNorm(value).replace(/[^a-z0-9가-힣]+/g,'');
function pdfCatalogTerms(name){
  const stem=textbookNorm(name).replace(/^\[[^\]]+\]\s*/,'').replace(/\.pdf$/i,'');
  return pdfCatalogText(stem.replace(/(미적분|공통\s*수학|공수)\s*(ii|i)(?![a-z])/g,(_,subject,n)=>subject+n.length))
    .replace(/공통수학/g,'공수').replace(/확률과통계/g,'확통');
}
function pdfCatalogSchoolTerms(name){
  return [...textbookNorm(name).matchAll(/([초중고])(?:등(?:학교)?|학교)?\s*([1-6])\s*(?:학년\s*[-·_ ]*|[-·_ ]+)\s*([12])(?:\s*학기)?(?![0-9])/g)]
    .map(match=>match.slice(1).join(''));
}
function suggestTextbookPdf(name,courses,catalogs){
  const schoolTerms=new Set(pdfCatalogSchoolTerms(name));
  const subject=pdfCatalogTerms(name);
  const possible=courses.filter(course=>{
    const school=pdfCatalogSchoolTerms(course.name)[0], term=pdfCatalogTerms(course.name);
    return school?schoolTerms.has(school):term.length>=2&&subject.includes(term);
  });
  if(possible.length!==1||schoolTerms.size>1)return {};
  const courseId=possible[0].id;
  const matches=[...catalogs.get(courseId)].filter(([,book])=>{
    const title=pdfCatalogText(book.title);
    return title.length>=2&&subject.includes(pdfCatalogTerms(title));
  }).sort(([,a],[,b])=>pdfCatalogText(b.title).length-pdfCatalogText(a.title).length);
  if(!matches.length)return {courseId};
  const [title,book]=matches[0];
  // Prefer a longer title only when the shorter matches are within that title.
  if(matches.slice(1).some(([,other])=>!pdfCatalogTerms(book.title).includes(pdfCatalogTerms(other.title))))return {courseId};
  const editions=book.editions.filter(edition=>{
    const label=pdfCatalogText(edition.edition);
    return label.length>=3&&pdfCatalogText(name).includes(label);
  });
  return {courseId,title,bookId:editions.length===1?editions[0].id:''};
}

function textbookPdfBatchMarkup(){
  return `<section class="card" data-textbook-pdf-batch>
    <label>학생용 PDF 여러 파일 선택 <input type="file" multiple accept="application/pdf,.pdf"></label>
    <p>파일명으로 교재 후보를 찾아 표시합니다. 연결할 판본을 확인하고 등록하세요. 정답해설지는 등록한 판본에 나중에 추가할 수 있습니다.</p>
    <div data-pdf-rows></div><p role="status" data-pdf-summary></p>
    <div class="row" style="flex-wrap:wrap;gap:6px;">
      <button type="button" class="btn gold" data-pdf-submit hidden>확인한 PDF 원본 등록</button>
      <button type="button" class="btn outline" data-pdf-retry hidden>실패한 PDF만 다시 시도</button>
    </div>
  </section>`;
}

function mountTextbookPdfBatch(section){
  const courses=sortedCourses(), courseOptions=courses.map(course=>[course.id,course.name]);
  if(textbookRegistrationCatalog(unlinkedTextbookCourse).size)courseOptions.push([unlinkedTextbookCourse,'과정 미연결 교재']);
  const catalogs=new Map(courseOptions.map(([id])=>[id,textbookRegistrationCatalog(id)]));
  const input=section.querySelector('input'), list=section.querySelector('[data-pdf-rows]');
  const submit=section.querySelector('[data-pdf-submit]'), retry=section.querySelector('[data-pdf-retry]');
  const summary=section.querySelector('[data-pdf-summary]');
  const registration=section.closest('[data-textbook-registration-content]'), generation=textbookShelf.generation;
  const rows=[];
  let preparing=false, running=false;
  const active=()=>generation===textbookShelf.generation&&session?.mode==='director'&&textbookShelf.registration===registration;

  function selectedBook(row){
    const title=catalogs.get(row.courseId)?.get(row.title);
    return row.resolvedBook||title?.editions.find(edition=>edition.id===row.bookId);
  }
  function linkedSources(row){
    return textbookShelf.sources.filter(source=>source.fileHash===row.hash&&source.textbookId);
  }
  function problemWithRow(row){
    if(row.invalid)return row.invalid;
    if(!row.hash)return '파일 지문 확인 중';
    if(rows.find(item=>item.hash===row.hash) !== row)return '선택한 목록에 동일한 PDF가 있습니다.';
    if(!row.student)return '학생용 원본인지 확인해 주세요.';
    const book=selectedBook(row);
    const linked=linkedSources(row);
    if(linked.some(source=>source.textbookId!==book?.id))return '같은 PDF가 이미 연결된 판본을 확인해 주세요.';
    if(linked.some(source=>['answers','teacher'].includes(source.assetKind)))return '같은 PDF가 원장 전용 정답 자료로 보관돼 있습니다.';
    if(!book&&!(row.bookId==='new'&&row.edition.trim()))return '교재와 판본을 확인해 주세요.';
    return '';
  }
  function available(row){return !row.done&&!problemWithRow(row);}
  function paintSummary(){
    const completed=rows.filter(row=>row.done).length, failed=rows.filter(row=>row.error).length;
    summary.textContent=rows.length?`선택 ${rows.length}개 · 완료 ${completed}개 · 실패 ${failed}개`:'';
    input.disabled=preparing||running;
    submit.hidden=!rows.length;
    submit.disabled=preparing||running||!rows.some(row=>available(row)&&!row.error);
    retry.hidden=!failed;
    retry.disabled=preparing||running||!rows.some(row=>available(row)&&row.error);
  }
  function paintStatus(row){
    const status=row.el.querySelector('[data-status]');
    status.textContent=row.done ? (row.done==='reused'?'기존 원본 재사용':'원본 보관 완료') :
      row.phase||row.error||problemWithRow(row)||(linkedSources(row).length?'기존 원본 보관 확인 예정':'등록 대기');
    const progress=row.el.querySelector('progress');
    progress.hidden=!row.phase;
    progress.value=row.progress||0;
  }
  function renderRow(row){
    const {el}=row;
    const title=catalogs.get(row.courseId)?.get(row.title);
    const book=selectedBook(row);
    const blocked=preparing||running||row.invalid||row.done;
    const knownCourse=courseById(row.courseId);
    el.disabled=Boolean(blocked);
    el.querySelector('legend').textContent=row.name;
    el.querySelector('[data-pickers]').hidden=Boolean(row.done||row.invalid);
    const course=el.querySelector('[name=pdfCourse]'), name=el.querySelector('[name=pdfTitle]'), edition=el.querySelector('[name=pdfEdition]');
    fillTextbookSelect(course,courseOptions,'과정 선택');
    course.value=row.courseId;
    fillTextbookSelect(name,[...(catalogs.get(row.courseId)||[])].sort(([,a],[,b])=>a.title.localeCompare(b.title,'ko'))
      .map(([key,item])=>[key,item.title]),'교재 선택');
    name.value=row.title;
    const editions=(title?.editions||[]).map(item=>[item.id,[item.edition||'판본 미기재',item.publisher,item.curriculum,item.id].filter(Boolean).join(' · ')]);
    if(title&&!editions.length&&knownCourse)editions.push(['new','기존 교재의 새 판본 등록']);
    fillTextbookSelect(edition,editions,'판본 선택');
    edition.value=row.bookId;
    const metadata=el.querySelector('[data-pdf-edition-fields]');
    metadata.hidden=row.bookId!=='new'||Boolean(row.done);
    if(!metadata.hidden){
      for(const key of ['edition','publisher','curriculum'])metadata.querySelector('[name='+key+']').value=row[key];
    }
    el.querySelector('[data-student-check]').hidden=row.studentNamed;
    el.querySelector('[name=pdfStudent]').checked=row.student;
    el.querySelector('[data-mapping]').textContent=(row.done?row.mapping:book?[knownCourse?.name,book.title,book.edition||'판본 미기재',book.publisher,book.curriculum].filter(Boolean).join(' · '):'');
    el.querySelector('[data-remove]').disabled=preparing||running;
    // Invalid and completed entries can still be removed from this preview.
    if(row.invalid||row.done)el.disabled=preparing||running;
    paintStatus(row);
  }
  function updateList(){for(const row of rows)renderRow(row);paintSummary();}

  input.addEventListener('change',async()=>{
    if(!active()||running||textbookShelf.busy||preparing)return;
    const added=[...input.files].map(file=>({file,name:file.name,courseId:'',title:'',bookId:'',edition:'',publisher:'',curriculum:''}));
    input.value='';
    if(!added.length)return;
    preparing=true;
    for(const row of added){
      const el=document.createElement('fieldset');
      el.className='textbook-pdf-row';
      el.innerHTML=`<legend></legend><div data-pickers>
        <div class="textbook-fields"><label>과정<select name="pdfCourse" aria-label="과정"></select></label><label>교재명<select name="pdfTitle" aria-label="교재명"></select></label>
        <label>판본<select name="pdfEdition" aria-label="판본"></select></label></div>
        <div class="textbook-fields" data-pdf-edition-fields hidden><label>새 판본명<input name="edition" maxlength="120"></label>
          <label>출판사<input name="publisher" maxlength="120"></label><label>교육과정<input name="curriculum" maxlength="120"></label></div>
        <label data-student-check><input name="pdfStudent" type="checkbox"> 학생용 문제 원본 확인</label></div>
        <div data-mapping></div><div data-status></div><progress aria-label="파일 진행률" max="100" hidden></progress>
        <button type="button" class="btn outline sm" data-remove>목록에서 제거</button>`;
      row.el=el;
      rows.push(row);
      list.append(el);
      const fileName=textbookNorm(row.name).replace(/\.pdf$/i,'');
      const role=problemPdfPairedRole(fileName);
      row.studentNamed=role==='student'||/학생용/.test(fileName);
      row.student=row.studentNamed;
      if(role==='teacher'||/교사용|지도서|정답\s*(?:및\s*|과\s*)?해설|정답지|답안지|답지|(?:^|[^a-z])(?:teachers?|answers?|solutions?)(?:$|[^a-z])|(?:^|[ _.-])(?:정답|해설)(?:$|[ _.-])/i.test(fileName))
        row.invalid='교사용·정답 자료는 판본 등록을 마친 뒤 정답 PDF에서 추가해 주세요.';
      Object.assign(row,suggestTextbookPdf(row.name,courses,catalogs));
      el.addEventListener('input',event=>{
        const {name,value}=event.target;
        if(['edition','publisher','curriculum'].includes(name)){
          row[name]=value;
          row.resolvedBook=null;
          row.error='';
          paintStatus(row);paintSummary();
        }
      });
      el.addEventListener('change',event=>{
        const {name,value,checked}=event.target;
        if(name==='pdfCourse')Object.assign(row,{courseId:value,title:'',bookId:''});
        if(name==='pdfTitle')Object.assign(row,{title:value,bookId:''});
        if(name==='pdfEdition')row.bookId=value;
        if(['pdfCourse','pdfTitle','pdfEdition'].includes(name))Object.assign(row,{edition:'',publisher:'',curriculum:'',resolvedBook:null});
        if(name==='pdfStudent')row.student=checked;
        row.error='';
        renderRow(row);paintSummary();
      });
      el.querySelector('[data-remove]').onclick=()=>{
        rows.splice(rows.indexOf(row),1);
        el.remove();updateList();
      };
    }
    updateList();
    try{
      for(const row of added){
        if(!active())break;
        try{
          if(row.invalid)continue;
          const file=row.file;
          if(!/\.pdf$/i.test(file.name)||await file.slice(0,5).text()!=='%PDF-')throw new Error('PDF 원본 파일을 선택해 주세요.');
          if(file.size>PDF_BROWSER_MAX_BYTES)throw new Error('PDF 한 파일당 512MB까지 지원합니다.');
          row.phase='파일 지문 확인 중';
          paintStatus(row);
          row.hash=await pdfSourceFingerprint(file,(bytes,total)=>{row.progress=Math.round(100*bytes/total);paintStatus(row);});
        }catch(error){row.invalid=problemErrorText(error);}
        finally{row.phase='';row.progress=0;paintStatus(row);}
      }
    }finally{preparing=false;updateList();}
  });

  async function upload(failedOnly){
    if(!active()||preparing||running||textbookShelf.busy)return;
    const pending=rows.filter(row=>available(row)&&Boolean(row.error)===failedOnly);
    if(!pending.length)return;
    running=true;
    updateList();
    try{
      await textbookAction(async()=>{
        const confirmedBooks=new Map();
        for(const row of pending){
          if(!active())break;
          if(!available(row))continue;
          row.progress=0;
          row.phase='판본과 보관 원본 확인 중';
          row.error='';
          paintStatus(row);paintSummary();
          try{
            let book=selectedBook(row);
            if(!book){
              const entry=textbookRegistrationCatalog(row.courseId).get(row.title);
              if(!entry)throw new Error('기존 커리큘럼 교재를 다시 선택해 주세요.');
              const course=problemCourseMeta(row.courseId);
              book={title:entry.title,courseId:row.courseId,grade:course.grade,semester:course.semester,
                edition:row.edition.trim(),publisher:row.publisher.trim(),curriculum:row.curriculum.trim(),series:'',dailyPages:5,stages:[]};
              const existing=textbookShelf.books.find(item=>textbookIdentity(item)===textbookIdentity(book));
              // Check for a previously linked copy before creating a new catalog record.
              await textbookSourcesWithFingerprint(existing?.id||'',row.hash,'problems');
              if(existing)book=existing;
            }
            const key=book.id||textbookIdentity(book);
            if(!confirmedBooks.has(key))confirmedBooks.set(key,await readRegistrationTextbook(book));
            book=confirmedBooks.get(key);
            if(!active())break;
            row.resolvedBook=book;
            row.done=await storeTextbookPdf(book,row.file,'problems',{fileHash:row.hash,onProgress:(bytes,total)=>{
              row.progress=Math.floor(100*bytes/total);
              row.phase=bytes===total?'서버 보관 확인 중':`원본 전송 중 · ${row.progress}%`;
              paintStatus(row);
            }});
            row.mapping=[courseById(book.courseId)?.name,book.title,book.edition||'판본 미기재',book.publisher].filter(Boolean).join(' · ');
            row.file=null;
          }catch(error){row.error=problemErrorText(error);}
          finally{row.phase='';paintStatus(row);paintSummary();}
        }
        if(active())await loadTextbookShelf();
      });
    }finally{running=false;updateList();}
  }
  submit.onclick=()=>upload(false);
  retry.onclick=()=>upload(true);
}
