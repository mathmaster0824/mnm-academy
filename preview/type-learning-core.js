(function (scope) {
  'use strict';

  const stages = ['개념', '유형', '심화', '단계 미지정'];
  const signals = {unlearned:'미학습', insufficient:'근거 부족', weak:'취약', developing:'보완', complete:'완성'};
  const kinds = {first:'최초 풀이', retest:'오답 재시험', similar:'유사 문제 풀이'};
  const outcomes = {correct:'O', wrong:'X', pending:'미채점'};
  const links = {
    skillIds:'skill', coreSkillIds:'skill', supportSkillIds:'skill',
    prerequisiteSkillIds:'skill', prerequisiteTypeIds:'type'
  };
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:.~-]{0,179}$/.test(value);
  const has = (record, key) => Object.hasOwn(record, key);
  const resolveId = (aliases, id) => has(aliases,id) ? aliases[id] : id;
  const validText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  const byId = rows => new Map(rows.map(row => [row.id, row]));
  const chunkSize = 150000;
  const normalizedPrompt = prompt => prompt.normalize('NFC').trim().replace(/\s+/g,' ');

  async function digest(text) {
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  }

  function readApproved(value) {
    if (value?.dataset !== 'mnm-taxonomy-approved-transfer' || value.schemaVersion !== 1 ||
        value.productionApproved !== false || !validText(value.sourceRevision, 4096) ||
        !Array.isArray(value.courses) || !Array.isArray(value.records) || !value.mergedIds ||
        typeof value.mergedIds !== 'object' || Array.isArray(value.mergedIds)) {
      throw Error('통합 검수 페이지의 승인 데이터 내보내기 JSON을 선택하세요.');
    }
    const courses = value.courses.map(course => {
      if (!validId(course?.id) || !validText(course.name, 300)) throw Error('과정 ID 또는 이름을 확인하세요.');
      return {id:course.id, name:course.name};
    });
    const courseIndex = byId(courses);
    if (courseIndex.size !== courses.length) throw Error('중복 과정 ID가 있습니다.');
    const records = value.records.map(row => {
      if (!validId(row?.id) || !courseIndex.has(row.courseId) || !['type','skill'].includes(row.kind) ||
          row.status !== 'approved' || !validText(row.name, 500) ||
          (row.stage && !stages.slice(0,3).includes(row.stage))) {
        throw Error('승인 상태, 학습 단계, 과정 ID를 확인하세요.');
      }
      const record = {id:row.id, courseId:row.courseId, kind:row.kind, name:row.name, status:row.status, stage:row.stage || ''};
      for (const key of ['unitId','conceptId']) {
        if (row[key] && !validId(row[key])) throw Error('단원 또는 개념 ID를 확인하세요.');
        record[key] = row[key] || '';
      }
      for (const key of [...Object.keys(links),'bookmarkAreaIds']) {
        const ids = row[key] ?? [];
        if (!Array.isArray(ids) || !ids.every(validId)) throw Error('연결 ID 목록을 확인하세요.');
        record[key] = [...new Set(ids)];
      }
      const question = row.representativeQuestion;
      if (question?.reviewStatus === 'approved' && validText(question.prompt, 8000)) {
        record.representativeQuestion = {reviewStatus:'approved', prompt:question.prompt, origin:String(question.origin || '').slice(0,300)};
      }
      return record;
    });
    const index = byId(records);
    if (index.size !== records.length) throw Error('중복 분류 ID가 있습니다.');
    for (const record of records) {
      for (const [key, kind] of Object.entries(links)) {
        if (record[key].some(id => index.get(id)?.kind !== kind)) throw Error('승인 내보내기 파일에 없는 선수학습 또는 SKILL 연결입니다.');
      }
    }
    const entries = Object.entries(value.mergedIds);
    if (entries.some(([oldId, id]) => !validId(oldId) || !validId(id) || index.has(oldId) || !index.has(id))) {
      throw Error('병합 연결 ID를 확인하세요.');
    }
    return {dataset:value.dataset, schemaVersion:1, productionApproved:false, sourceRevision:value.sourceRevision,
      courses, records, mergedIds:Object.fromEntries(entries)};
  }

  function catalogChunks(catalog) {
    // Keep Firestore document sizes comfortably below the limit, including UTF-8 Korean text.
    const bytes = new TextEncoder().encode(JSON.stringify(catalog));
    if (bytes.length > 5000000) throw Error('승인 JSON은 5MB까지 불러올 수 있습니다.');
    const chunks = [];
    let start = 0;
    while (start < bytes.length) {
      let end = Math.min(start + chunkSize, bytes.length);
      while ((bytes[end] & 0xc0) === 0x80) end--;
      chunks.push(new TextDecoder().decode(bytes.subarray(start, end)));
      start = end;
    }
    return chunks;
  }

  function signalFor(history, manual) {
    return ['weak','developing','complete'].includes(manual)
      ? {status:manual, source:'manual-preview'}
      : {status:history.length ? 'insufficient' : 'unlearned', source:'record-presence'};
  }

  function prerequisites(typeId, catalog) {
    const index = byId(catalog.records);
    const seen = new Set([typeId]);
    const queue = [{id:typeId, path:[typeId]}];
    const result = [];
    for (const current of queue) {
      const row = index.get(current.id);
      if (!row) continue;
      for (const id of [...row.prerequisiteTypeIds, ...row.prerequisiteSkillIds]) {
        if (seen.has(id)) continue;
        seen.add(id);
        const path = [...current.path, id];
        queue.push({id,path});
        result.push({row:index.get(id), path});
      }
    }
    return result;
  }

  async function representative(type) {
    const question = type?.representativeQuestion;
    if (!question) return null;
    return {id:'representative:' + await digest(normalizedPrompt(question.prompt)), typeIds:[type.id], prompt:question.prompt, source:'approved-representative',
      sourceRef:type.id};
  }

  const array = value => Array.isArray(value) ? value : [];

  function textbookTaxonomy(row) {
    return [row.textbookLearning,...array(row.sourceOccurrences).map(source=>source?.textbookLearning)].filter(Boolean);
  }

  function treeTypeIds(row) {
    return [row.primaryTypeId,...array(row.secondaryTypeIds),...textbookTaxonomy(row).flatMap(source=>array(source.typeIds))];
  }

  function approvedReferences(ids,kind,index,aliases,courseId) {
    return [...new Set(ids.filter(validId).map(id=>resolveId(aliases,id)))].filter(id=>{
      const row=index.get(id);
      return row?.status==='approved'&&row.kind===kind&&(!courseId||row.courseId===courseId);
    });
  }

  function taxonomyForProblem(problem,index,catalog) {
    const aliases=catalog.mergedIds;
    const [typeId]=approvedReferences(treeTypeIds(problem),'type',index,aliases);
    if(!typeId)return null;
    const type=index.get(typeId);
    // Alternate sources contribute skills only when they identify this same TYPE.
    const sourceSkills=textbookTaxonomy(problem).filter(source=>
      source===problem.textbookLearning&&!array(source.typeIds).length||
      array(source.typeIds).some(id=>validId(id)&&resolveId(aliases,id)===typeId)).flatMap(source=>array(source.skillIds));
    return {typeId,courseId:type.courseId,stage:type.stage,
      skillIds:approvedReferences([...array(problem.skillIds),...sourceSkills],'skill',index,aliases,type.courseId)};
  }

  function repositoryProblem(id, row, candidateTypeIds) {
    if (!validId(id) || row.status !== 'active' || !validText(row.problemText, 2400) ||
        row.imageUrl || row.cropKey || row.geometryStructure || row.media?.length || row.questionImage) return null;
    const references = treeTypeIds(row);
    const typeIds = candidateTypeIds.filter(typeId => references.includes(typeId));
    if (!typeIds.length) return null;
    return {id, typeIds, prompt:row.problemText, source:'repository', sourceRef:id};
  }

  function homeworkAttempts(studentId,submissions,assignments,problems,catalog) {
    const records=byId(catalog.records);
    return submissions.flatMap(submission=>{
      const assignment=assignments.get(submission.assignmentId);
      if(submission.studentId!==studentId||submission.gradingSchema!=='private-v1'||
        assignment?.source!=='problem-repository'||!assignment.studentIds?.includes(studentId))return [];
      const marks=submission.review?.finalResults||submission.autoResults||[];
      return (assignment.problems||[]).flatMap((item,index)=>{
        const outcome=marks[index]?.state, problemId=item?.problemId, problem=problems.get(problemId);
        if(!['correct','wrong'].includes(outcome)||!problem)return [];
        const taxonomy=taxonomyForProblem(problem,records,catalog);
        if(!taxonomy)return [];
        return [{id:`answer:${submission.id}:${index}`,studentId,problemId,...taxonomy,
          kind:assignment.attemptKind==='retest'?'retest':assignment.attemptKind==='similar'?'similar':'first',outcome,help:'unknown',
          recordedAt:submission.submittedAt,assignmentId:submission.assignmentId,submissionId:submission.id,
          relatedSubmissionId:assignment.parentSubmissionId||null,evidenceSource:'answer-submission'}];
      });
    });
  }

  function worksheetEvidence(studentId, rows, catalog) {
    const index=byId(catalog?.records || []), aliases=catalog?.mergedIds || {};
    return rows.filter(row=>row.studentId===studentId&&validId(row.id)&&validId(row.problemId)&&
      has(kinds,row.kind)&&['correct','wrong'].includes(row.outcome)).map(row=>{
      const [typeId]=approvedReferences([row.typeId],'type',index,aliases);
      const type=index.get(typeId);
      return {id:'worksheet:'+row.id,studentId,problemId:row.problemId,kind:row.kind,outcome:row.outcome,
        typeId:typeId||null,stage:type?.stage||'',skillIds:type?approvedReferences(array(row.skillIds),'skill',index,aliases,type.courseId):[],
        recordedAt:row.recordedAt,classId:row.classId||null,source:'worksheet',
        chainId:row.kind==='retest'&&validId(row.relatedAttemptId)?'worksheet:'+row.relatedAttemptId:'worksheet:'+row.id};
    });
  }

  function gradingEvidence(studentId,submissions,assignments,problems,gradingEvents,catalog) {
    const index=byId(catalog?.records || []);
    const owned=new Map(submissions.filter(sub=>sub.studentId===studentId&&sub.gradingSchema==='private-v1').map(sub=>[sub.id,sub]));
    function chainId(sub,assignment) {
      const seen=new Set([sub.id]);
      let parent=assignment.parentSubmissionId;
      while (owned.has(parent) && !seen.has(parent)) {
        seen.add(parent);
        const next=assignments.get(owned.get(parent).assignmentId);
        if (!next?.studentIds?.includes(studentId)) break;
        if (next.attemptKind!=='retest') return parent;
        parent=next.parentSubmissionId;
      }
      return sub.id;
    }
    return [...owned.values()].flatMap(sub=>{
      const assignment=assignments.get(sub.assignmentId);
      if (!['problem-repository','manual-private-v1'].includes(assignment?.source)||!assignment.studentIds?.includes(studentId)) return [];
      const events=array(gradingEvents.get(sub.id));
      const initial=events.find(row=>row.kind==='auto-initial'||row.kind==='director-initial');
      const kind=assignment.attemptKind==='retest'?'retest':assignment.attemptKind==='similar'?'similar':'first';
      const marks=sub.autoResults || initial?.results || sub.review?.finalResults || [];
      const reviewed=sub.review?.finalResults || [];
      return array(assignment.problems).flatMap((item,position)=>{
        const originalProblemId=validId(item?.problemId)?item.problemId:null;
        const taxonomy=taxonomyForProblem(problems.get(originalProblemId)||{},index,catalog||{mergedIds:{}});
        const common={studentId,assignmentId:sub.assignmentId,submissionId:sub.id,classId:assignment.classId||null,
          textbookId:item?.textbookId||assignment.textbookId||problems.get(originalProblemId)?.textbookId||null,
          attemptedAt:sub.submittedAt,
          problemId:originalProblemId,number:item?.no??position+1,
          chainId:chainId(sub,assignment),typeId:taxonomy?.typeId||null,stage:taxonomy?.stage||'',skillIds:taxonomy?.skillIds||[],source:'answer-submission'};
        const prefix=`answer:${sub.id}:${position}`;
        const outcome=marks[position]?.state;
        const rows=[{...common,id:prefix,kind,outcome:['correct','wrong'].includes(outcome)?outcome:'pending',
          recordedAt:initial?.gradedAt||sub.gradedAt||sub.submittedAt}];
        const review=reviewed[position]?.state;
        if (sub.autoResults && ['correct','wrong'].includes(review) && review!==outcome) {
          rows.push({...common,id:`${prefix}:review`,kind:'review',outcome:review,recordedAt:sub.review.finalizedAt});
        }
        for(const event of events.filter(row=>row.kind==='correction')){
          const change=array(event.changes).find(row=>row.index===position);
          if (['correct','wrong'].includes(change?.outcome)) {
            rows.push({...common,id:`${prefix}:${event.id}`,kind:'correction',outcome:change.outcome,recordedAt:event.gradedAt});
          }
        }
        return rows;
      });
    });
  }

  const evidenceTime = row=>row.recordedAt?.toMillis?.()??(Date.parse(row.recordedAt)||0);
  function firstAttemptAccuracy(history) {
    const first=new Map();
    for(const row of history){
      if(row.kind!=='first'||!validId(row.problemId))continue;
      const time=row.attemptedAt?.toMillis?.()??Date.parse(row.attemptedAt);
      const at=Number.isFinite(time)?time:evidenceTime(row);
      if(!Number.isFinite(at)||!at)continue;
      const previous=first.get(row.problemId);
      if(!previous||at<previous.at) first.set(row.problemId,{at,outcome:row.outcome});
      else if(at===previous.at&&row.outcome!==previous.outcome) previous.outcome='pending';
    }
    const graded=[...first.values()].filter(({outcome})=>outcome==='correct'||outcome==='wrong');
    const correct=graded.filter(({outcome})=>outcome==='correct').length;
    const total=graded.length, scaled=100*correct;
    const status=!history.length?'unlearned':total<5?'insufficient':scaled>=90*total?'stable':scaled>=80*total?'good':scaled>=60*total?'improve':'focus';
    return {status,correct,total,percent:total?Math.floor(10*scaled/total)/10:null};
  }
  function evidenceSummary(rows, catalog, manualSignals) {
    const classified=new Map(), latest=new Map(), seen=new Set(), index=byId(catalog?.records || []);
    const manual=new Map(manualSignals.map(signal=>[signal.typeId,signal.color]));
    for (const row of [...rows].sort((a,b)=>evidenceTime(a)-evidenceTime(b))) {
      const type=index.get(row.typeId);
      if (seen.has(row.id)||type?.status!=='approved'||type.kind!=='type') continue;
      seen.add(row.id);
      if (!classified.has(type.id)) classified.set(type.id,{type,rows:[],skills:new Set(),unresolved:0});
      const summary=classified.get(type.id);
      summary.rows.push(row);
      if (row.outcome==='pending'||row.kind==='similar') continue;
      latest.set(JSON.stringify([row.typeId,row.chainId,row.problemId||row.number]),row);
    }
    for (const row of latest.values()) {
      if (row.outcome!=='wrong') continue;
      const state=classified.get(row.typeId);
      state.unresolved++;
      row.skillIds.forEach(id=>state.skills.add(id));
    }
    return [...classified.values()].map(({type,rows,skills,unresolved})=>({type,unresolved,firstAccuracy:firstAttemptAccuracy(rows),
      first:rows.filter(row=>row.kind==='first'&&row.outcome!=='pending').length,
      retest:rows.filter(row=>row.kind==='retest'&&row.outcome!=='pending').length,
      similar:rows.filter(row=>row.kind==='similar'&&row.outcome!=='pending').length,
      signal:signalFor(rows.filter(row=>['correct','wrong'].includes(row.outcome)),manual.get(type.id)),
      relatedSkills:[...skills].map(id=>index.get(id)).filter(row=>row?.kind==='skill'&&row.status==='approved')}));
  }

  function monthlyEvidence(studentId,month,attempts,catalog) {
    if(!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month))throw Error('대상 월을 확인하세요.');
    const index=byId(catalog.records), byType=new Map(), seen=new Set();
    const monthInKorea=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'});
    for(const attempt of attempts){
      if(attempt.studentId!==studentId||seen.has(attempt.id)||!has(kinds,attempt.kind)||!['correct','wrong'].includes(attempt.outcome))continue;
      const typeId=resolveId(catalog.mergedIds,attempt.typeId), type=index.get(typeId);
      if(type?.kind!=='type'||type.status!=='approved')continue;
      const date=attempt.recordedAt?.toDate?.()??new Date(attempt.recordedAt||NaN);
      if(isNaN(date))continue;
      const parts=monthInKorea.formatToParts(date);
      if(parts.find(part=>part.type==='year').value+'-'+parts.find(part=>part.type==='month').value!==month)continue;
      seen.add(attempt.id);
      if(!byType.has(typeId))byType.set(typeId,{typeId,courseId:type.courseId,name:type.name,stage:type.stage,
        first:{correct:0,wrong:0},retest:{correct:0,wrong:0},similar:{correct:0,wrong:0}});
      byType.get(typeId)[attempt.kind][attempt.outcome]++;
    }
    return [...byType.values()].sort((a,b)=>a.typeId.localeCompare(b.typeId));
  }

  function makeWorksheet(requests, pool, catalog) {
    const index = byId(catalog.records);
    if (requests.length < 1 || requests.length > 20 || new Set(requests.map(row=>row.typeId)).size !== requests.length ||
        requests.some(({typeId,count}) => index.get(typeId)?.kind !== 'type' || !Number.isInteger(count) || count < 1 || count > 10)) {
      throw Error('TYPE 1~20개를 선택하고 유형마다 1~10문항을 입력하세요.');
    }
    if (requests.reduce((sum,row) => sum + row.count, 0) > 40) throw Error('한 학습지는 최대 40문항입니다.');
    const slots = requests.flatMap(({typeId,count}) =>
      Array.from({length:count}, () => ({typeId, choices:pool.filter(p=>p.typeIds.includes(typeId))
        .map(problem=>({problem, key:normalizedPrompt(problem.prompt)}))})));
    const owners = new Map();
    function assign(slot, seen) {
      for (const {problem,key} of slot.choices) {
        if (seen.has(key)) continue;
        seen.add(key);
        const owner = owners.get(key);
        if (owner && !assign(owner, seen)) continue;
        owners.set(key, slot);
        slot.problem = problem;
        return true;
      }
      return false;
    }
    for (const slot of slots) assign(slot,new Set());
    const shortages = requests.flatMap(({typeId,count}) => {
      const available = slots.filter(slot=>slot.typeId===typeId && slot.problem).length;
      return available < count ? [{typeId, requested:count, available}] : [];
    });
    const items = slots.filter(slot=>slot.problem).map(({problem,typeId}) => {
      const type = index.get(typeId);
      return {problemId:problem.id, typeId, typeName:type.name, stage:type.stage, courseId:type.courseId,
        skillIds:[...new Set([...type.skillIds,...type.coreSkillIds,...type.supportSkillIds])],
        bookmarkAreaIds:type.bookmarkAreaIds, prompt:problem.prompt, problemSource:problem.source, problemSourceId:problem.sourceRef};
    });
    return {items, shortages};
  }

  function makeAttempt({id, sheet, item, kind, outcome, help, related, confirmedSimilar, attempts}) {
    if (!has(kinds,kind) || !has(outcomes,outcome) || !['unknown','independent','helped'].includes(help) ||
        !sheet.items.includes(item)) throw Error('문항과 풀이 결과를 확인하세요.');
    if (kind === 'first' && attempts.some(a=>a.problemId===item.problemId)) {
      throw Error('이미 이 문항의 풀이 기록이 있습니다. 재시험 또는 유사 문제 기록을 선택하세요.');
    }
    if (kind !== 'first' && (!related || related.studentId !== sheet.studentId || related.typeId !== item.typeId)) {
      throw Error('같은 학생과 TYPE의 이전 풀이를 연결하세요.');
    }
    if (kind === 'retest' && (related.outcome !== 'wrong' || related.problemId !== item.problemId)) {
      throw Error('같은 문항에서 X가 기록된 이전 풀이를 연결하세요.');
    }
    if (kind === 'similar' && (related.problemId === item.problemId || !confirmedSimilar)) {
      throw Error('다른 원문항을 선택하고 유사 관계를 확인하세요.');
    }
    return {id, schemaVersion:1, studentId:sheet.studentId, classId:sheet.classId, catalogVersionId:sheet.catalogVersionId,
      worksheetId:sheet.id, courseId:item.courseId, typeId:item.typeId, stage:item.stage, skillIds:item.skillIds,
      bookmarkAreaIds:item.bookmarkAreaIds, problemId:item.problemId, problemSource:item.problemSource, problemSourceId:item.problemSourceId,
      kind, outcome, help, relatedAttemptId:kind==='first'?null:related.id,
      relatedProblemId:kind==='first'?null:related.problemId, relationEvidence:kind==='similar'?'director-confirmed':null,
      evidenceSource:'director-worksheet'};
  }

  const api = {stages, signals, kinds, outcomes, validId, resolveId, digest, readApproved, catalogChunks, signalFor, prerequisites,
    representative, repositoryProblem, homeworkAttempts, worksheetEvidence, gradingEvidence, evidenceSummary, evidenceTime, firstAttemptAccuracy,
    monthlyEvidence, makeWorksheet, makeAttempt};
  if (typeof module === 'object') module.exports = api;
  else scope.TypeLearningCore = Object.freeze(api);
})(globalThis);
