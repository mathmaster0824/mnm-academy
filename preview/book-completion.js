(function (scope) {
  'use strict';

  const fields = { strengths:'강점', improvements:'보완할 부분', nextLearning:'다음 학습', directorComment:'원장 의견' };
  const isoDay = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const validMark = value => value==='correct' || value==='wrong';
  const readthrough = track => Number(String(track.book).match(/(\d+)\s*회독\s*$/u)?.[1] || 1);
  const eligible = track => [1,2].includes(readthrough(track));

  function draftFor(student, track, units, courseName) {
    if (!track.done || !isoDay(track.doneDate) || !eligible(track)) return null;
    const completed = new Set(track.completedUnits || []);
    const range = [...new Set(units)];
    return {
      studentId:student.id, studentName:student.name, trackId:track.id, courseId:track.courseId,
      courseName:courseName || '', book:track.book, textbookId:track.textbookId || '', pass:readthrough(track),
      startDate:isoDay(track.startDate) ? track.startDate : '', endDate:track.doneDate,
      range, unitCount:range.length, completedUnitCount:range.filter(unit=>completed.has(unit)).length,
      status:'draft', notes:{},
    };
  }

  function summarize(attempts) {
    const byProblem = new Map();
    const totals = marks => ({graded:marks.length, correct:marks.filter(mark=>mark==='correct').length});
    for (const attempt of [...attempts].sort((a,b)=>a.date.localeCompare(b.date))) {
      if (!validMark(attempt.outcome)) continue;
      const item = byProblem.get(attempt.problemId) || {unit:attempt.unit};
      if (attempt.kind==='first' && !item.first) {
        item.first = attempt.outcome;
        item.firstSubmission = attempt.submissionId;
      }
      if (item.firstSubmission===attempt.submissionId && attempt.kind==='correction') item.correction=attempt.outcome;
      if (item.first==='wrong' && attempt.kind==='reread' && item.firstSubmission===attempt.relatedSubmissionId) item.reread=attempt.outcome;
      if(item.first)byProblem.set(attempt.problemId,item);
    }
    const rows = [...byProblem.values()];
    const summarizeRows = group => ({first:totals(group.flatMap(item=>item.first?[item.first]:[])),
      correction:totals(group.flatMap(item=>item.correction?[item.correction]:[])),
      reread:totals(group.flatMap(item=>item.reread?[item.reread]:[]))});
    const units = [...new Set(rows.map(item=>item.unit).filter(Boolean))];
    return {...summarizeRows(rows), uniqueProblems:rows.length,
      unresolved:rows.filter(item=>(item.reread||item.correction||item.first)==='wrong').length,
      units:units.map(unit=>({unit,...summarizeRows(rows.filter(item=>item.unit===unit))}))};
  }

  function attemptsForBook(report, submissions, assignments, problems, gradingEvents) {
    if (!report.textbookId || !report.startDate) return [];
    const dateInKorea = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
    const localDay = value => Number.isFinite(Date.parse(value)) ? dateInKorea.format(new Date(value)) : '';
    const inPeriod = value => localDay(value)>=report.startDate && localDay(value)<=report.endDate;
    const replayParents = new Set(report.pass===2 ? submissions.filter(sub=>sub.studentId===report.studentId &&
      inPeriod(sub.submittedAt) && assignments.get(sub.assignmentId)?.attemptKind==='retest')
      .map(sub=>assignments.get(sub.assignmentId).parentSubmissionId).filter(Boolean) : []);
    return submissions.flatMap(sub=>{
      const assignment=assignments.get(sub.assignmentId);
      if(sub.studentId!==report.studentId || sub.gradingSchema!=='private-v1' ||
        (!inPeriod(sub.submittedAt)&&!replayParents.has(sub.id)) ||
        assignment?.source!=='problem-repository' || !assignment.studentIds?.includes(report.studentId))return [];
      // Only a linked original or a linked second pass belongs in this book report.
      if (assignment.attemptKind && !['first','retest'].includes(assignment.attemptKind)) return [];
      if (assignment.textbookId && assignment.textbookId!==report.textbookId)return [];
      const events=(gradingEvents.get(sub.id)||[]).filter(event=>localDay(event.gradedAt) && localDay(event.gradedAt)<=report.endDate)
        .sort((a,b)=>a.gradedAt.localeCompare(b.gradedAt));
      const baseline=events.find(event=>event.id==='initial' || event.kind==='director-initial');
      const corrections=events.filter(event=>['manual-regrade','manual-review','director-regrade'].includes(event.kind));
      const revision=corrections.at(-1);
      const sameDay=corrections.filter(event=>event.reason==='same-day-correction' &&
        localDay(event.gradedAt)===localDay(baseline?.gradedAt)).at(-1);
      return (assignment.problems||[]).flatMap((item,index)=>{
        const problem=problems.get(item.problemId);
        const bookIds=new Set((problem?.sourceOccurrences||[]).map(row=>row.textbookId).filter(Boolean));
        if(!bookIds.has(report.textbookId) || (bookIds.size!==1 && assignment.textbookId!==report.textbookId))return [];
        const common={problemId:item.problemId,unit:problem.majorUnit || '',submissionId:sub.id,date:sub.submittedAt};
        if(assignment.attemptKind==='retest')return validMark((revision||baseline)?.results?.[index]?.state)?
          [{...common,kind:'reread',relatedSubmissionId:assignment.parentSubmissionId,outcome:(revision||baseline).results[index].state}]:[];
        return [{...common,kind:'first',outcome:baseline?.results?.[index]?.state},
          ...(sameDay ? [{...common,kind:'correction',outcome:sameDay.results?.[index]?.state}] : [])];
      });
    });
  }

  if (typeof module==='object' && module.exports) {
    module.exports={draftFor, summarize, attemptsForBook};
    return;
  }

  const reportRef = (studentId, trackId) => fsdb.collection('bookCompletionReports')
    .doc(encodeURIComponent(studentId)+'|'+encodeURIComponent(trackId));
  const director = () => session?.mode==='director' && fauth.currentUser;
  const getRows = snap => snap.docs.map(doc=>({...doc.data(),id:doc.id}));
  const metric = value => value?.graded ? `${value.correct}/${value.graded} (${Math.round(100*value.correct/value.graded)}%)` : '미측정';

  async function complete(studentId, trackId, date) {
    if(!director() || !isoDay(date))return false;
    const student=studentById(studentId);
    if(!student)return false;
    const progress=fsdb.collection('practiceProgress').doc(studentId);
    const report=reportRef(studentId,trackId);
    try {
      return await fsdb.runTransaction(async tx=>{
        const [progressSnapshot, existing] = await Promise.all([tx.get(progress),tx.get(report)]);
        const tracks=progressSnapshot.data()?.tracks || [];
        const current=tracks.find(track=>track.id===trackId);
        if(!current)return false;
        const updated=current.done ? current : {...current,done:true,doneDate:date};
        const draft=draftFor(student,updated,courseUnitsList(updated.courseId),courseById(updated.courseId)?.name);
        if(draft && !existing.exists)tx.set(report,draft);
        if(!current.done)tx.update(progress,{tracks:tracks.map(track=>track.id===trackId?updated:track)});
        return true;
      });
    } catch(error) { alert('교재 완료 처리 실패 · '+problemErrorText(error)); return false; }
  }

  async function evidence(report) {
    if(!report.textbookId || !report.startDate)return summarize([]);
    const all=await fsdb.collection('answerSubmissions').where('studentId','==',report.studentId).get();
    const submissions=getRows(all).filter(row=>row.gradingSchema==='private-v1');
    const getDocs=async (collection,ids)=>new Map(await Promise.all([...new Set(ids.filter(id=>typeof id==='string'&&id&&!id.includes('/')))].map(async id=>
      [id,(await fsdb.collection(collection).doc(id).get()).data()])));
    const assignments=await getDocs('assignments',submissions.map(row=>row.assignmentId));
    const [problems, events]=await Promise.all([
      getDocs('problems',[...assignments.values()].flatMap(assignment=>(assignment?.problems||[]).map(item=>item?.problemId))),
      Promise.all(submissions.map(async row=>[row.id,
        getRows(await fsdb.collection('answerSubmissions').doc(row.id).collection('gradingEvents').get())])),
    ]);
    return summarize(attemptsForBook(report,submissions,assignments,problems,new Map(events)));
  }

  async function open(studentId,trackId) {
    const user=director();
    if(!user)return;
    const track=(db.practiceProgress[studentId]?.tracks||[]).find(item=>item.id===trackId&&item.done);
    if(!track)return;
    const popup=window.open('','_blank');
    if(!popup)return alert('팝업을 허용한 뒤 다시 열어주세요.');
    popup.document.body.textContent='완북 리포트를 불러오는 중입니다.';
    try {
      if(!await complete(studentId,trackId,track.doneDate))throw Error('완북일 또는 교재 기록을 확인해주세요.');
      const ref=reportRef(studentId,trackId);
      const report=(await ref.get()).data();
      if(!report)throw Error('1회독 또는 2회독 완료 기록이 필요합니다.');
      const scores=report.evidence || await evidence(report);
      if(popup.closed || director()?.uid!==user.uid){popup.close();return;}
      const esc=escapeHtml;
      const notes=Object.entries(fields).map(([key,label])=>`<label>${label}<textarea name="${key}" maxlength="400"${report.status==='approved'?' readonly':''}>${esc(report.notes[key]||'')}</textarea></label>`).join('');
      const checked=report.unitCount?`${report.completedUnitCount}/${report.unitCount}단원 (${Math.round(report.completedUnitCount*100/report.unitCount)}%)`:'미측정';
      popup.document.write(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>한 권의 성장 기록</title><style>
        @page{size:A4;margin:11mm}*{box-sizing:border-box}body{font:12px sans-serif;margin:0;color:#183d2f;background:#faf7ef;padding:14px}h1{font-size:25px;margin:2px 0}h2{font-size:15px}p{margin:5px 0}button{margin:6px}table{border-collapse:collapse;width:100%;font-size:11px}th,td{border-bottom:1px solid #c1cbbf;padding:4px;text-align:left}form{display:grid;grid-template-columns:1fr 1fr;gap:7px}textarea{display:block;width:100%;height:58px;resize:vertical;font:inherit}.print-note{display:none;white-space:pre-wrap;overflow-wrap:anywhere}@media print{button,textarea,[role=status]{display:none}.print-note{display:block}body{background:white}tr,label{break-inside:avoid}}
        </style><body><p>M&m 수학훈련소</p><h1>한 권의 성장 기록</h1><p>${esc(report.studentName)} · ${esc(report.book)} · ${report.pass}회독</p>
        <p>${esc(report.courseName)} · ${esc(report.startDate||'시작일 미기록')} ~ ${esc(report.endDate)}</p><p>범위 ${esc(report.range.join(' · ')||'미기록')}</p>
        <h2>교재 진도와 정오답</h2><p>단원 체크 ${checked} · 고유 채점 문항 ${scores.uniqueProblems||'미측정'}</p>
        <p>최초 정답 ${metric(scores.first)} · 당일 수정 채점 ${metric(scores.correction)} · 2회독 오답 극복 ${metric(scores.reread)}</p>
        <p>2회독 분모는 최초 오답과 연결되고 2회독에서 채점된 고유 문항입니다. 미해결 오답은 ${scores.uniqueProblems?scores.unresolved+'문항':'미측정'}입니다.</p>
        ${scores.units.length?`<table><thead><tr><th>단원</th><th>최초</th><th>수정 후</th><th>2회독</th></tr></thead><tbody>${scores.units.map(row=>`<tr><td>${esc(row.unit)}</td><td>${metric(row.first)}</td><td>${metric(row.correction)}</td><td>${metric(row.reread)}</td></tr>`).join('')}</tbody></table>`:''}
        <p>새 유사 문항 · TYPE 신호등 · 숙제 이행 · 서술 평가 · 백지시험은 교재 연결 근거가 준비되면 집계합니다. 현재 미측정입니다.</p>
        <h2>원장 검토</h2><form>${notes}</form><p role="status">${report.status==='approved'?'검토 완료':'검토 대기'}</p>
        <button id="approve" type="button" ${report.status==='approved'?'hidden':''}>검토 승인</button><button id="print" type="button" ${report.status==='approved'?'':'disabled'}>인쇄 / PDF 저장</button></body>`);
      popup.document.close();
      const form=popup.document.querySelector('form');
      const approve=popup.document.getElementById('approve'), print=popup.document.getElementById('print');
      const status=popup.document.querySelector('[role=status]');
      function syncPrintNotes(){
        for(const input of form.querySelectorAll('textarea')){
          const output=popup.document.createElement('p');output.className='print-note';output.textContent=input.value||'미기록';
          input.parentElement.querySelector('.print-note')?.remove();input.after(output);
        }
      }
      syncPrintNotes();
      print.onclick=()=>{if(director()?.uid===user.uid)popup.print();};
      approve.onclick=async ()=>{
        if(director()?.uid!==user.uid)return;
        approve.disabled=true;
        try{
          const notes=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,String(value).trim()]));
          await fsdb.runTransaction(async tx=>{
            const latest=(await tx.get(ref)).data();
            if(latest?.status!=='draft')throw Error('이미 승인됐습니다. 새로 열어주세요.');
            tx.update(ref,{notes,evidence:scores,status:'approved',approvedAt:new Date().toISOString()});
          });
          for(const input of form.querySelectorAll('textarea'))input.readOnly=true;
          syncPrintNotes();approve.hidden=true;print.disabled=false;status.textContent='검토 완료';
        }catch(error){approve.disabled=false;status.textContent=problemErrorText(error);}
      };
    }catch(error){if(!popup.closed)popup.document.body.textContent=problemErrorText(error);}
  }

  scope.BookCompletion = {complete,open,eligible};
})(typeof window==='undefined'?globalThis:window);
