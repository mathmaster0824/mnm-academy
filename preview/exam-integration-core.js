(function (scope) {
  'use strict';

  const maximumItems = 100;
  const variantKinds = {numeric:'수치', condition:'조건', question:'질문', advanced:'심화'};
  const answerStatuses = {matched:'계산 검산 일치', mismatch:'정답과 계산 결과 불일치',
    unsupported:'확인 가능한 계산식 없음', missing:'원장 확인 정답 없음'};
  const textKey = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g,' ');
  const positiveInt = value => /^[0-9]+$/.test(String(value)) && Number(value)>0 && Number.isSafeInteger(Number(value));
  const printable = row => !!(row.problemText || row.text || row.stem || row.imageUrl || row.cropKey);
  const region = box => box && ['left','top','right','bottom'].every(key=>Number.isFinite(box[key])&&box[key]>=0&&box[key]<=1) &&
    box.left<box.right&&box.top<box.bottom ? {left:box.left,top:box.top,right:box.right,bottom:box.bottom} : null;

  function originalPoints(draft) {
    const explicit = String(draft.points ?? '').trim();
    if (/^\d+(?:\.\d+)?$/.test(explicit) && Number.isFinite(Number(explicit))) return Number(explicit);
    const text = String(draft.rawText || '').normalize('NFKC');
    const marks = [...text.matchAll(/\(\s*(총\s*)?(\d+(?:\.\d+)?)\s*점\s*\)/g)];
    const totals = marks.filter(mark=>mark[1]);
    if (totals.length===1) return Number(totals[0][2]);
    return marks.length===1 ? Number(marks[0][2]) : null;
  }

  function planRestoration(source, drafts, problems, count) {
    if (source?.materialKind !== 'exam' || !positiveInt(count) || count > maximumItems) {
      throw Error('기출 원본과 원본 기준 문항 수(1~100)를 입력하세요.');
    }
    const expected = Number(count);
    const ordered = Array.from({length:expected},(_,i)=>String(i+1));
    const issues = [];
    const grouped = new Map(ordered.map(no=>[no,[]]));
    for (const draft of drafts) {
      if (['excluded','superseded'].includes(draft.status)) continue;
      const raw = textKey(draft.originalPrintedLabel || draft.printedProblemNo ||
        (draft.idSource==='printed-number' ? draft.problemNo : ''));
      if (!/^\d{1,3}$/.test(raw) || !grouped.has(String(Number(raw)))) {
        issues.push({kind:'unexpected',number:raw || '없음',draftId:draft.id});
        continue;
      }
      grouped.get(String(Number(raw))).push({draft,raw});
    }
    const items = [];
    const used = new Set();
    for (const no of ordered) {
      const rows = grouped.get(no);
      if (rows.length!==1) {
        issues.push({kind:rows.length?'duplicate':'missing',number:no});
        continue;
      }
      const {draft,raw} = rows[0];
      const page = Number(draft.sourcePage || draft.page);
      const id = draft.canonicalProblemId;
      const problem = problems.get(id);
      if (draft.status!=='saved' || draft.imageSourceVerified!==true || !positiveInt(page) ||
          (source.pageCount && page>source.pageCount) || !problem || problem.status!=='active' || !printable(problem) ||
          draft.teacherOnly || draft.containsAnswer || ['teacher','answers'].includes(draft.assetKind)) {
        issues.push({kind:'unverified',number:no,draftId:draft.id});
        continue;
      }
      if (used.has(id)) {
        issues.push({kind:'canonical-duplicate',number:no,draftId:draft.id});
        continue;
      }
      used.add(id);
      items.push({problemId:id,problem,draftId:draft.id,originalNumber:raw,sourcePage:page,
        region:region(draft.originalRegion),points:originalPoints(draft)});
    }
    return {items,issues,expected,ready:issues.length===0 && items.length===expected};
  }

  function analysisFor({catalog,typeId,skillIds,difficulty,intent,problem,match}) {
    const index = new Map((catalog?.data.records || []).map(row=>[row.id,row]));
    const type = index.get(typeId);
    if (type?.kind!=='type' || type.status!=='approved') throw Error('승인된 TYPE을 선택하세요.');
    const allowed = new Set([...type.skillIds,...type.coreSkillIds,...type.supportSkillIds]);
    if (skillIds.some(id=>!allowed.has(id) || index.get(id)?.kind!=='skill' || index.get(id)?.status!=='approved')) {
      throw Error('선택한 TYPE에 연결된 승인 SKILL만 저장할 수 있습니다.');
    }
    if (difficulty!=='' && (!positiveInt(difficulty) || Number(difficulty)>5)) throw Error('난이도는 1~5에서 선택하세요.');
    return {schemaVersion:1,catalogVersionId:catalog.id,courseId:type.courseId,unitId:type.unitId,conceptId:type.conceptId,
      typeId,skillIds:[...new Set(skillIds)],stage:type.stage,difficulty:difficulty===''?null:Number(difficulty),intent:intent.trim().slice(0,1200),
      problemId:problem.id,problemVersion:problem.updatedAt || problem.createdAt || '',answerCheck:match};
  }

  const comparisonLevels = {
    A:'동일 문항', B:'수치·기호·표현 변경', C:'조건·질문 일부 변경', D:'핵심 풀이 구조 유사', E:'개념 공통'
  };
  function comparisonVersion(row) {
    const date=row?.updatedAt || row?.createdAt || '';
    return typeof date?.toMillis==='function'?String(date.toMillis()):String(date);
  }

  function textbookOrigin(row) {
    const book = textKey(row?.bookName || row?.sourceName);
    const number = textKey(row?.sourceProblemNo || row?.originalPrintedLabel);
    const page = Number(row?.sourcePage);
    if (row?.materialKind!=='textbook' || row.teacherOnly || row.containsAnswer || row.assetKind==='answers' || row.assetKind==='teacher' ||
        !book || !number || !Number.isSafeInteger(page) || page<1) return null;
    return {book,number,page};
  }

  function comparisonFor({problem,candidate,review,catalog,typeIds,level,conditions,method}) {
    const origin = textbookOrigin(candidate);
    if (!origin || candidate.status!=='active' || !printable(candidate) || candidate.id===problem.id) {
      throw Error('교재명·원본 쪽·문항 번호가 확인된 교재 문항을 선택하세요.');
    }
    if (!review || review.catalogVersionId!==catalog?.id ||
        ![candidate.primaryTypeId,...(candidate.secondaryTypeIds||[])].some(id=>typeIds.includes(id))) {
      throw Error('현재 승인 TYPE으로 시험지 문항 분석과 비교 후보를 확인하세요.');
    }
    const conditionNotes = String(conditions||'').trim(), methodNotes = String(method||'').trim();
    if (!Object.hasOwn(comparisonLevels,level) || !conditionNotes || !methodNotes || conditionNotes.length>800 || methodNotes.length>800) {
      throw Error('유사성 등급, 조건 비교, 풀이 구조 근거를 입력하세요.');
    }
    const candidateSkills = [candidate.solutionSkills,candidate.skillIds].filter(Array.isArray).flat();
    const sharedSkillIds = (review.skillIds||[]).filter(id=>candidateSkills.includes(id));
    return {problemId:problem.id, textbookProblemId:candidate.id, catalogVersionId:catalog.id, typeId:review.typeId, sharedSkillIds,
      examProblemVersion:comparisonVersion(problem), textbookProblemVersion:comparisonVersion(candidate),
      level,conditions:conditionNotes,method:methodNotes,origin};
  }

  function similarCandidates(problem, candidates, typeId, identities, {includeEquivalent=false}={}) {
    const sourcePrompt = textKey(problem.problemText || problem.text);
    return candidates.filter(row=>row.id!==problem.id && row.status==='active' && printable(row) &&
        (includeEquivalent || !sourcePrompt || textKey(row.problemText || row.text)!==sourcePrompt) &&
        (identities.includes(row.primaryTypeId) || (row.secondaryTypeIds || []).some(id=>identities.includes(id))))
      .map(row=>({row,typeId}));
  }

  function answerCheck(prompt, key, math) {
    const {solve,rational} = math;
    if (key?.verification!=='director-confirmed-v1' || !key.verifiedAt || !String(key.answer || '').trim()) return 'missing';
    const calculated = solve(prompt);
    if (!calculated) return 'unsupported';
    const recorded = rational(key.answer);
    return recorded && recorded[0]*calculated[1]===calculated[0]*recorded[1]?'matched':'mismatch';
  }

  function reducedAnswer(solution) {
    let [n,d] = solution;
    if (d<0n) { n=-n; d=-d; }
    let a = n<0n?-n:n,b=d;
    while (b) [a,b]=[b,a%b];
    return d===a?String(n/a):`${n/a}/${d/a}`;
  }

  function numericVariant(problem,key,math) {
    const prompt = textKey(problem.problemText || problem.text);
    if (problem.imageUrl || problem.cropKey || problem.media?.length || !['short',undefined].includes(problem.type) ||
        answerCheck(prompt,key,math)!=='matched') return null;
    const expression = prompt.match(/^([+-]?\d{1,8})\s*([+\-×*÷/])\s*([+-]?\d{1,8})(\s*(?:의 값을 구하시오\.?|을 계산하시오\.?|=\s*\?|[?.])?)$/);
    if (!expression) return null;
    const [,left,operator,right,ending] = expression;
    const next = `${Number(left)+1} ${operator} ${right}${ending}`;
    const result = math.solve(next);
    const originalResult = math.solve(prompt);
    if (!result || result[0]*originalResult[1]===originalResult[0]*result[1]) return null;
    const answer = reducedAnswer(result);
    if (!math.rational(answer)) return null;
    return {kind:'numeric',prompt:next,answer,verification:'exact-arithmetic-v1'};
  }

  const core = {maximumItems,variantKinds,answerStatuses,planRestoration,analysisFor,comparisonLevels,comparisonVersion,textbookOrigin,comparisonFor,similarCandidates,answerCheck,numericVariant,textKey};
  if (typeof module==='object') module.exports=core;
  else scope.ExamIntegrationCore=Object.freeze(core);
})(globalThis);
