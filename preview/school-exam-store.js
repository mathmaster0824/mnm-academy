(function (scope) {
  'use strict';
  const core = scope.SchoolExamCore;
  function openSchoolExamStore(db, firebase, archiveApi) {
    const timestamp = () => firebase.firestore.FieldValue.serverTimestamp();
    const schedule = id => db.collection('schoolExams').doc(id);
    const paper = (id,paperId) => schedule(id).collection('schoolExamPapers').doc(paperId);
    const submission = (id,studentId) => schedule(id).collection('analysisStudents').doc(studentId);
    const exam = id => db.collection('exams').doc(id);
    const rows = snapshot => snapshot.docs.map(doc=>({...doc.data(),id:doc.id}));
    const fields = snapshot => snapshot.exists?snapshot.data():null;
    const requireId = id => { if (!core.validId(id)) throw Error('기존 자료 ID를 확인하세요.'); };
    const ordered = values => values.sort((a,b)=>a.itemOrder-b.itemOrder);
    const outcomeFields = ['summary','direction','guide','notice','difficulty'];

    async function media(file,hash) {
      if (!core.fileHash(hash)) throw Error('원본 파일을 다시 선택하세요.');
      const result = await archiveApi('/exam-files/'+hash,{method:'POST',body:file,headers:{'Content-Type':'application/octet-stream'}});
      if (result.hash!==hash||result.bytes!==file.size) throw Error('서버 보관 파일을 확인하지 못했습니다.');
      return result;
    }

    function original(hash) {
      if (!core.fileHash(hash)) throw Error('원본 파일을 확인할 수 없습니다.');
      return archiveApi('/exam-files/'+hash,{binary:true});
    }

    async function saveSubmission(scheduleId, studentId, input, previousRevision) {
      requireId(scheduleId); requireId(studentId);
      const data = core.manifest(input), ref = submission(scheduleId,studentId);
      return db.runTransaction(async tx=>{
        const [event, student, snapshot, common] = await Promise.all([
          tx.get(schedule(scheduleId)),tx.get(db.collection('students').doc(studentId)),tx.get(ref),
          data.paperId?tx.get(paper(scheduleId,data.paperId)):Promise.resolve(null)
        ]);
        const old=fields(snapshot), person=fields(student), planned=fields(event);
        if (!planned||!person||person.status==='withdrawn') throw Error('기존 시험 일정과 학생 정보를 확인하세요.');
        if (!old&&(core.schoolKey(person.school)!==core.schoolKey(planned.school)||Number(String(person.grade).match(/[1-3]/)?.[0])!==Number(planned.grade))) {
          throw Error('학생의 재학 학교·학년과 시험 일정이 일치하는지 확인하세요.');
        }
        if (data.paperId&&common?.data()?.linkRevision!==data.paperRevision) throw Error('선택한 공통 판본을 다시 확인하세요.');
        if ((old?.revision||0)!==previousRevision) throw Error('다른 창에서 자료가 바뀌었습니다. 창을 다시 열어 확인하세요.');
        if (old&&Object.keys(data).every(key=>JSON.stringify(data[key])===JSON.stringify(old[key]))) return old.revision;
        const revision=(old?.revision||0)+1;
        const needsReview=Object.values(data.assets).some(file=>file.unreadable)||(data.expected!==null&&data.pages.length!==data.expected);
        const record={...data,revision,studentId,scheduleId,status:old?.evaluation||old?.status==='review'||needsReview?'review':'stored',
          studentAtExam:old?.studentAtExam||{name:core.clean(person.name),school:core.clean(planned.school),grade:Number(planned.grade),examName:core.clean(planned.examName)},
          createdAt:old?.createdAt||timestamp(),updatedAt:timestamp()};
        tx.set(ref,record);
        tx.set(ref.collection('revisions').doc(String(revision)),record);
        return revision;
      });
    }

    async function roster(exams) {
      const snapshots=await Promise.all(exams.map(id=>schedule(id).collection('analysisStudents').get()));
      return snapshots.flatMap(rows);
    }

    async function papers() {
      const snapshot = await db.collectionGroup('schoolExamPapers').get();
      return rows(snapshot);
    }

    async function restoredChoices() {
      const values = await db.collection('exams').where('restoration.status','==','complete').get();
      return rows(values).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
    }

    async function linkPaper(entry, paperId, label) {
      requireId(entry.id); requireId(paperId);
      const edition=core.clean(label);
      if (!edition) throw Error('시험지 판본 구분을 입력하세요.');
      const ref=paper(entry.id,paperId), candidate=await exam(paperId).get(), restoration=candidate.data()?.restoration;
      if (!restoration?.sourceId) throw Error('완전히 복원되어 저장된 시험지를 선택하세요.');
      return db.runTransaction(async tx=>{
        const [current,planned,previous,source]=await Promise.all([
          tx.get(exam(paperId)),tx.get(schedule(entry.id)),tx.get(ref),tx.get(db.collection('problemSources').doc(restoration.sourceId))
        ]);
        const record=fields(current), scheduleData=fields(planned), origin=fields(source);
        if (!scheduleData||record?.restoration?.status!=='complete'||record.restoration.sourceId!==restoration.sourceId||
            record.restoration.expected!==record.itemCount||origin?.materialKind!=='exam'||!record.updatedAt) {
          throw Error('검수·복원 이력이 있는 기출시험지인지 확인하세요.');
        }
        const grade=Number(String(origin.grade||record.grade||'').match(/[1-3]/)?.[0]);
        const term=Number(String(origin.examTerm||origin.semester||'').match(/^[12]/)?.[0]);
        const kind=/중간|1차/.test(origin.examType||'')?'midterm':/기말|2차/.test(origin.examType||'')?'final':'';
        if (core.schoolKey(scheduleData.school)!==entry.schoolKey||Number(scheduleData.grade)!==entry.grade||
            (origin.school&&core.schoolKey(origin.school)!==entry.schoolKey)||(origin.examYear&&Number(origin.examYear)!==entry.year)||
            (grade&&grade!==entry.grade)||(term&&term!==entry.semester)||(kind&&kind!==entry.kind)) {
          throw Error('시험지와 일정의 학교·학년·학년도·학기·구분을 확인하세요.');
        }
        const originKey=core.fileHash(origin.fileHash)?origin.fileHash:restoration.sourceId;
        const owner=schedule(entry.id).collection('schoolExamPaperOrigins').doc(originKey);
        const existingOrigin=fields(await tx.get(owner));
        if (existingOrigin&&existingOrigin.examId!==paperId) throw Error('같은 원본이 이 일정의 다른 복원본에 연결되어 있습니다.');
        const old=fields(previous);
        if (old&&old.examRevision===record.updatedAt&&old.edition===edition) return;
        const linkRevision=(old?.linkRevision||0)+1;
        const snapshot={scheduleId:entry.id,examId:paperId,examRevision:record.updatedAt,originId:restoration.sourceId,
          school:entry.school,level:entry.level,year:entry.year,grade:entry.grade,semester:entry.semester,kind:entry.kind,
          date:entry.date,range:core.clean(scheduleData.range),examName:core.clean(scheduleData.examName),
          edition,linkRevision,status:'review',itemCount:record.itemCount,linkedAt:timestamp()};
        tx.set(ref,snapshot);
        tx.set(owner,{examId:paperId,sourceId:restoration.sourceId});
        tx.set(ref.collection('versions').doc(String(linkRevision)),snapshot);
      });
    }

    async function questionSet(link) {
      const [doc, itemSnap] = await Promise.all([exam(link.examId).get(),db.collection('exam_items').where('examId','==',link.examId).get()]);
      const current=doc.data(), items=ordered(rows(itemSnap));
      if (current?.updatedAt!==link.examRevision||current.restoration?.status!=='complete'||items.length!==link.itemCount||
          items.some((item,i)=>item.itemOrder!==i+1||!core.validId(item.problemId)||item.problemSnapshot?.examOrigin?.sourceId!==link.originId)) {
        throw Error('연결한 복원본이 바뀌었습니다. 공통 시험지의 판본과 원문을 다시 확인하세요.');
      }
      const detail=await Promise.all(items.map(item=>Promise.all([
        db.collection('problemKeys').doc(item.problemId).get(),exam(link.examId).collection('itemAnalysis').doc(item.problemId).get()
      ])));
      return {current,items:items.map((item,i)=>({...item,key:fields(detail[i][0]),analysis:fields(detail[i][1])}))};
    }

    function scoreSnapshot(entryId,studentId) {
      return db.collection('schoolScores').doc(entryId+'_'+studentId).get().then(fields);
    }

    async function assess(entryId,studentId,rev,link,set,data,approve) {
      const ref=submission(entryId,studentId);
      const review=core.evaluation(data.results,set.items,data);
      if (approve&&(!review.strengths||!review.concerns||!review.next)) throw Error('승인하기 전에 강점, 보완점, 후속 학습을 각각 입력하세요.');
      await db.runTransaction(async tx=>{
        const [found,common,current]=await Promise.all([
          tx.get(ref),tx.get(paper(entryId,link.examId)),tx.get(exam(link.examId))
        ]);
        const old=fields(found);
        if (!old||old.revision!==rev||old.paperId!==link.examId||old.paperRevision!==link.linkRevision||common.data()?.linkRevision!==link.linkRevision||
            current.data()?.updatedAt!==link.examRevision) throw Error('시험지나 학생 원본이 변경됐습니다. 다시 불러오세요.');
        if (approve&&((old.expected!==null&&old.pages.length!==old.expected)||Object.values(old.assets).some(file=>file.unreadable))) {
          throw Error('원본 페이지를 모두 확인한 뒤 승인하세요.');
        }
        const evaluation={...review,examId:link.examId,examRevision:link.examRevision,status:approve?'approved':'review'};
        const previousReview=old.evaluation;
        if (previousReview&&Object.keys(evaluation).every(key=>JSON.stringify(evaluation[key])===JSON.stringify(previousReview[key]))) return;
        evaluation.updatedAt=timestamp();
        const number=(old.evaluationRevision||0)+1;
        tx.update(ref,{evaluation,status:evaluation.status,evaluationRevision:number,updatedAt:timestamp()});
        tx.set(ref.collection('evaluations').doc(rev+'-'+number),evaluation);
      });
    }

    async function saveCommon(entryId, link, values, approve) {
      const ref=paper(entryId,link.examId);
      const commonAnalysis=Object.fromEntries(outcomeFields.map(key=>[key,core.clean(values[key],key==='notice'?1400:500)]));
      if (approve&&(!commonAnalysis.summary||!commonAnalysis.direction||!commonAnalysis.guide||!commonAnalysis.difficulty)) {
        throw Error('총평, 시험 난이도, 학습 방향, 지도 계획을 입력하세요.');
      }
      await db.runTransaction(async tx=>{
        const [linked,current]=await Promise.all([tx.get(ref),tx.get(exam(link.examId))]);
        const from=fields(linked);
        if (!from||from.linkRevision!==link.linkRevision||current.data()?.updatedAt!==link.examRevision) throw Error('시험지 판본이 변경되었습니다.');
        const status=approve?'approved':'review';
        const history=(from.analysisRevision||0)+1;
        tx.update(ref,{commonAnalysis,status,analysisRevision:history,updatedAt:timestamp()});
        tx.set(ref.collection('analysisRevisions').doc(link.linkRevision+'-'+history),{...commonAnalysis,status,version:link.linkRevision,updatedAt:timestamp()});
      });
    }

    async function writeSolution(link,item,values) {
      const ref=db.collection('problemKeys').doc(item.problemId);
      const form={quickMethod:core.clean(values.quickMethod,500),explanation:core.clean(values.explanation,3500),
        commonMistakes:core.clean(values.commonMistakes,800),alternativeMethod:core.clean(values.alternativeMethod,2500),
        answerValue:core.clean(values.answerValue,512),examIssue:core.clean(values.examIssue,500)};
      if (!form.quickMethod||!form.explanation||!form.commonMistakes) throw Error('5초 풀이·단계별 풀이·흔한 실수를 작성하세요.');
      await db.runTransaction(async tx=>{
        const [read,examSnapshot,linkSnapshot]=await Promise.all([tx.get(ref),tx.get(exam(link.examId)),tx.get(paper(link.scheduleId,link.examId))]);
        const key=fields(read);
        if (examSnapshot.data()?.updatedAt!==link.examRevision||linkSnapshot.data()?.linkRevision!==link.linkRevision||
            !key?.verifiedAt||key.verification!=='director-confirmed-v1'||!String(key.answer??'').trim()||
            key.answer!==item.key?.answer||key.updatedAt!==item.key?.updatedAt) throw Error('시험지·정답 검수 상태가 바뀌었습니다. 다시 불러오세요.');
        if (Object.keys(form).every(name=>form[name]===key[name])) return;
        const updatedAt=new Date().toISOString();
        tx.set(ref.collection('examSolutionHistory').doc(),{...form,previous:Object.fromEntries(Object.keys(form).map(name=>[name,key[name]??''])),
          examId:link.examId,updatedAt});
        tx.update(ref,{...form,updatedAt});
      });
    }

    async function variants(link,set) {
      const snapshot=await db.collection('problemDrafts').where('variantExamId','==',link.examId).get();
      const approved=rows(snapshot).filter(row=>row.status==='saved'&&core.validId(row.canonicalProblemId));
      const resolved=await Promise.all(approved.map(async draft=>{
        const [p,k]=await Promise.all([db.collection('problems').doc(draft.canonicalProblemId).get(),db.collection('problemKeys').doc(draft.canonicalProblemId).get()]);
        const problem=fields(p), key=fields(k);
        if (!problem||problem.status!=='active'||problem.materialKind!=='exam-variant'||problem.examVariant?.originalProblemId!==draft.variantOriginalProblemId||
           !key?.verifiedAt||key.verification!=='director-confirmed-v1'||!key.answer) return null;
        return {id:p.id,problem,key,original:draft.variantOriginalProblemId};
      }));
      const items=[],missing=[];
      for (const base of set.items) {
        const matching=resolved.filter(row=>row?.original===base.problemId&&row.problem.type===base.problemSnapshot?.type&&
          (!base.analysis?.typeId||row.problem.primaryTypeId===base.analysis.typeId))
          .sort((a,b)=>Number(!!b.key.explanation)-Number(!!a.key.explanation)||a.id.localeCompare(b.id))[0];
        if (!matching) {missing.push(base.itemOrder);continue;}
        items.push({id:matching.id,problemId:matching.id,originalProblemId:base.problemId,itemOrder:base.itemOrder,points:base.points,
          problemSnapshot:examProblemSnapshot(matching.problem),key:matching.key});
      }
      return {items,missing};
    }

    async function comparisonReport(link) {
      const integration=scope.ExamIntegrationCore;
      if (!integration) return [];
      const set=await questionSet(link);
      const approval=(await db.doc('typeLearningPreview/catalog').get()).data()?.versionId;
      if (!approval) return [];
      const readProblem=id=>db.collection('problems').doc(id).get().then(fields);
      const results=await Promise.all(set.items.filter(item=>item.analysis?.catalogVersionId===approval).map(async item=>{
        const [source,reviewed]=await Promise.all([readProblem(item.problemId),
          exam(link.examId).collection('itemAnalysis').doc(item.problemId).collection('textbookComparisons').get()]);
        if (!source||source.status!=='active') return [];
        return Promise.all(rows(reviewed).map(async record=>{
          if (record.problemId!==item.problemId || record.catalogVersionId!==approval || record.typeId!==item.analysis.typeId ||
              record.examProblemVersion!==integration.comparisonVersion(source) ||
              !core.validId(record.textbookProblemId) || !Object.hasOwn(integration.comparisonLevels,record.level)) return null;
          const candidate=await readProblem(record.textbookProblemId);
          const origin=integration.textbookOrigin(candidate);
          if (!origin||candidate.status!=='active'||record.textbookProblemVersion!==integration.comparisonVersion(candidate)||
              origin.book!==record.origin?.book||origin.page!==record.origin?.page||origin.number!==record.origin?.number) return null;
          return {...record,origin,number:item.itemOrder,comparisonLevel:integration.comparisonLevels[record.level]};
        }));
      }));
      return results.flat().filter(Boolean);
    }

    return {media,original,saveSubmission,roster,papers,restoredChoices,linkPaper,questionSet,scoreSnapshot,assess,saveCommon,writeSolution,variants,comparisonReport,
      student:(id,studentId)=>submission(id,studentId).get().then(fields),
      studentPapers:id=>schedule(id).collection('schoolExamPapers').get().then(rows)};
  }
  scope.openSchoolExamStore=openSchoolExamStore;
})(globalThis);
