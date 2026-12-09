/* Loaded only by the textbook test bundle. */
(function (scope) {
  'use strict';
  const core = scope.TypeLearningCore;
  const store = scope.openTypeLearningStore(fsdb,firebase);
  const state = {catalog:null, loaded:false, busy:false, studentId:'', courseId:'', data:null,
    typeId:'', picks:new Map(), sheetId:'', item:0, kind:'first', message:'', shortage:[], attemptDraft:{}};
  let monthly=null;
  const labels = (entries,selected) => entries.map(([value,label]) =>
    '<option value="'+escapeHtml(value)+'"'+(value===selected?' selected':'')+'>'+escapeHtml(label)+'</option>').join('');
  const esc = escapeHtml;

  function canOpen() {
    const user = firebase.auth().currentUser;
    return session?.mode === 'director' && user?.uid === DIRECTOR_UID && !user.isAnonymous;
  }

  function screenRender() {
    if (currentView === 'typeLearning' && canOpen()) {
      const target = document.getElementById('type-learning');
      if (target) target.innerHTML = content();
    }
  }

  async function perform(action) {
    if (!canOpen() || state.busy) return;
    state.busy = true;
    state.message = '';
    screenRender();
    try {
      await action();
    } catch (error) {
      state.message = error?.code === 'permission-denied' ? '테스트 원장 계정의 접근 권한을 확인하세요.' :
        (error.message || '요청을 처리하지 못했습니다.');
    } finally {
      state.busy = false;
      screenRender();
    }
  }

  function chooseCourse(id) {
    state.courseId = id;
    state.typeId = '';
    state.picks.clear();
    state.shortage = [];
  }

  function setCatalog(catalog) {
    state.catalog = catalog;
    const records = catalog?.data.records || [];
    chooseCourse(records.find(row=>row.kind==='type' && row.courseId===state.courseId)?.courseId ||
      records.find(row=>row.kind==='type')?.courseId || '');
  }

  async function loadStudent() {
    state.data = null;
    state.sheetId = '';
    state.item = 0;
    state.kind = 'first';
    state.attemptDraft = {};
    if (state.studentId) state.data = await store.learning(state.studentId,state.catalog?.data);
    state.sheetId = state.data?.sheets[0]?.id || '';
  }

  function renderDate(timestamp) {
    const value = typeof timestamp==='string'?new Date(timestamp):timestamp?.toDate?.();
    return value instanceof Date&&!Number.isNaN(value.valueOf()) ? new Intl.DateTimeFormat('ko-KR',{
      timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'
    }).format(value) : '저장 중';
  }

  function currentId(id) {
    return core.resolveId(state.catalog?.data.mergedIds || {},id);
  }

  function typeHistory(id) {
    return (state.data?.attempts || []).filter(attempt=>currentId(attempt.typeId)===id);
  }

  function manualColor(id) {
    return state.data?.signals.find(signal=>signal.typeId===id)?.color || '';
  }

  function worksheet() {
    return state.data?.sheets.find(sheet=>sheet.id===state.sheetId);
  }

  function content() {
    const dbStudents = sortedStudents().filter(row=>row.status!=='withdrawn' && core.validId(row.id));
    const catalog = state.catalog?.data;
    const types = (catalog?.records || []).filter(row=>row.kind==='type' && row.courseId===state.courseId);
    const disabled = state.busy ? ' disabled' : '';
    const courseOptions = (catalog?.courses || []).filter(course=>catalog.records.some(row=>row.kind==='type' && row.courseId===course.id));
    return `<h2>유형별 학습완성도 <span class="badge gray">테스트</span></h2>
      <section class="card">
        <label for="tl-import">승인 분류 JSON 불러오기</label>
        <input id="tl-import" type="file" accept=".json,application/json" onchange="typeLearningPage.importFile(this.files[0])"${disabled}>
        <button class="btn outline" onclick="typeLearningPage.refresh()"${disabled}>새로고침</button>
        <p role="status">${esc(state.message || (state.busy?'처리 중…':catalog?`승인 TYPE ${catalog.records.filter(row=>row.kind==='type').length}개 · 승인본 ${state.catalog.id.slice(0,12)}`:'통합 검수 페이지에서 승인 분류 JSON을 내보내세요.'))}</p>
        <div class="tl-line">
          <label>학생<select id="tl-student" onchange="typeLearningPage.selectStudent(this.value)"${disabled}>${labels([['','학생 선택'],...dbStudents.map(row=>[row.id,`${row.name} · ${row.grade||''}`])],state.studentId)}</select></label>
          <label>과정<select id="tl-course" onchange="typeLearningPage.selectCourse(this.value)"${disabled}>${labels(courseOptions.length?courseOptions.map(course=>[course.id,course.name]):[['','승인 과정 없음']],state.courseId)}</select></label>
        </div>
      </section>
      ${state.studentId && state.data && types.length ? `
        <div class="tl-grid">
          <section class="card"><h3>신호등</h3>
            <p>산정 공식 확정 전에는 학습 기록 유무와 원장의 테스트 판정으로 표시합니다.</p>
            ${core.stages.map(stage=>`<h4>${stage}</h4><div class="tl-signals">${types.filter(row=>(row.stage||'단계 미지정')===stage)
             .map(row=>renderSignal(row,disabled)).join('')||'<p>승인 TYPE 없음</p>'}</div>`).join('')}
          </section>
          <div>${renderDetail(types.find(row=>row.id===state.typeId),disabled)}${renderWorksheet(types,disabled)}</div>
        </div>` : state.studentId && state.data ? '<section class="card">이 과정에 승인된 TYPE이 없습니다.</section>' : ''}
      ${state.data ? renderSaved(disabled) : ''}`;
  }

  function renderSignal(type, disabled) {
    const signal = core.signalFor(typeHistory(type.id),manualColor(type.id));
    return `<div class="tl-signal">
      <button type="button" class="tl-light" aria-pressed="${state.typeId===type.id}" data-id="${esc(type.id)}"
        onclick="typeLearningPage.detail(this.dataset.id)"${disabled}>
        <span class="tl-dot ${signal.status}" aria-hidden="true"></span><span>${esc(type.name)}<small>${core.signals[signal.status]}${signal.source==='manual-preview'?' · 원장 판정':''}</small></span>
      </button>
      <label><input type="checkbox" aria-label="${esc(type.name)} 학습지에 선택" data-id="${esc(type.id)}"
        ${state.picks.has(type.id)?'checked':''} onchange="typeLearningPage.pick(this.dataset.id,this.checked)"${disabled}> 학습지</label>
      </div>`;
  }

  function renderDetail(type, disabled) {
    if (!type) return '';
    const history = typeHistory(type.id);
    const prerequisites = core.prerequisites(type.id,state.catalog.data);
    const names = new Map(state.catalog.data.records.map(row=>[row.id,row.name]));
    return `<section class="card" id="tl-detail">
      <h3>${esc(type.name)}</h3><p>${esc(type.id)}</p>
      <label>원장 테스트 판정<select id="tl-color" data-id="${esc(type.id)}" onchange="typeLearningPage.color(this.dataset.id,this.value)"${disabled}>
        ${labels([['','학습 기록 기준'],...['weak','developing','complete'].map(key=>[key,core.signals[key]])],manualColor(type.id))}</select></label>
      <h4>대표 문항</h4><p class="tl-prompt">${esc(type.representativeQuestion?.prompt || '승인된 대표 문항 없음')}</p>
      <h4>학습 이력</h4>
      ${history.length?`<ol>${history.map(attempt=>`<li>${esc(renderDate(attempt.recordedAt))} · ${core.kinds[attempt.kind]} · ${core.outcomes[attempt.outcome]} · ${{unknown:'도움 여부 미기록',independent:'독립 풀이',helped:'도움 사용'}[attempt.help]}
        <small>${esc(attempt.problemId)}${attempt.evidenceSource==='answer-submission'?' · 답지 채점':''}${attempt.relatedAttemptId?' · 연결 '+esc(attempt.relatedAttemptId):''}</small></li>`).join('')}</ol>`:'<p>이 기능에 저장된 풀이가 없습니다.</p>'}
      <h4>선수학습 경로</h4>
      ${prerequisites.length?`<ul>${prerequisites.map(({row,path})=>{
        const evidence = row.kind==='type' ? typeHistory(row.id) : state.data.attempts.filter(a=>a.skillIds.some(id=>currentId(id)===row.id));
        const wrong = evidence.filter(attempt=>attempt.outcome==='wrong').length;
        return `<li>${row.kind==='type'?'TYPE':'SKILL'} · ${esc(row.name)}
          <small>${esc(path.map(id=>names.get(id)).join(' → '))} · 관련 풀이 ${evidence.length}건 · 오답 ${wrong}건${row.kind==='type'&&manualColor(row.id)==='weak'?' · 원장 취약 지정':''}</small></li>`;
      }).join('')}</ul>`:'<p>승인된 선수학습 연결 없음</p>'}
      </section>`;
  }

  function renderWorksheet(types, disabled) {
    const title = new Map(types.map(row=>[row.id,row.name]));
    return `<section class="card">
      <h3>맞춤 학습지</h3>
      ${state.picks.size ? `<div class="tl-line">${[...state.picks].map(([id,count])=>`<label>${esc(title.get(id))} 문항 수
        <input type="number" min="1" max="10" step="1" value="${count}" data-id="${esc(id)}" oninput="typeLearningPage.count(this.dataset.id,this.value)"${disabled}></label>`).join('')}</div>
        <button class="btn gold" onclick="typeLearningPage.createSheet()"${disabled}>학습지 만들기</button>`:'<p>신호등 옆 학습지 체크박스에서 TYPE을 선택하세요.</p>'}
      ${state.shortage.length?`<ul>${state.shortage.map(row=>`<li>${esc(title.get(row.typeId))} · 요청 ${row.requested}문항 · 확보 ${row.available}문항 · 부족 ${row.requested-row.available}문항</li>`).join('')}</ul>`:''}
      </section>`;
  }

  function renderSaved(disabled) {
    const sheet = worksheet();
    const item = sheet?.items[state.item];
    const draft = state.attemptDraft;
    const possible = !item || state.kind==='first'?[]:state.data.attempts.filter(attempt=>
      attempt.evidenceSource!=='answer-submission'&&currentId(attempt.typeId)===currentId(item.typeId) && (state.kind==='retest'?
        attempt.outcome==='wrong' && attempt.problemId===item.problemId:attempt.problemId!==item.problemId));
    return `<section class="card"><h3>저장된 학습지와 풀이 기록</h3>
      ${sheet?`<div class="tl-line">
        <label>학습지<select id="tl-sheet" onchange="typeLearningPage.selectSheet(this.value)"${disabled}>
          ${labels(state.data.sheets.map(row=>[row.id,`${renderDate(row.createdAt)} · ${row.items.length}문항 · ${row.id.slice(-5)}`]),sheet.id)}</select></label>
        <button class="btn outline" onclick="typeLearningPage.print()"${disabled}>학습지 인쇄</button></div>
        <ol>${sheet.items.map(row=>`<li><b>${esc(row.typeName)}</b><p class="tl-prompt">${esc(row.prompt)}</p></li>`).join('')}</ol>
        <form onsubmit="event.preventDefault();typeLearningPage.record(this)" class="tl-record">
          <label>문항<select name="item" onchange="typeLearningPage.selectItem(this.value)"${disabled}>
            ${labels(sheet.items.map((row,i)=>[String(i),`${i+1}. ${row.typeName}`]),String(state.item))}</select></label>
          <label>풀이 구분<select name="kind" onchange="typeLearningPage.selectKind(this.value)"${disabled}>${labels(Object.entries(core.kinds),state.kind)}</select></label>
          <label>결과<select name="outcome" required onchange="typeLearningPage.attemptField(this.name,this.value)"${disabled}>${labels([['','선택'],...Object.entries(core.outcomes)],draft.outcome||'')}</select></label>
          <label>도움 여부<select name="help" onchange="typeLearningPage.attemptField(this.name,this.value)"${disabled}>${labels([['unknown','미기록'],['independent','독립 풀이'],['helped','도움 사용']],draft.help||'unknown')}</select></label>
          ${state.kind==='first'?'':`<label>연결할 이전 풀이<select name="related" required onchange="typeLearningPage.attemptField(this.name,this.value)"${disabled}>
            ${labels([['','이전 풀이 선택'],...possible.map(row=>[row.id,`${renderDate(row.recordedAt)} · ${core.kinds[row.kind]} · ${core.outcomes[row.outcome]} · ${row.problemId}`])],draft.related||'')}</select></label>
            ${state.kind==='similar'?`<label><input type="checkbox" name="confirmedSimilar" required onchange="typeLearningPage.attemptField(this.name,this.checked)"${draft.confirmedSimilar?' checked':''}${disabled}> 원문항과의 유사 관계 확인</label>`:''}`}
          <button class="btn gold" type="submit"${disabled}>풀이 결과 저장</button>
        </form>`:'<p>이 학생의 저장된 학습지가 없습니다.</p>'}
      </section>`;
  }

  const api = {
    async openForDaily(studentId) {
      if(!canOpen()||!studentById(studentId))return;
      goto('typeLearning');
      await perform(async ()=>{
        state.loaded=true;
        setCatalog(await store.currentCatalog());
        state.studentId=studentId;
        await loadStudent();
        state.message='일일테스트에 사용할 승인 TYPE과 문항 수를 선택하세요.';
      });
    },
    renderMonthlyEvidence(studentId,month) {
      if(!canOpen()||!studentId)return '';
      const data=monthly?.studentId===studentId&&monthly?.month===month?monthly:null;
      const cell=counts=>`<td>O ${counts.correct} · X ${counts.wrong}</td>`;
      const body=data?.rows?.length?`<table><thead><tr><th>승인 TYPE</th><th>최초</th><th>재시험</th><th>유사</th></tr></thead><tbody>${
        data.rows.map(row=>`<tr><th scope="row">${esc(row.name)}</th>${cell(row.first)}${cell(row.retest)}${cell(row.similar)}</tr>`).join('')
      }</tbody></table>`:'';
      return `<section class="card"><h3>월말 승인 유형 학습 근거</h3><button class="btn outline" data-student="${esc(studentId)}" data-month="${esc(month)}"
        onclick="typeLearningPage.loadMonthlyEvidence(this.dataset.student,this.dataset.month)"${data?.loading?' disabled':''}>이 학생의 유형 기록 조회</button>
        <p role="status">${esc(data?.message||'')}</p>${body}</section>`;
    },
    async loadMonthlyEvidence(studentId,month) {
      if(!canOpen()||!studentById(studentId))return;
      const request={studentId,month,loading:true,message:'유형 기록을 불러오고 있습니다.'};
      monthly=request;
      scheduleRender();
      try{
        const catalog=await store.currentCatalog();
        if(!catalog){request.message='승인 분류를 먼저 불러오세요.';return;}
        request.rows=core.monthlyEvidence(studentId,month,await store.attemptHistory(studentId,catalog.data),catalog.data);
        request.message=request.rows.length?'기록된 결과를 풀이 구분별로 표시합니다.':'이 달에 확인된 승인 유형 풀이 기록이 없습니다.';
      }catch(error){request.message=error.message||'유형 기록을 불러오지 못했습니다.';}
      finally{request.loading=false;if(monthly===request&&canOpen())scheduleRender();}
    },
    async openForExam(studentId,typeIds) {
      if (!canOpen()) return;
      goto('typeLearning');
      await perform(async ()=>{
        state.loaded=true;
        setCatalog(await store.currentCatalog());
        state.studentId=studentId;
        await loadStudent();
        const wanted=new Set(typeIds.map(currentId));
        const records=(state.catalog?.data.records||[]).filter(row=>row.kind==='type'&&wanted.has(row.id));
        const first=records[0];
        if (!first) {state.message='연결할 수 있는 현재 승인 TYPE이 없습니다.';return;}
        chooseCourse(first.courseId);
        for (const row of records.filter(row=>row.courseId===first.courseId)) state.picks.set(row.id,1);
        state.typeId=first.id;
        state.message='시험 답안에 연결된 승인 TYPE '+state.picks.size+'개를 선택했습니다.';
      });
    },
    render() {
      if (!canOpen()) return '';
      if (!state.loaded && !state.busy) queueMicrotask(api.refresh);
      return '<div id="type-learning">'+content()+'</div>';
    },
    refresh() {
      if (currentView!=='typeLearning') return;
      return perform(async ()=>{
        state.loaded = true;
        const catalog = await store.currentCatalog();
        if (catalog?.id!==state.catalog?.id) setCatalog(catalog);
        await loadStudent();
      });
    },
    importFile(file) {
      if (!file) return;
      return perform(async ()=>{
        if (file.size>5000000) throw Error('승인 JSON은 5MB까지 불러올 수 있습니다.');
        setCatalog(await store.importCatalog(JSON.parse(await file.text())));
        await loadStudent();
        state.message = '승인 분류를 저장했습니다.';
      });
    },
    selectStudent(id) {
      return perform(async ()=>{
        if (id && !sortedStudents().some(row=>row.id===id && row.status!=='withdrawn')) throw Error('기존 학생을 선택하세요.');
        state.studentId = id;
        state.picks.clear();
        state.shortage = [];
        state.typeId = '';
        await loadStudent();
      });
    },
    selectCourse(id) { chooseCourse(id); screenRender(); },
    detail(id) {
      state.typeId = id;
      screenRender();
      document.getElementById('tl-detail')?.scrollIntoView({block:'nearest'});
    },
    pick(id,checked) {
      if (checked) state.picks.set(id,1);
      else state.picks.delete(id);
      state.shortage = [];
      screenRender();
    },
    count(id,value) {
      if (state.picks.has(id)) state.picks.set(id,Number(value));
    },
    color(id,color) {
      return perform(async ()=>{
        const sheetId = state.sheetId;
        await store.setSignal(state.studentId,id,color,state.catalog.id);
        state.data = await store.learning(state.studentId,state.catalog?.data);
        state.sheetId = sheetId;
        state.message = '테스트 판정을 저장했습니다.';
      });
    },
    createSheet() {
      return perform(async ()=>{
        const {data:catalog,id:version} = state.catalog;
        const requests = [...state.picks].map(([typeId,count])=>({typeId,count}));
        core.makeWorksheet(requests,[],catalog);
        const ids = requests.map(row=>row.typeId);
        const types = catalog.records.filter(row=>ids.includes(row.id));
        const [repository, representatives] = await Promise.all([
          store.candidates(ids,catalog),Promise.all(types.map(core.representative))
        ]);
        const pool = [...repository,...representatives.filter(Boolean)];
        const output = core.makeWorksheet(requests,pool,catalog);
        state.shortage = output.shortages;
        if (output.shortages.length) throw Error('필요한 문항 수를 확보하지 못했습니다. 유형별 문항 수를 조정하세요.');
        const selected = studentById(state.studentId);
        const id = await store.saveSheet(state.studentId,{classId:selected?.classId || null, catalogVersionId:version,
          courseId:state.courseId, items:output.items, evidenceSource:'director-worksheet'});
        await loadStudent();
        state.sheetId = id;
        state.message = '학습지를 저장했습니다.';
        setTimeout(()=>document.getElementById('tl-sheet')?.scrollIntoView({block:'center'}),0);
      });
    },
    selectSheet(id) { state.sheetId = id; state.item = 0; state.kind = 'first'; state.attemptDraft = {}; screenRender(); },
    selectItem(index) { state.item = Number(index); state.attemptDraft = {}; screenRender(); },
    selectKind(kind) { state.kind = kind; state.attemptDraft = {}; screenRender(); },
    attemptField(name,value) { state.attemptDraft[name] = value; },
    record(form) {
      const values = new FormData(form);
      const sheetId = state.sheetId;
      return perform(async ()=>{
        await store.saveAttempt({studentId:state.studentId, worksheetId:sheetId, itemIndex:Number(values.get('item')),
          kind:values.get('kind'), outcome:values.get('outcome'), help:values.get('help'), relatedId:values.get('related'),
          confirmedSimilar:values.has('confirmedSimilar'), aliases:state.catalog?.data.mergedIds || {}});
        state.data = await store.learning(state.studentId,state.catalog?.data);
        state.kind = 'first';
        state.attemptDraft = {};
        state.message = '풀이 결과를 저장했습니다.';
        if (!state.typeId) state.typeId = worksheet()?.items[state.item]?.typeId || '';
      });
    },
    print() {
      if (!canOpen()) return;
      const sheet = worksheet();
      if (!sheet) return;
      const tab = window.open('','_blank');
      if (!tab) { state.message = '인쇄 미리보기 팝업을 허용하세요.'; screenRender(); return; }
      tab.opener = null;
      const student = studentById(state.studentId);
      tab.document.write(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>맞춤 학습지</title>
        <style>@page{size:A4;margin:16mm}body{font:12pt/1.6 system-ui,sans-serif;color:#151515}h1{font-size:19pt}li{break-inside:avoid;margin-bottom:14mm}li p{white-space:pre-wrap;overflow-wrap:anywhere}li{orphans:3;widows:3}@media print{button{display:none}}</style>
        <button onclick="window.print()">인쇄 / PDF 저장</button><h1>맞춤 학습지</h1><p>학생 ${esc(student?.name||'＿＿＿＿')}</p>
        <ol>${sheet.items.map(row=>`<li><b>${esc(row.typeName)}</b><p>${esc(row.prompt)}</p></li>`).join('')}</ol></html>`);
      tab.document.close();
    }
  };
  scope.typeLearningPage = api;
})(globalThis);
