const textbookShelf={books:[],sources:[],selected:'',loaded:false,loading:false,busy:false,error:'',notice:'',
  filters:{grade:'',semester:'',publisher:'',curriculum:'',edition:''},editing:false,sourceId:'',page:1,pageInfo:null,pageRequest:0,
  covers:new Map(),coverRequests:new Set(),generation:0,answerPreview:null,legacySearch:null,autoAudit:null,batchFailures:[],catalog:null};

function clearTextbookShelf(){
  for(const cover of textbookShelf.covers.values())URL.revokeObjectURL(cover.url);
  textbookShelf.covers.clear();textbookShelf.coverRequests.clear();textbookShelf.generation++;
  Object.assign(textbookShelf,{books:[],sources:[],selected:'',loaded:false,loading:false,busy:false,editing:false,sourceId:'',page:1,pageInfo:null,answerPreview:null,legacySearch:null,autoAudit:null,batchFailures:[],catalog:null,error:'',notice:''});
}
function textbookRow(snap){return {...snap.data(),id:snap.id};}
function textbookSelected(){return textbookShelf.books.find(book=>book.id===textbookShelf.selected);}
function textbookSources(id){return textbookShelf.sources.filter(source=>source.textbookId===id);}
function textbookOption(value,label,selected){return `<option value="${escapeHtml(value)}" ${value===selected?'selected':''}>${escapeHtml(label)}</option>`;}
function textbookFormValue(data,key,max=120){return String(data.get(key)||'').trim().slice(0,max);}
function textbookIdentity(book){return JSON.stringify(['title','grade','semester','publisher','edition'].map(key=>String(book[key]||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()));}

async function refreshTextbookShelfSources(){
  if(session?.mode!=='director'||!textbookShelf.loaded)return;
  const generation=textbookShelf.generation;
  const snap=await fsdb.collection('problemSources').where('textbookId','!=','').get();
  if(generation!==textbookShelf.generation)return;
  textbookShelf.sources=snap.docs.map(textbookRow);
  const list=document.getElementById('textbookShelfCards'), detail=document.getElementById('textbookShelfFiles');
  if(list)list.innerHTML=renderTextbookCards();
  if(detail)detail.innerHTML=renderTextbookFiles(textbookSelected());
  loadTextbookCovers();
}
async function loadTextbookShelf(){
  if(session?.mode!=='director'||textbookShelf.loading)return;
  const shelf=textbookShelf, generation=shelf.generation;
  shelf.loading=true;shelf.error='';
  try{
    const [books,sources]=await Promise.all([fsdb.collection('textbooks').get(),fsdb.collection('problemSources').where('textbookId','!=','').get()]);
    if(generation!==shelf.generation)return;
    shelf.books=books.docs.map(textbookRow).sort((a,b)=>a.title.localeCompare(b.title,'ko'));
    shelf.sources=sources.docs.map(textbookRow);
    shelf.loaded=true;
    if(!shelf.books.some(book=>book.id===shelf.selected))shelf.selected=shelf.books[0]?.id||'';
  }catch(error){if(generation===shelf.generation)shelf.error=problemErrorText(error);}
  finally{if(generation===shelf.generation){shelf.loading=false;render();loadTextbookCovers();if(textbookSelected())refreshPdfBackgroundJobs();}}
}
async function textbookAction(action){
  if(session?.mode!=='director'||textbookShelf.busy)return;
  const generation=textbookShelf.generation;
  textbookShelf.busy=true;textbookShelf.error='';textbookShelf.notice='';
  const status=document.getElementById('textbookShelfStatus');
  if(status)status.textContent='처리 중…';
  try{await action();}catch(error){if(generation===textbookShelf.generation)textbookShelf.error=problemErrorText(error);}
  finally{if(generation===textbookShelf.generation){textbookShelf.busy=false;render();loadTextbookCovers();}}
}
function editTextbook(id){if(!textbookShelf.busy){textbookShelf.editing=id;render();}}
async function registerTextbook(book,editId='new'){
  const catalogKey=textbookIdentity(book),books=fsdb.collection('textbooks'),now=new Date().toISOString();
  const duplicates=await books.where('catalogKey','==',catalogKey).get();
  const duplicate=duplicates.docs.find(doc=>doc.id!==editId);
  if(duplicate){
    if(editId!=='new')throw new Error('같은 교재·판본이 이미 등록되었습니다.');
    return textbookRow(duplicate);
  }
  if(editId!=='new'){
    await books.doc(editId).update({...book,catalogKey,updatedAt:now});
    return {...book,id:editId};
  }
  for(let attempt=0;;attempt++){
    // A renamed book keeps its ID and links, even if its original title is registered again.
    const id='book_'+await sha256BlobHex(new Blob([attempt?JSON.stringify([catalogKey,attempt]):catalogKey]));
    const ref=books.doc(id);
    const stored=await fsdb.runTransaction(async tx=>{
      const existing=await tx.get(ref);
      if(existing.exists)return existing.data().catalogKey===catalogKey?{book:textbookRow(existing),created:false}:null;
      tx.set(ref,{...book,catalogKey,updatedAt:now,createdAt:now});
      return {book:{...book,id},created:true};
    });
    if(stored){
      if(stored.created&&window.BT?.createTextbookBookmark){
        try{await window.BT.createTextbookBookmark(stored.book);}
        catch(error){textbookShelf.notice='교재는 등록했습니다. 책갈피 생성은 서재에서 다시 시도할 수 있습니다.';console.warn('교재 책갈피',error);}
      }
      return stored.book;
    }
  }
}
async function createShelfTextbookBookmark(){
  const book=textbookSelected();
  if(!book||!window.BT?.createTextbookBookmark)return;
  await textbookAction(async()=>{
    const result=await window.BT.createTextbookBookmark(book);
    textbookShelf.notice={created:'교재용 책갈피를 출력 보관함에 추가했습니다.',exists:'이미 교재용 책갈피가 있습니다.',
      pending:'이 학년·학기에 승인된 학습 영역이 없습니다.'}[result];
  });
}
async function saveTextbook(form){
  const data=new FormData(form), editId=textbookShelf.editing;
  await textbookAction(async()=>{
    const book=Object.fromEntries(['title','grade','semester','publisher','series','curriculum','edition','courseId'].map(key=>[key,textbookFormValue(data,key)]));
    if(!book.title)throw new Error('교재명을 입력해주세요.');
    book.dailyPages=Number(data.get('dailyPages'));
    if(!Number.isInteger(book.dailyPages)||book.dailyPages<1||book.dailyPages>30)throw new Error('기본 분량은 1~30쪽으로 입력해주세요.');
    const entries=textbookFormValue(data,'stages',1500).split('\n').map(s=>s.trim()).filter(Boolean);
    book.stages=entries.map(line=>{
      const [,name,pages]=line.match(/^([^=]{1,40})=(\d{1,2})$/)||[];
      const count=Number(pages);
      if(!name?.trim()||count<1||count>30)throw new Error('단계별 분량은 A=5처럼 입력해주세요.');
      return {name:name.trim(),dailyPages:count};
    });
    if(book.stages.length>20||new Set(book.stages.map(stage=>stage.name)).size!==book.stages.length)throw new Error('단계는 이름이 겹치지 않게 20개까지 입력할 수 있습니다.');
    textbookShelf.selected=(await registerTextbook(book,editId)).id;
    textbookShelf.editing=false;textbookShelf.sourceId='';textbookShelf.pageInfo=null;
    await loadTextbookShelf();
  });
}

function selectTextbook(id){
  if(textbookShelf.busy)return;
  Object.assign(textbookShelf,{selected:id,editing:false,sourceId:'',pageInfo:null,answerPreview:null,legacySearch:null,autoAudit:null,catalog:null,error:'',notice:''});
  textbookShelf.pageRequest++;render();loadTextbookCovers();refreshPdfBackgroundJobs();
}
function openAssignedTextbook(id){
  if(session?.mode!=='director')return;
  selectTextbook(id);
  goto('textbookShelf');
}
async function openTextbookTrackLink(studentId,trackId){
  if(session?.mode!=='director'||document.getElementById('textbookTrackLink'))return;
  const track=db.practiceProgress[studentId]?.tracks?.find(row=>row.id===trackId);
  if(!track)return;
  const dialog=document.createElement('dialog');
  dialog.id='textbookTrackLink';dialog.setAttribute('aria-label','배정 교재에 서재 연결');
  dialog.innerHTML=`<form class="card textbook-fields"><h3>${escapeHtml(track.book)} · 교재 서재 연결</h3>
    <label>연결할 교재 <select name="textbookId" disabled></select></label><p role="status">같은 과정의 교재를 불러오는 중…</p>
    <button class="btn gold" disabled>교재 연결 저장</button><button type="button" class="btn outline">닫기</button></form>`;
  document.body.append(dialog);dialog.showModal();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const form=dialog.querySelector('form'), status=dialog.querySelector('[role=status]');
  const picker=form.elements.textbookId,submit=form.querySelector('button:not([type])');
  form.querySelector('button[type=button]').onclick=()=>dialog.close();
  try{
    const books=(await fsdb.collection('textbooks').where('courseId','==',track.courseId).get()).docs.map(textbookRow);
    picker.innerHTML=textbookOption('','연결 안 함',track.textbookId||'')+
      books.map(book=>textbookOption(book.id,[book.title,book.publisher,book.edition].filter(Boolean).join(' · '),track.textbookId)).join('');
    if(track.textbookId&&!books.some(book=>book.id===track.textbookId)){
      picker.insertAdjacentHTML('beforeend',textbookOption(track.textbookId,'현재 연결 교재',track.textbookId));
    }
    status.textContent=books.length?'':'서재에서 이 과정으로 지정한 교재가 없습니다.';
    picker.disabled=false;submit.disabled=false;
  }catch(error){status.textContent=problemErrorText(error);return;}
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled||session?.mode!=='director')return;
    const id=picker.value;
    submit.disabled=true;picker.disabled=true;
    const ref=fsdb.collection('practiceProgress').doc(studentId);
    const before=db.practiceProgress[studentId];
    try{
      const snapshot=await fsdb.runTransaction(async tx=>{
        const current=(await tx.get(ref)).data();
        const latest=current?.tracks?.find(row=>row.id===trackId);
        if(!latest||latest.courseId!==track.courseId)throw new Error('교재 배정이 바뀌었습니다. 화면을 다시 열어 주세요.');
        if((latest.textbookId||'')!== (track.textbookId||''))throw new Error('연결 상태가 바뀌었습니다. 화면을 다시 열어 주세요.');
        if((latest.textbookId||'')===id)return current;
        if(id){
          const book=(await tx.get(fsdb.collection('textbooks').doc(id))).data();
          if(!book||book.courseId!==latest.courseId)throw new Error('같은 과정의 서재 교재를 선택해 주세요.');
        }
        const tracks=current.tracks.map(row=>{
          if(row.id!==trackId)return row;
          const updated={...row};
          if(id)updated.textbookId=id;else delete updated.textbookId;
          return updated;
        });
        tx.update(ref,{tracks});
        return {...current,tracks};
      });
      if(session?.mode==='director'){
        if(db.practiceProgress[studentId]===before)db.practiceProgress[studentId]=snapshot;
        render();
      }
      if(dialog.open)dialog.close();
    }catch(error){status.textContent=problemErrorText(error);}
    finally{submit.disabled=false;picker.disabled=false;}
  };
}
async function loadTextbookCovers(){
  if(session?.mode!=='director'||currentView!=='textbookShelf')return;
  const generation=textbookShelf.generation;
  await Promise.all([...document.querySelectorAll('[data-textbook-cover]')].map(async el=>{
    const id=el.dataset.textbookCover, version=el.dataset.coverVersion, saved=textbookShelf.covers.get(id);
    if(saved?.version===version){el.src=saved.url;return;}
    if(!version||textbookShelf.coverRequests.has(id))return;
    textbookShelf.coverRequests.add(id);
    try{
      const blob=await pdfBackgroundApi('/covers/'+encodeURIComponent(id),{binary:true});
      if(generation!==textbookShelf.generation||textbookShelf.books.find(book=>book.id===id)?.coverUpdatedAt!==version)return;
      if(saved)URL.revokeObjectURL(saved.url);
      const url=URL.createObjectURL(blob);textbookShelf.covers.set(id,{version,url});
      for(const current of document.querySelectorAll('[data-textbook-cover]'))if(current.dataset.textbookCover===id&&current.dataset.coverVersion===version)current.src=url;
    }catch(error){if(el.isConnected){el.hidden=true;el.parentElement.classList.add('no-cover');}}
    finally{if(generation===textbookShelf.generation)textbookShelf.coverRequests.delete(id);}
  }));
}
async function uploadTextbookCover(input){
  const file=input.files[0],book=textbookSelected();input.value='';
  if(!file||!book)return;
  await textbookAction(async()=>{
    if(file.size>2*1024*1024)throw new Error('표지 이미지는 2MB 이하로 선택해주세요.');
    await pdfBackgroundApi('/covers/'+encodeURIComponent(book.id),{method:'POST',body:file});
    await fsdb.collection('textbooks').doc(book.id).update({coverUpdatedAt:new Date().toISOString(),coverSource:'manual'});
    textbookShelf.notice='표지를 비공개로 보관했습니다.';
    await loadTextbookShelf();
  });
}

async function setTextbookCoverFromPdf(bookId,pdf){
  const ref=fsdb.collection('textbooks').doc(bookId);
  if((await ref.get()).data()?.coverUpdatedAt)return;
  const {blob}=await pdfBackgroundPagePng(await pdf.getPage(1),{maxDimension:560,mime:'image/jpeg'});
  const result=await pdfBackgroundApi('/covers/'+encodeURIComponent(bookId)+'?automatic=1',{method:'POST',body:blob});
  if(!result.automatic)return;
  await fsdb.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    if(snap.exists&&!snap.data().coverUpdatedAt)tx.update(ref,{coverUpdatedAt:new Date().toISOString(),coverSource:'pdf-first-page'});
  });
  await loadTextbookShelf();
}
async function generateTextbookCover(sourceId){
  const book=textbookSelected(),row=textbookSources(book?.id).find(source=>source.id===sourceId);
  if(!row?.sourceUploaded||row.assetKind!=='problems'||book.coverUpdatedAt)return;
  await textbookAction(async()=>{
    const pdf=await openStoredBackgroundPdf(row.backgroundJobId);
    try{await setTextbookCoverFromPdf(book.id,pdf);}
    finally{await pdf.destroy();}
  });
}

async function persistTextbookPdfSource(job,sourceMeta){
  if(session?.mode!=='director'||!job.textbookId)return;
  const ref=fsdb.collection('problemSources').doc('pdfjob_'+job.id);
  const states={archived:'archived',stored:'stored',imported:'complete'};
  const state=states[job.status];
  const known=textbookShelf.sources.find(row=>row.id===ref.id);
  const hasPageCount=Number.isInteger(job.pageCount);
  const needsPageCount=row=>hasPageCount&&!Number.isInteger(row.pageCount);
  if(known&&known.textbookId===job.textbookId&&known.backgroundImportState===state&&known.sourceUploaded===job.sourceUploaded&&!needsPageCount(known))return;
  if(!sourceMeta&&!known)sourceMeta=(await pdfBackgroundApi('/'+job.id+'/resume')).sourceMeta;
  const changed=await fsdb.runTransaction(async tx=>{
    const snap=await tx.get(ref),existing=snap.data();
    if(existing?.textbookId&&existing.textbookId!==job.textbookId)throw new Error('이 PDF는 다른 교재에 연결되어 있습니다.');
    if(existing){
      const patch={};
      if(!existing.textbookId)Object.assign(patch,{textbookId:job.textbookId,assetKind:job.assetKind});
      if((job.sourceUploaded||job.originalChecked)&&existing.sourceUploaded!==job.sourceUploaded)patch.sourceUploaded=job.sourceUploaded;
      if(needsPageCount(existing))patch.pageCount=job.pageCount;
      if(state&&existing.backgroundImportState!==state&&!['complete','partial'].includes(existing.backgroundImportState))patch.backgroundImportState=state;
      if(!Object.keys(patch).length)return false;
      tx.set(ref,patch,{merge:true});
    }else{
      tx.set(ref,{...sourceMeta,textbookId:job.textbookId,assetKind:job.assetKind,title:job.fileName.replace(/\.pdf$/i,''),fileName:job.fileName,
        fileHash:job.fileHash,pageCount:job.pageCount??null,problemCount:job.problemCount||0,sourceType:'pdf',ingestMethod:'server-background-v1',
        backgroundJobId:job.id,sourceUploaded:job.sourceUploaded,backgroundImportState:state||'writing',createdAt:job.createdAt||new Date().toISOString()});
    }
    return true;
  });
  if(changed)await refreshTextbookShelfSources();
}
async function searchTextbookPdfJobs(term,more=false){
  const book=textbookSelected();
  if(!book)return;
  await textbookAction(async()=>{
    const prior=more?textbookShelf.legacySearch:null;
    const query=String(term??prior?.term??'').normalize('NFKC').trim();
    const normalize=value=>value.normalize('NFKC').replace(/\s/g,'').toLowerCase();
    const data=await pdfBackgroundApi(prior?.cursor?'?cursor='+encodeURIComponent(prior.cursor):'');
    const jobs=data.jobs.filter(job=>!job.textbookId&&normalize(job.fileName).includes(normalize(query)));
    textbookShelf.legacySearch={term:query,jobs:[...(prior?.jobs||[]),...jobs],cursor:data.cursor,originals:prior?.originals||{}};
  });
}
async function checkTextbookPdfOriginal(jobId){
  await textbookAction(async()=>{
    textbookShelf.legacySearch.originals[jobId]=await pdfBackgroundApi('/'+jobId+'/original-status');
  });
}
async function attachTextbookPdfJob(jobId){
  const book=textbookSelected();
  if(!book)return;
  await textbookAction(async()=>{
    const [{job},original,info]=await Promise.all([pdfBackgroundApi('/'+jobId),pdfBackgroundApi('/'+jobId+'/original-status'),pdfBackgroundApi('/'+jobId+'/resume')]);
    if(job.textbookId)throw new Error('이 PDF 작업에는 이미 교재가 지정되어 있습니다.');
    await textbookSourcesWithFingerprint(book.id,job.fileHash,'problems');
    await persistTextbookPdfSource({...job,textbookId:book.id,assetKind:'problems',sourceUploaded:original.stored,originalChecked:true},info.sourceMeta);
    textbookShelf.legacySearch.originals[jobId]=original;
    if(job.status==='ready'||(job.status==='error'&&job.donePages.length))await importPdfBackgroundResult(jobId,job.status==='error');
    if(!pdfBackgroundState.jobs.some(row=>row.id===jobId))pdfBackgroundState.jobs.push(job);
    textbookShelf.notice='기존 PDF 작업을 교재에 연결했습니다.';
  });
}
async function textbookSourcesWithFingerprint(bookId,hash,kind){
  const snap=await fsdb.collection('problemSources').where('fileHash','==',hash).get({source:'server'});
  const isProblem=kind==='problems';
  if(snap.docs.some(doc=>{
    const row=doc.data();
    return row.textbookId===bookId&&row.assetKind&&
      (row.assetKind==='problems')!==isProblem;
  }))throw new Error('같은 파일이 이 교재의 다른 역할로 이미 등록됐습니다.');
  return snap.docs;
}
async function linkExistingTextbookPdf(book,hash,docs){
  const existing=docs.find(doc=>{
    const row=doc.data();
    return row.textbookId===book.id&&row.backgroundJobId&&!['answers','teacher'].includes(row.assetKind)&&['complete','partial','stored'].includes(row.backgroundImportState);
  });
  if(existing){
    const row=existing.data();
    if(!row.sourceUploaded||row.pageCount===null)return false;
    const proof=await pdfBackgroundApi('/'+encodeURIComponent(row.backgroundJobId)+'/original-status');
    return proof.stored===true;
  }
  const legacy=docs.filter(doc=>{
    const row=doc.data();
    return !row.textbookId&&row.backgroundJobId&&row.backgroundImportState==='complete';
  });
  if(legacy.length!==1)return false;
  const proof=await pdfBackgroundApi('/'+encodeURIComponent(legacy[0].data().backgroundJobId)+'/original-status');
  if(!proof.stored)return false;
  return fsdb.runTransaction(async tx=>{
    const current=await tx.get(legacy[0].ref),source=current.data();
    if(!current.exists||source.fileHash!==hash||source.backgroundImportState!=='complete')return false;
    if(source.textbookId)return source.textbookId===book.id;
    tx.set(legacy[0].ref,{textbookId:book.id,assetKind:'problems',sourceUploaded:proof.stored},{merge:true});
    return true;
  });
}
async function uploadTextbookPdfs(input,assetKind){
  const files=Array.from(input.files||[]),book=textbookSelected();input.value='';
  if(!book||!files.length||pdfBackgroundState.uploading)return;
  await textbookAction(async()=>{
    const failures=[];let completed=0;
    for(const [index,file] of files.entries()){
      pdfBackgroundMessage(`PDF ${index+1}/${files.length} · ${file.name}`);
      try{
        await storeTextbookPdf(book,file,assetKind);
        completed++;
      }catch(error){failures.push(`${file.name} · ${problemErrorText(error)}`);}
    }
    await refreshTextbookShelfSources();
    textbookShelf.notice=`${completed}/${files.length}개 접수 또는 기존 원본 연결 완료`;
    if(failures.length)textbookShelf.error=failures.join('\n');
  });
}
async function storeTextbookPdf(book,file,assetKind){
  if(file.size>PDF_BROWSER_MAX_BYTES)throw new Error('PDF 한 파일당 512MB까지 지원합니다.');
  const filenameRole=problemPdfPairedRole(file.name);
  if(assetKind==='problems'&&filenameRole==='teacher')throw new Error('교사용 자료는 정답 PDF에서 등록해주세요.');
  if(assetKind!=='problems'&&filenameRole==='student')throw new Error('학생용 자료는 문제 PDF에서 등록해주세요.');
  const fileHash=await pdfSourceFingerprint(file);
  const sameFile=await textbookSourcesWithFingerprint(book.id,fileHash,assetKind);
  if(assetKind==='problems'&&await linkExistingTextbookPdf(book,fileHash,sameFile))return;
  const job=await backgroundIngestProblemPdf(file,{textbookId:book.id,assetKind,fileHash,sourceMeta:{grade:book.grade,semester:book.semester,
    curriculum:book.curriculum||'',edition:book.edition||'',materialKind:'textbook'}});
  const proof=await pdfBackgroundApi('/'+encodeURIComponent(job.id)+'/original-status');
  if(!proof.stored)throw new Error('서버에서 보관 원본을 확인하지 못했습니다. 기존 문항은 그대로 두고 PDF 보관 상태를 다시 확인해주세요.');
}
function addTextbookBatchRow(list){
  if(list.children.length>=10)return;
  const row=document.createElement('fieldset');
  row.className='textbook-fields';
  row.innerHTML='<legend>교재 '+(list.children.length+1)+'</legend>'+[['title','교재명'],['publisher','출판사'],['grade','학년'],
    ['semester','학기'],['curriculum','교육과정'],['edition','판본']].map(([key,label])=>`<label>${label}<input name="${key}" maxlength="120" ${key==='title'?'required':''}></label>`).join('')+
    '<label>문제 PDF<input name="problems" type="file" multiple accept="application/pdf,.pdf"></label>'+
    '<label>정답 PDF<input name="answers" type="file" multiple accept="application/pdf,.pdf"></label>'+textbookAnswerKindPicker('answerKind');
  list.append(row);
}
function textbookAnswerKindPicker(name){
  return `<label>정답 자료 형태<select name="${name}" aria-label="정답 자료 형태"><option value="answers">일반 정답지·정답해설지</option><option value="teacher">교사용 전체 교재</option></select></label>`;
}
function submitTextbookBatch(form){
  const entries=[...form.querySelectorAll('fieldset')].map(row=>{
    const fields=new FormData();
    for(const input of row.querySelectorAll('input:not([type=file])'))fields.set(input.name,input.value);
    const book=Object.fromEntries(['title','publisher','grade','semester','curriculum','edition'].map(key=>[key,textbookFormValue(fields,key)]));
    return {book:{...book,dailyPages:5,stages:[]},files:[...row.querySelectorAll('input[type=file]')].flatMap(input=>
      [...input.files].map(file=>({file,kind:input.name==='problems'?'problems':row.querySelector('select').value})))};
  });
  return runTextbookBatch(entries);
}
async function runTextbookBatch(entries){
  await textbookAction(async()=>{
    const pending=[],errors=[];
    let processed=0,filesSaved=0;
    for(const entry of entries){
      let book=entry.book;
      pdfBackgroundMessage(`교재 ${++processed}/${entries.length} · ${book.title}`);
      try{if(!book.id)book=await registerTextbook(book);}
      catch(error){pending.push(entry);errors.push(`${book.title} · ${problemErrorText(error)}`);continue;}
      textbookShelf.selected=book.id;
      const failed=[];
      for(const {file,kind} of entry.files){
        try{await storeTextbookPdf(book,file,kind);filesSaved++;}
        catch(error){failed.push({file,kind});errors.push(`${book.title} · ${file.name} · ${problemErrorText(error)}`);}
      }
      if(failed.length)pending.push({book,files:failed});
    }
    textbookShelf.batchFailures=pending;textbookShelf.editing=false;
    await loadTextbookShelf();
    textbookShelf.notice=`교재 ${entries.length-pending.length}/${entries.length}건 처리 완료 · PDF ${filesSaved}개 보관 또는 연결`;
    textbookShelf.error=errors.join('\n');
  });
}
async function readTextbookOriginal(source){
  const path='/'+encodeURIComponent(source.backgroundJobId);
  const [{job},blob]=await Promise.all([pdfBackgroundApi(path),pdfBackgroundApi(path+'/source',{binary:true})]);
  if(source.fileHash&&source.fileHash!==job.fileHash)throw new Error('교재에 연결된 원본의 지문이 다릅니다.');
  if(job.sourceFingerprintVerified&&await pdfSourceFingerprint(blob)!==job.fileHash)throw new Error('보관 원본과 받은 파일의 지문이 다릅니다.');
  return blob;
}
async function downloadTextbookPdf(id){
  const selected=textbookSelected();
  const source=textbookSources(selected?.id).find(row=>row.id===id);
  if(!source?.backgroundJobId||!source.sourceUploaded)return;
  await textbookAction(async()=>{
    const blob=await readTextbookOriginal(source);
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=source.fileName||'원본.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  });
}
async function openTextbookOriginal(id,startPage=1,region=null){
  const source=textbookSources(textbookSelected()?.id).find(row=>row.id===id);
  if(session?.mode!=='director'||!source?.backgroundJobId||!source.sourceUploaded||document.getElementById('textbookOriginal'))return;
  if(region&&(![region.left,region.top,region.right,region.bottom].every(value=>Number.isFinite(value)&&value>=0&&value<=1)||
    region.left>=region.right||region.top>=region.bottom))region=null;
  const dialog=document.createElement('dialog');
  dialog.id='textbookOriginal';dialog.setAttribute('aria-label','교재 PDF 원본');
  dialog.style.cssText='width:min(92vw,900px);max-height:90vh;padding:16px;margin:auto;';
  dialog.innerHTML=`<div class="row between"><b>${escapeHtml(source.fileName)}</b><form method="dialog"><button class="btn outline">닫기</button></form></div>
    <details><summary>PDF 교재 정보 후보</summary><p data-original-metadata>PDF 정보 확인 중…</p></details>
    <label>PDF 쪽 <input type="number" min="1" value="${Number(startPage)||1}" style="width:85px" disabled></label><p role="status">원본 확인 중…</p><div data-original-page></div>`;
  const input=dialog.querySelector('input'),status=dialog.querySelector('[role=status]'),content=dialog.querySelector('[data-original-page]');
  document.body.append(dialog);dialog.showModal();
  let pdf,request=0;
  dialog.addEventListener('close',()=>{request++;dialog.remove();if(pdf)void pdf.destroy().catch(()=>{});},{once:true});
  async function viewPage(){
    const n=input.valueAsNumber,run=++request;
    if(!Number.isInteger(n)||n<1||n>pdf.numPages){status.textContent='PDF 쪽 번호를 확인해주세요.';return;}
    status.textContent='원본 쪽을 여는 중…';
    try{
      const {blob}=await pdfBackgroundPagePng(await pdf.getPage(n),{maxDimension:1300});
      const image=await createImageBitmap(blob);
      if(run!==request||session?.mode!=='director'){image.close();return;}
      const crop=region&&n===startPage?region:{left:0,top:0,right:1,bottom:1};
      const left=Math.floor(crop.left*image.width),top=Math.floor(crop.top*image.height);
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(crop.right*image.width)-left;canvas.height=Math.ceil(crop.bottom*image.height)-top;
      canvas.style.cssText='display:block;max-width:100%;margin:auto;';
      canvas.getContext('2d').drawImage(image,left,top,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
      image.close();content.replaceChildren(canvas);status.textContent=`${n}/${pdf.numPages}쪽${region&&n===startPage?' · 정답 원본 영역':''}`;
    }catch(error){if(run===request)status.textContent=problemErrorText(error);}
  }
  try{
    pdf=await openBackgroundPdf(await readTextbookOriginal(source));
    if(!dialog.isConnected){await pdf.destroy();return;}
    input.max=String(pdf.numPages);input.disabled=false;input.onchange=viewPage;
    void displayTextbookCoverMetadata(pdf,dialog.querySelector('[data-original-metadata]'));
    await viewPage();
  }catch(error){if(dialog.isConnected)status.textContent=problemErrorText(error);}
}
function reviewTextbookPdf(id){
  const source=textbookSources(textbookSelected()?.id).find(row=>row.id===id);
  if(session?.mode!=='director'||source?.assetKind!=='problems')return;
  problemStore.ingest.sourceFilter=id;problemStore.ingest.loaded=false;goto('problemWorkshop');
}
function textbookPageDoc(id,page){return fsdb.collection('problemSources').doc(id).collection('pages').doc(String(page));}
async function openTextbookPage(sourceId,page=1){
  if(session?.mode!=='director'||textbookShelf.busy)return;
  const source=textbookSources(textbookSelected()?.id).find(row=>row.id===sourceId);
  if(!source||!Number.isInteger(page)||page<1||page>source.pageCount)return;
  const request=++textbookShelf.pageRequest,generation=textbookShelf.generation;
  Object.assign(textbookShelf,{sourceId,page,pageInfo:null});render();
  try{
    const drafts=fsdb.collection('problemDrafts').where('sourceId','==',sourceId);
    const [meta,...results]=await Promise.all([textbookPageDoc(sourceId,page).get(),...(source.assetKind==='problems'?
      [drafts.where('page','==',page).get(),drafts.where('labelOrigin.page','==',page).get()]:[])]);
    if(request!==textbookShelf.pageRequest||generation!==textbookShelf.generation)return;
    const rows=[...new Map(results.flatMap(result=>result.docs).map(doc=>[doc.id,textbookRow(doc)])).values()]
      .filter(row=>Number(row.labelOrigin?.page||row.page)===page&&!['excluded','superseded'].includes(row.status));
    textbookShelf.pageInfo={meta:meta.data()||{},rows};render();
  }catch(error){if(request===textbookShelf.pageRequest&&generation===textbookShelf.generation){textbookShelf.error=problemErrorText(error);textbookShelf.sourceId='';render();}}
}
async function saveTextbookPage(form){
  const formData=new FormData(form),{sourceId,page,pageInfo}=textbookShelf,book=textbookSelected();
  if(!pageInfo||!book||!textbookSources(book.id).some(row=>row.id===sourceId))return;
  await textbookAction(async()=>{
    const patch=Object.fromEntries(['printedPage','unit','subunit','stage','numberingSection'].map(key=>[key,textbookFormValue(formData,key)]));
    const sources=textbookSources(book.id),current=sources.find(row=>row.id===sourceId);
    patch.counterpartSourceId=textbookFormValue(formData,'counterpartSourceId');
    patch.counterpartPage=Number(formData.get('counterpartPage'))||null;
    if(patch.counterpartSourceId||patch.counterpartPage){
      const other=sources.find(row=>row.id===patch.counterpartSourceId);
      if(!other||(other.assetKind==='problems')===(current.assetKind==='problems')||!Number.isInteger(patch.counterpartPage)||patch.counterpartPage<1||patch.counterpartPage>other.pageCount){
        throw new Error('같은 교재의 상대 PDF와 유효한 쪽 번호를 함께 선택해주세요.');
      }
    }
    if(patch.stage&&!book.stages?.some(stage=>stage.name===patch.stage)&&patch.stage!==pageInfo.meta.stage)throw new Error('교재에 등록된 학습 단계를 선택해주세요.');
    patch.pass=formData.has('pass');
    await textbookPageDoc(sourceId,page).set({textbookId:book.id,pdfPage:page,...patch,updatedAt:new Date().toISOString()},{merge:true});
    textbookShelf.pageInfo.meta=patch;textbookShelf.answerPreview=null;textbookShelf.notice='페이지 구조를 저장했습니다.';
  });
}

function textbookAnswerFormat(answer){
  const raw=String(answer||'').trim();
  const value=problemPdfNfkcKeepMath(raw).replace(/[−–]/g,'-');
  if(/^[①②③④⑤]$/.test(String(answer||'').trim()))return '선택 번호';
  if(/^\([^,()]+,[^,()]+\)$/.test(value))return '좌표';
  if(/(?:또는|[;,])/.test(value))return '복수 정답';
  if(/(?:√|\\sqrt)/.test(value))return '근호';
  if(/^(?:[+-]?\d+|\(.+\))\s*[\/⁄]\s*[+-]?\d+$/.test(value))return '분수';
  if(/(?:\d\s*(?:cm|mm|kg|㎠|㎡|m[²³]?|도|초|원)(?:[²³]|[23])?$)/i.test(value))return '단위 포함';
  if(/[²³¹⁰⁴-⁹]|\^/.test(value))return '지수식';
  if(/^[+-]?\d+\.\d+$/.test(value))return '소수';
  if(/^[+-]?\d+$/.test(value))return '정수';
  return '식·텍스트';
}
function textbookDraftMaterial(draft,suggestion){
  if(!problemDraftIsOpen(draft))return null;
  const value=draft.answerMethod==='director-review'?'':suggestion.value;
  const explanation=draft.verifiedMaterialExplanation?'':suggestion.explanation;
  return value||explanation?{...suggestion,value,explanation}:null;
}
function textbookMaterialCandidate(item,asset){
  return {value:String(item.answer||'').slice(0,200),format:item.answer?textbookAnswerFormat(item.answer):'',
    explanation:item.explanation||'',problemPage:item.problemPage||null,answerPage:item.answerPage||null,explanationPage:item.explanationPage||null,
    answerEvidence:item.answerPage?{page:item.answerPage,fileHash:asset.fileHash||'',region:item.answerRegion||null}:null,
    sourceId:asset.id,fileName:asset.fileName,assetKind:asset.assetKind,basis:item.basis||'인쇄 문항번호 대조'};
}
const textbookEvidenceFields=['unit','subunit','numberingSection','counterpartSourceId','counterpartPage','pass'];
function textbookPageEvidence(meta){
  return JSON.stringify(textbookEvidenceFields.map(field=>meta?.[field]??null));
}
function textbookAssetEvidence(row){
  return JSON.stringify(['textbookId','assetKind','backgroundJobId','fileHash','edition','curriculum','backgroundImportState','sourceUploaded']
    .map(field=>row?.[field]??null));
}
function textbookCheckAnswerPair(source,asset){
  if(!source)return;
  if(source.fileHash&&source.fileHash===asset.fileHash)throw new Error('같은 PDF를 문제와 정답 자료로 대조할 수 없습니다.');
  const normalized=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,'').toLowerCase();
  for(const [field,label] of [['edition','판본'],['curriculum','교육과정']]){
    if(source[field]&&asset[field]&&normalized(source[field])!==normalized(asset[field]))
      throw new Error('문제 PDF와 정답 PDF의 등록 '+label+'이 서로 다릅니다.');
  }
}
async function previewTextbookAnswers(form){
  if(pdfBackgroundState.archiveOnly!==false)return;
  const book=textbookSelected(),data=new FormData(form),sources=textbookSources(book?.id);
  const source=sources.find(row=>row.id===data.get('questionSource')&&row.assetKind==='problems'&&row.backgroundImportState==='complete');
  const asset=sources.find(row=>row.id===data.get('answerSource')&&['answers','teacher'].includes(row.assetKind)&&row.backgroundImportState==='archived');
  if(!asset||(data.get('questionSource')&&!source))return;
  await textbookAction(async()=>{
    textbookCheckAnswerPair(source,asset);
    const teacher=asset.assetKind==='teacher';
    const readAt=performance.now(),pdf=await openBackgroundPdf(await readTextbookOriginal(asset));
    const start=performance.now();
    let material;
    try{material=await extractTextbookAnswerMaterial(pdf,teacher);}
    finally{await pdf.destroy();}
    let matches,eligible=0;
    if(source){
      const pageMap=async id=>new Map((await fsdb.collection('problemSources').doc(id).collection('pages').get()).docs.map(doc=>[Number(doc.id),doc.data()]));
      const [raw,studentPages,answerPages]=await Promise.all([fsdb.collection('problemDrafts').where('sourceId','==',source.id).get(),pageMap(source.id),pageMap(asset.id)]);
      const drafts=raw.docs.map(textbookRow),context={studentSourceId:source.id,answerSourceId:asset.id,studentPages,answerPages};
      eligible=drafts.filter(problemDraftIsOpen).length;
      matches=matchTextbookAnswerMaterial(drafts,material,teacher,context).flatMap(({draft,key,item})=>{
        const suggestion=textbookDraftMaterial(draft,textbookMaterialCandidate(item,asset));
        const [studentPage,answerPage]=textbookMatchPageNumbers(draft,item);
        const evidence=[
          {sourceId:source.id,page:studentPage,signature:textbookPageEvidence(studentPages.get(studentPage))},
          {sourceId:asset.id,page:answerPage,signature:textbookPageEvidence(answerPages.get(answerPage))},
        ].filter(row=>Number.isInteger(row.page)&&row.page>0);
        return suggestion?[{id:draft.id,number:problemSourceNumber(draft),key,updatedAt:draft.updatedAt||'',suggestion,evidence}]:[];
      });
    }else{
      matches=[...material].flatMap(([key,item])=>item.conflict?[]:[{key,number:key,suggestion:textbookMaterialCandidate(item,asset)}]);
    }
    const assets=[source,asset].filter(Boolean).map(row=>({id:row.id,signature:textbookAssetEvidence(row)}));
    textbookShelf.answerPreview={bookId:book.id,sourceId:source?.id||'',assetId:asset.id,teacher,matches,eligible,assets,
      readMs:Math.round(start-readAt),elapsedMs:Math.round(performance.now()-start)};
  });
}
async function saveTextbookAnswerSuggestions(){
  const preview=textbookShelf.answerPreview;
  if(pdfBackgroundState.archiveOnly!==false||!preview||preview.stored||preview.bookId!==textbookSelected()?.id)return;
  await textbookAction(async()=>{
    let stored=0;
    for(let i=0;i<preview.matches.length;i+=30){
      const group=preview.matches.slice(i,i+30);
      stored+=await fsdb.runTransaction(async tx=>{
        const assetSnapshots=await Promise.all(preview.assets.map(row=>tx.get(fsdb.collection('problemSources').doc(row.id))));
        if(assetSnapshots.some((snap,i)=>!snap.exists||textbookAssetEvidence(snap.data())!==preview.assets[i].signature))return 0;
        if(!preview.sourceId){
          const candidates=fsdb.collection('problemSources').doc(preview.assetId).collection('materialCandidates');
          for(const match of group)tx.set(candidates.doc('item_'+encodeURIComponent(match.key)),{...match.suggestion,key:match.key,state:'unverified'});
          return group.length;
        }
        const refs=group.map(match=>fsdb.collection('problemDrafts').doc(match.id));
        const pageReads=new Map();
        for(const match of group){
          for(const row of match.evidence){
            const ref=textbookPageDoc(row.sourceId,row.page);
            if(!pageReads.has(ref.path))pageReads.set(ref.path,tx.get(ref));
          }
        }
        const [snapshots,pages]=await Promise.all([Promise.all(refs.map(ref=>tx.get(ref))),
          Promise.all([...pageReads].map(async ([path,read])=>[path,textbookPageEvidence((await read).data())]))]);
        const currentPages=new Map(pages);
        let count=0;
        for(const [i,snap] of snapshots.entries()){
          const row=snap.data(),match=group[i];
          if(!snap.exists||row.sourceId!==preview.sourceId||problemPdfRegionAnswerKey(row)!==match.key||(row.updatedAt||'')!==match.updatedAt)continue;
          if(match.evidence.some(evidence=>currentPages.get(textbookPageDoc(evidence.sourceId,evidence.page).path)!==evidence.signature))continue;
          const suggestion=textbookDraftMaterial(row,match.suggestion);
          if(!suggestion)continue;
          tx.update(refs[i],{answerSuggestion:suggestion,updatedAt:new Date().toISOString()});count++;
        }
        return count;
      });
    }
    textbookShelf.answerPreview=null;problemStore.ingest.loaded=false;
    const skipped=preview.matches.length-stored;
    textbookShelf.notice=`검수 후보 ${stored}건 저장 · 원장 확인 대기`+
      (skipped?` · 자료가 바뀐 ${skipped}건은 대조 후 다시 확인해주세요.`:'');
  });
}
async function confirmTextbookExplanation(id,value){
  const draft=problemStore.ingest.drafts.find(row=>row.id===id),suggestion=draft?.answerSuggestion;
  const text=String(value||'').trim().slice(0,3000);
  if(session?.mode!=='director'||!problemDraftIsOpen(draft)||!text||!suggestion?.explanation)return;
  try{
    await updateProblemReviewDraft(draft,{verifiedMaterialExplanation:{text,sourceId:suggestion.sourceId,fileName:suggestion.fileName,page:suggestion.explanationPage},
      updatedAt:new Date().toISOString()});
    render();
  }catch(error){alert(problemErrorText(error));}
}
async function loadTextbookMaterialCandidates(id){
  const asset=textbookSources(textbookSelected()?.id).find(row=>row.id===id&&['answers','teacher'].includes(row.assetKind));
  if(!asset)return;
  await textbookAction(async()=>{
    const snapshot=await fsdb.collection('problemSources').doc(id).collection('materialCandidates').get();
    textbookShelf.answerPreview={stored:true,teacher:asset.assetKind==='teacher',matches:snapshot.docs.map(doc=>{
      const suggestion=doc.data();
      return {number:suggestion.key,suggestion};
    })};
  });
}

function renderTextbookCards(){
  const shelf=textbookShelf;
  const books=shelf.books.filter(book=>Object.entries(shelf.filters).every(([key,value])=>!value||book[key]===value));
  return books.map(book=>{
    const sources=textbookSources(book.id),problems=sources.filter(source=>source.assetKind==='problems'),answers=sources.filter(source=>['answers','teacher'].includes(source.assetKind));
    const ready=problems.filter(source=>source.backgroundImportState==='complete'),archived=answers.filter(source=>source.backgroundImportState==='archived');
    return `<button type="button" class="card textbook-card" data-id="${escapeHtml(book.id)}" onclick="selectTextbook(this.dataset.id)" aria-pressed="${book.id===shelf.selected}">
      <div class="textbook-cover${!book.coverUpdatedAt?' no-cover':''}">${book.coverUpdatedAt?`<img alt="${escapeHtml(book.title)} 표지" data-textbook-cover="${escapeHtml(book.id)}" data-cover-version="${escapeHtml(book.coverUpdatedAt)}">`:''}</div>
      <span><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml([book.grade,book.semester,book.publisher,book.curriculum,book.edition].filter(Boolean).join(' · '))}</small>
      <small>문제 원본 ${problems.filter(row=>row.sourceUploaded).length}개 · 문항 분리 ${ready.length}/${problems.length}건 · 정답 원본 ${archived.length}개</small></span></button>`;
  }).join('')||'<div class="empty">표시할 교재가 없습니다.</div>';
}
function renderTextbookEditor(){
  const shelf=textbookShelf,book=shelf.editing==='new'?{}:textbookSelected();
  if(shelf.editing==='batch')return `<form id="textbookBatch" class="card textbook-form" onsubmit="event.preventDefault();submitTextbookBatch(this)"><h3>교재 일괄 등록</h3>
    <div data-book-rows></div><button type="button" class="btn outline" onclick="addTextbookBatchRow(this.form.querySelector('[data-book-rows]'))">교재 항목 추가</button>
    <button class="btn gold" ${shelf.busy?'disabled':''}>교재와 원본 등록</button> <button type="button" class="btn outline" onclick="editTextbook('')">취소</button></form>`;
  if(!shelf.editing||!book)return '';
  const field=(name,label)=>`<label>${label}<input name="${name}" maxlength="120" value="${escapeHtml(book[name]||'')}" ${name==='title'?'required':''}></label>`;
  const courses=typeof sortedCourses==='function'?sortedCourses():[];
  return `<form class="card textbook-form" onsubmit="event.preventDefault();saveTextbook(this)"><h3>${shelf.editing==='new'?'교재 등록':'교재 정보 수정'}</h3><div class="textbook-fields">
    ${field('title','교재명')}${field('grade','학년')}${field('semester','학기')}${field('publisher','출판사')}${field('series','시리즈')}${field('curriculum','교육과정')}${field('edition','개정판')}
    <label>기존 과정<select name="courseId">${textbookOption('','연결 안 함',book.courseId)}${courses.map(course=>textbookOption(course.id,course.name,book.courseId)).join('')}</select></label>
    <label>하루 기본 분량(쪽)<input name="dailyPages" type="number" min="1" max="30" required value="${Number(book.dailyPages||5)}"></label>
    <label>단계별 기본 분량<textarea name="stages" rows="2" placeholder="A=5\nB=4">${escapeHtml((book.stages||[]).map(stage=>stage.name+'='+stage.dailyPages).join('\n'))}</textarea></label>
    </div><button class="btn gold" ${shelf.busy?'disabled':''}>교재 정보 저장</button> <button type="button" class="btn outline" onclick="editTextbook('')">취소</button></form>`;
}
function renderTextbookFiles(book){
  if(!book)return '';
  const sources=textbookSources(book.id),problems=sources.filter(row=>row.assetKind==='problems'&&row.backgroundImportState==='complete'),answers=sources.filter(row=>['answers','teacher'].includes(row.assetKind)&&row.backgroundImportState==='archived');
  const analysisEnabled=pdfBackgroundState.archiveOnly===false;
  const kind={problems:'문제',answers:'정답·해설',teacher:'교사용'};
  const renderRow=row=>`<li><b>${escapeHtml(row.fileName)}</b> · ${kind[row.assetKind]||'자료'} PDF · ${row.pageCount===null?'페이지 확인 필요':Number(row.pageCount)+'쪽'} · ${row.backgroundImportState==='complete'?`${Number(row.problemCount||0)}문항 분리`:row.backgroundImportState==='partial'?`${Number(row.problemCount||0)}문항 보존 · 일부 쪽 검수 필요`:row.backgroundImportState==='stored'?'원본 보관 · 분리 대기':row.backgroundImportState==='archived'?'원장 전용 원본 보관':'처리 대기'}
    ${row.unsegmentedPages?.length?`<small> 영역 검수 ${row.unsegmentedPages.map(Number).join(', ')}쪽</small>`:''}
    ${row.sourceUploaded?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTextbookOriginal(this.dataset.id)">원본 열람</button> <button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="downloadTextbookPdf(this.dataset.id)">비공개 원본 받기</button>`:''}
    ${row.sourceUploaded&&row.pageCount===null?`<button class="btn sm outline" data-job="${escapeHtml(row.backgroundJobId)}" onclick="retryTextbookPdfPageCount(this.dataset.job)">페이지 정보 다시 확인</button>`:''}
    ${row.assetKind==='problems'&&row.pageCount!==null?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="reviewTextbookPdf(this.dataset.id)">공작소에서 검수</button> <button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTextbookPage(this.dataset.id)">페이지 구조</button>`:''}
    ${analysisEnabled&&row.pageCount!==null&&answers.includes(row)?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTextbookPage(this.dataset.id)">정답 페이지 구조</button>`:''}
    ${analysisEnabled&&textbookAutoAuditSource(row.id)?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTextbookAutoAudit(this.dataset.id)">자동 검수</button> <button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTextbookAutoAudit(this.dataset.id,true)">최근 검수 이력</button>`:''}
    ${row.assetKind==='problems'&&row.sourceUploaded&&!book.coverUpdatedAt?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="generateTextbookCover(this.dataset.id)">PDF 첫 쪽으로 표지 만들기</button>`:''}
    ${analysisEnabled&&row.assetKind==='teacher'&&row.sourceUploaded&&row.backgroundImportState==='archived'?`<details><summary>이전 교사용 검수 도구</summary><button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTeacherAnnotationReview(this.dataset.id)">정답 제거 검수</button></details>`:''}
    ${analysisEnabled&&answers.includes(row)?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="loadTextbookMaterialCandidates(this.dataset.id)">저장한 후보 보기</button>`:''}</li>`;
  const picker=(name,label,rows,required=false)=>`<label>${label} <select name="${name}" ${required?'required':''}>${textbookOption('',required?'선택':'연결 없이 검수','')}${rows.map(row=>textbookOption(row.id,row.fileName,'' )).join('')}</select></label>`;
  const fileList=(label,rows)=>`<h4>${label}</h4><ul class="textbook-file-list">${rows.map(renderRow).join('')||'<li>등록된 PDF가 없습니다.</li>'}</ul>`;
  return `${fileList('문제 PDF · 학생용',sources.filter(row=>!['answers','teacher'].includes(row.assetKind)))}${fileList('정답 PDF · 원장 전용',sources.filter(row=>['answers','teacher'].includes(row.assetKind)))}${analysisEnabled&&answers.length?`<form class="row textbook-fields" onsubmit="event.preventDefault();previewTextbookAnswers(this)">${picker('questionSource','학생용 문제 PDF',problems)}${picker('answerSource','정답·해설 자료',answers,true)}<button class="btn outline" ${textbookShelf.busy?'disabled':''}>정답·해설 후보 확인</button></form>`:''}`;
}
function renderTextbookLegacyJobs(book){
  const state=textbookShelf.legacySearch;
  const rows=state?.jobs.map(job=>{
    const original=state.originals[job.id];
    const linked=textbookShelf.sources.find(row=>row.backgroundJobId===job.id);
    const status=original?.stored?'원본 보관 확인 · '+Number(original.bytes).toLocaleString('ko-KR')+'바이트':original?.uploadPending?'원본 전송 미완료':original?'서버 원본 확인되지 않음':'원본 상태 미확인';
    const id=escapeHtml(job.id);
    return `<li><b>${escapeHtml(job.fileName)}</b> · 처리 ${job.donePages.length}/${job.pageCount}쪽 · ${job.problemCount}문항
      ${job.failedPages.length?` · 실패 ${job.failedPages.map(Number).join(', ')}쪽`:''} · ${status}
      <button class="btn sm outline" data-id="${id}" onclick="checkTextbookPdfOriginal(this.dataset.id)">서버 원본 확인</button>
      ${linked?`<span>${linked.textbookId===book.id?'현재 교재에 연결됨':'다른 교재에 연결됨'}</span>`:`<button class="btn sm outline" data-id="${id}" onclick="attachTextbookPdfJob(this.dataset.id)">이 교재에 연결</button>`}</li>`;
  }).join('');
  return `<form class="row textbook-fields" onsubmit="event.preventDefault();searchTextbookPdfJobs(this.elements.term.value)">
    <label>기존 PDF 작업 파일명<input name="term" value="${escapeHtml(state?.term||'')}"></label>
    <button class="btn outline">기존 PDF 작업 찾기</button></form>
    ${state?`<ul class="textbook-file-list">${rows||'<li>이 목록에 해당 작업이 없습니다.</li>'}</ul>
      ${state.cursor?'<button class="btn outline" onclick="searchTextbookPdfJobs(null,true)">다음 작업 더 보기</button>':''}`:''}`;
}
function renderTextbookPage(){
  const {sourceId,page,pageInfo}=textbookShelf,book=textbookSelected();
  if(!sourceId||!book)return '';
  if(!pageInfo)return '<div class="card" role="status">페이지 구조 불러오는 중…</div>';
  const {meta,rows}=pageInfo,source=textbookSources(book.id).find(row=>row.id===sourceId);
  if(!source)return '';
  const field=(name,label)=>`<label>${label}<input name="${name}" maxlength="120" value="${escapeHtml(meta[name]||'')}"></label>`;
  const stages=[...new Set([...(book.stages||[]).map(stage=>stage.name),meta.stage].filter(Boolean))];
  const others=textbookSources(book.id).filter(row=>row.sourceUploaded&&(row.assetKind==='problems')!==(source.assetKind==='problems'));
  return `<form class="card textbook-form" onsubmit="event.preventDefault();saveTextbookPage(this)"><h3>페이지 구조</h3><p>${escapeHtml(source.fileName)} · 인쇄 번호 위치 기준 ${rows.length}문항 ${rows.length?`· ${escapeHtml(rows.map(row=>problemSourceNumber(row)||row.problemNo).join(', '))}`:''}</p>
    <div class="textbook-fields"><label>PDF 쪽<input type="number" min="1" max="${Number(source.pageCount)}" value="${page}" onchange="openTextbookPage(textbookShelf.sourceId,this.valueAsNumber)"></label>
    ${field('printedPage','인쇄 교재 쪽')}${field('unit','단원')}${field('subunit','소단원')}${field('numberingSection','번호 재시작 구간')}
    ${others.length?`<label>상대 PDF<select name="counterpartSourceId">${textbookOption('','대응 미지정',meta.counterpartSourceId)}${others.map(row=>textbookOption(row.id,row.fileName,meta.counterpartSourceId)).join('')}</select></label>
    <label>상대 PDF 쪽<input name="counterpartPage" type="number" min="1" value="${Number(meta.counterpartPage)||''}"></label>`:''}
    <label>학습 단계<select name="stage">${textbookOption('','미지정',meta.stage)}${stages.map(stage=>textbookOption(stage,stage,meta.stage)).join('')}</select></label>
    <label class="textbook-check"><input type="checkbox" name="pass" ${meta.pass?'checked':''}> 숙제 범위에서 PASS</label></div><button class="btn gold" ${textbookShelf.busy?'disabled':''}>페이지 구조 저장</button></form>`;
}
function renderTextbookAnswerSuggestion(draft){
  const suggestion=draft.answerSuggestion;
  if(!suggestion||!problemDraftIsOpen(draft))return '';
  const answer=suggestion.value&&draft.answerMethod!=='director-review'?`<p style="font-size:11px;margin-top:9px;">미검증 정답 후보 · <b>${escapeHtml(suggestion.value)}</b> · ${escapeHtml(suggestion.format)}
    · ${escapeHtml(suggestion.fileName)}${suggestion.answerPage?` ${Number(suggestion.answerPage)}쪽`:''}
    <button type="button" class="btn sm outline" data-value="${escapeHtml(suggestion.value)}" onclick="this.closest('[data-answer-review]').querySelector('[data-verified-answer]').value=this.dataset.value">입력란에 복사</button></p>`:'';
  const verified=draft.verifiedMaterialExplanation;
  const explanation=verified?`<details><summary>원장 확인 해설</summary><p style="white-space:pre-wrap;">${escapeHtml(verified.text)}</p></details>`:suggestion.explanation?`<details>
    <summary>미검증 해설 후보 · ${escapeHtml(suggestion.fileName)} ${Number(suggestion.explanationPage)||''}쪽</summary>
    <textarea aria-label="검토 해설" rows="4" maxlength="3000" style="width:100%;">${escapeHtml(suggestion.explanation)}</textarea>
    <button type="button" class="btn sm outline" data-id="${escapeHtml(draft.id)}" onclick="confirmTextbookExplanation(this.dataset.id,this.previousElementSibling.value)">해설 확인 저장</button>
  </details>`:'';
  return answer+explanation;
}
function renderTextbookAnswerPreview(){
  const preview=textbookShelf.answerPreview;
  if(!preview)return '';
  const summary=preview.sourceId?`${preview.eligible}문항 중 ${preview.matches.length}건 매칭 후보 · 원장 검수 전`:`원장 전용 후보 ${preview.matches.length}건`;
  const size=20,pages=Math.max(1,Math.ceil(preview.matches.length/size));
  const page=Math.max(1,Math.min(pages,preview.page||1)),start=(page-1)*size;
  return `<section class="card"><h3>정답·해설 후보 검토</h3><p>${summary}</p>${!preview.sourceId?'<p>학생용 문항을 연결하기 전에는 원본과 후보를 원장만 열람할 수 있습니다.</p>':''}
    <ul>${preview.matches.slice(start,start+size).map(({number,suggestion})=>`<li>${escapeHtml(number)}${suggestion.problemPage?` · 발문 ${suggestion.problemPage}쪽`:''}${suggestion.value?` · ${escapeHtml(suggestion.value)} · ${escapeHtml(suggestion.format)}`:''}${suggestion.answerPage?` · 정답 ${suggestion.answerPage}쪽
      <button type="button" class="btn sm outline" data-id="${escapeHtml(suggestion.sourceId)}" data-page="${Number(suggestion.answerPage)}" data-region="${escapeHtml(JSON.stringify(suggestion.answerEvidence?.region||null))}" onclick="openTextbookOriginal(this.dataset.id,Number(this.dataset.page),JSON.parse(this.dataset.region))">정답 원본 보기</button>`:''}
      ${suggestion.explanation?`<details><summary>해설 후보 · ${suggestion.explanationPage}쪽</summary><p style="white-space:pre-wrap;">${escapeHtml(suggestion.explanation)}</p></details>`:''}</li>`).join('')}</ul>
    ${pages>1?`<div class="row"><button type="button" class="btn outline" ${page===1?'disabled':''} onclick="textbookShelf.answerPreview.page=${page-1};render()">이전 후보</button>
      <span>${start+1}–${Math.min(start+size,preview.matches.length)} / ${preview.matches.length}건</span>
      <button type="button" class="btn outline" ${page===pages?'disabled':''} onclick="textbookShelf.answerPreview.page=${page+1};render()">다음 후보</button></div>`:''}
    ${preview.matches.length&&!preview.stored?'<button class="btn gold" onclick="saveTextbookAnswerSuggestions()">검수 후보로 저장</button>':''}
    <button class="btn outline" onclick="textbookShelf.answerPreview=null;render()">닫기</button></section>`;
}
function renderTextbookShelf(){
  if(session?.mode!=='director')return '';
  const shelf=textbookShelf,book=textbookSelected();
  if(!shelf.loaded&&!shelf.loading&&!shelf.error)setTimeout(loadTextbookShelf,0);
  else if(shelf.loaded)setTimeout(loadTextbookCovers,0);
  if(shelf.editing==='batch')setTimeout(()=>{
    const list=document.querySelector('#textbookBatch [data-book-rows]');
    if(list&&!list.children.length)addTextbookBatchRow(list);
  },0);
  const fields=[['grade','학년'],['semester','학기'],['publisher','출판사'],['curriculum','교육과정'],['edition','개정판']];
  return `<style>
    .textbook-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(238px,1fr));gap:9px;margin:12px 0}.textbook-card{display:flex;min-width:0;text-align:left;align-items:center;gap:10px;width:100%;cursor:pointer;color:inherit}.textbook-card[aria-pressed=true]{border-color:var(--gold,#b48a35)}.textbook-card small{display:block;margin-top:4px}.textbook-cover{width:48px;height:66px;flex:none;border:1px solid var(--line);border-radius:4px;background:#eee8d8}.textbook-cover img{width:100%;height:100%;object-fit:cover}.textbook-cover.no-cover{background:#e7edde;border-left:6px solid #729482}.textbook-fields{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin:8px 0}.textbook-fields label{display:grid;gap:3px;min-width:110px}.textbook-fields .textbook-check{display:flex;align-items:center}.textbook-fields input,.textbook-fields select,.textbook-fields textarea{max-width:100%}.textbook-form h3{margin:0}.textbook-file-list{padding-inline-start:20px}.textbook-file-list li{margin-bottom:8px}</style>
    <h1 class="page-title">교재 서재</h1><div class="row textbook-fields">${fields.map(([key,label])=>`<label>${label}<select onchange="textbookShelf.filters['${key}']=this.value;render()">${textbookOption('','전체',shelf.filters[key])}${[...new Set(shelf.books.map(book=>book[key]).filter(Boolean))].sort().map(v=>textbookOption(v,v,shelf.filters[key])).join('')}</select></label>`).join('')}
    <button class="btn gold" onclick="editTextbook('new')" ${shelf.busy?'disabled':''}>교재 등록</button><button class="btn outline" onclick="editTextbook('batch')" ${shelf.busy?'disabled':''}>교재 일괄 등록</button><button class="btn outline" onclick="loadTextbookShelf()">새로고침</button></div>
    <p id="textbookShelfStatus" role="status" style="white-space:pre-line;">${escapeHtml([shelf.notice,shelf.error].filter(Boolean).join('\n')||(shelf.loading?'교재 불러오는 중…':''))}</p>
    ${shelf.batchFailures.length?`<button class="btn outline" ${shelf.busy?'disabled':''} onclick="runTextbookBatch(textbookShelf.batchFailures)">일괄 등록 실패 항목만 다시 시도</button>`:''}${renderTextbookEditor()}<div id="textbookShelfCards" class="textbook-grid">${renderTextbookCards()}</div>
    ${book?`<section class="card"><div class="row between"><h3>${escapeHtml(book.title)}</h3><div class="row"><button class="btn sm outline" onclick="openTextbookCatalog()">분류·소분</button><button class="btn sm outline" onclick="createShelfTextbookBookmark()">교재용 책갈피 생성</button><button class="btn sm outline" data-id="${escapeHtml(book.id)}" onclick="editTextbook(this.dataset.id)">정보 수정</button></div></div>
      <div class="textbook-fields"><label>표지 이미지<input type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadTextbookCover(this)"></label>
      <label>문제 PDF 일괄 등록<input type="file" multiple accept="application/pdf,.pdf" onchange="uploadTextbookPdfs(this,'problems')"></label>
      ${textbookAnswerKindPicker('shelfAnswerKind')}<label>정답 PDF 일괄 등록<input type="file" multiple accept="application/pdf,.pdf" onchange="uploadTextbookPdfs(this,this.parentElement.parentElement.querySelector('[name=shelfAnswerKind]').value)"></label></div>
      ${book.coverSource==='pdf-first-page'?'<small>표지는 문제 PDF 첫 쪽으로 생성했습니다.</small>':''}
      <div id="problemPdfAutoStatus" role="status">${escapeHtml(pdfBackgroundState.message)}</div><div id="textbookShelfFiles">${renderTextbookFiles(book)}</div>
      ${renderTextbookLegacyJobs(book)}
      <div id="pdfBackgroundJobs" data-textbook-id="${escapeHtml(book.id)}">${renderPdfBackgroundJobs(book.id)}</div></section>`:''}${renderTextbookCatalog(book)}${renderTextbookPage()}${renderTextbookAnswerPreview()}${renderTextbookAutoAudit()}`;
}
