(function (scope) {
  'use strict';
  const core = scope.ExamIntegrationCore;
  const store = scope.openExamIntegrationStore(fsdb,firebase);
  const escape = escapeHtml;
  const path = slug => document.getElementById('exam-integration-'+slug);
  const labels = (rows,value) => rows.map(([id,label])=>`<option value="${escape(id)}"${id===value?' selected':''}>${escape(label)}</option>`).join('');
  const issues = {unexpected:'범위 밖 또는 인쇄 번호 불명',missing:'번호 누락',duplicate:'번호 중복',
    'canonical-duplicate':'같은 원본 문항 ID 재사용',unverified:'원본·쪽 또는 검수 저장 미확인',image:'인쇄할 원본 이미지 미확인'};
  const state = {sources:[],sourcesLoaded:false,sourceId:'',expected:'',plan:null,
    busy:false,examId:'',problemId:'',context:null,typeId:'',comparison:[],message:'',generated:null};

  function director() {
    const user = fauth.currentUser;
    return session?.mode==='director' && !user?.isAnonymous && user?.uid===DIRECTOR_UID;
  }

  function syncExam() {
    if (state.examId===examMakerStore.selectedExamId) return;
    state.examId=examMakerStore.selectedExamId;
    state.problemId='';
    state.typeId='';
    state.context=null;
    state.comparison=[];
    state.generated=null;
  }

  function refresh() {
    if (path('panel') && director()) {
      syncExam();
      path('panel').innerHTML=body();
    }
  }

  async function task(fn) {
    if (!director() || state.busy) return;
    state.busy=true;
    state.message='';
    refresh();
    try {
      await fn();
    } catch (error) {
      state.message=error?.code==='permission-denied'?'테스트 원장 권한을 확인하세요.':error.message;
    } finally {
      state.busy=false;
      refresh();
    }
  }

  function body() {
    const disabled = state.busy?' disabled':'';
    return `<div class="card">
      <h3>기출 복원·문항 분석</h3>
      <p role="status">${escape(state.message || (state.busy?'처리 중…':''))}</p>
      <form onsubmit="event.preventDefault();examIntegration.check(this)">
        <label>문제공작소에 등록한 기출 원본
          <select name="source" required onchange="examIntegration.chooseSource(this.value)"${disabled}>
            ${labels([['','선택'],...state.sources.map(row=>[row.id,[row.title||row.fileName,row.school,row.examYear].filter(Boolean).join(' · ')])],state.sourceId)}
          </select>
        </label>
        <label>원본 기준 문항 수 <input name="expected" type="number" min="1" max="${core.maximumItems}" value="${escape(state.expected)}" required${disabled}></label>
        <button class="btn outline"${disabled}>복원 가능 문항 확인</button>
        <button class="btn outline" type="button" onclick="examIntegration.loadSources()"${disabled}>기출 원본 새로고침</button>
        <button class="btn outline" type="button" onclick="goto('problemWorkshop')">문제공작소 열기</button>
      </form>
      ${state.plan?`<div class="exam-integration-results">
        <b>복원 가능 ${state.plan.items.length}/${state.plan.expected}문항</b>
        ${state.plan.issues.length?`<ul>${state.plan.issues.map(issue=>`<li>${escape(issue.number)}번 · ${issues[issue.kind]}</li>`).join('')}</ul>`:''}
        ${state.plan.ready?`<button class="btn gold" onclick="examIntegration.useRestoration()"${disabled}>새 시험지에 복원</button>`:''}
      </div>`:''}
      ${examMakerStore.restoration?`<p>기출 원본 ${escape(examMakerStore.restoration.sourceName)} · ${examMakerStore.restoration.expected}문항</p>`:''}
      ${state.examId && examMakerStore.items.length?`<div class="exam-integration-results"><label>저장된 시험지 문항
        <select id="exam-integration-item" onchange="examIntegration.selectProblem(this.value)"${disabled}>
          ${labels([['','문항 선택'],...examMakerStore.items.map((item,i)=>[item.problemId,`${i+1}. ${item.problemSnapshot.problemNo||'문제'} · ${item.problemId}`])],state.problemId)}
        </select></label>${state.context?detail(disabled):''}</div>`:'<p>시험지를 저장하면 문항별 분석과 변형안을 추가할 수 있습니다.</p>'}
      </div>`;
  }

  function detail(disabled) {
    const {catalog,problem,match,saved,variants} = state.context;
    const types = (catalog?.data.records || []).filter(row=>row.kind==='type');
    const names = new Map((catalog?.data.records || []).map(row=>[row.id,row.name]));
    const courses = new Map((catalog?.data.courses || []).map(row=>[row.id,row.name]));
    const type = types.find(row=>row.id===state.typeId);
    const skills = type ? [...new Set([...type.skillIds,...type.coreSkillIds,...type.supportSkillIds])] : [];
    const item = examMakerStore.items.find(item=>item.problemId===problem.id);
    const original = item?.problemSnapshot?.examOrigin;
    return `<h4>문항 분석</h4>
      <p class="exam-integration-prompt">${escape(problemText(problem)||'원본 이미지 문항')}</p>
      <p>${escape(problem.sourceName||problem.bookName||'문제저장소')} · ${escape(problem.id)}
        ${original?` · 원본 PDF ${original.sourcePage}쪽 ${escape(original.originalNumber)}번`:''} · ${core.answerStatuses[match]}</p>
      ${catalog?`<form onsubmit="event.preventDefault();examIntegration.saveReview(this)">
        <label>승인 TYPE <select name="typeId" required onchange="examIntegration.chooseType(this.value)"${disabled}>
          ${labels([['','선택'],...types.map(row=>[row.id,`${courses.get(row.courseId)} · ${row.stage||'단계 미지정'} · ${row.name}`])],state.typeId)}
        </select></label>
        ${skills.length?`<fieldset><legend>승인 SKILL</legend>${skills.map(id=>`<label><input type="checkbox" name="skills" value="${escape(id)}"
          ${saved?.typeId===state.typeId&&saved.skillIds?.includes(id)?'checked':''}${disabled}> ${escape(names.get(id))}</label>`).join('')}</fieldset>`:''}
        <label>원장 난이도 <select name="difficulty"${disabled}>${labels([['','미지정'],...Array.from({length:5},(_,i)=>[String(i+1),String(i+1)])],String(saved?.difficulty??''))}</select></label>
        <label>출제 의도 <textarea name="intent" maxlength="1200" rows="2"${disabled}>${escape(saved?.intent||'')}</textarea></label>
        <button class="btn gold"${disabled}>분석 저장</button>
        <button type="button" class="btn outline" onclick="examIntegration.search()"${disabled}>같은 TYPE 문제 비교</button>
      </form>`:'<p>유형별 학습완성도에서 승인 분류 JSON을 불러오세요.</p>'}
      ${state.comparison.length?renderComparison(problem,catalog,saved,disabled):''}
      ${saved?renderVariants(variants,disabled):''}`;
  }

  function comparisonPrompt(row) {
    const url=examProblemSnapshot(row).imageUrl||'';
    let safe= /^data:image\/(?:png|jpeg|webp);base64,/i.test(url);
    if (url&&!safe) {
      try {safe=new URL(url,location.origin).origin===location.origin;} catch (_) {safe=false;}
    }
    return `${safe?`<img class="exam-comparison-image" src="${escape(url)}" alt="문항 이미지">`:''}
      <p class="exam-integration-prompt">${escape(problemText(row)||(safe?'':'표시 가능한 원문을 확인하세요.'))}</p>`;
  }

  function renderComparison(problem,catalog,saved,disabled) {
    const savedClassification=saved?.typeId===state.typeId&&saved?.catalogVersionId===catalog?.id;
    return `<section aria-label="교재 유사문항 비교"><h4>교재 유사문항 비교</h4>
      ${state.comparison.map(({row})=>{
        const origin=core.textbookOrigin(row);
        const checked=state.context.comparisons.find(item=>item.textbookProblemId===row.id&&item.catalogVersionId===catalog?.id&&
          item.typeId===state.typeId&&item.textbookProblemVersion===core.comparisonVersion(row)&&
          item.examProblemVersion===core.comparisonVersion(problem));
        const book=origin?`${origin.book} · PDF ${origin.page}쪽 · ${origin.number}번`:(row.sourceName||row.bookName||'문제저장소');
        return `<article class="exam-comparison"><b>${escape(book)}</b>
          <div class="exam-comparison-columns"><div><strong>시험 문항</strong>${comparisonPrompt(problem)}</div>
          <div><strong>비교 문항</strong>${comparisonPrompt(row)}</div></div>
          ${origin&&savedClassification?`<form data-id="${escape(row.id)}" onsubmit="event.preventDefault();examIntegration.saveComparison(this)">
            <label>유사성 등급<select name="level" required${disabled}>${labels([['','검수 대기'],...Object.entries(core.comparisonLevels).map(([id,label])=>[id,`${id} · ${label}`])],checked?.level||'')}</select></label>
            <label>조건·발문 비교<textarea name="conditions" required maxlength="800" rows="2"${disabled}>${escape(checked?.conditions||'')}</textarea></label>
            <label>풀이 구조 근거<textarea name="method" required maxlength="800" rows="2"${disabled}>${escape(checked?.method||'')}</textarea></label>
            <label><input type="checkbox" name="sourcesChecked" required${disabled}> 두 문항과 교재 출처를 대조했습니다.</label>
            <button class="btn outline"${disabled}>교재 비교 검수 저장</button>
          </form>`:`<p>${origin?'승인 TYPE 분석을 저장하면 비교 근거를 기록할 수 있습니다.':'교재 출처·PDF 쪽·문항 번호 확인 대기'}</p>`}</article>`;
      }).join('')}</section>`;
  }

  function renderVariants(variants,disabled) {
    const value = state.generated || {};
    return `<h4>변형안</h4>
      <p>정수 두 항의 수치 변형을 계산으로 검산합니다. 조건·질문·심화 변형안은 검수 대기로 저장합니다.</p>
      <button type="button" class="btn outline" onclick="examIntegration.generate()"${disabled}>수치 변형 생성</button>
      <form onsubmit="event.preventDefault();examIntegration.propose(this)">
        <label>변형 종류 <select name="kind"${disabled}>${labels(Object.entries(core.variantKinds),value.kind||'numeric')}</select></label>
        <label>변형 발문 <textarea name="prompt" required maxlength="8000" rows="3"${disabled}>${escape(value.prompt||'')}</textarea></label>
        <label>교사용 정답 <input name="answer" required maxlength="512" value="${escape(value.answer||'')}"${disabled}></label>
        <button class="btn outline"${disabled}>비공개 변형안 저장</button>
      </form>
      ${variants.length?`<ol>${variants.map(row=>`<li>
        ${core.variantKinds[row.variantKind]} · ${row.status==='saved'?'문제저장소 등록':row.verification==='exact-arithmetic-v1'?'계산 검산 완료':'별도 검수 대기'}
        <div class="exam-integration-prompt">${escape(row.problemText)}</div>
        ${row.status!=='saved'&&row.verification==='exact-arithmetic-v1'?`<button class="btn gold" data-id="${escape(row.id)}" onclick="examIntegration.publish(this.dataset.id)"${disabled}>검산 수치 변형 승인</button>`:''}
      </li>`).join('')}</ol>`:''}`;
  }

  async function loadContext(examId,problemId) {
    const result=await store.context(examId,problemId);
    if (examId===examMakerStore.selectedExamId && problemId===state.problemId) {
      state.context=result;
      state.typeId=result.saved?.typeId || '';
    }
  }

  async function verifyImages(plan) {
    const checked = await Promise.all(plan.items.map(async row=>{
      const href = examProblemSnapshot(row.problem).imageUrl || (row.problem.cropKey ? photoSrc({storageKey:row.problem.cropKey}) : '');
      if (!href) return !row.problem.cropKey;
      if (/^data:image\/(png|jpeg|webp);base64,/i.test(href)) return href.length<=480000;
      try {
        const path=new URL(href,location.origin);
        const data=await (path.origin===location.origin ? fetch(path,{method:'HEAD'}) : Promise.reject());
        return data.ok && /^image\/(png|jpeg|webp)(;|$)/i.test(data.headers.get('content-type')||'');
      } catch (_) { return false; }
    }));
    checked.forEach((ok,i)=>{
      if (!ok) plan.issues.push({kind:'image',number:plan.items[i].originalNumber});
    });
    plan.items=plan.items.filter((row,i)=>checked[i]);
    plan.ready=plan.issues.length===0 && plan.items.length===plan.expected;
    return plan;
  }

  const api={
    render() {
      if (!director()) return '';
      syncExam();
      if (!state.sourcesLoaded && !state.busy) queueMicrotask(api.loadSources);
      return `<div id="exam-integration-panel">${body()}</div>`;
    },
    loadSources() {
      if (currentView!=='examMaker') return;
      return task(async()=>{state.sourcesLoaded=true;state.sources=await store.sources();});
    },
    chooseSource(id) {
      state.sourceId=id;
      state.expected=String(state.sources.find(source=>source.id===id)?.problemCount || '');
      state.plan=null;
      refresh();
    },
    check(form) {
      const fields = new FormData(form);
      state.sourceId=String(fields.get('source')||'');
      state.expected=String(fields.get('expected')||'');
      state.plan=null;
      return task(async()=>{state.plan=await verifyImages(await store.restore(state.sourceId,state.expected));});
    },
    useRestoration() {
      if (!director() || state.busy || !state.plan?.ready) return;
      const {source,items,expected} = state.plan;
      startNewExamMaker();
      examMakerStore.title=source.title||source.fileName||'기출 복원';
      examMakerStore.grade=source.grade||'';
      examMakerStore.range=[source.school,source.examYear,source.examTerm,source.examType].filter(Boolean).join(' ');
      examMakerStore.restoration={schemaVersion:1,sourceId:source.id,sourceName:source.title||source.fileName||'',
        fileHash:source.fileHash||'',pageCount:source.pageCount||null,expected};
      examMakerStore.items=items.map(row=>{
        const snapshot=examProblemSnapshot(row.problem);
        snapshot.imageUrl=snapshot.imageUrl || (row.problem.cropKey?photoSrc({storageKey:row.problem.cropKey}):'');
        snapshot.problemNo=row.originalNumber;
        snapshot.examOrigin={sourceId:source.id,draftId:row.draftId,sourcePage:row.sourcePage,
          originalNumber:row.originalNumber,region:row.region};
        return {problemId:row.problemId,points:Number.isFinite(row.points)&&row.points>=0?row.points:1,problemSnapshot:snapshot};
      });
      state.message='복원 문항을 담았습니다. 시험지 만들기에서 저장하세요.';
      render();
    },
    selectProblem(id) {
      state.problemId=id;
      state.context=null;
      state.comparison=[];
      state.generated=null;
      if (!id) {refresh();return;}
      return task(()=>loadContext(state.examId,id));
    },
    chooseType(id) {
      state.typeId=id;
      state.comparison=[];
      refresh();
    },
    search() {
      return task(async()=>{
        state.comparison=await store.compare(state.context.problem,state.typeId,state.context.catalog);
        state.message=state.comparison.length?`같은 TYPE의 비교 후보 ${state.comparison.length}개`:'조건에 맞는 비교 후보가 없습니다.';
      });
    },
    saveComparison(form) {
      const fields=new FormData(form);
      const candidate=state.comparison.find(({row})=>row.id===form.dataset.id)?.row;
      const {examId,problemId,typeId,context}=state;
      return task(async()=>{
        if (!candidate||!fields.get('sourcesChecked')) throw Error('교재 출처와 두 문항을 대조하세요.');
        await store.saveTextbookComparison(examId,problemId,candidate,{typeId,problem:context.problem,catalogVersionId:context.catalog?.id},
          {level:fields.get('level'),conditions:fields.get('conditions'),method:fields.get('method')});
        await loadContext(examId,problemId);
        state.message='교재 비교 검수 결과를 저장했습니다.';
      });
    },
    saveReview(form) {
      const fields=new FormData(form);
      const {examId,problemId}=state;
      return task(async()=>{
        await store.saveAnalysis(examId,problemId,{typeId:fields.get('typeId'),skillIds:fields.getAll('skills'),
          difficulty:fields.get('difficulty'),intent:String(fields.get('intent')||'')});
        await loadContext(examId,problemId);
        state.message='문항 분석을 저장했습니다.';
      });
    },
    generate() {
      const {problem,key}=state.context;
      const value=store.generate(problem,key);
      state.generated=value;
      state.message=value?'수치 변형 후보를 만들었습니다.':'원본 문항에서 검산 가능한 정수 계산식을 찾지 못했습니다.';
      refresh();
    },
    propose(form) {
      const fields=new FormData(form);
      const {examId,problemId}=state;
      return task(async()=>{
        const proposal={kind:fields.get('kind'),prompt:String(fields.get('prompt')||''),answer:String(fields.get('answer')||'')};
        state.generated=proposal;
        await store.saveVariant(examId,problemId,proposal);
        await loadContext(examId,problemId);
        state.generated=null;
        state.message='변형안을 비공개 검수에 저장했습니다.';
      });
    },
    publish(draftId) {
      const {examId,problemId}=state;
      return task(async()=>{
        await store.approveVariant(examId,problemId,draftId);
        await loadContext(examId,problemId);
        problemStore.loaded=false;
        examMakerStore.candidateKey='';
        state.message='검산 변형을 문제저장소에 등록했습니다.';
      });
    }
  };
  scope.examIntegration=api;
})(globalThis);
