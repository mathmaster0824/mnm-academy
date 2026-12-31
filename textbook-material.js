'use strict';
/* M&m 자료 종류·분류 메타 — 순수 로직(브라우저·Node 공용, AI·네트워크·운영 데이터 접근 없음).
 * 자료 종류 5가지: 교재 / 학교 기출 / 실제 시행 모의고사 / 예상문제 / 기출 변형문제
 *  · 기출 여부(pastExam)는 '학교 기출'과 '실제 시행 모의고사'만 true. 예상문제·변형문제는 false.
 *  · 기존 앱 호환: materialKind 는 종전처럼 'exam' | 'textbook' (기출이면 exam). 새 구분은 materialType 에 따로 저장한다.
 *  · 기출 변형문제는 원본 기출 문항 ID 를 variantOfProblemIds 로 연결한다(양방향: 원본에는 variantProblemIds). */
(function(root){
  const MATERIAL_TYPES=[
    {id:'textbook',label:'교재',past:false},
    {id:'school_exam',label:'학교 기출',past:true},
    {id:'official_mock',label:'실제 시행 모의고사',past:true},
    {id:'predicted',label:'예상문제',past:false},
    {id:'variant',label:'기출 변형문제',past:false}];
  const byId=Object.fromEntries(MATERIAL_TYPES.map(t=>[t.id,t]));
  function materialFlags(type){
    const t=byId[type]||byId.textbook;
    return {materialType:t.id,materialLabel:t.label,materialKind:t.past?'exam':'textbook',pastExam:t.past,isVariant:t.id==='variant'};
  }
  // 파일 이름에서 규칙으로 추정(유료 AI 없음). 확실하지 않으면 추정 근거와 함께 '추정'으로만 남기고, 원장 선택이 항상 우선한다.
  function guessMeta(fileName){
    const raw=String(fileName||'').replace(/\.pdf$/i,'').replace(/^[0-9a-f]{8}-/,'');
    const n=raw.replace(/[_\s]+/g,' ').normalize('NFC');
    const out={source:'filename-rule',guessed:[]};
    // 자료 종류
    let type='textbook',why='';
    if(/변형/.test(n)){type='variant';why='이름에 "변형"'}
    else if(/(평가원|교육청|학력평가|수능|모의평가)/.test(n)){type='official_mock';why='이름에 시행 기관·시험명'}
    else if(/기출/.test(n)&&!/(대비|예상)/.test(n)){type='school_exam';why='이름에 "기출"'}
    else if(/(모의고사|예상|실전\s*pick|실전pick|파이널)/i.test(n)){type='predicted';why='이름에 모의고사·예상(출판사 제작물로 추정)'}
    out.materialType=type;out.materialTypeWhy=why||'기본값(교재)';out.guessed.push('materialType');
    // 학년·학기: 중2-2, 중2 2학기, 초5-1 …
    let m=n.match(/(초|중|고)\s?([1-6])\s?[-. ]\s?([12])(?!\d)/)||n.match(/(초|중|고)\s?([1-6])\s?(?:학년)?\s?([12])\s?학기/);
    if(m){out.grade=m[1]+m[2];out.semester=m[3]+'학기';out.guessed.push('grade','semester')}
    else{const g=n.match(/(?:^|\s)(초|중|고)\s?([1-6])(?!\d)/);if(g){out.grade=g[1]+g[2];out.guessed.push('grade')}}
    // 시험 구분
    const e=n.match(/(중간고사|기말고사|중간|기말)/);if(e){out.examTerm=e[1].replace('고사','');out.guessed.push('examTerm')}
    // 단원명: "04 닮음 1" 처럼 번호 뒤 낱말(끝의 회차 숫자 제외)
    const u=n.match(/(?:^|\s)\d{1,2}\s+([가-힣][가-힣\s]*?)(?:\s*\d{1,2})?(?:\s*$|\s+\d{6}|\s+\d{2}\s)/);
    if(u&&u[1]&&u[1].trim().length>=2){out.majorUnit=u[1].trim().replace(/\s+/g,' ');out.guessed.push('majorUnit')}
    return out;
  }
  // 이미 사람이 입력했거나 확정된 값은 덮어쓰지 않는다(재등록·재시도가 수동 분류를 지우지 않게).
  const PROTECT=['grade','semester','majorUnit','middleUnit','smallUnit','curriculumId','primaryUnitId','primaryTypeId','primaryTypeName','problemTypeName','sourceTypeLabel','problemRole','difficultyConfirmed','school','examYear','examTerm','examType','majorQuestion','isKeyProblem','isFrequent','conceptTags','solutionSkills','secondaryTypeIds'];
  const filled=v=>Array.isArray(v)?v.length>0:(v!==''&&v!==null&&v!==undefined&&v!==false);
  function protectExisting(problem,existing){
    if(!existing)return problem;
    // 이미 등록된 문항은 비어 있는 분류 칸만 채운다. 문제 본문·그림·답 종류·사용 중지·등록일·기출 표시는 그대로 둔다.
    const p={},typed=['primaryTypeId','primaryTypeName','problemTypeName'].some(k=>filled(existing[k])),typeKeys=['primaryTypeId','primaryTypeName','problemTypeName','classificationPending','classificationSource'];
    PROTECT.forEach(k=>{if(k in problem&&filled(problem[k])&&!filled(existing[k])&&!(typed&&typeKeys.includes(k)))p[k]=problem[k]});
    if(!typed&&filled(problem.primaryTypeId)){p.classificationPending=problem.classificationPending;p.classificationSource=problem.classificationSource}
    if(!('materialType' in existing)&&!existing.pastExam&&!existing.isPastExam&&existing.materialTypeConfirmed!==true)['materialType','materialKind','pastExam','isPastExam','isVariant','materialTypeSource'].forEach(k=>{if(k in problem)p[k]=problem[k]});
    if(Object.keys(p).length)p.updatedAt=problem.updatedAt;
    return p;
  }
  // 정답 기록이 이미 있으면 빈 기록일 때만 채운다(원장이 고친 정답·채점 허용 여부를 지키기 위해).
  function protectExistingKey(key,existing){
    if(!existing)return key;
    if(filled(existing.answer)||(existing.acceptedAnswers||[]).some(filled)||existing.answerVerify==='verified')return {};
    const k={};Object.keys(key).forEach(f=>{if(!filled(existing[f])||f==='autoGradeAllowed'||f==='answerVerify'||f==='updatedAt')k[f]=key[f]});return k;
  }
  // 기출 변형문제 ↔ 원본 기출 문항 연결(양방향). db 는 {get,set} 만 쓴다.
  async function linkVariant(db,variantId,originalIds,now){
    const ids=[...new Set((originalIds||[]).filter(Boolean))],at=now||new Date().toISOString();
    const v=(await db.get('problems',variantId))||{};
    await db.set('problems',variantId,{variantOfProblemIds:[...new Set([...(v.variantOfProblemIds||[]),...ids])],isVariant:true,updatedAt:at},{merge:true});
    for(const oid of ids){const o=(await db.get('problems',oid))||{};
      await db.set('problems',oid,{variantProblemIds:[...new Set([...(o.variantProblemIds||[]),variantId])],updatedAt:at},{merge:true})}
    return {variantId,linked:ids.length};
  }
  const api={MATERIAL_TYPES,materialFlags,guessMeta,protectExisting,protectExistingKey,linkVariant,PROTECT};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmTextbookMaterial=api;
})(typeof self!=='undefined'?self:this);
