(function (scope) {
  'use strict';
  const core=scope.SchoolExamCore, print=scope.SchoolExamPrint, esc=escapeHtml;
  const store=scope.openSchoolExamStore(fsdb,firebase,pdfBackgroundApi);
  const initial=()=>({tab:'manage',period:null,selected:new Map(),submissions:new Map(),signature:'',papers:null,filters:{},picked:new Set(),modal:null,message:''});
  let state=initial();
  const allowed=()=>session?.mode==='director'&&fauth.currentUser?.uid===DIRECTOR_UID&&!fauth.currentUser.isAnonymous;
  const safeText=(value,length=160)=>esc(core.clean(value,length));
  const entries=()=> (db.schoolExams||[]).map(row=>core.schedule(row,normalizeSchoolExamDate(row))).filter(row=>row.year&&row.semester&&row.school&&[1,2,3].includes(row.grade));
  const entry=id=>entries().find(row=>row.id===id);
  const idKey=(examId,studentId)=>JSON.stringify([examId,studentId]);
  const fieldLabels={year:'학년도',school:'학교',level:'학교급',grade:'학년',semester:'학기',kind:'시험 구분',range:'시험 범위',status:'검수 상태'};
  const sideLinks=[['paper','시험지'],['assessment','학생평가'],['parent','학부모 리포트'],['detail','시험지 상세분석'],['variant','변형시험지'],['worksheet','맞춤 오답 학습지']];
  const option=(value,label,selected)=>`<option value="${esc(value)}"${String(value)===String(selected)?' selected':''}>${esc(label)}</option>`;
  const badge=(status,label)=>`<span class="se-badge se-badge-${esc(status)}">${esc(label||core.states[status]||'확인 필요')}</span>`;
  const action=(name,label,data='',disabled=false)=>`<button type="button" class="btn outline" data-action="${name}" data-id="${esc(data)}"${disabled?' disabled':''}>${esc(label)}</button>`;
  const info=value=>`<p class="se-empty">${esc(value)}</p>`;
  const studentContext=()=>state.modal?.student;
  const sheetLink=()=>state.modal?.link;
  const testPart=(kind, value)=>kind==='kind'?core.kinds[value]||value:kind==='status'?value==='approved'?'공통 평가 승인':'검수 필요':value;

  function paint() {
    if (!allowed()||currentView!=='schoolAnalysis') return;
    const node=document.getElementById('school-exam-analysis');
    if (node) node.innerHTML=content();
  }
  function uiError(error) {
    return error?.code==='permission-denied'?'원장 계정의 내신 자료 권한을 확인하세요.':error?.message||'작업을 처리하지 못했습니다.';
  }
  function renderOptions(label, name, choices, current) {
    return `<label>${esc(label)}<select data-period="${name}" aria-label="${esc(label)}">${choices.map(([v,l])=>option(v,l,current)).join('')}</select></label>`;
  }
  function currentSchedule(grade) {
    return grade.exams.find(row=>row.id===state.selected.get(grade.key))||(grade.exams.length===1?grade.exams[0]:null);
  }
  function registerControl(row,student,schedule,status) {
    const label=core.states[status]||core.states.empty;
    const icon='<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h4l2-2h4l2 2h4a1 1 0 0 1 1 1v12H3V7a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12.5" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
    return `<button type="button" class="se-camera se-badge-${esc(status)}" data-action="upload" data-id="${esc(student.id)}" data-schedule="${esc(schedule?.id||'')}" data-group="${esc(row.key)}" aria-label="${esc(student.name+' 시험지 등록 '+label)}" title="${esc(label)}">${icon}<small>${esc(label)}</small></button>`;
  }
  function rosterBox(schools) {
    if (!schools.length) return info('학생별 관리에서 재원생의 재학 학교와 학년을 등록하면 여기에 표시됩니다.');
    return `<div class="se-school-strip" aria-label="학교별 재원생">
      ${schools.map(school=>`<section class="se-school"><span class="se-school-level">${esc(school.level)}</span><h2>
        <button class="se-link" type="button" data-action="school-history" data-id="${esc(school.name)}">${esc(school.name)}</button></h2>
        ${school.grades.map(grade=>{
          const current=currentSchedule(grade);
          return `<section class="se-grade"><div class="se-grade-heading"><h3>
            <button class="se-link" type="button" data-action="grade-history" data-id="${esc(school.name)}" data-grade="${grade.grade}">${grade.grade}학년</button></h3>
            ${grade.exams.length===1?'<span>'+esc(current.examName)+'</span>':grade.exams.length>1?`<label class="se-sr" for="se-${esc(grade.key)}">시험 일정 선택</label>
            <select id="se-${esc(grade.key)}" data-group="${esc(grade.key)}">${option('','일정 선택',current?.id||'')}
              ${grade.exams.map(row=>option(row.id,row.examName+' · '+row.date,current?.id)).join('')}</select>`:
            `<button class="se-link se-add" type="button" data-action="schedule" data-id="${esc(school.name)}" data-grade="${grade.grade}">일정 등록</button>`}</div>
            ${current?`<button class="se-link se-add" type="button" data-action="grade-paper" data-schedule="${esc(current.id)}">공통 시험 자료</button>`:''}
            <ul>${grade.students.map(student=>{
              const saved=state.submissions.get(idKey(current?.id,student.id));
              const status=saved?.status||'empty';
              return `<li><button class="se-link" type="button" data-action="student" data-id="${esc(student.id)}" data-schedule="${esc(current?.id||'')}" data-group="${esc(grade.key)}">${esc(student.name)}</button>
                ${registerControl(grade,student,current,status)}</li>`;
            }).join('')}</ul></section>`;
        }).join('')}</section>`).join('')}
      </div>`;
  }
  function loadRoster(schools) {
    const ids=[...new Set(schools.flatMap(school=>school.grades.map(grade=>currentSchedule(grade)?.id).filter(Boolean)))].sort();
    const signature=JSON.stringify(ids);
    if (state.signature===signature) return;
    state.signature=signature;
    const attempt=state;
    queueMicrotask(async()=>{
      try {
        const rows=await store.roster(ids);
        if (state!==attempt||state.signature!==signature) return;
        state.submissions=new Map(rows.map(row=>[idKey(row.scheduleId,row.studentId),row]));
        paint();
      } catch (error) {
        if (state===attempt&&state.signature===signature) {state.message=uiError(error);paint();}
      }
    });
  }
  function management(schedules) {
    const years=[...new Set([state.period.year,...schedules.map(row=>row.year)])].sort((a,b)=>b-a);
    const schools=core.visibleRoster(db.students||[],schedules,state.period).map(school=>({...school,
      grades:school.grades.map(grade=>({...grade,key:school.key+'-'+grade.grade}))}));
    loadRoster(schools);
    return `<div class="se-toolbar"><div class="se-fields">
      ${renderOptions('학년도','year',years.map(y=>[y,y+'학년도']),state.period.year)}
      ${renderOptions('학기','semester',[[1,'1학기'],[2,'2학기']],state.period.semester)}
      ${renderOptions('시험 구분','kind',[['','전체'],...Object.entries(core.kinds)],state.period.kind)}</div>
      ${action('refresh','새로고침')} ${action('calendar','내신 일정 보기')}</div>${rosterBox(schools)}`;
  }
  function archive() {
    if (!state.papers) return info('기출 자료를 불러오는 중입니다.');
    const rows=core.filterArchive(state.papers,state.filters).sort((a,b)=>b.date.localeCompare(a.date,'ko')||a.school.localeCompare(b.school,'ko'));
    const filters=Object.entries(fieldLabels).map(([key,label])=>{
      const values=[...new Set(state.papers.map(row=>String(row[key]??'')).filter(Boolean))].sort((a,b)=>key==='year'?Number(b)-Number(a):a.localeCompare(b,'ko'));
      return `<details class="se-filter"><summary>${label}${state.filters[key]?.length?' '+state.filters[key].length+'개 선택':''}</summary>
        <label><input type="checkbox" data-all="${key}"${state.filters[key]?.length?'':' checked'}> 전체</label>
        ${values.map(value=>`<label><input type="checkbox" data-filter="${key}" value="${esc(value)}"${state.filters[key]?.includes(value)?' checked':''}> ${esc(testPart(key,value))}</label>`).join('')}
        ${values.length?'':'<small>저장된 항목 없음</small>'}</details>`;
    }).join('');
    return `<div class="se-filterbar">${filters}</div>
      <div class="se-toolbar"><strong>시험지 ${rows.length}개</strong>
        ${action('print-selected','선택 시험지 인쇄', '',!state.picked.size)}
        ${action('refresh-archive','새로고침')}</div>
      ${rows.length?`<ul class="se-archive">${rows.map(row=>`<li><label><input type="checkbox" data-pick="${esc(row.examId)}" data-schedule="${esc(row.scheduleId)}"${state.picked.has(idKey(row.scheduleId,row.examId))?' checked':''}> 선택</label>
        <div><button class="se-link" type="button" data-action="archive-paper" data-id="${esc(row.examId)}" data-schedule="${esc(row.scheduleId)}">${esc(print.label(row,row.edition))}</button>
        <p>${esc(row.date)} · ${row.itemCount}문항${row.range?' · '+esc(row.range):''}</p></div>${badge(row.status,testPart('status',row.status))}</li>`).join('')}</ul>`:
        info('조건에 맞는 공통 시험지가 없습니다. 시험 관리에서 기존 복원 시험지를 일정에 연결할 수 있습니다.')}`;
  }
  function content() {
    return `<header class="se-top"><h1 class="page-title">내신분석소</h1><div class="se-tabs" role="tablist" aria-label="내신분석소">
      ${[['manage','시험 관리'],['archive','기출 자료실']].map(([name,label])=>`<button type="button" role="tab" aria-selected="${state.tab===name}" data-action="tab" data-id="${name}">${label}</button>`).join('')}</div></header>
      <p class="se-message" role="status">${esc(state.message)}</p>
      <div role="tabpanel">${state.tab==='manage'?management(entries()):archive()}</div>`;
  }
  async function loadPapers() {
    const attempt=state;
    try { const papers=await store.papers(); if(state===attempt)state.papers=papers; }
    catch (error) { if(state===attempt){state.message=uiError(error);state.papers=[];} }
    if (state===attempt) paint();
  }

  function openModal(mode,student,schedule) {
    closeModal();
    const modal=document.createElement('dialog');
    modal.id='se-dialog';
    modal.className='se-dialog';
    modal.setAttribute('aria-labelledby','se-dialog-title');
    document.body.appendChild(modal);
    const m=state.modal={mode,element:modal,student,schedule,loading:true,error:'',message:'',urls:new Set()};
    modal.onclick=event=>{if (event.target===modal&&!m.busy) closeModal();};
    modal.addEventListener('cancel',event=>{event.preventDefault();if(!m.busy)closeModal();});
    modal.showModal();
    paintModal();
    return m;
  }
  function closeModal() {
    const m=state.modal;
    if (!m) return;
    for (const url of m.urls) URL.revokeObjectURL(url);
    m.element.close();m.element.remove();
    state.modal=null;
  }
  function paintModal() {
    const m=state.modal;
    if (!m||!allowed()) return;
    const title=m.mode==='upload'?'학생 시험지 등록':m.mode==='student'?'학생 시험 핵심 평가':'공통 시험 자료';
    m.element.innerHTML=`<div class="se-dialog-in"><div class="se-dialog-top"><h2 id="se-dialog-title">${title}</h2>
      ${action('close','닫기','',m.busy)}</div>
      <p class="se-context">${esc([m.student?.name,m.schedule&&print.label(m.schedule)].filter(Boolean).join(' · '))}</p>
      <p class="se-message" role="status">${esc(m.message|| (m.loading?'불러오는 중…':''))}</p>
      ${m.error?`<p class="se-error" role="alert">${esc(m.error)}</p>`:''}
      ${m.loading?'':m.mode==='upload'?uploadBody(m):m.mode==='student'?studentBody(m):paperBody(m)}</div>`;
  }
  async function modalTask(m, actionFn) {
    if (!m||m!==state.modal||m.busy||!allowed()) return;
    m.busy=true;m.error='';
    try { await actionFn(); } catch(error) {m.error=uiError(error);}
    finally {m.busy=false;m.loading=false;if (state.modal===m)paintModal();}
  }
  async function openStudentView(student,schedule,mode) {
    const m=openModal(mode,student,schedule);
    await modalTask(m,async()=>{
      const [record,papers,confirmed]=await Promise.all([
        store.student(schedule.id,student.id),store.studentPapers(schedule.id),store.scoreSnapshot(schedule.id,student.id)
      ]);
      m.record=record;m.papers=papers;m.confirmed=confirmed;m.tab='overview';
      m.link=papers.find(row=>row.examId===record?.paperId&&row.linkRevision===record.paperRevision)||null;
      if (mode==='upload') {
        m.draft={assets:{...record?.assets},pages:[...(record?.pages||[])],expected:record?.expected??'',
          paperId:record?.paperId||'',paperRevision:record?.paperRevision??null};
        m.pending=new Map(); m.previewCache=new Map();
      }
    });
  }
  function uploadBody(m) {
    if (!m.draft) return info('시험지 등록 자료를 불러오지 못했습니다. 닫은 뒤 다시 열어주세요.');
    const {draft,papers}=m;
    const missing=draft.expected!==''&&draft.expected!==null&&draft.pages.length!==Number(draft.expected);
    const countText=draft.expected!==''&&draft.expected!==null?` · 원본 기준 ${Number(draft.expected)}쪽`:'';
    const selectedVersion=papers.find(row=>row.examId===draft.paperId&&row.linkRevision===draft.paperRevision);
    return `<div class="se-fields se-upload-controls"><label>사진·PDF 추가<input type="file" data-files multiple accept="image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp"${m.busy?' disabled':''}></label>
      <label>카메라 촬영<input type="file" data-files accept="image/*" capture="environment"${m.busy?' disabled':''}></label>
      <label>원본 페이지 수<input type="number" name="expected" min="1" max="${core.maxPages}" value="${esc(draft.expected)}"${m.busy?' disabled':''}></label></div>
      <div class="se-toolbar"><strong>등록 목록 ${draft.pages.length}쪽${countText}</strong>
        ${missing?badge('review','페이지 수 확인 필요'):''}</div>
      ${draft.pages.length?`<ol class="se-pages">${draft.pages.map((row,index)=>{
        const file=draft.assets[row.hash];
        return `<li><div><strong>${esc(file.name)}</strong><small>${file.unreadable?'페이지 판독 필요':row.sourcePage+'쪽'} · ${row.rotation}° · ${m.pending.has(row.hash)?'전송 대기':'원본 보관됨'}</small></div>
          ${action('page-up','위로',index,!index||m.busy)}${action('page-down','아래로',index,index===draft.pages.length-1||m.busy)}
          ${action('rotate','회전',index,m.busy||file.unreadable)}${action('preview-page','미리보기',index,m.busy||file.unreadable)}
          ${action('remove-page','목록에서 빼기',index,m.busy)}</li>`;
      }).join('')}</ol>`:info('파일을 선택하면 PDF의 각 쪽과 사진을 확인할 수 있습니다. 파일당 최대 15MB입니다.')}`
      + `${m.preview?`<div class="se-preview"><img src="${esc(m.preview.url)}" style="transform:rotate(${m.preview.rotation}deg)" alt="선택한 원본 페이지"></div>`:''}
      <div class="se-fields"><label>같은 범위·문항 구성·판본으로 확인한 공통 시험지
      <select name="paperVersion" aria-label="같은 범위·문항 구성·판본으로 확인한 공통 시험지"${m.busy?' disabled':''}>${option('','원본만 저장 · 판본 연결 대기',draft.paperId&&!selectedVersion?'missing':'')}
      ${draft.paperId&&!selectedVersion?option('missing','기존 판본 변경 · 다시 선택 필요','missing'):''}
      ${papers.map(row=>option(row.examId,row.edition+' · '+row.itemCount+'문항 · '+(row.range||'범위 미등록'),selectedVersion?.examId)).join('')}</select></label></div>
      <p class="se-note">불명확한 판본은 연결을 보류하세요. 목록에서 페이지를 빼거나 순서를 바꿔도 보관된 원본과 이전 기록은 유지됩니다.</p>
      ${action('save-upload',m.failedSave?'미완료 작업 다시 시도':'원본 및 페이지 저장','',m.busy||!draft.pages.length)}`;
  }

  async function stageFiles(m,files) {
    const errors=[];
    for (const file of files) {
      try {
        if (!file.size||file.size>core.maxFile) throw Error('파일당 최대 15MB입니다.');
        const pdf=file.type==='application/pdf'||/\.pdf$/i.test(file.name);
        const type=pdf?'application/pdf':file.type;
        if (!['application/pdf','image/jpeg','image/png','image/webp'].includes(type)) throw Error('PDF, JPG, PNG, WebP 파일을 선택하세요.');
        const hash=await sha256BlobHex(file);
        const known=m.draft.assets[hash];
        let count=known?.count||1, unreadable=known?.unreadable||false;
        if (pdf&&!known) {
          try {
            const lib=await loadMnmPdfJs();
            const doc=await lib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
            try {count=doc.numPages;} finally {await doc.destroy();}
          } catch (_) {unreadable=true;}
        }
        const existing=new Set(m.draft.pages.filter(page=>page.hash===hash).map(page=>page.sourcePage));
        const additions=Array.from({length:Math.min(count,core.maxPages)},(_,i)=>i+1).filter(i=>!existing.has(i));
        if (count>core.maxPages||m.draft.pages.length+additions.length>core.maxPages) throw Error('등록 목록은 최대 80쪽입니다.');
        if (!additions.length) continue;
        if (!known) {
          m.draft.assets[hash]={name:file.name,type,size:file.size,count,unreadable};
          m.pending.set(hash,file);
        }
        m.draft.pages.push(...additions.map(sourcePage=>({hash,sourcePage,rotation:0})));
      } catch (error) {errors.push(core.clean(file.name,75)+' · '+uiError(error));}
    }
    if (errors.length) throw Error(errors.join(' / '));
  }
  async function getPreview(m,row) {
    const cacheKey=row.hash+':'+row.sourcePage;
    let url=m.previewCache.get(cacheKey);
    if (!url) {
      let blob=m.pending.get(row.hash)||await store.original(row.hash);
      if (m.draft.assets[row.hash].type==='application/pdf') {
        const lib=await loadMnmPdfJs();
        const doc=await lib.getDocument({data:new Uint8Array(await blob.arrayBuffer())}).promise;
        try {blob=(await pdfBackgroundPagePng(await doc.getPage(row.sourcePage))).blob;} finally {await doc.destroy();}
      }
      url=URL.createObjectURL(blob);
      m.urls.add(url);m.previewCache.set(cacheKey,url);
    }
    m.preview={url,rotation:row.rotation};
  }
  function feedback(m,text) {
    m.message=text;
    const elem=m.element.querySelector('[role=status]');
    if (elem)elem.textContent=text;
  }
  async function saveUpload(m) {
    m.failedSave=true;
    const candidate=core.manifest(m.draft);
    const active=new Set(candidate.pages.map(row=>row.hash));
    const pending=[...m.pending].filter(([hash])=>active.has(hash));
    for (const [i,[hash,file]] of pending.entries()) {
      feedback(m,`원본 전송 ${i+1}/${pending.length} · ${file.name}`);
      const result=await store.media(file,hash);
      if (result.type!==candidate.assets[hash].type) throw Error('서버가 판독한 파일 형식이 다릅니다.');
      m.pending.delete(hash);
    }
    feedback(m,'원본 보관 확인 · 페이지 및 판본 연결 저장 중');
    const revision=await store.saveSubmission(m.schedule.id,m.student.id,candidate,m.record?.revision||0);
    state.submissions.set(idKey(m.schedule.id,m.student.id),{status:m.record?.evaluation||m.record?.status==='review'?'review':'stored'});
    state.signature='';paint();
    m.record=await store.student(m.schedule.id,m.student.id);
    m.failedSave=false;
    feedback(m,`원본 보관 완료 · ${candidate.pages.length}쪽 · 제${revision}차 기록`);
  }

  function studentBody(m) {
    const record=m.record, review=record?.evaluation, score=m.confirmed?.score;
    const fresh=review&&m.link?.examRevision===review.examRevision&&record.paperRevision===m.link?.linkRevision;
    const expected=review?.scoreRange;
    const scoreText=fresh&&expected?(expected[1]===null?'배점 확인 필요':`${expected[0]===expected[1]?expected[0]:expected.join('~')}점`):'평가 대기';
    const aspect=(title,text)=>`<div><h3>${title}</h3><p>${safeText(text||'평가 대기',500)}</p></div>`;
    return `<div class="se-metrics">
      <div><span>학교 확정 점수</span><strong>${score==null?'미등록':safeText(score)+'점'}</strong></div>
      <div><span>예상 점수</span><strong>${scoreText}</strong></div>
      <div><span>시험 난이도</span><strong>${safeText(m.link?.commonAnalysis?.difficulty||'평가 대기')}</strong></div>
      <div><span>진행 상태</span>${badge(fresh||record?.status!=='approved'?record?.status||'empty':'review')}</div>
      </div>${m.tab==='overview'?'<div class="se-summary">'+aspect('잘한 부분',fresh&&review.strengths)+aspect('아쉬웠던 부분',fresh&&review.concerns)+aspect('후속 학습 방향',fresh&&review.next)+'</div>':''}
      <nav class="se-six" aria-label="학생 시험 자료">${sideLinks.map(([id,title])=>action('student-tab',title,id,m.busy)).join('')}</nav>
      ${studentTab(m,fresh)}`;
  }
  function studentTab(m,fresh) {
    const {tab,record,link}=m;
    if (tab==='overview') return '';
    const assetRows=Object.entries(record?.assets||{});
    const warning=text=>info(text);
    const open=action('edit-original','학생 원본 등록·수정','',m.busy);
    const openPaper=action('goto-paper','연결된 공통 시험지 열기',link?.examId||'',m.busy||!link);
    switch(tab) {
      case 'paper':
        return `<h3>학생 원본</h3>${assetRows.length?`<ul class="se-originals">${assetRows.map(([hash,file])=>`<li><span>${esc(file.name)} · ${file.count}쪽</span>
          ${action('download-original','원본 다운로드',hash,m.busy)}</li>`).join('')}</ul>`:warning('보관된 학생 원본이 없습니다.')}
          ${open} ${openPaper} ${!link?warning('공통 시험지와 정답·해설을 보려면 판본을 확인해 연결하세요.'):''}`;
      case 'assessment':
        return m.set&&link&&record?evaluationForm(m,fresh):warning('개별 원본을 보관한 뒤 공통 시험지의 범위와 판본을 확인해 연결하세요.')+open;
      case 'parent':
        return `<h3>학부모 리포트</h3>${openPaper} ${fresh&&record.status==='approved'?action('personal-report','학생 리포트 A4 미리보기'):warning('학생 답안을 평가하고 승인하면 학생 리포트를 열 수 있습니다.')}`;
      case 'detail':
        return openPaper+(link?'':warning('연결된 공통 시험지가 없습니다.'));
      case 'variant':
        return openPaper+warning('검산·승인한 문항을 기존 시험지 만들기에서 변형시험지로 구성합니다. 전체 세트는 아직 생성되지 않았습니다.');
      case 'worksheet': {
        const missed=m.set?.items.filter(item=>['wrong','partial','blank'].includes(record?.evaluation?.itemResults?.[item.id]?.state))||[];
        const types=[...new Set(missed.map(item=>item.analysis?.typeId).filter(Boolean))];
        return `<h3>맞춤 오답 학습지</h3><p>실제 확인된 오답·미응답·부분점수 ${fresh?missed.length:0}문항 · 연결된 TYPE 후보 ${fresh?types.length:0}개</p>
          ${action('worksheet','유형별 학습지에서 문항 수 지정','',!fresh||!types.length||!scope.typeLearningPage?.openForExam)}
          ${!fresh||!types.length?warning('시험 답안 평가와 승인 TYPE 분석이 있어야 취약 유형을 학습지에 불러올 수 있습니다.'):''}`;
      }
      default: return '';
    }
  }

  function evaluationForm(m,fresh) {
    const {set,record}=m;
    const review=fresh?record.evaluation:null;
    const countCorrect=(record.expected===null||record.expected===record.pages.length)&&!Object.values(record.assets).some(file=>file.unreadable);
    return `<form data-form="evaluation"><h3>문항별 답안 확인</h3>${!countCorrect?info('보관 목록과 원본 페이지 수가 다릅니다. 저장 후 확인할 수 있으며, 승인 전에는 원본을 수정하세요.'):''}
      <div class="se-table"><table><thead><tr><th>번호</th><th>배점</th><th>답안 결과</th><th>부분점수</th><th>관찰 근거</th></tr></thead><tbody>
      ${set.items.map(item=>{
        const saved=review?.itemResults?.[item.id];
        return `<tr data-question="${esc(item.id)}"><th scope="row">${item.itemOrder}번</th><td>${esc(item.points??'미확인')}</td>
          <td><select data-outcome aria-label="${item.itemOrder}번 답안 결과">${Object.entries(core.outcomes).map(([id,text])=>option(id,text,saved?.state||'unclear')).join('')}</select></td>
          <td><input type="number" step="any" min="0" data-earned aria-label="${item.itemOrder}번 부분점수" value="${esc(saved?.state==='partial'?saved.earned:'')}"></td>
          <td><input data-note maxlength="800" aria-label="${item.itemOrder}번 관찰 근거" value="${esc(saved?.note||'')}"></td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="se-note-grid">${[['strengths','잘한 부분'],['concerns','아쉬웠던 부분'],['next','후속 학습 방향']].map(([key,title])=>`
        <label>${title}<textarea name="${key}" maxlength="500" rows="3">${esc(review?.[key]||'')}</textarea></label>`).join('')}</div>
      <div class="se-toolbar"><button class="btn outline" name="decision" value="review"${m.busy?' disabled':''}>검수 초안 저장</button>
      <button class="btn gold" name="decision" value="approved"${m.busy||!countCorrect?' disabled':''}>학생 평가 승인</button></div></form>`;
  }

  async function openPaperView(schedule,paperId='') {
    const m=openModal('paper',null,schedule);
    await modalTask(m,async()=>{
      [m.papers,m.choices]=await Promise.all([store.studentPapers(schedule.id),store.restoredChoices()]);
      if (paperId) await selectPaper(m,paperId);
    });
  }
  async function selectPaper(m,id) {
    m.set=null;
    m.variants=null;
    m.link=m.papers.find(row=>row.examId===id)||null;
    if (m.link) m.set=await store.questionSet(m.link);
  }

  function paperBody(m) {
    const {set,link}=m;
    const draft=m.linkDraft||{};
    const choices=m.choices||[];
    const keys=set?.items.filter(print.keyReady).length||0, details=set?.items.filter(print.detailReady).length||0;
    const linked=set?.items.filter(row=>row.analysis?.typeId).length||0;
    const total=set?.items.length||0;
    const phases=link?[
      set?'복원본 연결됨':'판본 확인 필요',
      `정답 ${keys}/${total} · 상세 답지 ${details}/${total}`,
      `분류 연결 ${linked}/${total}문항`,
      link.commonAnalysis?.summary?'시험 총평 저장 · 교재 비교 개별 확인':'시험 총평 입력 대기',
      link.status==='approved'?'공통 리포트 승인 완료':'원장 검수 대기',
      m.variants?`검증 문항 ${m.variants.items.length}/${total} · 부족 ${m.variants.missing.length}문항`:'승인 변형 조회 대기'
    ]:core.steps.map(()=> '공통 판본 연결 대기');
    return `<div class="se-fields">
      <label>연결된 공통 시험지<select name="viewPaper">${option('','공통 시험지 선택',link?.examId||'')}
        ${(m.papers||[]).map(row=>option(row.examId,row.edition+' · '+row.itemCount+'문항',link?.examId)).join('')}</select></label></div>
      <details class="se-add-paper"${link?'':' open'}><summary>기존 복원 시험지 연결</summary>${choices.length?`<form data-form="link">
        <div class="se-fields"><label>시험지 만들기의 저장된 복원본<select name="examId" aria-label="시험지 만들기의 저장된 복원본" required>
          ${option('','선택',draft.examId||'')}${choices.map(row=>option(row.id,row.title+' · '+row.itemCount+'문항',draft.examId)).join('')}</select></label>
          <label>판본 구분<input name="edition" placeholder="예: A형 · 공통 범위" maxlength="160" value="${esc(draft.edition||'')}" required></label></div>
          <label class="se-check"><input name="verified" type="checkbox" required${draft.verified?' checked':''}> 학교·학년·범위·문항 구성과 개인정보 제거를 원본과 대조했습니다.</label>
          <button class="btn gold"${m.busy?' disabled':''}>공통 시험지 연결</button></form>`:info('시험지 만들기에서 완전히 검수된 복원본을 저장하면 연결할 수 있습니다.')}`
        + `${action('maker','시험지 만들기 열기')} ${action('workshop','문제공작소 열기')}</details>
      <ol class="se-steps">${core.steps.map((label,i)=>`<li><b>${esc(label)}</b><span>${esc(phases[i])}</span></li>`).join('')}</ol>
      ${set&&link?`<div class="se-toolbar">${action('download-paper','학생용 시험지 A4 미리보기')} ${action('quick','빠른 정답표','',keys!==total)}
        ${action('detailed','상세 답지','',details!==total)} ${action('analysis-print','원장용 정밀 분석')}
        ${action('comparison-print','교재 유사문항 분석')}
        ${action('items-json','기출문항 DB JSON')} ${action('goto-maker','기존 시험지 편집',link.examId)}</div>
        ${solutionEditor(m,keys)} ${commonEditor(m)} ${variantEditor(m)}`:''}`;
  }
  function variantEditor(m) {
    const set=m.variants;
    return `<details class="se-editor"${set?' open':''}><summary>실전 변형시험지</summary>
      ${action('load-variants','연결된 승인 변형 확인')}
      ${set?(set.missing.length?info('원본 번호 '+set.missing.join(', ')+'번의 검증 변형이 부족합니다. '+set.missing.length+'문항 보류'):
      `<div class="se-toolbar">${action('variant-paper','변형시험지 A4 미리보기')} ${action('variant-quick','변형 정답표')}
      ${action('variant-detail','변형 상세 답지','',!set.items.every(print.detailReady))} ${action('variant-json','변형문항 DB JSON')}</div>`):''}</details>`;
  }
  function solutionEditor(m,keys) {
    const item=m.set?.items.find(row=>row.id===m.solutionId);
    const verified=print.keyReady(item||{});
    const labels=[['answerValue','객관식 실제 정답값',512,1],['quickMethod','5초 풀이법',500,2],['explanation','단계별 상세 풀이',3500,5],
      ['commonMistakes','흔한 실수',800,2],['alternativeMethod','대안 풀이',2500,3],['examIssue','출제 오류 의심 사항',500,2]];
    return `<details class="se-editor"${item?' open':''}><summary>문항별 상세 답지 작성</summary>
      ${keys?'':'<p>검증 정답은 기존 문제공작소의 정답 기록을 사용합니다.</p>'}
      <label>문항<select name="solutionItem">${option('','선택',m.solutionId||'')}${m.set.items.map(row=>option(row.id,row.itemOrder+'번',m.solutionId)).join('')}</select></label>
      ${verified?`<form data-form="solution"><p>기존 검증 정답 · <strong>${esc(item.key.answer)}</strong></p>
        <div class="se-note-grid">${labels.map(([key,name,len,rows])=>`<label>${name}<textarea name="${key}" maxlength="${len}" rows="${rows}">${esc(item.key[key]||'')}</textarea></label>`).join('')}</div>
        <label class="se-check"><input name="reviewed" type="checkbox" required> 정답과 상세 풀이를 원본 문항에 대조했습니다.</label>
        <button class="btn gold"${m.busy?' disabled':''}>상세 답지 검수 저장</button></form>`
        :item?info('검증 정답이 등록되지 않았습니다. 문제공작소에서 정답을 확인하세요.') :''}</details>`;
  }
  function commonEditor(m) {
    const values=m.link.commonAnalysis||{};
    const titles=[['difficulty','시험 난이도'],['summary','시험 총평'],['direction','향후 학습 방향'],['guide','M&m 지도 계획'],['notice','추가 안내 문구']];
    return `<details class="se-editor"><summary>학교 공통 분석 및 학부모 리포트</summary>
      <form data-form="common"><div class="se-note-grid">${titles.map(([key,title])=>`<label>${title}<textarea maxlength="${key==='notice'?1400:500}" name="${key}" rows="2">${esc(values[key]||'')}</textarea></label>`).join('')}</div>
      <div class="se-toolbar"><button class="btn outline" name="decision" value="review">공통 분석 저장</button>
      <button class="btn gold" name="decision" value="approved">공통 평가 승인</button></div></form></details>
      <div class="se-toolbar">${action('common-report','공통 리포트 A4 미리보기','',m.link.status!=='approved')}
      ${action('notice-copy','학부모 안내 문구 복사','',m.link.status!=='approved')}
      ${action('notice-file','안내 문구 다운로드','',m.link.status!=='approved')}</div>`;
  }
  function saveDownload(blob, name) {
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.download=String(name||'시험지 원본').replace(/[\\/:*?"<>|]/g,'_');
    link.href=url;
    document.body.appendChild(link);
    link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function printOpen(title,context,body) {
    const win=window.open('','_blank');
    if (!win) throw Error('팝업을 허용한 후 다시 시도하세요.');
    print.write(win,title,context,body);
  }
  async function printSelection() {
    const chosen=state.papers.filter(row=>state.picked.has(idKey(row.scheduleId,row.examId)));
    if (!chosen.length) return;
    const win=window.open('','_blank');
    if (!win) throw Error('팝업을 허용한 후 다시 시도하세요.');
    try {
      const values=await Promise.all(chosen.map(row=>store.questionSet(row)));
      if (!allowed()) {win.close();return;}
      const bodies=chosen.map((row,i)=>`<section class="se-print-sheet"><h2>${esc(print.label(row,row.edition))}</h2>${print.studentBody(values[i])}</section>`);
      print.write(win,'선택 기출시험지','학생용 · '+chosen.length+'개 시험',bodies.join(''));
    } catch(error) {win.close();throw error;}
  }
  async function history(school,grade) {
    state.tab='archive';
    state.filters={school:[school],...(grade?{grade:[String(grade)]}:{})};
    state.message='';paint();
    await loadPapers();
    state.filters.school=[...new Set(state.papers.filter(row=>core.schoolKey(row.school)===core.schoolKey(school)).map(row=>row.school))];
    if (!state.filters.school.length) state.filters.school=[school];
    paint();
  }

  async function manageAction(name, target) {
    const id=target.dataset.id;
    const student=(db.students||[]).find(row=>row.id===id);
    const schedule=entry(target.dataset.schedule);
    switch(name) {
      case 'tab': state.tab=id;state.message='';paint();if(id==='archive')await loadPapers();break;
      case 'refresh': state.signature='';state.message='';paint();break;
      case 'refresh-archive': await loadPapers();break;
      case 'calendar': goto('schoolExams');break;
      case 'schedule':
        currentSubState.examSchool=id;currentSubState.examGrade=Number(target.dataset.grade);
        openExamDialog(todayISO(),null);break;
      case 'school-history': await history(id);break;
      case 'grade-history': await history(id,target.dataset.grade);break;
      case 'upload':
      case 'student':
        if (!schedule||!student) throw Error('해당 학년의 시험 일정을 먼저 등록하거나 선택하세요.');
        await openStudentView(student,schedule,name);break;
      case 'grade-paper':
      case 'archive-paper':
        if (!schedule) {
          const old=state.papers?.find(row=>row.scheduleId===target.dataset.schedule&&row.examId===id);
          if (!old) throw Error('시험 정보를 찾지 못했습니다.');
          await openPaperView({...old,id:old.scheduleId},id);break;
        }
        await openPaperView(schedule,name==='archive-paper'?id:'');break;
      case 'print-selected': await printSelection();break;
    }
  }

  async function dialogAction(name,target) {
    const m=state.modal;
    if (!m||m.busy) return;
    const id=target.dataset.id, index=Number(id), row=m.draft?.pages[index];
    const context=()=>print.label(m.schedule,m.link?.edition||'');
    switch(name) {
      case 'close': closeModal();return;
      case 'edit-original': await openStudentView(studentContext(),m.schedule,'upload');return;
      case 'goto-paper': await openPaperView(m.schedule,id);return;
      case 'maker': closeModal();goto('examMaker');return;
      case 'workshop': closeModal();goto('problemWorkshop');return;
      case 'goto-maker':
        closeModal();goto('examMaker');
        if (!examMakerStore.exams.some(row=>row.id===id)) examMakerStore.exams.push({id,...m.set.current});
        await openSavedExam(id);return;
      case 'worksheet': {
        const wrong=m.set.items.filter(item=>['wrong','partial','blank'].includes(m.record.evaluation.itemResults[item.id]?.state));
        const typeIds=[...new Set(wrong.map(item=>item.analysis?.typeId).filter(Boolean))];
        const studentId=m.student.id;
        closeModal();await scope.typeLearningPage.openForExam(studentId,typeIds);return;
      }
      case 'download-paper': printOpen('01_기출시험지_학생용',context(),print.studentBody(m.set));return;
      case 'quick': printOpen('02_빠른정답표',context(),print.answerBody(m.set,false));return;
      case 'detailed': printOpen('03_상세해설',context(),print.answerBody(m.set,true));return;
      case 'analysis-print': printOpen('07_원장용_정밀시험분석',context(),print.analysisBody(m.link,m.set));return;
      case 'comparison-print': {
        const win=window.open('','_blank');
        if (!win) throw Error('팝업을 허용한 후 다시 시도하세요.');
        await modalTask(m,async()=>{
          try {
            const rows=await store.comparisonReport(m.link);
            if (!rows.length) throw Error('현재 원문과 분류로 검수한 교재 비교 기록이 없습니다. 시험지 만들기에서 먼저 검수하세요.');
            if (!allowed()) { win.close(); return; }
            print.write(win,'08_교재유사문항_비교분석',context(),print.comparisonBody(rows));
          } catch(error) { win.close(); throw error; }
        });
        return;
      }
      case 'load-variants': await modalTask(m,async()=>{m.variants=await store.variants(m.link,m.set);});return;
      case 'items-json': {
        const document={schemaVersion:1,examId:m.link.examId,originId:m.link.originId,items:m.set.items.map(({key,problemSnapshot,...item})=>
          ({...item,problemSnapshot,...(print.keyReady({key})?{answer:key.answer,explanation:key.explanation||'',verified:true}:{verified:false})}))};
        saveDownload(new Blob([JSON.stringify(document,null,2)],{type:'application/json'}),print.stem(m.schedule,m.link.edition)+'_05_기출문항_DB.json');return;
      }
      case 'variant-paper':
      case 'variant-quick':
      case 'variant-detail':
      case 'variant-json': {
        if (!m.variants?.items.length||m.variants.missing.length) throw Error('원본 문항별로 승인 변형을 확보하세요.');
        if (name==='variant-paper') printOpen('11_실전변형시험지_학생용',context(),print.studentBody(m.variants));
        if (name==='variant-quick') printOpen('12_실전변형시험지_정답표',context(),print.answerBody(m.variants,false));
        if (name==='variant-detail') printOpen('13_실전변형시험지_상세해설',context(),print.answerBody(m.variants,true));
        if (name==='variant-json') saveDownload(new Blob([JSON.stringify({schemaVersion:1,examId:m.link.examId,items:m.variants.items},null,2)],
          {type:'application/json'}),print.stem(m.schedule,m.link.edition)+'_14_변형문항_DB.json');
        return;
      }
      case 'common-report': printOpen('09_학부모용_시험분석리포트',context(),print.commonReport(m.link,m.set));return;
      case 'personal-report': printOpen('10_학생별_시험분석리포트',context()+' · '+m.record.studentAtExam.name,print.personalReport(m.record,m.confirmed));return;
      case 'notice-file':
        saveDownload(new Blob([print.notice(m.schedule,m.link)],{type:'text/plain;charset=utf-8'}),print.stem(m.schedule,m.link.edition)+'_15_학부모안내문구.txt');return;
      case 'student-tab':
        m.tab=id;
        if (['assessment','worksheet'].includes(id)&&sheetLink()) await modalTask(m,async()=>{m.set=await store.questionSet(m.link);});
        else paintModal();
        return;
      case 'page-up':
      case 'page-down': {
        const next=index+(name==='page-up'?-1:1);
        if (row&&next>=0&&next<m.draft.pages.length) {
          [m.draft.pages[index],m.draft.pages[next]]=[m.draft.pages[next],m.draft.pages[index]];
        }
        break;
      }
      case 'rotate':
        if (row) {m.draft.pages[index]={...row,rotation:(row.rotation+90)%360};m.preview=null;}
        break;
      case 'remove-page':
        if (row) {m.draft.pages.splice(index,1);m.preview=null;}
        break;
      case 'preview-page': if(row)await modalTask(m,()=>getPreview(m,row));return;
      case 'save-upload': await modalTask(m,()=>saveUpload(m));return;
      case 'notice-copy':
        await modalTask(m,async()=>{await navigator.clipboard.writeText(print.notice(m.schedule,m.link));m.message='학부모 안내 문구를 복사했습니다.';});return;
      case 'download-original':
        await modalTask(m,async()=>{
          const asset=m.record?.assets?.[id];
          if (!asset) throw Error('이 등록 기록의 원본을 다시 확인하세요.');
          const blob=await store.original(id);
          if (await sha256BlobHex(blob)!==id) throw Error('보관된 원본의 파일 무결성을 확인하지 못했습니다.');
          saveDownload(blob,asset.name);
        });return;
      default: return;
    }
    paintModal();
  }

  document.addEventListener('click',async event=>{
    const previous=event.target.closest?.('[data-se-student][data-se-schedule]');
    if (previous&&allowed()) {
      await scope.schoolExamAnalysis.navigateStudent(previous.dataset.seStudent,previous.dataset.seSchedule);
      return;
    }
    const target=event.target.closest?.('[data-action]');
    if (!target||!allowed()||(!target.closest('#school-exam-analysis')&&!target.closest('#se-dialog'))) return;
    const dialog=!!target.closest('#se-dialog');
    try { if (dialog) await dialogAction(target.dataset.action,target); else await manageAction(target.dataset.action,target); }
    catch(error) {
      if (dialog&&state.modal) {state.modal.error=uiError(error);paintModal();}
      else {state.message=uiError(error);paint();}
    }
  });

  document.addEventListener('change',async event=>{
    const target=event.target;
    if (!allowed()) return;
    if (target.closest('#se-dialog')) {
      const m=state.modal;
      if (!m||m.busy) return;
      if (target.hasAttribute('data-files')) {
        const files=Array.from(target.files);
        target.value='';
        if (files.length) await modalTask(m,()=>stageFiles(m,files));
      }
      if (target.name==='expected') {m.draft.expected=target.value;paintModal();}
      if (target.name==='paperVersion') {
        if (target.value==='missing') return;
        const selected=m.papers.find(row=>row.examId===target.value);
        m.draft.paperId=selected?.examId||'';
        m.draft.paperRevision=selected?.linkRevision??null;
      }
      if (target.name==='viewPaper') await modalTask(m,()=>selectPaper(m,target.value));
      if (target.name==='solutionItem') {m.solutionId=target.value;paintModal();}
      return;
    }
    if (!target.closest('#school-exam-analysis')) return;
    const {period,group,filter,all,pick,schedule}=target.dataset;
    if (period) {
      state.period[period]=period==='kind'?target.value:Number(target.value);
      state.autoPeriod=false;state.selected.clear();state.message='';
    } else if (group) state.selected.set(group,target.value);
    else if (filter) {
      const keys=new Set(state.filters[filter]||[]);
      if (target.checked) keys.add(target.value);else keys.delete(target.value);
      state.filters[filter]=[...keys];
    } else if (all) state.filters[all]=[];
    else if (pick) {
      if (target.checked)state.picked.add(idKey(schedule,pick));else state.picked.delete(idKey(schedule,pick));
    } else return;
    paint();
    if (filter||all) document.querySelector(`[data-all="${filter||all}"]`)?.closest('details')?.setAttribute('open','');
  });

  document.addEventListener('submit',async event=>{
    const form=event.target, m=state.modal;
    if (!allowed()||!m||!form.closest('#se-dialog')) return;
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(form)), approve=event.submitter?.value==='approved';
    if (form.dataset.form==='link') {
      m.linkDraft=fields;
      await modalTask(m,async()=>{
        if (!fields.verified) throw Error('판본과 개인정보 제거를 확인하세요.');
        await store.linkPaper(m.schedule,fields.examId,fields.edition);
        m.papers=await store.studentPapers(m.schedule.id);
        await selectPaper(m,fields.examId);
        m.linkDraft=null; state.papers=null;
        m.message='기존 복원 시험지와 공통 판본을 연결했습니다.';
      });
    }
    if (form.dataset.form==='evaluation') {
      const results=[...form.querySelectorAll('[data-question]')].map(row=>({id:row.dataset.question,state:row.querySelector('[data-outcome]').value,
        earned:row.querySelector('[data-earned]').value,note:row.querySelector('[data-note]').value}));
      await modalTask(m,async()=>{
        await store.assess(m.schedule.id,m.student.id,m.record.revision,m.link,m.set,{...fields,results},approve);
        m.record=await store.student(m.schedule.id,m.student.id);
        state.submissions.set(idKey(m.schedule.id,m.student.id),m.record);
        paint();m.message=approve?'학생 평가를 승인했습니다.':'학생 평가 초안을 저장했습니다.';
      });
    }
    if (form.dataset.form==='solution') await modalTask(m,async()=>{
      const item=m.set.items.find(row=>row.id===m.solutionId);
      if (!item||!fields.reviewed) throw Error('문항과 상세 풀이 검수 여부를 확인하세요.');
      await store.writeSolution(m.link,item,fields);
      m.set=await store.questionSet(m.link);
      m.message='기존 정답 기록에 상세 답지를 저장했습니다.';
    });
    if (form.dataset.form==='common') await modalTask(m,async()=>{
      await store.saveCommon(m.schedule.id,m.link,fields,approve);
      m.papers=await store.studentPapers(m.schedule.id);
      await selectPaper(m,m.link.examId);
      state.papers=null;m.message=approve?'공통 평가를 승인했습니다.':'공통 분석을 저장했습니다.';
    });
  });

  scope.schoolExamAnalysis={
    render() {
      if (!allowed()) return '';
      const schedules=entries();
      if (!state.period||(state.autoPeriod!==false&&!state.periodLive&&loadedViewData.has('schoolExams'))) {
        state.period=core.activePeriod(schedules,todayISO());
        state.periodLive=loadedViewData.has('schoolExams');
      }
      if (state.tab==='archive'&&!state.papers) queueMicrotask(loadPapers);
      return '<div id="school-exam-analysis">'+content()+'</div>';
    },
    reset() {closeModal();state=initial();},
    navigateStudent(studentId,scheduleId) {
      const student=(db.students||[]).find(row=>row.id===studentId);
      const schedule=entry(scheduleId);
      if (allowed()&&student&&schedule) return openStudentView(student,schedule,'student');
    }
  };
})(globalThis);
