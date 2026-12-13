(function (scope) {
  'use strict';
  const core = scope.TypeLearningCore;

  function openStore(db, firebase) {
    const root = db.collection('typeLearningPreview');
    const pointer = root.doc('catalog');
    const version = id => pointer.collection('versions').doc(id);
    const student = id => root.doc('history').collection('students').doc(id);
    const timestamp = () => firebase.firestore.FieldValue.serverTimestamp();
    const rows = snapshot => snapshot.docs.map(doc => ({...doc.data(), id:doc.id}));
    const docs = async (collection,ids)=>new Map((await Promise.all([...new Set(ids.filter(core.validId))].map(async id=>
      [id,(await db.collection(collection).doc(id).get()).data()]))).filter(([,value])=>value));

    async function importCatalog(input) {
      const data = core.readApproved(input);
      const chunks = core.catalogChunks(data);
      const id = await core.digest(chunks.join(''));
      const ref = version(id);
      await db.runTransaction(async tx=>{
        const existing = await tx.get(ref);
        if (!existing.exists) {
          tx.set(ref, {sourceRevision:data.sourceRevision, chunkCount:chunks.length, importedAt:timestamp()});
          chunks.forEach((json,i) => tx.set(ref.collection('chunks').doc(String(i)),{json}));
        }
        tx.set(pointer, {versionId:id, activatedAt:timestamp()});
      });
      return {data,id};
    }

    async function currentCatalog() {
      const index = await pointer.get();
      if (!index.exists) return null;
      const id = index.data().versionId;
      const ref = version(id);
      const [manifest, chunks] = await Promise.all([ref.get(),ref.collection('chunks').get()]);
      const sorted = rows(chunks).sort((a,b)=>Number(a.id)-Number(b.id));
      if (!manifest.exists || sorted.length !== manifest.data().chunkCount || sorted.some((row,index)=>row.id!==String(index))) {
        throw Error('분류 버전이 완전하지 않습니다. 승인 JSON을 다시 불러오세요.');
      }
      return {id, data:core.readApproved(JSON.parse(sorted.map(row=>row.json).join('')))};
    }

    async function answerHistory(studentId,catalog) {
      if(!catalog)return [];
      const submissions=rows(await db.collection('answerSubmissions').where('studentId','==',studentId).get())
        .filter(row=>row.gradingSchema==='private-v1'&&(row.autoResults||row.review?.finalResults));
      const assignments=await docs('assignments',submissions.map(row=>row.assignmentId));
      const problems=await docs('problems',[...assignments.values()].filter(row=>row.source==='problem-repository')
        .flatMap(row=>(row.problems||[]).map(item=>item?.problemId)));
      return core.homeworkAttempts(studentId,submissions,assignments,problems,catalog);
    }

    async function attemptHistory(studentId,catalog) {
      const [manual,graded]=await Promise.all([
        student(studentId).collection('attempts').orderBy('recordedAt','desc').get(),answerHistory(studentId,catalog)
      ]);
      const milliseconds=row=>row.recordedAt?.toMillis?.()??(Date.parse(row.recordedAt)||0);
      return [...rows(manual),...graded].sort((a,b)=>milliseconds(b)-milliseconds(a));
    }

    async function learning(studentId,catalog) {
      const ref = student(studentId);
      const [attempts, sheets, signals] = await Promise.all([
        attemptHistory(studentId,catalog),
        ref.collection('worksheets').orderBy('createdAt','desc').get(),
        ref.collection('signals').get()
      ]);
      return {attempts,sheets:rows(sheets),signals:rows(signals)};
    }

    async function studentEvidence(studentId, catalog) {
      if (!core.validId(studentId)) throw Error('학생 ID를 확인하세요.');
      const ref=student(studentId);
      const [results,worksheet,signals]=await Promise.all([
        db.collection('answerSubmissions').where('studentId','==',studentId).get(),
        ref.collection('attempts').get(),ref.collection('signals').get(),
      ]);
      const submissions=rows(results).filter(row=>row.studentId===studentId&&row.gradingSchema==='private-v1');
      const allAssignments=await docs('assignments',submissions.map(row=>row.assignmentId));
      const assignments=new Map([...allAssignments].filter(([,row])=>Array.isArray(row.studentIds)&&row.studentIds.includes(studentId)));
      const relevant=submissions.filter(row=>assignments.has(row.assignmentId));
      const [problems,events]=await Promise.all([
        docs('problems',[...assignments.values()].flatMap(row=>(row.problems||[]).map(item=>item?.problemId))),
        Promise.all(relevant.filter(row=>row.paperCorrection||row.gradeEventId||row.gradedAt).map(async row=>{
          const snap=await db.collection('answerSubmissions').doc(row.id).collection('gradingEvents')
            .where('kind','in',['correction','auto-initial','director-initial']).get();
          return [row.id,rows(snap)];
        })),
      ]);
      const history=[...core.gradingEvidence(studentId,relevant,assignments,problems,new Map(events),catalog),
        ...core.worksheetEvidence(studentId,rows(worksheet),catalog)].sort((a,b)=>core.evidenceTime(b)-core.evidenceTime(a));
      return {history,types:core.evidenceSummary(history,catalog,rows(signals))};
    }

    async function setSignal(studentId, typeId, color, catalogVersionId) {
      const ref = student(studentId).collection('signals').doc(typeId);
      if (color) await ref.set({typeId, color, catalogVersionId, source:'manual-preview', updatedAt:timestamp()});
      else await ref.delete();
    }

    async function candidates(typeIds, catalog) {
      // Only previously verified text that can be rendered in full without a source image.
      const pool = new Map();
      const aliases = Object.entries(catalog.mergedIds).filter(([,id])=>typeIds.includes(id)).map(([id])=>id);
      const ids = [...typeIds, ...aliases], draftProblems=new Set();
      for (const field of ['primaryTypeId','secondaryTypeIds','textbookLearning.typeIds']) {
        for (let i=0; i<ids.length; i+=30) {
          const lookup = field==='primaryTypeId'?'in':'array-contains-any';
          const snapshot = await db.collection('problems').where(field,lookup,ids.slice(i,i+30)).limit(80).get();
          for (const doc of snapshot.docs) pool.set(doc.id,doc.data());
        }
      }
      // Older approved imports retain the textbook TYPE on the saved draft and source occurrence.
      for(let i=0;i<ids.length;i+=30){
        const snapshot=await db.collection('problemDrafts').where('textbookLearning.typeIds','array-contains-any',ids.slice(i,i+30)).get();
        for(const draft of rows(snapshot)){
          if(draft.status==='saved'&&core.validId(draft.canonicalProblemId)&&!pool.has(draft.canonicalProblemId))
            draftProblems.add(draft.canonicalProblemId);
        }
      }
      const sourceProblems=await Promise.all([...draftProblems].map(id=>db.collection('problems').doc(id).get()));
      for(const doc of sourceProblems)if(doc.exists)pool.set(doc.id,doc.data());
      const verified = await Promise.all([...pool].map(async ([id,row])=>{
        const problem = core.repositoryProblem(id,row,[...typeIds,...aliases]);
        if (!problem) return null;
        const key = await db.collection('problemKeys').doc(id).get();
        if (key.data()?.verification !== 'director-confirmed-v1' || !key.data()?.verifiedAt) return null;
        problem.typeIds = [...new Set(problem.typeIds.map(typeId=>core.resolveId(catalog.mergedIds,typeId)))];
        return problem;
      }));
      return verified.filter(Boolean).sort((a,b)=>a.id.localeCompare(b.id));
    }

    async function saveSheet(studentId, payload) {
      const ref = student(studentId).collection('worksheets').doc();
      const worksheet = {...payload, id:ref.id, studentId, schemaVersion:1, createdAt:timestamp()};
      await ref.set(worksheet);
      return ref.id;
    }

    async function saveAttempt({studentId, worksheetId, itemIndex, kind, outcome, help, relatedId, confirmedSimilar, aliases}) {
      const parent = student(studentId);
      const ref = parent.collection('attempts').doc();
      const sheetRef = parent.collection('worksheets').doc(worksheetId);
      await db.runTransaction(async tx=>{
        const sheetSnap = await tx.get(sheetRef);
        const sheet = sheetSnap.data();
        const item = sheet?.items[itemIndex];
        if (!item || sheet.studentId !== studentId) throw Error('이 학생의 학습지 문항을 선택하세요.');
        const relatedRef = relatedId ? parent.collection('attempts').doc(relatedId) : null;
        const problemKey = await core.digest(item.problemId);
        const seenRef = parent.collection('problemHistory').doc(problemKey);
        const [seen, prior] = await Promise.all([tx.get(seenRef), relatedRef ? tx.get(relatedRef) : Promise.resolve(null)]);
        const related = prior?.data();
        const typeId = core.resolveId(aliases,item.typeId);
        if (related && core.resolveId(aliases,related.typeId) === typeId) related.typeId = item.typeId;
        const attempt = core.makeAttempt({id:ref.id,sheet,item,kind,outcome,help,related,confirmedSimilar,
          attempts:seen.exists?[{problemId:item.problemId}]:[]});
        if (!seen.exists) tx.set(seenRef,{firstRecordedAttemptId:ref.id,problemId:item.problemId,createdAt:timestamp()});
        tx.set(ref,{...attempt,recordedAt:timestamp()});
      });
    }

    return {currentCatalog, importCatalog, learning, studentEvidence, attemptHistory, setSignal, candidates, saveSheet, saveAttempt};
  }

  scope.openTypeLearningStore = openStore;
})(globalThis);
