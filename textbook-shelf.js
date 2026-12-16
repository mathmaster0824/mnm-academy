const textbookShelf={books:[],sources:[],selected:'',loaded:false,loading:false,busy:false,error:'',notice:'',
  filters:{grade:'',semester:'',publisher:'',curriculum:'',edition:''},editing:false,
  covers:new Map(),coverRequests:new Set(),generation:0,legacySearch:null,batchFailures:[],registration:null,pdfBatchPanel:null};
const textbookArchiveJobs={jobs:[],cursor:null,loading:false};
let textbookOfficeIntakeOpened=false;

async function openBackgroundPdf(blob){
  const pdfjs=await loadMnmPdfJs();
  return pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),cMapUrl:'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',cMapPacked:true,useSystemFonts:true}).promise;
}

async function confirmTextbookArchiveService(){
  const endpoint=PHOTO_API_BASE.replace(/\/$/,'')+'/health';
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
    if(!response.ok)throw new Error(`원본 보관 서버가 응답하지 않았습니다. (HTTP ${response.status})`);
    const health=await readMnmJsonResponse(response);
    if(!health.textbookArchiveOnly||!health.textbookSeparatedRolesSupported||!health.textbookDeferredPageCount)
      throw new Error('교재 원본 보관 서버 업데이트가 필요합니다. PDF는 전송되지 않았습니다.');
  }catch(error){
    if(controller.signal.aborted)throw new Error('원본 보관 서버 연결 시간이 초과되었습니다.');
    if(error instanceof TypeError)throw new Error('원본 보관 서버에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요.');
    throw error;
  }finally{clearTimeout(timer);}
}

async function archiveTextbookOriginal(file,{textbookId,assetKind,fileHash,sourceMeta,onProgress,onStage,knownPageCount}){
  onStage?.('원본 보관 서버 연결 중');
  await confirmTextbookArchiveService();
  onStage?.('원본 전송 작업 확인 중');
  let {job}=await pdfBackgroundPost('',{textbookId,assetKind,fileHash,fileName:file.name,sourceMeta,pageCount:null},{timeoutMs:120000});
  if(job.textbookId!==textbookId||job.fileHash!==fileHash||(job.assetKind==='problems')!==(assetKind==='problems'))
    throw new Error('보관 작업의 교재 판본 또는 파일이 선택한 항목과 다릅니다.');
  if(job.status==='uploading'){
    pdfBackgroundMessage('PDF 원본 업로드 중…');
    if(!job.sourceUploaded)await uploadPdfOriginalParts(file,job.id,onProgress);
    onStage?.('서버에서 전송 원본 검증 중');
    ({job}=await pdfBackgroundPost('/'+job.id+'/archive-original',null,{timeoutMs:120000}));
  }
  onStage?.('교재 서재에 원본 연결 중');
  await persistTextbookPdfSource(job,sourceMeta);
  if(job.pageCount===null&&Number.isInteger(knownPageCount)&&knownPageCount>0&&assetKind!=='problems'){
    onStage?.('보관된 PDF의 쪽 정보 확인 중');
    job=(await pdfBackgroundPost('/'+job.id+'/source-pages',{pageCount:knownPageCount})).job;
    await persistTextbookPdfSource(job);
  }else if(job.pageCount===null){
    onStage?.('보관된 PDF의 쪽 정보 확인 중');
    const enrolled=await updateArchivePageCount(job,job.sourceFingerprintVerified&&onProgress?file:null);
    job=enrolled||job;
  }
  await refreshTextbookArchiveJobs();
  return job;
}
async function updateArchivePageCount(job,localFile=null){
  let pdf;
  try{
    const source={backgroundJobId:job.id,fileHash:job.fileHash};
    pdf=await openBackgroundPdf(localFile||await readTextbookOriginal(source));
    const current=(await pdfBackgroundPost('/'+job.id+'/source-pages',{pageCount:pdf.numPages})).job;
    await persistTextbookPdfSource(current);
    if(job.assetKind==='problems')await setTextbookCoverFromPdf(job.textbookId,pdf).catch(()=>{});
    return current;
  }catch(error){pdfBackgroundMessage('원본 보관 완료 · 페이지 정보 확인 필요 · '+problemErrorText(error));}
  finally{if(pdf)await pdf.destroy().catch(()=>{});}
}
async function retryTextbookPdfPageCount(id){
  await textbookAction(async()=>{
    const {job}=await pdfBackgroundApi('/'+encodeURIComponent(id));
    const result=await updateArchivePageCount(job);
    if(result)textbookShelf.notice='보관 원본의 페이지 정보를 갱신했습니다.';
    await refreshTextbookArchiveJobs();
  });
}
async function refreshTextbookArchiveJobs(more=false){
  if(session?.mode!=='director'||textbookArchiveJobs.loading)return;
  const generation=textbookShelf.generation;
  textbookArchiveJobs.loading=true;
  try{
    const cursor=more&&textbookArchiveJobs.cursor;
    const result=await pdfBackgroundApi(cursor?'?cursor='+encodeURIComponent(cursor):'');
    if(generation!==textbookShelf.generation)return;
    const rows=result.jobs.filter(job=>job.textbookId);
    const jobs=new Map((more?textbookArchiveJobs.jobs:[]).map(job=>[job.id,job]));
    for(const job of rows)jobs.set(job.id,job);
    Object.assign(textbookArchiveJobs,{jobs:[...jobs.values()],cursor:result.cursor,error:''});
    for(const job of rows){
      if(['stored','archived'].includes(job.status)&&job.sourceUploaded)await persistTextbookPdfSource(job);
    }
  }catch(error){if(generation===textbookShelf.generation)textbookArchiveJobs.error=problemErrorText(error);}
  finally{
    if(generation===textbookShelf.generation){
      textbookArchiveJobs.loading=false;
      const book=textbookSelected(),target=document.getElementById('textbookArchiveJobs');
      if(target&&book)target.innerHTML=renderTextbookArchiveJobs(book.id);
    }
  }
}
function renderTextbookArchiveJobs(bookId){
  const rows=textbookArchiveJobs.jobs.filter(job=>job.textbookId===bookId);
  return `<div class="row"><b>PDF 원본 보관 모드</b><button class="btn outline" onclick="refreshTextbookArchiveJobs()">진행 확인</button>${textbookArchiveJobs.cursor?`<button class="btn outline" onclick="refreshTextbookArchiveJobs(true)">이전 작업 더 보기</button>`:''}</div>
    ${textbookArchiveJobs.error?`<p role="status">${escapeHtml(textbookArchiveJobs.error)}</p>`:''}
    ${rows.length?`<ul>${rows.map(job=>`<li>${escapeHtml(job.fileName)} · ${job.sourceUploaded?'원본 보관됨':'같은 PDF를 선택해 전송 이어하기'}</li>`).join('')}</ul>`:''}`;
}

function clearTextbookShelf(){
  clearSharedTextbookAnswers();
  for(const cover of textbookShelf.covers.values())URL.revokeObjectURL(cover.url);
  textbookShelf.covers.clear();textbookShelf.coverRequests.clear();textbookShelf.generation++;
  Object.assign(textbookArchiveJobs,{jobs:[],cursor:null,loading:false,error:''});
  Object.assign(textbookShelf,{books:[],sources:[],selected:'',loaded:false,loading:false,busy:false,editing:false,legacySearch:null,batchFailures:[],registration:null,pdfBatchPanel:null,error:'',notice:''});
}
function textbookRow(snap){return {...snap.data(),id:snap.id};}
function textbookSelected(){return textbookShelf.books.find(book=>book.id===textbookShelf.selected);}
function textbookSources(id){return textbookShelf.sources.filter(source=>source.textbookId===id||source.sharedAnswer?.bindings?.some(binding=>binding.bookId===id));}
function textbookOption(value,label,selected){return `<option value="${escapeHtml(value)}" ${value===selected?'selected':''}>${escapeHtml(label)}</option>`;}
function textbookFormValue(data,key,max=120){return String(data.get(key)||'').trim().slice(0,max);}
const textbookCatalogFields=['title','grade','semester','publisher','series','curriculum','edition','courseId'];
const textbookNorm=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function textbookIdentity(book){
  const scope=book.courseId?[book.courseId]:['',textbookNorm(book.grade),textbookNorm(book.semester)];
  return JSON.stringify([...scope,...[book.title,book.publisher,book.edition,book.curriculum].map(textbookNorm)]);
}
function sameTextbookScope(a,b){
  if(a.courseId&&b.courseId)return a.courseId===b.courseId;
  return ['grade','semester'].every(key=>!a[key]||!b[key]||textbookNorm(a[key])===textbookNorm(b[key]));
}
function findExistingTextbook(book,docs,editId){
  const compatible=(key,other)=>!textbookNorm(book[key])||!textbookNorm(other[key])||textbookNorm(book[key])===textbookNorm(other[key]);
  const matches=docs.map(textbookRow).filter(other=>other.id!==editId&&textbookNorm(other.title)===textbookNorm(book.title)&&
    sameTextbookScope(book,other)&&['publisher','edition','curriculum'].every(key=>compatible(key,other)));
  if(!matches.length)return null;
  if(matches.length===1&&textbookIdentity(matches[0])===textbookIdentity(book)&&editId==='new')return matches[0];
  throw new Error('같은 교재·판본이 이미 있거나 기존 판본 정보가 불완전합니다. 등록된 교재를 선택하거나 정보를 확인해주세요.');
}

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
    if(!textbookOfficeIntakeOpened&&currentView==='textbookShelf'&&typeof location!=='undefined'&&new URLSearchParams(location.search).get('intake')==='pdf'){
      textbookOfficeIntakeOpened=true;
      if(!shelf.editing)shelf.editing='batch';
    }
    if(!shelf.books.some(book=>book.id===shelf.selected))shelf.selected=shelf.books[0]?.id||'';
  }catch(error){if(generation===shelf.generation)shelf.error=problemErrorText(error);}
  finally{if(generation===shelf.generation){shelf.loading=false;render();loadTextbookCovers();if(textbookSelected())refreshTextbookArchiveJobs();}}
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
function editTextbook(id){
  if(textbookShelf.busy)return;
  Object.assign(textbookShelf,{editing:id,registration:null,error:'',notice:''});
  render();
}
async function registerTextbook(book,editId='new'){
  const catalogKey=textbookIdentity(book),books=fsdb.collection('textbooks'),now=new Date().toISOString();
  const duplicate=findExistingTextbook(book,(await books.get({source:'server'})).docs,editId);
  if(duplicate)return duplicate;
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
      if(existing.exists)return textbookIdentity(existing.data())===catalogKey?textbookRow(existing):null;
      tx.set(ref,{...book,catalogKey,updatedAt:now,createdAt:now});
      return {...book,id};
    });
    if(stored)return stored;
  }
}
function readTextbookFields(data){
  const book=Object.fromEntries(textbookCatalogFields.map(key=>[key,textbookFormValue(data,key)]));
  if(!book.title)throw new Error('교재명을 입력해주세요.');
  book.dailyPages=Number(data.get('dailyPages')||5);
  if(!Number.isInteger(book.dailyPages)||book.dailyPages<1||book.dailyPages>30)throw new Error('기본 분량은 1~30쪽으로 입력해주세요.');
  const entries=textbookFormValue(data,'stages',1500).split('\n').map(s=>s.trim()).filter(Boolean);
  book.stages=entries.map(line=>{
    const [,name,pages]=line.match(/^([^=]{1,40})=(\d{1,2})$/)||[];
    const count=Number(pages);
    if(!name?.trim()||count<1||count>30)throw new Error('단계별 분량은 A=5처럼 입력해주세요.');
    return {name:name.trim(),dailyPages:count};
  });
  if(book.stages.length>20||new Set(book.stages.map(stage=>stage.name)).size!==book.stages.length)throw new Error('단계는 이름이 겹치지 않게 20개까지 입력할 수 있습니다.');
  return book;
}
async function saveTextbook(form){
  const data=new FormData(form), editId=textbookShelf.editing;
  await textbookAction(async()=>{
    textbookShelf.selected=(await registerTextbook(readTextbookFields(data),editId)).id;
    textbookShelf.editing=false;
    await loadTextbookShelf();
  });
}

function selectTextbook(id){
  if(textbookShelf.busy)return;
  Object.assign(textbookShelf,{selected:id,editing:false,registration:null,legacySearch:null,error:'',notice:''});
  render();loadTextbookCovers();refreshTextbookArchiveJobs();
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
    const pdf=await openBackgroundPdf(await readTextbookOriginal(row));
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
    textbookShelf.notice='기존 PDF 작업을 교재에 연결했습니다.';
  });
}
async function textbookSourcesWithFingerprint(bookId,hash,kind){
  const snap=await fsdb.collection('problemSources').where('fileHash','==',hash).get({source:'server'});
  const linked=snap.docs.map(doc=>doc.data()).filter(row=>row.textbookId);
  if(linked.some(row=>row.textbookId!==bookId))throw new Error('같은 PDF가 다른 교재 판본에 연결되어 있습니다. 등록할 판본을 확인해주세요.');
  const isProblem=kind==='problems';
  if(linked.some(row=>row.textbookId===bookId&&row.assetKind&&(row.assetKind==='problems')!==isProblem))
    throw new Error('같은 파일이 이 교재의 다른 역할로 이미 등록됐습니다.');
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
async function storeTextbookPdf(book,file,assetKind,{fileHash,onProgress,onStage}={}){
  if(file.size>PDF_BROWSER_MAX_BYTES)throw new Error('PDF 한 파일당 512MB까지 지원합니다.');
  const filenameRole=problemPdfPairedRole(file.name);
  if(assetKind==='problems'&&filenameRole==='teacher')throw new Error('교사용 자료는 정답 PDF에서 등록해주세요.');
  if(assetKind!=='problems'&&filenameRole==='student')throw new Error('학생용 자료는 문제 PDF에서 등록해주세요.');
  fileHash ||= await pdfSourceFingerprint(file);
  onStage?.('같은 원본의 보관 기록 확인 중');
  const sameFile=await textbookSourcesWithFingerprint(book.id,fileHash,assetKind);
  if(assetKind==='problems'&&await linkExistingTextbookPdf(book,fileHash,sameFile))return 'reused';
  if(assetKind!=='problems'){
    const existing=sameFile.map(doc=>doc.data()).find(row=>row.textbookId===book.id&&row.backgroundJobId&&row.sourceUploaded&&
      ['answers','teacher'].includes(row.assetKind)&&row.backgroundImportState==='archived');
    if(existing&&(await pdfBackgroundApi('/'+encodeURIComponent(existing.backgroundJobId)+'/original-status')).stored)return 'reused';
  }
  const job=await archiveTextbookOriginal(file,{textbookId:book.id,assetKind,fileHash,onProgress,onStage,sourceMeta:{grade:book.grade||'',semester:book.semester||'',
    courseId:book.courseId||'',publisher:book.publisher||'',curriculum:book.curriculum||'',edition:book.edition||'',materialKind:'textbook'}});
  onStage?.('비공개 원본 저장 확인 중');
  const proof=await pdfBackgroundApi('/'+encodeURIComponent(job.id)+'/original-status',{timeoutMs:120000});
  if(!proof.stored)throw new Error('서버에서 보관 원본을 확인하지 못했습니다. 기존 문항은 그대로 두고 PDF 보관 상태를 다시 확인해주세요.');
  return job.pageCount===null?'stored-page-pending':'stored';
}
function textbookAnswerKindPicker(name){
  return `<label>정답 자료 형태<select name="${name}" aria-label="정답 자료 형태"><option value="answers">일반 정답지·정답해설지</option><option value="teacher">교사용 전체 교재</option></select></label>`;
}
const unlinkedTextbookCourse='__textbook_unlinked__';
const textbookLevels={초:'초등',중:'중등',고:'고등',other:'기타 과정',unlinked:'과정 미연결'};
const textbookControl=(row,name)=>row.querySelector(`[name="${name}"]`);
const textbookMetadataLabels={title:'교재명',grade:'학년',semester:'학기',publisher:'출판사',series:'시리즈',curriculum:'교육과정',edition:'판본'};

function textbookCourseLevel(course){
  return courseGradeLevel(course.id)||/^(초|중|고)\s*\d/.exec(course.name)?.[1]||'other';
}
function textbookRegistrationCatalog(courseId){
  const books=textbookShelf.books.filter(book=>courseId===unlinkedTextbookCourse
    ? !book.courseId||!courseById(book.courseId) : book.courseId===courseId);
  const names=new Map();
  const course=courseById(courseId);
  if(course){
    const presets=Object.values(BOOK_PRESETS[textbookCourseLevel(course)]||{}).flat(2);
    for(const title of [...presets,...courseBookCatalog(courseId)])names.set(textbookNorm(title),{title,editions:[]});
  }
  for(const book of books){
    const key=textbookNorm(book.title), entry=names.get(key);
    if(entry?.editions.length)entry.editions.push(book);
    else names.set(key,{title:book.title,editions:[book]});
  }
  return names;
}
function textbookMetadataFields(book,editable){
  return Object.entries(textbookMetadataLabels).filter(([key])=>editable||!['title','edition'].includes(key)).map(([key,label])=>
    `<label>${label}<input name="${key}" maxlength="120" value="${escapeHtml(book[key]||'')}" ${editable?(key==='title'?'required':''):'readonly'}></label>`).join('');
}
function textbookPaceFields(book){
  return `<label>하루 기본 분량(쪽)<input name="dailyPages" type="number" min="1" max="30" required value="${Number(book.dailyPages||5)}"></label>
    <label>단계별 기본 분량<textarea name="stages" rows="2" placeholder="A=5\nB=4">${escapeHtml((book.stages||[]).map(stage=>stage.name+'='+stage.dailyPages).join('\n'))}</textarea></label>`;
}
function fillTextbookSelect(select,choices,placeholder){
  select.innerHTML=textbookOption('',placeholder,'')+choices.map(([value,label])=>textbookOption(value,label)).join('');
  select.disabled=!choices.length;
}
function refreshTextbookRegistration(row,changed){
  const level=textbookControl(row,'level'),course=textbookControl(row,'courseId');
  const name=textbookControl(row,'catalogTitle'),edition=textbookControl(row,'textbookId');
  const direct=row.dataset.mode==='new';
  if(changed==='level'||changed==='mode'){
    const prior=course.value;
    const courses=sortedCourses().filter(item=>textbookCourseLevel(item)===level.value);
    const choices=level.value==='unlinked'&&!direct?[[unlinkedTextbookCourse,'과정 미연결 교재']]:courses.map(item=>[item.id,item.name]);
    fillTextbookSelect(course,choices,'학년·학기 또는 과목 선택');
    if(choices.some(([id])=>id===prior))course.value=prior;
  }
  const catalog=course.value?textbookRegistrationCatalog(course.value):new Map();
  if(changed!=='textbookId'&&changed!=='catalogTitle'){
    const titles=[...catalog].sort(([,a],[,b])=>a.title.localeCompare(b.title,'ko'));
    fillTextbookSelect(name,titles.map(([key,row])=>[key,row.title+(row.editions.length?'':' (등록 판본 없음)')]),'교재 선택');
  }
  const title=catalog.get(name.value);
  const editions=title?.editions||[];
  if(changed!=='textbookId'){
    const labels=editions.map(book=>[book.edition||'판본 미기재',book.publisher,book.curriculum,book.grade,book.semester].filter(Boolean).join(' · '));
    fillTextbookSelect(edition,editions.map((book,i)=>[book.id,labels[i]+(labels.filter(label=>label===labels[i]).length>1?' · '+book.id:'')]),'판본 선택');
  }
  const book=editions.find(item=>item.id===edition.value);
  const target=direct?(course.value?'new:'+course.value:''):book?.id||'';
  if(target!==row.dataset.target){
    for(const file of row.querySelectorAll('input[type=file]'))file.value='';
  }
  row.dataset.target=target;
  row.querySelector('[data-existing-pickers]').hidden=direct;
  name.disabled=direct||!catalog.size;
  edition.disabled=direct||!editions.length;
  row.querySelector('[data-upload-files]').disabled=!target;
  const metadata=row.querySelector('[data-book-fields]');
  if(!direct){
    metadata.innerHTML=textbookMetadataFields(book||{},false);
    row.querySelector('[data-registration-note]').textContent=title&&!editions.length?'배정 목록에 있고 교재 서재에 등록된 판본은 아직 없습니다.':'';
  }else if(changed==='courseId'||changed==='level'||changed==='mode'){
    const preset=problemCourseMeta(course.value);
    for(const key of ['grade','semester'])textbookControl(row,key).value=preset[key]||'';
  }
}
function addTextbookBatchRow(list){
  if(list.children.length>=10)return;
  const row=document.createElement('fieldset');
  const batch=list.closest('form').id==='textbookBatch';
  if(!batch)row.style.cssText='border:0;padding:0;margin:0;min-width:0';
  row.dataset.registrationRow='';
  row.dataset.mode='existing';
  const levels=new Set(sortedCourses().map(textbookCourseLevel));
  if(textbookShelf.books.some(book=>!book.courseId||!courseById(book.courseId)))levels.add('unlinked');
  row.innerHTML=(batch?'<legend>교재 '+(list.children.length+1)+'</legend>':'')+`<div class="textbook-fields">
    <label>학년군<select name="level" aria-label="학년군" required>${textbookOption('','학년군 선택','')}${Object.entries(textbookLevels).filter(([key])=>levels.has(key)).map(([value,label])=>textbookOption(value,label)).join('')}</select></label>
    <label>학년·학기 / 과목<select name="courseId" aria-label="학년·학기 / 과목" required></select></label>
    <button type="button" class="btn sm outline" data-registration-mode>신규 교재 직접 입력</button></div>
    <div data-existing-pickers><div class="textbook-fields"><label>교재명<select name="catalogTitle" aria-label="교재명" required></select></label>
    <label>판본<select name="textbookId" aria-label="판본" required></select></label></div></div>
    <p data-registration-note></p><div class="textbook-fields" data-book-fields></div>
    <fieldset data-upload-files style="border:0;padding:0;margin:0;min-width:0"><div class="textbook-fields">
    <label>문제 PDF<input name="problems" type="file" multiple accept="application/pdf,.pdf"></label>
    <label>정답 PDF<input name="answers" type="file" multiple accept="application/pdf,.pdf"></label>${textbookAnswerKindPicker('answerKind')}</div></fieldset>`;
  list.append(row);
  row.addEventListener('change',event=>{
    if(['level','courseId','catalogTitle','textbookId'].includes(event.target.name))refreshTextbookRegistration(row,event.target.name);
  });
  const mode=row.querySelector('[data-registration-mode]');
  mode.onclick=()=>{
    const direct=row.dataset.mode!=='new';
    const title=textbookRegistrationCatalog(textbookControl(row,'courseId').value).get(textbookControl(row,'catalogTitle').value);
    row.dataset.mode=direct?'new':'existing';
    mode.textContent=direct?'기존 교재 선택':'신규 교재 직접 입력';
    if(direct){
      row.querySelector('[data-book-fields]').innerHTML=textbookMetadataFields({title:title?.editions.length?'':title?.title},true)+textbookPaceFields({});
      row.querySelector('[data-registration-note]').textContent='';
    }
    refreshTextbookRegistration(row,'mode');
  };
  refreshTextbookRegistration(row,'level');
}
function textbookRegistrationEntry(row){
  const value=name=>textbookControl(row,name).value;
  const courseId=value('courseId');
  let book;
  if(row.dataset.mode==='new'){
    if(!courseById(courseId))throw new Error('신규 교재의 학년·학기 또는 과목을 선택해주세요.');
    const data=new FormData();
    data.set('courseId',courseId);
    for(const field of row.querySelectorAll('[data-book-fields] [name]'))data.set(field.name,field.value);
    book=readTextbookFields(data);
  }else{
    book=textbookRegistrationCatalog(courseId).get(value('catalogTitle'))?.editions.find(item=>item.id===value('textbookId'));
    if(!book)throw new Error('기존 교재와 판본을 선택해주세요.');
  }
  const files=[...row.querySelectorAll('input[type=file]')].flatMap(input=>[...input.files].map(file=>({file,kind:input.name==='problems'?'problems':value('answerKind')})));
  return {book,files};
}
async function submitTextbookRegistration(form){
  if(textbookShelf.busy)return;
  try{
    const entries=[...form.querySelectorAll('[data-registration-row]')].map(textbookRegistrationEntry);
    form.inert=true;
    await runTextbookBatch(entries);
  }catch(error){
    const status=document.getElementById('textbookShelfStatus');
    if(status)status.textContent=problemErrorText(error);
  }finally{form.inert=false;}
}
async function readRegistrationTextbook(book){
  if(!book.id){
    if(!(await fsdb.collection('courses').doc(book.courseId).get({source:'server'})).exists)throw new Error('커리큘럼 과정이 변경되었습니다.');
    return registerTextbook(book);
  }
  const snap=await fsdb.collection('textbooks').doc(book.id).get({source:'server'});
  const saved=textbookRow(snap);
  if(!snap.exists||textbookCatalogFields.some(key=>key==='courseId'?(saved.courseId||'')!==(book.courseId||''):
    textbookNorm(saved[key])!==textbookNorm(book[key])))
    throw new Error('교재 또는 판본 정보가 변경되었습니다. 서재를 새로고침하고 다시 선택해주세요.');
  return saved;
}
async function runTextbookBatch(entries){
  await textbookAction(async()=>{
    const pending=[],errors=[];
    let processed=0,filesSaved=0;
    for(const entry of entries){
      let book=entry.book;
      pdfBackgroundMessage(`교재 ${++processed}/${entries.length} · ${book.title}`);
      try{book=await readRegistrationTextbook(book);}
      catch(error){pending.push(entry);errors.push(`${book.title} · ${problemErrorText(error)}`);continue;}
      textbookShelf.selected=book.id;
      const failed=[];
      for(const {file,kind} of entry.files){
        try{await storeTextbookPdf(book,file,kind);filesSaved++;}
        catch(error){failed.push({file,kind});errors.push(`${book.title} · ${file.name} · ${problemErrorText(error)}`);}
      }
      if(failed.length)pending.push({book,files:failed});
    }
    Object.assign(textbookShelf,{batchFailures:pending,editing:false,registration:null});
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
    await viewPage();
  }catch(error){if(dialog.isConnected)status.textContent=problemErrorText(error);}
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
function mountTextbookRegistration(){
  const slot=document.querySelector('[data-textbook-registration]');
  if(!slot)return;
  const shelf=textbookShelf;
  if(!shelf.registration){
    const batch=shelf.editing==='batch';
    slot.innerHTML=`<div data-textbook-registration-content>
      <form id="${batch?'textbookBatch':'textbookSingle'}" class="card textbook-form" onsubmit="event.preventDefault();submitTextbookRegistration(this)">
      <h3>${batch?'교재 일괄 등록':'교재 등록'}</h3><div data-book-rows></div>
      ${batch?`<button type="button" class="btn outline" onclick="addTextbookBatchRow(this.form.querySelector('[data-book-rows]'))">교재 항목 추가</button>`:''}
      <button class="btn gold">교재와 원본 등록</button> <button type="button" class="btn outline" onclick="editTextbook('')">취소</button></form></div>`;
    shelf.registration=slot.firstElementChild;
    addTextbookBatchRow(shelf.registration.querySelector('[data-book-rows]'));
    if(batch){
      if(shelf.pdfBatchPanel)shelf.registration.prepend(shelf.pdfBatchPanel);
      else{
        shelf.registration.insertAdjacentHTML('afterbegin',textbookPdfBatchMarkup());
        shelf.pdfBatchPanel=shelf.registration.firstElementChild;
        mountTextbookPdfBatch(shelf.pdfBatchPanel);
      }
    }
  }else slot.append(shelf.registration);
}
function renderTextbookEditor(){
  const shelf=textbookShelf,book=textbookSelected();
  if(['new','batch'].includes(shelf.editing))return '<div data-textbook-registration></div>';
  if(!shelf.editing||!book)return '';
  const courses=typeof sortedCourses==='function'?sortedCourses():[];
  return `<form class="card textbook-form" onsubmit="event.preventDefault();saveTextbook(this)"><h3>교재 정보 수정</h3><div class="textbook-fields">
    ${textbookMetadataFields(book,true)}
    <label>기존 과정<select name="courseId">${textbookOption('','연결 안 함',book.courseId)}${courses.map(course=>textbookOption(course.id,course.name,book.courseId)).join('')}</select></label>
    ${textbookPaceFields(book)}
    </div><button class="btn gold" ${shelf.busy?'disabled':''}>교재 정보 저장</button> <button type="button" class="btn outline" onclick="editTextbook('')">취소</button></form>`;
}
function renderTextbookFiles(book){
  if(!book)return '';
  const sources=textbookSources(book.id);
  const kind={problems:'문제',answers:'정답·해설',teacher:'교사용'};
  const renderRow=row=>`<li><b>${escapeHtml(row.fileName)}</b> · ${kind[row.assetKind]||'자료'} PDF · ${row.pageCount===null?'페이지 확인 필요':Number(row.pageCount)+'쪽'} · ${row.backgroundImportState==='complete'?`${Number(row.problemCount||0)}문항 분리`:row.backgroundImportState==='partial'?`${Number(row.problemCount||0)}문항 보존 · 일부 쪽 검수 필요`:row.backgroundImportState==='stored'?'원본 보관 · 분리 대기':row.backgroundImportState==='archived'?'원장 전용 원본 보관':'처리 대기'}
    ${renderSharedTextbookAnswerLinks(row,book)}
    ${row.unsegmentedPages?.length?`<small> 영역 검수 ${row.unsegmentedPages.map(Number).join(', ')}쪽</small>`:''}
    ${row.sourceUploaded?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="openTextbookOriginal(this.dataset.id)">원본 열람</button> <button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="downloadTextbookPdf(this.dataset.id)">비공개 원본 받기</button>`:''}
    ${row.sourceUploaded&&row.pageCount===null?`<button class="btn sm outline" data-job="${escapeHtml(row.backgroundJobId)}" onclick="retryTextbookPdfPageCount(this.dataset.job)">페이지 정보 다시 확인</button>`:''}
    ${row.assetKind==='problems'&&row.sourceUploaded&&!book.coverUpdatedAt?`<button class="btn sm outline" data-id="${escapeHtml(row.id)}" onclick="generateTextbookCover(this.dataset.id)">PDF 첫 쪽으로 표지 만들기</button>`:''}
    </li>`;
  const fileList=(label,rows)=>`<h4>${label}</h4><ul class="textbook-file-list">${rows.map(renderRow).join('')||'<li>등록된 PDF가 없습니다.</li>'}</ul>`;
  return fileList('문제 PDF · 학생용',sources.filter(row=>!['answers','teacher'].includes(row.assetKind)))+
    fileList('정답 PDF · 원장 전용',sources.filter(row=>['answers','teacher'].includes(row.assetKind)));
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
function renderTextbookShelf(){
  if(session?.mode!=='director')return '';
  const shelf=textbookShelf,book=textbookSelected();
  if(!shelf.loaded&&!shelf.loading&&!shelf.error)setTimeout(loadTextbookShelf,0);
  else if(shelf.loaded)setTimeout(loadTextbookCovers,0);
  const fields=[['grade','학년'],['semester','학기'],['publisher','출판사'],['curriculum','교육과정'],['edition','개정판']];
  return `<style>
    [data-textbook-pdf-batch] [hidden]{display:none}
    [data-textbook-pdf-batch] [data-pdf-feedback]{font-weight:600;overflow-wrap:anywhere}
    [data-textbook-pdf-batch] [data-outcome="error"]{color:#a22924}
    [data-textbook-pdf-batch] [data-outcome="success"]{color:#2b632f}
    .textbook-pdf-row{min-width:0;margin:8px 0;border:1px solid var(--line);border-radius:8px}
    .textbook-pdf-row legend,.textbook-pdf-row [data-mapping],.textbook-pdf-row [data-status]{max-width:100%;overflow-wrap:anywhere}
    [data-textbook-pdf-batch] input[type=file]{max-width:100%}
    .textbook-pdf-row .textbook-fields label{min-width:0;max-width:100%}
    .textbook-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(238px,1fr));gap:9px;margin:12px 0}.textbook-card{display:flex;min-width:0;text-align:left;align-items:center;gap:10px;width:100%;cursor:pointer;color:inherit}.textbook-card[aria-pressed=true]{border-color:var(--gold,#b48a35)}.textbook-card small{display:block;margin-top:4px}.textbook-cover{width:48px;height:66px;flex:none;border:1px solid var(--line);border-radius:4px;background:#eee8d8}.textbook-cover img{width:100%;height:100%;object-fit:cover}.textbook-cover.no-cover{background:#e7edde;border-left:6px solid #729482}.textbook-fields{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin:8px 0}.textbook-fields label{display:grid;gap:3px;min-width:110px}.textbook-fields .textbook-check{display:flex;align-items:center}.textbook-fields input,.textbook-fields select,.textbook-fields textarea{max-width:100%}.textbook-form h3{margin:0}.textbook-file-list{padding-inline-start:20px}.textbook-file-list li{margin-bottom:8px}</style>
    <h1 class="page-title">교재 서재</h1><div class="row textbook-fields">${fields.map(([key,label])=>`<label>${label}<select onchange="textbookShelf.filters['${key}']=this.value;render()">${textbookOption('','전체',shelf.filters[key])}${[...new Set(shelf.books.map(book=>book[key]).filter(Boolean))].sort().map(v=>textbookOption(v,v,shelf.filters[key])).join('')}</select></label>`).join('')}
    <button class="btn gold" onclick="editTextbook('new')" ${shelf.busy||!shelf.loaded?'disabled':''}>교재 등록</button><button class="btn outline" onclick="editTextbook('batch')" ${shelf.busy||!shelf.loaded?'disabled':''}>교재 일괄 등록</button><button class="btn outline" onclick="loadTextbookShelf()">새로고침</button></div>
    <p id="textbookShelfStatus" role="status" style="white-space:pre-line;">${escapeHtml([shelf.notice,shelf.error].filter(Boolean).join('\n')||(shelf.loading?'교재 불러오는 중…':''))}</p>
    ${shelf.batchFailures.length?`<button class="btn outline" ${shelf.busy?'disabled':''} onclick="runTextbookBatch(textbookShelf.batchFailures)">일괄 등록 실패 항목만 다시 시도</button>`:''}${renderTextbookEditor()}<div id="textbookShelfCards" class="textbook-grid">${renderTextbookCards()}</div>
    ${book?`<section class="card"><div class="row between"><h3>${escapeHtml(book.title)}</h3><div class="row"><button class="btn sm outline" data-id="${escapeHtml(book.id)}" onclick="editTextbook(this.dataset.id)">정보 수정</button></div></div>
      <div class="textbook-fields"><label>표지 이미지<input type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadTextbookCover(this)"></label>
      <label>문제 PDF 일괄 등록<input type="file" multiple accept="application/pdf,.pdf" onchange="uploadTextbookPdfs(this,'problems')"></label>
      ${textbookAnswerKindPicker('shelfAnswerKind')}<label>정답 PDF 일괄 등록<input type="file" multiple accept="application/pdf,.pdf" onchange="uploadTextbookPdfs(this,this.parentElement.parentElement.querySelector('[name=shelfAnswerKind]').value)"></label>
      <button type="button" class="btn sm outline" onclick="openSharedTextbookAnswer()">통합 정답해설지 연결</button></div>
      ${book.coverSource==='pdf-first-page'?'<small>표지는 문제 PDF 첫 쪽으로 생성했습니다.</small>':''}
      <div id="problemPdfAutoStatus" role="status">${escapeHtml(pdfBackgroundState.message)}</div><div id="textbookShelfFiles">${renderTextbookFiles(book)}</div>
      ${renderTextbookLegacyJobs(book)}
      <div id="textbookArchiveJobs" data-textbook-id="${escapeHtml(book.id)}">${renderTextbookArchiveJobs(book.id)}</div></section>`:''}`;
}
