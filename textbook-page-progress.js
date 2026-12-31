(function () {
  'use strict';

  const rounds = { concept: '개념회독', practice: '유형회독' };
  const validMark = value => value === 'O' || value === 'X';
  const normalize = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  const pageKey = (source, page) => JSON.stringify([source, page]);

  function reviewedQuestions(drafts) {
    const entries = new Map();
    const ambiguous = new Set();
    let incomplete = 0;
    for (const row of drafts) {
      if (row.status !== 'saved') continue;
      const number = normalize(row.problemNo || row.no);
      if (!number || !row.id || !row.canonicalProblemId) { incomplete++; continue; }
      const key = /^\d+$/.test(number) ? String(Number(number)) : number;
      const prior = entries.get(key);
      if (prior) {
        if (prior.problemId !== row.canonicalProblemId) ambiguous.add(key);
        continue;
      }
      entries.set(key, { id: row.id, problemId: row.canonicalProblemId, number,
        unit: normalize(row.middleUnit || row.middle || row.majorUnit || row.major) });
    }
    return {
      items: [...entries].filter(([key]) => !ambiguous.has(key)).map(([, row]) => row)
        .sort((a, b) => a.number.localeCompare(b.number, 'ko', { numeric: true })),
      ambiguous: ambiguous.size + incomplete,
    };
  }

  function pageSummary(items, marks, reviewed) {
    const unmarked = items.filter(item => !validMark(marks[item.id]?.mark));
    return {
      count: items.length,
      attempted: items.length - unmarked.length,
      complete: Boolean(reviewed && items.length && !unmarked.length),
      next: unmarked[0]?.number || '',
    };
  }

  // 값: 'O'|'X' 최초 채점 · 'retry:O'|'retry:X' 다시 풀이(결과가 같아도 1회로 남긴다) · 'fix:O'|'fix:X' 가장 최근 입력 실수 바로잡기.
  // mark는 항상 최신 결과, firstMark는 최초 정오답이다. 다시 풀이는 firstMark를 바꾸지 않는다.
  function applyPageMarks(previous, items, values, lessonDate, savedAt, classId='') {
    const marks = { ...previous };
    let firstCount = 0;
    let retryCount = 0;
    let correctedCount = 0;
    const by = classId && {classId};
    for (const item of items) {
      const [, action, mark] = /^(?:(retry|fix):)?([OX])$/.exec(values[item.id]) || [];
      const before = marks[item.id];
      if (!mark || Boolean(before) !== Boolean(action)) continue;
      if (!before) {
        marks[item.id] = { mark, firstMark: mark, firstAt: savedAt, firstDate: lessonDate, ...(classId && {firstClassId:classId}) };
        firstCount++;
      } else if (action === 'retry') {
        marks[item.id] = { ...before, mark, retries: [...before.retries || [], { mark, at: savedAt, date: lessonDate, ...by }] };
        retryCount++;
      } else if (mark !== before.mark) {
        const next = { ...before, mark, fixes: [...before.fixes || [], { from: before.mark, to: mark, at: savedAt, date: lessonDate }] };
        if (before.retries?.length) next.retries = [...before.retries.slice(0,-1), { ...before.retries.at(-1), mark }];
        else if (before.changedAt) next.changedAt = savedAt; // 예전 방식으로 정정된 기록: 최초 정오답은 그대로 둔다.
        else next.firstMark = mark;
        marks[item.id] = next;
        correctedCount++;
      }
    }
    return { marks, firstCount, retryCount, correctedCount };
  }

  // 그날 그 반에서 한 채점만 센다. 저장할 때마다 문항 기록에서 다시 세므로 여러 번 저장하거나 실수를 고쳐도 어긋나지 않는다.
  function dayCounts(marks, date, classId='') {
    const mine = (day, owner) => day === date && (!owner || owner === classId);
    const rows = Object.values(marks);
    const first = rows.filter(row => mine(row.firstDate, row.firstClassId));
    const retries = rows.flatMap(row => row.retries || []).filter(row => mine(row.date, row.classId));
    const correct = list => list.filter(value => value === 'O').length;
    return { firstCount: first.length, firstCorrect: correct(first.map(row => row.firstMark)),
      retryCount: retries.length, retryCorrect: correct(retries.map(row => row.mark)) };
  }

  // 문제은행(problems)에 등록된 문항을 검수 문항과 같은 모양으로 읽는다.
  function bankQuestion(id, data) {
    return { id, problemNo: data.sourceProblemNo, canonicalProblemId: id, status: data.status === 'active' ? 'saved' : data.status, middleUnit: data.middleUnit, majorUnit: data.majorUnit };
  }

  // 등록 문항에서 쪽 범위(문항이 없는 쪽은 제외)와 단원별 시작 쪽을 만든다.
  function bankLayout(problems) {
    const rows = problems.filter(row => row.status === 'active' && Number.isInteger(Number(row.sourcePage)) && Number(row.sourcePage) > 0);
    const pages = [...new Set(rows.map(row => Number(row.sourcePage)))].sort((a,b) => a-b);
    const ranges = [];
    for (const page of pages) {
      if (ranges.at(-1)?.end === page-1) ranges.at(-1).end = page;
      else ranges.push({ start: page, end: page });
    }
    const sections = new Map();
    const numbers = new Set();
    let collisions = 0;
    for (const row of rows) {
      const page = Number(row.sourcePage);
      const key = page + '/' + normalize(row.sourceProblemNo);
      if (numbers.has(key)) collisions++;
      numbers.add(key);
      const name = normalize(row.problemNo).replace(/\s*\S+번$/, '') || normalize(row.middleUnit || row.majorUnit);
      if (name) sections.set(name, Math.min(page, sections.get(name) ?? page));
    }
    return { count: rows.length, pageCount: pages.at(-1) || 0, ranges, collisions,
      sections: [...sections].map(([name, page]) => ({ name, page })).sort((a,b) => a.page-b.page || a.name.localeCompare(b.name,'ko',{numeric:true})) };
  }

  function checkRanges(ranges, sources, steps) {
    const sourceOrder = new Map(sources.map((source, index) => [source.id, index]));
    const pageCounts = new Map(sources.map(source => [source.id, source.pageCount]));
    const allowed = new Set(steps.map(step => step.id));
    const sorted = ranges.map(({sourceId, start, end, stepId}) => ({sourceId, start:Number(start), end:Number(end), stepId}));
    for (const range of sorted) {
      if (!sourceOrder.has(range.sourceId) || !Number.isInteger(range.start) || !Number.isInteger(range.end) ||
          range.start < 1 || range.end < range.start || range.end > (pageCounts.get(range.sourceId) || 10000) ||
          (range.stepId && !allowed.has(range.stepId))) throw Error('문제 PDF, 쪽 범위, STEP을 확인해 주세요.');
    }
    sorted.sort((a,b)=>sourceOrder.get(a.sourceId)-sourceOrder.get(b.sourceId)||a.start-b.start);
    if (sorted.some((range,index)=>index && range.sourceId===sorted[index-1].sourceId && range.start<=sorted[index-1].end)) {
      throw Error('같은 PDF의 학습 범위가 겹칩니다.');
    }
    return sorted;
  }

  function bookProgress(ranges, records) {
    const pages = new Map(records.map(row => [pageKey(row.sourceId,row.pdfPage), row]));
    const steps = new Map();
    let total = 0, complete = 0, partial = 0, review = 0, attempted = 0, firstCorrect = 0, wrong = 0, next;
    for (const {sourceId,start,end,stepId} of ranges) {
      for (let pdfPage=start; pdfPage<=end; pdfPage++) {
        total++;
        const row = pages.get(pageKey(sourceId,pdfPage));
        const stats = pageSummary(row?.identity || [], row?.marks || {}, row?.reviewed);
        attempted += stats.attempted;
        for (const item of row?.identity || []) {
          const mark = row.marks?.[item.id];
          if (mark?.firstMark === 'O') firstCorrect++;
          if (mark?.mark === 'X') wrong++;
        }
        if (stats.complete) complete++;
        else {
          if (stats.attempted) partial++;
          if (!row?.reviewed) review++;
          next ||= {sourceId,pdfPage,printedPage:row?.printedPage || null,number:row?.reviewed ? stats.next : '',needsReview:!row?.reviewed};
        }
        if (!stepId) continue;
        const step = steps.get(stepId) || { stepId, pending: false, evidence: [] };
        step.pending ||= !stats.complete;
        if (stats.complete) {
          const dates = row.identity.map(item => row.marks[item.id]?.firstDate || '');
          if (dates.some(date => !date)) step.pending = true;
          else {
            const date = [...dates,row.reviewedDate || ''].sort().at(-1);
            const classIds = [...new Set(row.identity.map(item => row.marks[item.id]).filter(mark => mark.firstDate===date).map(mark => mark.firstClassId).filter(Boolean))];
            step.evidence.push({date, classIds});
          }
        }
        steps.set(stepId,step);
      }
    }
    return {total,complete,partial,review,attempted,firstCorrect,wrong,next,steps:[...steps.values()].filter(step=>!step.pending && step.evidence.length).map(step=>{
      const date = step.evidence.map(record=>record.date).sort().at(-1);
      return {stepId:step.stepId,date,classIds:[...new Set(step.evidence.filter(record=>record.date===date).flatMap(record=>record.classIds))]};
    })};
  }

  function appendHomeworkLine(previous,line) {
    const old=String(previous||'');
    if(old.split(/\r?\n/).some(row=>row.trim()===line))return old;
    return old.trim()?old+'\n'+line:line;
  }
  function pageHomeworkLine(book,source,pdfPage,printedPage) {
    const title=[book.title,book.grade,book.semester,book.edition].filter(Boolean).join(' · ');
    return [title,source.fileName||source.title||source.id,printedPage?printedPage+'쪽 (PDF '+pdfPage+'쪽)':'PDF '+pdfPage+'쪽'].filter(Boolean).join(' / ');
  }
  function dailyLines(records) {
    return Object.values(records || {}).filter(row => Object.hasOwn(rounds,row?.round) && typeof row.book==='string' && (row.firstCount || row.retryCount || row.correctedCount)).sort((a,b) =>
      a.round.localeCompare(b.round)||a.book.localeCompare(b.book,'ko')||a.pdfPage-b.pdfPage).map(row => {
      const right = (count) => Number.isInteger(count) ? ` (정답 ${count})` : '';
      const counts = [row.firstCount && `새 풀이 ${row.firstCount}문항${right(row.firstCorrect)}`,row.retryCount && `다시 풀이 ${row.retryCount}문항${right(row.retryCorrect)}`,
        // 입력 실수 고침은 학부모 보고 대상이 아니다. firstCorrect가 없는 예전 기록의 정정만 그대로 보여준다.
        !Number.isInteger(row.firstCorrect) && row.correctedCount && `정정 ${row.correctedCount}문항`].filter(Boolean).join(' · ');
      return counts && `· ${rounds[row.round]}: ${row.book} · ${row.unit || '단원 미확인'} · ${row.printedPage ? row.printedPage+'쪽' : 'PDF '+row.pdfPage+'쪽'} · ${counts}`;
    }).filter(Boolean);
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { reviewedQuestions, pageSummary, applyPageMarks, dayCounts, bankQuestion, bankLayout, checkRanges, bookProgress, dailyLines, appendHomeworkLine, pageHomeworkLine };
    return;
  }

  let active;
  let rangeEditor;
  const h = value => escapeHtml(String(value ?? ''));
  const say = (dialog, message) => { dialog.querySelector('[role=status]').textContent = message; };
  const options = rows => rows.map(([id, name]) => `<option value="${h(id)}">${h(name)}</option>`).join('');
  const bookName = book => [book.title, book.grade, book.semester, book.publisher, book.edition].filter(Boolean).join(' · ');
  const editionName = book => [book.title, book.grade, book.semester, book.edition].filter(Boolean).join(' · ');

  function close() {
    const dialog = active?.dialog;
    active = undefined;
    dialog?.remove();
    rangeEditor?.remove();
    rangeEditor = undefined;
  }

  function recordsQuery(studentId, trackId) {
    return fsdb.collection('textbookPageResults').where('studentId','==',studentId).where('trackId','==',trackId);
  }

  function watchBinding(studentId, binding, receive) {
    const {trackId,textbookId,round} = binding;
    let book, rows;
    const refresh = () => {
      if (book !== undefined && rows) receive({courseId:book?.courseId, progress:bookProgress(book?.progressPlans?.[round]?.ranges || [],rows)});
    };
    const fail = () => receive({error:'교재 진도를 불러오지 못했습니다.'});
    const stopBook = fsdb.collection('textbooks').doc(textbookId).onSnapshot({includeMetadataChanges:true}, snapshot => {
      if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) return;
      book = snapshot.data() || null;
      refresh();
    }, fail);
    const stopRows = recordsQuery(studentId,trackId).onSnapshot({includeMetadataChanges:true}, snapshot => {
      if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) return;
      rows = snapshot.docs.map(doc=>doc.data()).filter(row=>row.textbookId===textbookId && row.round===round);
      refresh();
    }, fail);
    return () => {stopBook();stopRows();};
  }

  function openRanges(ctx, bookId, book, round, sources, afterSave) {
    const steps = courseById(ctx.track.courseId)?.steps || [];
    let remaining = (book.progressPlans?.[round]?.ranges || []).map(row=>({...row}));
    const dialog = rangeEditor = document.createElement('dialog');
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(660px,calc(100% - 24px));max-height:85vh;overflow:auto;';
    dialog.setAttribute('aria-labelledby','textbookRangesTitle');
    dialog.innerHTML = `<div class="row between"><h3 id="textbookRangesTitle">${h(editionName(book))} · ${rounds[round]} 학습 범위</h3><button type="button" class="btn sm outline" data-close>닫기</button></div>
      <p>문제가 있는 PDF 쪽 범위를 지정하세요. 연결한 STEP은 해당 범위의 문항 검수와 풀이가 모두 끝나면 완료로 계산됩니다.</p><p role="status"></p>
      <form><fieldset><div data-ranges></div><button type="button" class="btn sm outline" data-add>범위 추가</button> <button class="btn gold">범위 저장</button></fieldset></form>`;
    const dismiss=()=>{ if (rangeEditor===dialog) rangeEditor=undefined; dialog.remove(); };
    dialog.querySelector('[data-close]').onclick=dismiss;
    dialog.addEventListener('close',dismiss);
    document.body.append(dialog);
    dialog.showModal();
    const host=dialog.querySelector('[data-ranges]');
    const form=dialog.querySelector('form');
    const fields=form.querySelector('fieldset');
    const read=()=>[...host.querySelectorAll('[data-range]')].map(row=>Object.fromEntries([...row.querySelectorAll('[name]')].map(el=>[el.name,el.value])));
    const draw=()=>{
      host.innerHTML=remaining.map((range,index)=>`<div class="row" data-range style="flex-wrap:wrap;margin-bottom:8px;gap:6px;">
        <label>문제 PDF <select name="sourceId" required>${options(sources.map(source=>[source.id,source.fileName||source.title||source.id]))}</select></label>
        <label>시작 PDF 쪽 <input type="number" name="start" min="1" max="10000" required style="width:68px;"></label>
        <label>끝 PDF 쪽 <input type="number" name="end" min="1" max="10000" required style="width:68px;"></label>
        <label>기존 STEP <select name="stepId" style="max-width:200px;">${options([['','선택 안 함'],...steps.map(step=>[step.id,step.name])])}</select></label>
        <button type="button" class="btn sm outline" data-remove="${index}">제거</button></div>`).join('');
      [...host.querySelectorAll('[data-range]')].forEach((row,index)=>{
        for(const [key,value] of Object.entries(remaining[index])){
          const element=row.querySelector(`[name=${key}]`);
          if(element) element.value=value;
        }
      });
    };
    host.onclick=event=>{
      const remove=event.target.closest('[data-remove]');
      if(!remove)return;
      remaining=read().filter((_,index)=>index!==Number(remove.dataset.remove));
      draw();
    };
    dialog.querySelector('[data-add]').onclick=()=>{remaining=[...read(),{sourceId:sources[0].id,start:'',end:'',stepId:''}];draw();};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(rangeEditor!==dialog || session?.mode!=='director' || fields.disabled)return;
      fields.disabled=true;
      try {
        const inputs=read();
        const bookRef=fsdb.collection('textbooks').doc(bookId);
        const next=await fsdb.runTransaction(async tx=>{
          const fresh=(await tx.get(bookRef)).data();
          if(fresh?.courseId!==ctx.track.courseId || (fresh.progressPlans?.[round]?.revision||0)!==(book.progressPlans?.[round]?.revision||0)) {
            throw Error('교재 범위가 바뀌었습니다. 다시 열어 확인해 주세요.');
          }
          const originals=await Promise.all([...new Set(inputs.map(range=>range.sourceId))].map(id=>tx.get(fsdb.collection('problemSources').doc(id))));
          const valid=originals.map(doc=>({...doc.data(),id:doc.id})).filter(source=>source.textbookId===bookId&&source.assetKind==='problems');
          const ranges=checkRanges(inputs,valid,steps);
          const plan={ranges,revision:(fresh.progressPlans?.[round]?.revision||0)+1};
          tx.set(bookRef,{progressPlans:{[round]:plan}},{merge:true});
          return {...fresh,progressPlans:{...fresh.progressPlans,[round]:plan}};
        });
        if(rangeEditor===dialog){dismiss();afterSave(next);}
      } catch(error){if(rangeEditor===dialog)say(dialog,problemErrorText(error));}
      finally{fields.disabled=false;}
    };
    // 문제은행 교재는 문항이 있는 쪽을 이미 알고 있으므로 채워 둔다. 저장은 원장이 확인하고 누를 때만 된다.
    if(!remaining.length) remaining=sources.flatMap(source=>(source.bankRanges||[]).map(({start,end})=>({sourceId:source.id,start,end,stepId:''})));
    if(!remaining.length) remaining=[{sourceId:sources[0].id,start:'',end:'',stepId:''}];
    draw();
  }

  // 문제은행에 이미 등록된 교재 목록(AI 사무실이 남긴 등록 장부)
  async function bankBooks() {
    const list = await fsdb.collection('officeBooks').get({ source: 'server' });
    return list.docs.map(doc => ({ id: doc.id.replace(/^bundle_/, ''), title: normalize(doc.data().title), count: Number(doc.data().count) || 0 }))
      .filter(row => row.id && row.title).sort((a,b) => a.title.localeCompare(b.title,'ko'));
  }

  // 등록 문항은 그대로 두고, 교재 서재에 '이 교재의 문항은 문제은행에 있다'는 연결 문서 하나만 추가한다.
  async function linkBank(bank, bookId, courseId) {
    const snap = await fsdb.collection('problems').where('sourceId','==',bank.id).get({ source: 'server' });
    const problems = snap.docs.map(doc => doc.data());
    const layout = bankLayout(problems);
    if (!layout.count) throw Error('이 교재로 등록된 문항이 없습니다. AI 사무실에서 등록이 끝났는지 확인해 주세요.');
    if (layout.collisions) throw Error('한 쪽에 같은 번호가 여러 개인 시험지 묶음이라 회독 교재로 연결할 수 없습니다.');
    const target = bookId || (await registerTextbook({ title: bank.title, grade: problems[0].grade || '', semester: problems[0].semester || '', publisher: '', series: '', curriculum: '', edition: '', courseId, dailyPages: 5, stages: [] })).id;
    const sourceRef = fsdb.collection('problemSources').doc('bank_' + bank.id);
    await fsdb.runTransaction(async tx => {
      const [current, book] = await Promise.all([tx.get(sourceRef), tx.get(fsdb.collection('textbooks').doc(target))]);
      if (book.data()?.courseId !== courseId) throw Error('교재의 과정을 확인해 주세요.');
      if (current.exists && current.data().textbookId !== target) throw Error('이 문항들은 이미 다른 교재 판본에 연결되어 있습니다.');
      tx.set(sourceRef, { textbookId: target, assetKind: 'problems', bankSourceId: bank.id, title: bank.title, fileName: '문제은행', pageCount: layout.pageCount,
        problemCount: layout.count, bankRanges: layout.ranges, bankSections: layout.sections, backgroundImportState: 'complete', linkedAt: new Date().toISOString() }, { merge: true });
    });
    return { bookId: target, count: layout.count };
  }

  async function progressId(scope) {
    const key = new TextEncoder().encode(JSON.stringify(scope));
    const bytes = await crypto.subtle.digest('SHA-256', key);
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function open(studentId, trackId, date, classId='') {
    const track = db.practiceProgress[studentId]?.tracks?.find(row => row.id === trackId);
    if (session?.mode !== 'director' || !track || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    close();
    const dialog = document.createElement('dialog');
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(660px,calc(100% - 24px));max-height:85vh;overflow:auto;';
    dialog.setAttribute('aria-labelledby', 'textbookPageTitle');
    dialog.innerHTML = `<div class="row between"><h3 id="textbookPageTitle">${h(track.book)} 문항 O/X</h3><button type="button" class="btn sm outline" data-close>닫기</button></div>
      <p role="status">교재 판본을 불러오는 중…</p><div data-picker></div><div data-record></div>`;
    const ctx = active = { dialog, studentId, track, date, classId, sourceRequest: 0, records:new Map(), sources:[] };
    dialog.querySelector('[data-close]').onclick = close;
    dialog.addEventListener('close', () => { if (active === ctx) close(); });
    document.body.append(dialog);
    dialog.showModal();
    try {
      const [shelf,records] = await Promise.all([
        fsdb.collection('textbooks').where('courseId', '==', track.courseId).get({ source: 'server' }),
        recordsQuery(studentId,trackId).get({ source:'server' }),
      ]);
      if (active !== ctx || session?.mode !== 'director') return;
      const books = new Map(shelf.docs.filter(doc => !track.textbookId || track.textbookId === doc.id)
        .map(doc => [doc.id, doc.data()]));
      ctx.records = new Map(records.docs.map(doc=>[doc.id,doc.data()]));
      const picker = dialog.querySelector('[data-picker]');
      picker.innerHTML = `<form><div class="row" style="gap:8px;flex-wrap:wrap;">
        <label style="max-width:100%;">교재 판본 <select name="book" style="max-width:100%;" required>${options([['', '선택'], ...[...books].map(([id, book]) => [id, bookName(book)])])}</select></label>
        <label>회독 <select name="round" aria-label="회독">${options(Object.entries(rounds))}</select></label>
        <label style="max-width:100%;">문제 PDF <select name="source" style="max-width:100%;" required></select></label>
        <label data-sections hidden style="max-width:100%;">단원 찾기 <select name="section" style="max-width:100%;"></select></label>
        <label>PDF 쪽 <input type="number" name="page" inputmode="numeric" min="1" max="10000" required></label></div>
        <button class="btn sm outline">문항 불러오기</button></form><div data-book-progress></div>
        <details data-bank><summary>문제은행에 등록된 교재 연결</summary><div data-bank-body>펼치면 목록을 불러옵니다.</div></details>`;
      const bankBox = picker.querySelector('[data-bank]');
      bankBox.ontoggle = async () => {
        if (!bankBox.open || ctx.banks) return;
        const body = bankBox.querySelector('[data-bank-body]');
        try {
          ctx.banks = await bankBooks();
          if (active !== ctx) return;
          body.innerHTML = ctx.banks.length ? `<label>등록 교재 <select data-bank-select style="max-width:100%;">${options(ctx.banks.map((row, index) => [index, row.title + ' · ' + row.count + '문항']))}</select></label>
            <button type="button" class="btn sm outline" data-bank-link>연결</button><p><small>위에서 교재 판본을 골랐으면 그 판본에, 고르지 않았으면 새 교재로 등록해 연결합니다. 문항과 정답은 바뀌지 않습니다.</small></p>` : '문제은행에 등록된 교재가 없습니다.';
          const link = body.querySelector('[data-bank-link]');
          if (link) link.onclick = async () => {
            const bank = ctx.banks[Number(body.querySelector('[data-bank-select]').value)];
            const chosen = select.book.value;
            if (!confirm(`‘${bank.title}’ 문항을 ${chosen ? '‘' + bookName(books.get(chosen)) + '’ 교재' : `[${courseById(track.courseId)?.name || '이 과정'}] 새 교재`}로 연결할까요?`)) return;
            link.disabled = true;
            say(dialog, '문제은행 문항을 확인하는 중…');
            try {
              const linked = await linkBank(bank, chosen, track.courseId);
              if (active !== ctx) return;
              if (!books.has(linked.bookId)) {
                books.set(linked.bookId, (await fsdb.collection('textbooks').doc(linked.bookId).get({ source: 'server' })).data());
                select.book.add(new Option(bookName(books.get(linked.bookId)), linked.bookId));
              }
              select.book.value = linked.bookId;
              await select.book.onchange();
              say(dialog, `연결 완료 · ${linked.count}문항. 쪽을 입력하거나 단원을 골라 채점하세요.`);
            } catch (error) { if (active === ctx) say(dialog, problemErrorText(error)); }
            finally { link.disabled = false; }
          };
        } catch (error) { ctx.banks = undefined; if (active === ctx) body.textContent = problemErrorText(error); }
      };
      const form = picker.querySelector('form');
      const select = form.elements;
      const content = dialog.querySelector('[data-record]');
      form.oninput = () => { ctx.pageRequest = undefined; content.replaceChildren(); };
      const refreshSections = () => {
        const sections = ctx.sources.find(source => source.id === select.source.value)?.bankSections || [];
        picker.querySelector('[data-sections]').hidden = !sections.length;
        select.section.innerHTML = options([['', '선택'], ...sections.map(row => [row.page, row.name + ' · ' + row.page + '쪽'])]);
      };
      select.section.onchange = () => { if (select.section.value) select.page.value = select.section.value; };
      select.source.onchange = refreshSections;
      ctx.refreshBook = () => {
        const host = picker.querySelector('[data-book-progress]');
        const textbookId=select.book.value, book=books.get(textbookId), round=select.round.value;
        if(!book || !ctx.sources.length) {host.replaceChildren();return;}
        const ranges=book.progressPlans?.[round]?.ranges || [];
        const rows=[...ctx.records.values()].filter(row=>row.textbookId===textbookId && row.round===round);
        const progress=bookProgress(ranges,rows);
        const next=progress.next;
        const nextSource=ctx.sources.find(source=>source.id===next?.sourceId);
        const candidates=window.lessonPlanner?.textbookPlans(ctx.classId,studentId,track.courseId,round) || [];
        host.innerHTML=`<div class="card" style="margin-top:8px;"><b>${rounds[round]} 교재 전체 진도</b>
          <p>${progress.total ? `완료 ${progress.complete}/${progress.total}쪽 · 부분 풀이 ${progress.partial}쪽 · ${ctx.sources.some(source=>source.bankSourceId)?'시작 전·확인 필요':'쪽 검수 필요'} ${progress.review}쪽 · 풀이 ${progress.attempted}문항 (최초 정답 ${progress.firstCorrect} · 남은 오답 ${progress.wrong})` : '교재 학습 범위를 지정해 주세요.'}</p>
          ${next?`<p>다음 · ${h(nextSource?.fileName || nextSource?.title || '')} ${next.printedPage ? h(next.printedPage)+'쪽 (PDF '+next.pdfPage+'쪽)' : 'PDF '+next.pdfPage+'쪽'} · ${next.needsReview?(nextSource?.bankSourceId?'시작 전':'문항표 확인 필요'):h(next.number)+'번'}</p>`:''}
          ${nextSource?'<button type="button" class="btn sm outline" data-next>다음 쪽 열기</button> ':''}<button type="button" class="btn sm outline" data-ranges>범위·STEP 설정</button>
          ${candidates.length?`<form data-link><label>예정 진도 <select name="plan">${options(candidates.map(plan=>[plan.id,plan.label+(plan.binding?.trackId===trackId&&plan.binding?.textbookId===textbookId?' (연결됨)':plan.binding?' (다른 교재 연결됨)':'')]))}</select></label> <button class="btn sm outline">이 교재 연결</button></form>`:''}</div>`;
        host.querySelector('[data-ranges]').onclick=()=>openRanges(ctx,textbookId,book,round,ctx.sources,nextBook=>{books.set(textbookId,nextBook);ctx.refreshBook();});
        const button=host.querySelector('[data-next]');
        if(button)button.onclick=()=>{select.source.value=next.sourceId;refreshSections();select.page.value=next.pdfPage;form.requestSubmit();};
        const link=host.querySelector('[data-link]');
        if(link)link.onsubmit=async event=>{
          event.preventDefault();
          const submit=link.querySelector('button');
          submit.disabled=true;
          try {
            await window.lessonPlanner.bindTextbook(ctx.classId,studentId,link.elements.plan.value,track.courseId,{trackId,textbookId,round});
            if(active===ctx){say(dialog,'예정 진도에 교재를 연결했습니다.');ctx.refreshBook();}
          } catch(error){if(active===ctx)say(dialog,problemErrorText(error));}
          finally{submit.disabled=false;}
        };
      };
      select.round.onchange=ctx.refreshBook;
      select.book.onchange = async () => {
        const bookId = select.book.value;
        const request = ++ctx.sourceRequest;
        select.source.replaceChildren();
        ctx.sources=[];
        refreshSections();
        ctx.refreshBook();
        if (!books.has(bookId)) return;
        say(dialog, '해당 판본의 문제 PDF를 찾는 중…');
        try {
          const list = await fsdb.collection('problemSources').where('textbookId', '==', bookId).get({ source: 'server' });
          if (active !== ctx || request !== ctx.sourceRequest) return;
          ctx.sources = list.docs.map(doc => ({...doc.data(),id:doc.id})).filter(source=>source.assetKind==='problems');
          select.source.innerHTML = options(ctx.sources.map(source => [source.id, source.fileName || source.title || source.id]));
          say(dialog, ctx.sources.length ? '' : '이 판본에 학생용 문제 PDF가 연결되어 있지 않습니다.');
          refreshSections();
          ctx.refreshBook();
        } catch (error) { if (active === ctx && request === ctx.sourceRequest) say(dialog, problemErrorText(error)); }
      };
      form.onsubmit = async event => {
        event.preventDefault();
        const textbookId = select.book.value;
        const book = books.get(textbookId);
        const pdfPage = Number(select.page.value);
        if (!book || !select.source.value || !Object.hasOwn(rounds, select.round.value) || !Number.isInteger(pdfPage) || pdfPage < 1 || pdfPage > 10000) return;
        const scope = { studentId, trackId, textbookId, sourceId: select.source.value, round: select.round.value, pdfPage };
        const bankId = ctx.sources.find(source => source.id === scope.sourceId)?.bankSourceId || '';
        const request = ctx.pageRequest = {};
        content.replaceChildren();
        say(dialog, '검수된 문항을 찾는 중…');
        try {
          const ref = fsdb.collection('textbookPageResults').doc(await progressId(scope));
          const [drafts, saved] = await Promise.all([
            bankId ? fsdb.collection('problems').where('sourceId', '==', bankId).where('sourcePage', '==', scope.pdfPage).get({ source: 'server' })
              : fsdb.collection('problemDrafts').where('sourceId', '==', scope.sourceId)
                .where('page', 'in', [scope.pdfPage, String(scope.pdfPage)]).get({ source: 'server' }),
            ref.get({ source: 'server' }),
          ]);
          if (active !== ctx || request !== ctx.pageRequest || session?.mode !== 'director') return;
          const page = reviewedQuestions(drafts.docs.map(doc => bankId ? bankQuestion(doc.id, doc.data()) : ({ ...doc.data(), id: doc.id })));
          if (!page.items.length) { say(dialog, '이 PDF 쪽에서 번호가 확인된 검수 문항을 찾지 못했습니다.'); return; }
          showRecord(ctx, content, { scope, ref, book, page, bankId, saved: saved.data() });
        } catch (error) { if (active === ctx && request === ctx.pageRequest) say(dialog, problemErrorText(error)); }
      };
      say(dialog, books.size ? '배정 교재와 같은 판본을 선택해 주세요.' : '이 학년·학기의 등록 교재가 없습니다. 아래에서 문제은행 교재를 연결하거나 교재 서재에서 판본을 등록해 주세요.');
      // Only select a verified assignment or a unique exact title. Never guess between editions.
      const exact=[...books].filter(([id,book])=>track.textbookId?id===track.textbookId:normalize(book.title)===normalize(track.book));
      if(exact.length===1){select.book.value=exact[0][0];await select.book.onchange();}
    } catch (error) { if (active === ctx) say(dialog, problemErrorText(error)); }
  }

  function showRecord(ctx, content, { scope, ref, book, page, bankId, saved }) {
    const { items } = page;
    const { dialog } = ctx;
    const identity = items.map(({ id, problemId, number }) => ({ id, problemId, number }));
    const sameLayout = JSON.stringify(saved?.identity) === JSON.stringify(identity);
    const previous = saved?.marks || {};
    if (items.some(item => previous[item.id] && saved.identity?.find(row => row.id === item.id)?.problemId !== item.problemId)) {
      say(dialog, '이미 채점한 문항의 원본 연결이 바뀌었습니다. 저장된 기록과 교재 서재를 대조해 주세요.');
      return;
    }
    const header = editionName(book) + ' · ' + rounds[scope.round];
    const units = [...new Set(items.map(item => item.unit).filter(Boolean))].join(', ');
    // 문제은행 문항은 등록할 때 원본 대조가 끝났으므로 처음 여는 쪽은 확인된 것으로 표시해 둔다.
    const confirmed = !page.ambiguous && (saved ? sameLayout && saved.reviewed : Boolean(bankId));
    const stats = pageSummary(items, previous, sameLayout && saved?.reviewed && !page.ambiguous);
    const warning = page.ambiguous ? ` · 문항 번호 확인 필요 ${page.ambiguous}건` : '';
    say(dialog, `${stats.attempted}/${stats.count}문항 풀이 · ${stats.complete ? '쪽 완료' : stats.next ? '다음 미풀이 ' + stats.next + '번' : '쪽 검수 필요'}${warning}`);
    content.innerHTML = `<h4>${h(header)}</h4><p>${h(units || '단원 확인 필요')} · PDF ${scope.pdfPage}쪽</p>
      <form><fieldset><label>인쇄 교재 쪽(선택) <input type="number" name="printed" min="1" max="10000" value="${h(saved?.printedPage || '')}"></label>
      <label><input type="checkbox" name="reviewed" ${confirmed ? 'checked' : ''} ${page.ambiguous ? 'disabled' : ''}> 원본에서 이 쪽의 문항 번호를 모두 확인함</label>
      <div class="row" style="gap:6px;flex-wrap:wrap;"><button type="button" class="btn sm outline" data-all="O">미풀이 전체 O</button><button type="button" class="btn sm outline" data-all="X">미풀이 전체 X</button>${items.some(item => previous[item.id]?.mark === 'X') ? '<button type="button" class="btn sm outline" data-all="retry:O">틀린 문항 모두 다시 풀어 맞음</button>' : ''}</div>
      <ul>${items.map(item => {
        const prior = previous[item.id];
        const other = prior?.mark === 'O' ? 'X' : 'O';
        const choices = prior ? [['', '그대로 · 지금 ' + prior.mark], ['retry:O', '다시 풀어 O'], ['retry:X', '다시 풀어 X'], ['fix:' + other, '입력 실수 → ' + other]] : [['', '미풀이'], ['O', 'O'], ['X', 'X']];
        const tries = prior?.retries?.length ? ` · 다시 풀이 ${prior.retries.map(row => row.mark).join('→')} (${prior.retries.at(-1).date})` : '';
        return `<li><label>${h(item.number)}번 <select data-mark="${h(prior?.mark || '')}" aria-label="${h(item.number)}번 O/X">${options(choices)}</select></label>${prior ? ` <small>최초 ${h(prior.firstMark)} · ${h(prior.firstDate)}${h(tries)}</small>` : ''}</li>`;
      }).join('')}</ul>
      <button class="btn gold">O/X 저장</button></fieldset></form>
      ${ctx.classId?`<div class="card" style="margin-top:8px;"><b>이 쪽을 숙제로 지정</b><div class="row"><input type="date" data-homework-date value="${h(ctx.date)}"><button type="button" class="btn sm outline" data-assign-homework>숙제표에 추가</button></div><p data-homework-status role="status"></p><small>기존 숙제를 보존하며 해당 날짜에 추가합니다. 학생의 숙제 인증은 별도로 진행합니다.</small></div>`:""}`;
    const form = content.querySelector('form');
    const fields = form.querySelector('fieldset');
    form.querySelectorAll('[data-all]').forEach(button=>button.onclick=()=>{
      if(fields.disabled)return;
      // 이미 채점한 문항은 전체 버튼으로 바뀌지 않는다.
      const target=button.dataset.all==='retry:O'?'X':'';
      form.querySelectorAll('select[data-mark]').forEach(select=>{if(select.dataset.mark===target)select.value=button.dataset.all;});
    });
    const assign=content.querySelector('[data-assign-homework]');
    if(assign)assign.onclick=async()=>{
      if(active!==ctx||session?.mode!=='director'||assign.disabled)return;
      const date=content.querySelector('[data-homework-date]').value;
      const status=content.querySelector('[data-homework-status]');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<ctx.date){status.textContent='수업일 이후의 숙제 날짜를 선택해 주세요.';return;}
      const wk=weekStartISO(date),day=DAY_KEYS[new Date(date+'T00:00:00').getDay()],key=ctx.classId+'_'+wk;
      const printed=Number(form.elements.printed.value)||null;
      if(printed!==null&&(!Number.isInteger(printed)||printed<1||printed>10000)){status.textContent='인쇄 쪽 번호를 확인해 주세요.';return;}
      assign.disabled=true;
      try{
        const planRef=fsdb.collection('weeklyPlans').doc(key);
        const result=await fsdb.runTransaction(async tx=>{
          const [plan,cls,assigned,source,freshBook]=await Promise.all([tx.get(planRef),tx.get(fsdb.collection('classes').doc(ctx.classId)),tx.get(fsdb.collection('practiceProgress').doc(scope.studentId)),tx.get(fsdb.collection('problemSources').doc(scope.sourceId)),tx.get(fsdb.collection('textbooks').doc(scope.textbookId))]);
          if(!cls.data()?.studentIds?.includes(scope.studentId)||!assigned.data()?.tracks?.some(track=>track.id===scope.trackId&&track.courseId===ctx.track.courseId&&(!track.textbookId||track.textbookId===scope.textbookId))||source.data()?.textbookId!==scope.textbookId||source.data()?.assetKind!=='problems'||freshBook.data()?.courseId!==ctx.track.courseId)throw Error('학생·교재 배정 또는 원본 연결을 확인해 주세요.');
          if(source.data()?.pageCount&&scope.pdfPage>source.data().pageCount)throw Error('PDF 쪽 범위를 확인해 주세요.');
          const prior=plan.data()||{},per=prior[scope.studentId]||{};
          const line=pageHomeworkLine(freshBook.data(),{...source.data(),id:scope.sourceId},scope.pdfPage,printed);
          const value=appendHomeworkLine(per[day],line);
          if(value!==per[day])tx.set(planRef,{[scope.studentId]:{[day]:value}},{merge:true});
          return {...prior,[scope.studentId]:{...per,[day]:value}};
        });
        if(session?.mode==='director'){db.weeklyPlans[key]=result;scheduleRender();}
        status.textContent='숙제표 저장 완료 · '+date;
      }catch(error){status.textContent=problemErrorText(error);}
      finally{assign.disabled=false;}
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (fields.disabled || active !== ctx || session?.mode !== 'director') return;
      const values = Object.fromEntries([...form.querySelectorAll('select[data-mark]')].map((select, index) => [items[index].id, select.value]));
      const updated = applyPageMarks(previous, items, values, ctx.date, new Date().toISOString(),ctx.classId);
      const reviewed = Boolean(!page.ambiguous && form.elements.reviewed.checked);
      const printedPage = Number(form.elements.printed.value) || null;
      if (!updated.firstCount && !updated.retryCount && !updated.correctedCount && reviewed === Boolean(sameLayout && saved?.reviewed) && printedPage === (saved?.printedPage || null)) {
        say(dialog, '저장할 변경이 없습니다.'); return;
      }
      fields.disabled = true;
      try {
        const activity = Boolean(ctx.classId && (updated.firstCount || updated.retryCount || updated.correctedCount));
        const recordKey = ctx.classId+'_'+ctx.date;
        const recordRef = activity ? fsdb.collection('classRecords').doc(recordKey) : null;
        const savedResult = await fsdb.runTransaction(async tx => {
          const progressRef = fsdb.collection('practiceProgress').doc(scope.studentId);
          const sourceRef = fsdb.collection('problemSources').doc(scope.sourceId);
          const [current, assigned, original, ...snapshots] = await Promise.all([tx.get(ref), tx.get(progressRef), tx.get(sourceRef),
            ...items.map(item => tx.get(fsdb.collection(bankId ? 'problems' : 'problemDrafts').doc(item.id)))]);
          if (!assigned.data()?.tracks?.some(track => track.id === scope.trackId && track.courseId === ctx.track.courseId &&
                (!track.textbookId || track.textbookId === scope.textbookId)) ||
              original.data()?.textbookId !== scope.textbookId || original.data()?.assetKind !== 'problems' || (original.data().bankSourceId || '') !== bankId) throw Error('교재 배정 또는 문제 PDF 연결을 확인해 주세요.');
          if ((current.data()?.revision || 0) !== (saved?.revision || 0)) throw Error('다른 화면에서 변경했습니다. 문항을 다시 불러와 주세요.');
          if (snapshots.some((doc, index) => {
            const latest = doc.data();
            if (bankId) return latest?.status !== 'active' || latest.sourceId !== bankId || Number(latest.sourcePage) !== scope.pdfPage || normalize(latest.sourceProblemNo) !== items[index].number;
            return latest?.status !== 'saved' || latest.sourceId !== scope.sourceId || Number(latest.page) !== scope.pdfPage ||
              latest.canonicalProblemId !== items[index].problemId || normalize(latest.problemNo || latest.no) !== items[index].number;
          })) throw Error('검수 문항이 변경되었습니다. 문항을 다시 불러와 주세요.');
          let daily;
          if(recordRef){
            const [classDoc, record] = await Promise.all([tx.get(fsdb.collection('classes').doc(ctx.classId)),tx.get(recordRef)]);
            if(!classDoc.data()?.studentIds?.includes(scope.studentId)) throw Error('해당 반의 학생 배정을 확인해 주세요.');
            const prior=record.data()?.[scope.studentId]?.textbookProgress?.[ref.id];
            daily={round:scope.round,book:editionName(book),unit:units,pdfPage:scope.pdfPage,printedPage,
              ...dayCounts(updated.marks,ctx.date,ctx.classId),correctedCount:(prior?.correctedCount||0)+updated.correctedCount};
            tx.set(recordRef,{[scope.studentId]:{textbookProgress:{[ref.id]:daily}}},{merge:true});
          }
          const data = { ...scope, identity, units, printedPage, reviewed, marks: updated.marks,
            reviewedDate:reviewed ? (sameLayout && saved?.reviewed ? saved.reviewedDate||'' : ctx.date) : '',
            revision: (saved?.revision || 0) + 1, updatedAt: new Date().toISOString() };
          tx.set(ref, data);
          return {data,daily};
        });
        if (savedResult.daily && session?.mode==='director') {
          const rows=db.classRecords[recordKey] || (db.classRecords[recordKey]={});
          const row=rows[scope.studentId] || (rows[scope.studentId]={});
          row.textbookProgress={...row.textbookProgress,[ref.id]:savedResult.daily};
          queueStudentRecordSync(recordKey);
          scheduleRender();
        }
        if (active === ctx && form.isConnected) {
          ctx.records.set(ref.id,savedResult.data);
          ctx.refreshBook();
          showRecord(ctx, content, { scope, ref, book, page, bankId, saved: savedResult.data });
          const status = dialog.querySelector('[role=status]');
          status.textContent = `저장 · 새 풀이 ${updated.firstCount}문항 · 다시 풀이 ${updated.retryCount}문항 · 실수 고침 ${updated.correctedCount}문항 · ${status.textContent}`;
        }
      } catch (error) { if (active === ctx && form.isConnected) say(dialog, problemErrorText(error)); }
      finally { fields.disabled = false; }
    };
  }

  window.textbookPageProgress = { open, close, dailyLines, watchBinding };
})();
