(function () {
  'use strict';

  const rounds = { concept: '개념회독', practice: '유형회독' };
  const validMark = value => value === 'O' || value === 'X';
  const normalize = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');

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

  function applyPageMarks(previous, items, values, lessonDate, savedAt) {
    const marks = { ...previous };
    let firstCount = 0;
    let correctedCount = 0;
    for (const item of items) {
      const mark = values[item.id];
      const before = marks[item.id];
      if (!validMark(mark) || mark === before?.mark) continue;
      if (before) {
        marks[item.id] = { ...before, mark, changedAt: savedAt, changedDate: lessonDate };
        correctedCount++;
      } else {
        marks[item.id] = { mark, firstMark: mark, firstAt: savedAt, firstDate: lessonDate };
        firstCount++;
      }
    }
    return { marks, firstCount, correctedCount };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { reviewedQuestions, pageSummary, applyPageMarks };
    return;
  }

  let active;
  const h = value => escapeHtml(String(value ?? ''));
  const say = (dialog, message) => { dialog.querySelector('[role=status]').textContent = message; };
  const options = rows => rows.map(([id, name]) => `<option value="${h(id)}">${h(name)}</option>`).join('');
  const bookName = book => [book.title, book.grade, book.semester, book.publisher, book.edition].filter(Boolean).join(' · ');
  const editionName = book => [book.title, book.grade, book.semester, book.edition].filter(Boolean).join(' · ');

  function close() {
    const dialog = active?.dialog;
    active = undefined;
    dialog?.remove();
  }

  async function progressId(scope) {
    const key = new TextEncoder().encode(JSON.stringify(scope));
    const bytes = await crypto.subtle.digest('SHA-256', key);
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function open(studentId, trackId, date) {
    const track = db.practiceProgress[studentId]?.tracks?.find(row => row.id === trackId);
    if (session?.mode !== 'director' || !track || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    close();
    const dialog = document.createElement('dialog');
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(660px,calc(100% - 24px));max-height:85vh;overflow:auto;';
    dialog.setAttribute('aria-labelledby', 'textbookPageTitle');
    dialog.innerHTML = `<div class="row between"><h3 id="textbookPageTitle">${h(track.book)} 문항 O/X</h3><button type="button" class="btn sm outline" data-close>닫기</button></div>
      <p role="status">교재 판본을 불러오는 중…</p><div data-picker></div><div data-record></div>`;
    const ctx = active = { dialog, studentId, track, date, sourceRequest: 0 };
    dialog.querySelector('[data-close]').onclick = close;
    dialog.addEventListener('close', () => { if (active === ctx) close(); });
    document.body.append(dialog);
    dialog.showModal();
    try {
      const shelf = await fsdb.collection('textbooks').where('courseId', '==', track.courseId).get({ source: 'server' });
      if (active !== ctx || session?.mode !== 'director') return;
      const books = new Map(shelf.docs.filter(doc => !track.textbookId || track.textbookId === doc.id)
        .map(doc => [doc.id, doc.data()]));
      if (!books.size) { say(dialog, '이 학년·학기의 등록 교재가 없습니다. 교재 서재에서 판본을 등록해 주세요.'); return; }
      const picker = dialog.querySelector('[data-picker]');
      picker.innerHTML = `<form><div class="row" style="gap:8px;flex-wrap:wrap;">
        <label style="max-width:100%;">교재 판본 <select name="book" style="max-width:100%;" required>${options([['', '선택'], ...[...books].map(([id, book]) => [id, bookName(book)])])}</select></label>
        <label>회독 <select name="round" aria-label="회독">${options(Object.entries(rounds))}</select></label>
        <label style="max-width:100%;">문제 PDF <select name="source" style="max-width:100%;" required></select></label>
        <label>PDF 쪽 <input type="number" name="page" inputmode="numeric" min="1" max="10000" required></label></div>
        <button class="btn sm outline">문항 불러오기</button></form>`;
      const form = picker.querySelector('form');
      const select = form.elements;
      const content = dialog.querySelector('[data-record]');
      form.oninput = () => { ctx.pageRequest = undefined; content.replaceChildren(); };
      select.book.onchange = async () => {
        const bookId = select.book.value;
        const request = ++ctx.sourceRequest;
        select.source.replaceChildren();
        if (!books.has(bookId)) return;
        say(dialog, '해당 판본의 문제 PDF를 찾는 중…');
        try {
          const list = await fsdb.collection('problemSources').where('textbookId', '==', bookId).get({ source: 'server' });
          if (active !== ctx || request !== ctx.sourceRequest) return;
          const sources = list.docs.filter(doc => doc.data().assetKind === 'problems');
          select.source.innerHTML = options(sources.map(doc => [doc.id, doc.data().fileName || doc.data().title || doc.id]));
          say(dialog, sources.length ? '' : '이 판본에 학생용 문제 PDF가 연결되어 있지 않습니다.');
        } catch (error) { if (active === ctx && request === ctx.sourceRequest) say(dialog, problemErrorText(error)); }
      };
      form.onsubmit = async event => {
        event.preventDefault();
        const textbookId = select.book.value;
        const book = books.get(textbookId);
        const pdfPage = Number(select.page.value);
        if (!book || !select.source.value || !Object.hasOwn(rounds, select.round.value) || !Number.isInteger(pdfPage) || pdfPage < 1 || pdfPage > 10000) return;
        const scope = { studentId, trackId, textbookId, sourceId: select.source.value, round: select.round.value, pdfPage };
        const request = ctx.pageRequest = {};
        content.replaceChildren();
        say(dialog, '검수된 문항을 찾는 중…');
        try {
          const ref = fsdb.collection('textbookPageResults').doc(await progressId(scope));
          const [drafts, saved] = await Promise.all([
            fsdb.collection('problemDrafts').where('sourceId', '==', scope.sourceId)
              .where('page', 'in', [scope.pdfPage, String(scope.pdfPage)]).get({ source: 'server' }),
            ref.get({ source: 'server' }),
          ]);
          if (active !== ctx || request !== ctx.pageRequest || session?.mode !== 'director') return;
          const page = reviewedQuestions(drafts.docs.map(doc => ({ ...doc.data(), id: doc.id })));
          if (!page.items.length) { say(dialog, '이 PDF 쪽에서 번호가 확인된 검수 문항을 찾지 못했습니다.'); return; }
          showRecord(ctx, content, { scope, ref, book, page, saved: saved.data() });
        } catch (error) { if (active === ctx && request === ctx.pageRequest) say(dialog, problemErrorText(error)); }
      };
      say(dialog, '배정 교재와 같은 판본을 선택해 주세요.');
    } catch (error) { if (active === ctx) say(dialog, problemErrorText(error)); }
  }

  function showRecord(ctx, content, { scope, ref, book, page, saved }) {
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
    const stats = pageSummary(items, previous, sameLayout && saved?.reviewed);
    const warning = page.ambiguous ? ` · 문항 번호 확인 필요 ${page.ambiguous}건` : '';
    say(dialog, `${stats.attempted}/${stats.count}문항 풀이 · ${stats.complete ? '쪽 완료' : stats.next ? '다음 미풀이 ' + stats.next + '번' : '쪽 검수 필요'}${warning}`);
    content.innerHTML = `<h4>${h(header)}</h4><p>${h(units || '단원 확인 필요')} · PDF ${scope.pdfPage}쪽</p>
      <form><fieldset><label>인쇄 교재 쪽(선택) <input type="number" name="printed" min="1" max="10000" value="${h(saved?.printedPage || '')}"></label>
      <label><input type="checkbox" name="reviewed" ${sameLayout && saved?.reviewed ? 'checked' : ''} ${page.ambiguous ? 'disabled' : ''}> 원본에서 이 쪽의 문항 번호를 모두 확인함</label>
      <ul>${items.map(item => { const prior = previous[item.id]; return `<li><label>${h(item.number)}번 <select aria-label="${h(item.number)}번 O/X">${prior ? '' : options([['', '미풀이']])}${[['O','O'],['X','X']].map(([value, label]) => `<option value="${value}" ${value === prior?.mark ? 'selected' : ''}>${label}</option>`).join('')}</select></label>${prior ? ` <small>최초 ${h(prior.firstMark)} · ${h(prior.firstDate)}</small>` : ''}</li>`; }).join('')}</ul>
      <button class="btn gold">O/X 저장</button></fieldset></form>`;
    const form = content.querySelector('form');
    const fields = form.querySelector('fieldset');
    form.onsubmit = async event => {
      event.preventDefault();
      if (fields.disabled || active !== ctx || session?.mode !== 'director') return;
      const values = Object.fromEntries([...form.querySelectorAll('select')].map((select, index) => [items[index].id, select.value]));
      const updated = applyPageMarks(previous, items, values, ctx.date, new Date().toISOString());
      const reviewed = Boolean(!page.ambiguous && form.elements.reviewed.checked);
      const printedPage = Number(form.elements.printed.value) || null;
      if (!updated.firstCount && !updated.correctedCount && reviewed === Boolean(sameLayout && saved?.reviewed) && printedPage === (saved?.printedPage || null)) {
        say(dialog, '저장할 변경이 없습니다.'); return;
      }
      fields.disabled = true;
      try {
        const data = await fsdb.runTransaction(async tx => {
          const progressRef = fsdb.collection('practiceProgress').doc(scope.studentId);
          const sourceRef = fsdb.collection('problemSources').doc(scope.sourceId);
          const [current, assigned, original, ...snapshots] = await Promise.all([tx.get(ref), tx.get(progressRef), tx.get(sourceRef),
            ...items.map(item => tx.get(fsdb.collection('problemDrafts').doc(item.id)))]);
          if (!assigned.data()?.tracks?.some(track => track.id === scope.trackId && track.courseId === ctx.track.courseId &&
                (!track.textbookId || track.textbookId === scope.textbookId)) ||
              original.data()?.textbookId !== scope.textbookId || original.data()?.assetKind !== 'problems') throw Error('교재 배정 또는 문제 PDF 연결을 확인해 주세요.');
          if ((current.data()?.revision || 0) !== (saved?.revision || 0)) throw Error('다른 화면에서 변경했습니다. 문항을 다시 불러와 주세요.');
          if (snapshots.some((doc, index) => {
            const latest = doc.data();
            return latest?.status !== 'saved' || latest.sourceId !== scope.sourceId || Number(latest.page) !== scope.pdfPage ||
              latest.canonicalProblemId !== items[index].problemId || normalize(latest.problemNo || latest.no) !== items[index].number;
          })) throw Error('검수 문항이 변경되었습니다. 문항을 다시 불러와 주세요.');
          const data = { ...scope, identity, units, printedPage, reviewed, marks: updated.marks,
            revision: (saved?.revision || 0) + 1, updatedAt: new Date().toISOString() };
          tx.set(ref, data);
          return data;
        });
        if (active === ctx && form.isConnected) {
          showRecord(ctx, content, { scope, ref, book, page, saved: data });
          const status = dialog.querySelector('[role=status]');
          status.textContent = `저장 · 새 풀이 ${updated.firstCount}문항 · 정정 ${updated.correctedCount}문항 · ${status.textContent}`;
        }
      } catch (error) { if (active === ctx && form.isConnected) say(dialog, problemErrorText(error)); }
      finally { fields.disabled = false; }
    };
  }

  window.textbookPageProgress = { open, close };
})();
