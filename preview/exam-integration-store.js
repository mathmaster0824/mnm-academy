(function (scope) {
  'use strict';
  const core = scope.ExamIntegrationCore;
  const taxonomy = scope.TypeLearningCore;
  const math = {solve:pdfAuditSolveArithmetic,rational:pdfAuditRational};

  function openExamIntegrationStore(db, firebase) {
    const timestamp = () => firebase.firestore.FieldValue.serverTimestamp();
    const catalogStore = scope.openTypeLearningStore(db,firebase);
    const exam = id => db.collection('exams').doc(id);
    const problem = id => db.collection('problems').doc(id);
    const answer = id => db.collection('problemKeys').doc(id);
    const draft = id => db.collection('problemDrafts').doc(id);
    const pointer = db.doc('typeLearningPreview/catalog');
    const analyses = (examId,id) => exam(examId).collection('itemAnalysis').doc(id);
    const comparisons = (examId,id) => analyses(examId,id).collection('textbookComparisons');
    const rows = snapshot => snapshot.docs.map(doc=>({...doc.data(),id:doc.id}));
    const linked = (examId,id) => db.collection('exam_items').where('examId','==',examId)
      .get().then(snapshot=>snapshot.docs.find(doc=>doc.data().problemId===id));
    const linkedTypeIds = (catalog,typeId) => [typeId,...Object.keys(catalog.data.mergedIds).filter(id=>catalog.data.mergedIds[id]===typeId)];

    async function sources() {
      return rows(await db.collection('problemSources').where('materialKind','==','exam').limit(100).get())
        .sort((a,b)=>String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    }

    async function restore(sourceId, count) {
      const [source,drafts] = await Promise.all([
        db.collection('problemSources').doc(sourceId).get(),
        db.collection('problemDrafts').where('sourceId','==',sourceId).get()
      ]);
      const data = {...source.data(),id:source.id};
      const originals = rows(drafts);
      const ids = [...new Set(originals.filter(row=>row.status==='saved' && taxonomy.validId(row.canonicalProblemId))
        .map(row=>row.canonicalProblemId))];
      const saved = await Promise.all(ids.map(id=>problem(id).get()));
      return {source:data, ...core.planRestoration(data,originals,new Map(saved.filter(s=>s.exists).map(s=>[s.id,s.data()])),count)};
    }

    async function context(examId,id) {
      const [target,key,catalog,saved,variants,reviews] = await Promise.all([
        problem(id).get(),answer(id).get(),catalogStore.currentCatalog(),analyses(examId,id).get(),
        db.collection('problemDrafts').where('variantExamId','==',examId).get(),comparisons(examId,id).get()
      ]);
      if (!target.exists) throw Error('문제저장소에서 원본 문항을 찾지 못했습니다.');
      const p = {...target.data(),id:target.id};
      return {problem:p,key:key.data(),catalog,saved:saved.data(),
        variants:rows(variants).filter(variant=>variant.variantOriginalProblemId===id), comparisons:rows(reviews),
        match:core.answerCheck(problemText(p),key.data(),math)};
    }

    async function compare(p,typeId,catalog) {
      const type = catalog?.data.records.find(row=>row.id===typeId && row.kind==='type');
      if (!type) throw Error('승인된 TYPE을 선택하세요.');
      const ids = linkedTypeIds(catalog,typeId);
      const found = new Map();
      for (let i=0;i<ids.length;i+=30) {
        const page = ids.slice(i,i+30);
        const candidates = await Promise.all([
          db.collection('problems').where('primaryTypeId','in',page).limit(24).get(),
          db.collection('problems').where('secondaryTypeIds','array-contains-any',page).limit(24).get()
        ]);
        candidates.flatMap(rows).forEach(row=>found.set(row.id,row));
      }
      return core.similarCandidates(p,[...found.values()],typeId,ids,{includeEquivalent:true}).slice(0,12);
    }

    async function saveTextbookComparison(examId,id,candidate,screen,values) {
      const item=await linked(examId,id);
      if (!item || !taxonomy.validId(candidate?.id)) throw Error('저장된 시험지와 비교 문항을 선택하세요.');
      const catalog=await catalogStore.currentCatalog();
      const targets = {original:problem(id), candidate:problem(candidate.id), analysis:analyses(examId,id),
        comparison:comparisons(examId,id).doc(candidate.id)};
      await db.runTransaction(async tx=>{
        const [active,current,orig,subject,analysis,previous]=await Promise.all([tx.get(pointer),tx.get(item.ref),
          tx.get(targets.original),tx.get(targets.candidate),tx.get(targets.analysis),tx.get(targets.comparison)]);
        const source = orig.data(), textbook = subject.data(), review=analysis.data();
        if (!current.exists || current.data()?.problemId!==id || !source || !textbook || !catalog ||
            active.data()?.versionId!==catalog.id || review?.typeId!==screen.typeId || screen.catalogVersionId!==catalog.id ||
            core.comparisonVersion(source)!==core.comparisonVersion(screen.problem) || core.comparisonVersion(textbook)!==core.comparisonVersion(candidate) ||
            problemText(source)!==problemText(screen.problem) || problemText(textbook)!==problemText(candidate) ||
            JSON.stringify(core.textbookOrigin(textbook))!==JSON.stringify(core.textbookOrigin(candidate))) {
          throw Error('시험지나 교재 문항이 바뀌었습니다. 다시 조회한 뒤 비교하세요.');
        }
        const data=core.comparisonFor({...values,problem:{...source,id},candidate:{...textbook,id:candidate.id},review,catalog,
          typeIds:linkedTypeIds(catalog,review.typeId)});
        const old=previous.data();
        if (old && Object.keys(data).every(key=>JSON.stringify(data[key])===JSON.stringify(old[key]))) return;
        const revision=(old?.revision||0)+1;
        const record={...data,revision,reviewedAt:timestamp()};
        tx.set(targets.comparison,record);
        tx.set(targets.comparison.collection('revisions').doc(String(revision)),record);
      });
    }

    async function saveAnalysis(examId,id,selection) {
      const item = await linked(examId,id);
      if (!item) throw Error('시험지를 먼저 저장하세요.');
      const fresh = await context(examId,id);
      const analysis = core.analysisFor({...selection,catalog:fresh.catalog,problem:fresh.problem,match:fresh.match});
      await db.runTransaction(async tx=>{
        const [current,targetVersion,owner] = await Promise.all([
          tx.get(item.ref),tx.get(pointer),tx.get(problem(id))
        ]);
        if (!current.exists || current.data().problemId!==id || targetVersion.data()?.versionId!==analysis.catalogVersionId ||
            !owner.exists || (owner.data().updatedAt || owner.data().createdAt || '')!==analysis.problemVersion) {
          throw Error('시험지 문항 또는 승인 분류가 바뀌었습니다. 새로고침하세요.');
        }
        tx.set(analyses(examId,id),{...analysis,examId,updatedAt:timestamp(),reviewedBy:'director'});
      });
    }

    function generate(target,key) {
      return core.numericVariant(target,key,math);
    }

    async function saveVariant(examId,id,input) {
      if (!Object.hasOwn(core.variantKinds,input.kind)) throw Error('변형 종류를 선택하세요.');
      const prompt = input.prompt.trim(), correct = input.answer.trim();
      if (!prompt || prompt.length>8000 || !correct || correct.length>512) throw Error('문제와 정답을 입력하세요.');
      const contextNow = await context(examId,id);
      const base = contextNow.problem;
      if (core.textKey(prompt)===core.textKey(problemText(base))) throw Error('원문과 다른 발문을 입력하세요.');
      const item = await linked(examId,id);
      const verified = contextNow.saved;
      if (!item || !verified || verified.catalogVersionId!==contextNow.catalog?.id) {
        throw Error('현재 승인본으로 시험지 문항 분석을 먼저 저장하세요.');
      }
      const generated = input.kind==='numeric' && generate(base,contextNow.key);
      const automatic = generated && core.textKey(prompt)===core.textKey(generated.prompt) && correct===generated.answer;
      const reference = 'exam_variant_'+await taxonomy.digest(JSON.stringify([examId,id,input.kind,core.textKey(prompt),correct]));
      const ref = draft(reference);
      await db.runTransaction(async tx=>{
        const [old,current,active,analysis] = await Promise.all([
          tx.get(ref),tx.get(item.ref),tx.get(pointer),tx.get(analyses(examId,id))
        ]);
        if (old.exists) return;
        if (!current.exists || current.data().problemId!==id || !analysis.exists ||
            active.data()?.versionId!==verified.catalogVersionId || analysis.data().updatedAt?.toMillis()!==verified.updatedAt?.toMillis()) {
          throw Error('시험지 또는 분류가 바뀌었습니다. 다시 불러오세요.');
        }
        tx.set(ref,{schemaVersion:1,status:'exam-variant-review',workshopClassificationRequired:true,
          imageSourceVerified:false,analysis:{status:'local-exam-variant',needsVision:false},
          materialKind:'exam-variant',pastExam:false,isPastExam:false,problemText:prompt,answer:correct,
          variantKind:input.kind,variantExamId:examId,variantOriginalProblemId:id,
          variantSourceVersion:base.updatedAt || base.createdAt || '',catalogVersionId:verified.catalogVersionId,
          primaryTypeId:verified.typeId,skillIds:verified.skillIds,
          verification:automatic?'exact-arithmetic-v1':'pending',createdAt:new Date().toISOString()});
      });
      return reference;
    }

    async function approveVariant(examId,id,draftId) {
      const item = await linked(examId,id);
      if (!item) throw Error('원본 문항이 저장된 시험지에 있어야 합니다.');
      const ref = draft(draftId);
      const initial = (await ref.get()).data();
      if (initial?.variantOriginalProblemId!==id || initial.variantExamId!==examId) {
        throw Error('선택한 문항의 변형안을 확인하세요.');
      }
      const copyId = 'exam_variant_'+await taxonomy.digest(JSON.stringify([id,core.textKey(initial.problemText)]));
      const destination = problem(copyId);
      await db.runTransaction(async tx=>{
        const [proposal,base,key,current,meta,active,target,oldAnswer] = await Promise.all([
          tx.get(ref),tx.get(problem(id)),tx.get(answer(id)),tx.get(item.ref),tx.get(analyses(examId,id)),
          tx.get(pointer),tx.get(destination),tx.get(answer(copyId))
        ]);
        const row = proposal.data();
        if (row?.status==='saved' && row.canonicalProblemId===copyId && target.exists) return;
        if (!row || row.status!=='exam-variant-review' || row.variantKind!=='numeric' || row.verification!=='exact-arithmetic-v1' ||
            row.variantExamId!==examId || row.variantOriginalProblemId!==id || !base.exists || !current.exists ||
            current.data().problemId!==id || core.textKey(initial.problemText)!==core.textKey(row.problemText)) {
          throw Error('독립 계산 검산을 통과한 원본 연결 수치 변형만 승인할 수 있습니다.');
        }
        const classification = meta.data();
        if (!classification || active.data()?.versionId!==row.catalogVersionId ||
            classification.catalogVersionId!==row.catalogVersionId || classification.typeId!==row.primaryTypeId ||
            JSON.stringify(classification.skillIds)!==JSON.stringify(row.skillIds)) {
          throw Error('승인 분류가 변경되었습니다. 현재 분류로 변형안을 새로 저장하세요.');
        }
        const parent = base.data();
        const exact = generate(parent,key.data());
        if (row.variantSourceVersion!==(parent.updatedAt || parent.createdAt || '') || !exact ||
            core.textKey(exact.prompt)!==core.textKey(row.problemText) || exact.answer!==row.answer) {
          throw Error('원본 또는 정답이 바뀌었거나 저장된 변형안의 재검산이 실패했습니다.');
        }
        const now = new Date().toISOString();
        if (target.exists || oldAnswer.exists) {
          const old = target.data();
          if (old?.examVariant?.originalProblemId!==id || old.primaryTypeId!==row.primaryTypeId ||
              core.textKey(old.problemText)!==core.textKey(row.problemText) || oldAnswer.data()?.answer!==row.answer ||
              oldAnswer.data()?.verification!=='director-confirmed-v1') {
            throw Error('같은 변형 문항 ID의 기존 내용과 충돌합니다.');
          }
          tx.update(ref,{status:'saved',canonicalProblemId:copyId,savedAt:now});
          return;
        }
        const record = {status:'active',problemText:row.problemText,type:'short',sourceType:'exam-variant',
          materialKind:'exam-variant',pastExam:false,isPastExam:false,sourceName:'기출 연계 수치 변형',points:Number(parent.points)||1,
          grade:parent.grade||'',semester:parent.semester||'',majorUnit:parent.majorUnit||'',middleUnit:parent.middleUnit||'',
          primaryTypeId:row.primaryTypeId,primaryUnitId:classification.unitId,mainConceptId:classification.conceptId,
          solutionSkills:row.skillIds,createdAt:now,updatedAt:now,
          examVariant:{originalProblemId:id,examId,draftId,kind:row.variantKind,catalogVersionId:row.catalogVersionId,skillIds:row.skillIds}};
        const fingerprint=problemFingerprintInfo(record);
        Object.assign(record,{dedupFingerprint:fingerprint.fingerprint,dedupFingerprintVersion:fingerprint.version,dedupMode:fingerprint.mode});
        record.searchTokens=problemSafeSearchTokens(problemSearchTokens(record));
        assertNoAnswerLeak(record);
        tx.set(destination,record);
        tx.set(answer(copyId),{problemId:copyId,answer:row.answer,acceptedAnswers:[row.answer],
          verification:'director-confirmed-v1',evidence:'exact-arithmetic-v1',verifiedAt:now,sourceDraftId:draftId,updatedAt:now});
        tx.update(ref,{status:'saved',canonicalProblemId:copyId,savedAt:now});
      });
    }

    return {sources,restore,context,compare,saveTextbookComparison,saveAnalysis,generate,saveVariant,approveVariant};
  }

  scope.openExamIntegrationStore=openExamIntegrationStore;
})(globalThis);
