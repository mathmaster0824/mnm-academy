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
      if (!manifest.exists || sorted.length !== manifest.data().chunkCount) {
        throw Error('분류 버전이 완전하지 않습니다. 승인 JSON을 다시 불러오세요.');
      }
      return {id, data:core.readApproved(JSON.parse(sorted.map(row=>row.json).join('')))};
    }

    async function answerHistory(studentId,catalog) {
      if(!catalog)return [];
      const submissions=rows(await db.collection('answerSubmissions').where('studentId','==',studentId).get())
        .filter(row=>row.gradingSchema==='private-v1'&&(row.autoResults||row.review?.finalResults));
      const docs=async (collection,ids)=>new Map((await Promise.all([...new Set(ids.filter(core.validId))].map(async id=>
        [id,(await db.collection(collection).doc(id).get()).data()]))).filter(([,value])=>value));
      const assignments=await docs('assignments',submissions.map(row=>row.assignmentId));
      const problems=await docs('problems',[...assignments.values()].filter(row=>row.source==='problem-repository')
        .flatMap(row=>(row.problems||[]).map(item=>item?.problemId)));
      return core.homeworkAttempts(studentId,submissions,assignments,problems,catalog);
    }

    async function learning(studentId,catalog) {
      const ref = student(studentId);
      const [attempts, sheets, signals, answerAttempts] = await Promise.all([
        ref.collection('attempts').orderBy('recordedAt','desc').get(),
        ref.collection('worksheets').orderBy('createdAt','desc').get(),
        ref.collection('signals').get(),
        answerHistory(studentId,catalog)
      ]);
      const milliseconds=row=>row.recordedAt?.toMillis?.()??(Date.parse(row.recordedAt)||0);
      return {attempts:[...rows(attempts),...answerAttempts].sort((a,b)=>milliseconds(b)-milliseconds(a)),
        sheets:rows(sheets),signals:rows(signals)};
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
      for (const field of ['primaryTypeId','secondaryTypeIds','textbookLearning.typeIds']) {
        const ids = [...typeIds, ...aliases];
        for (let i=0; i<ids.length; i+=30) {
          const lookup = field==='primaryTypeId'?'in':'array-contains-any';
          const snapshot = await db.collection('problems').where(field,lookup,ids.slice(i,i+30)).limit(80).get();
          for (const doc of snapshot.docs) pool.set(doc.id,doc.data());
        }
      }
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

    return {currentCatalog, importCatalog, learning, setSignal, candidates, saveSheet, saveAttempt};
  }

  scope.openTypeLearningStore = openStore;
})(globalThis);
