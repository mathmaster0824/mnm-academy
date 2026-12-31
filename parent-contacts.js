/* 학부모 연락처(원장 전용).
 * - 저장: parentContacts/{학생ID}. 학생은 자기 students 문서를 읽을 수 있으므로 번호를 students에 넣지 않는다.
 *   보안 규칙의 '그 밖의 모든 데이터: 원장만'에 해당해 학생은 읽을 수 없다. 화면용 db 객체에도 담지 않는다.
 * - 엑셀 파일은 이 브라우저 안에서만 읽고 어디로도 보내지 않는다. 원장이 '저장'을 누르기 전에는 아무것도 저장하지 않는다.
 * - 알림톡 수신번호는 recipients()만 쓴다: 재원생 + 수신 확인된 번호. */
(function () {
  'use strict';

  const RELATIONS = ['모', '부', '보호자'];
  const clean = value => String(value ?? '').normalize('NFKC').trim();
  const nameKey = value => clean(value).replace(/\s+/g, '');

  // 한 칸에 번호가 여러 개여도 모두 찾는다. 엑셀이 앞의 0을 지운 숫자(1012345678)와 +82도 되돌린다.
  function phonesIn(value) {
    const text = clean(value);
    const found = text.match(/(?<!\d)(?:\+?82[-. ()]*)?\(?0?1[016789]\)?[-. ]*\d{3,4}[-. ]*\d{4}(?!\d)/g) || [];
    const phones = found.map(part => part.replace(/\D/g, '').replace(/^82/, '').replace(/^1/, '01'))
      .filter(phone => /^(010\d{8}|01[16789]\d{7,8})$/.test(phone));
    return { phones: [...new Set(phones)], invalid: /\d/.test(text) && (!phones.length || phones.length < found.length) };
  }
  const showPhone = phone => phone.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
  function relationOf(text) {
    const value = nameKey(text);
    return /어머니|엄마|^모|\(모\)|모친/.test(value) ? '모' : /아버지|아빠|^부(?!모)|\(부\)|부친/.test(value) ? '부' : '보호자';
  }
  function gradeOf(value) {
    const text = nameKey(value);
    return { level: /초/.test(text) ? '초' : /중/.test(text) ? '중' : /고/.test(text) ? '고' : '', number: text.match(/[1-6]/)?.[0] || '' };
  }
  function sameGrade(a, b) {
    const x = gradeOf(a), y = gradeOf(b);
    return (!x.level || !y.level || x.level === y.level) && (!x.number || !y.number || x.number === y.number);
  }
  const agreed = value => /^(o|y|yes|예|네|동의|동의함|확인|true|1|✓|✔|○)$/i.test(nameKey(value));

  // 제목 줄과 열의 뜻을 추측한다. 원장이 화면에서 바꿀 수 있다.
  function guessColumns(rows) {
    const named = text => /^(학생|원생)?(이름|성명|성함)$|^(학생|원생)(명|이름|성명)?$/.test(text);
    const phoneLike = text => /연락처|전화|휴대|핸드폰|h\.?p|번호|폰/i.test(text);
    const parent = text => /학부모|부모|보호자|어머니|아버지|엄마|아빠|모친|부친|^모|^부|\(모\)|\(부\)/.test(text);
    const own = text => /학생|원생|본인/.test(text) && !parent(text);
    let best = { header: 0, name: -1, phones: [], unsure: false, score: 0 };
    rows.slice(0, 20).forEach((row, header) => {
      const cells = row.map(nameKey);
      const name = cells.findIndex(named);
      if (name < 0) return;
      let phones = cells.map((text, i) => i).filter(i => i !== name && parent(cells[i]) && !/성함|이름|성명|관계|직업/.test(cells[i]) && (phoneLike(cells[i]) || /^(어머니|아버지|모|부|엄마|아빠|학부모|보호자)$/.test(cells[i])));
      const unsure = !phones.length;
      if (unsure) phones = cells.map((text, i) => i).filter(i => i !== name && phoneLike(cells[i]) && !own(cells[i]) && !/학번|번호표|출석|^번호$|집|자택/.test(cells[i])).slice(0, 1);
      const find = re => cells.findIndex((text, i) => i !== name && !phones.includes(i) && re.test(text));
      const found = { header, name, phones, unsure: unsure && phones.length > 0, grade: find(/^학년/), school: find(/학교/), cls: find(/^반$|반명|클래스|수강반|소속반/), code: find(/코드/), relation: find(/관계/), consent: find(/수신|동의/) };
      found.score = 1 + phones.length * 3 + ['grade', 'school', 'cls', 'code'].filter(key => found[key] >= 0).length;
      if (found.score > best.score) best = found;
    });
    return best;
  }

  function readRows(rows, map) {
    const header = rows[map.header] || [];
    const at = (row, i) => i >= 0 ? clean(row[i]) : '';
    return rows.map((row, i) => ({ row, line: i + 1 })).slice(map.header + 1).map(({ row, line }) => {
      const phones = [];
      let invalid = false;
      for (const col of map.phones) {
        const cell = phonesIn(row[col]);
        invalid ||= cell.invalid;
        const relation = relationOf(map.relation >= 0 && at(row, map.relation) ? at(row, map.relation) : header[col]);
        for (const phone of cell.phones) if (!phones.some(item => item.phone === phone)) phones.push({ phone, relation });
      }
      return { line, name: at(row, map.name), phones, invalid, grade: at(row, map.grade), school: at(row, map.school), cls: at(row, map.cls), code: at(row, map.code), consent: map.consent >= 0 && agreed(row[map.consent]) };
    }).filter(row => row.name || row.phones.length || row.invalid);
  }

  // 학생 찾기. 확실한 한 명일 때만 자동으로 정하고, 애매하면 이유를 남긴다.
  function matchStudent(row, students, classNames = () => '') {
    const active = students.filter(student => student.status !== 'withdrawn');
    const key = nameKey(row.name);
    if (row.code) {
      const byCode = active.find(student => clean(student.code) === row.code);
      if (byCode) return { studentId: byCode.id, reasons: key && nameKey(byCode.name) !== key ? ['코드와 이름이 서로 다름'] : [] };
    }
    const named = key ? active.filter(student => nameKey(student.name) === key) : [];
    if (named.length === 1) {
      const [student] = named;
      return { studentId: student.id, reasons: row.grade && !sameGrade(row.grade, student.grade) ? ['학년이 다름'] : [] };
    }
    if (named.length > 1) {
      const narrowed = named.filter(student => (!row.grade || sameGrade(row.grade, student.grade)) &&
        (!row.school || !student.school || nameKey(row.school).includes(nameKey(student.school)) || nameKey(student.school).includes(nameKey(row.school))) &&
        (!row.cls || !classNames(student.id) || nameKey(classNames(student.id)).includes(nameKey(row.cls))));
      return { studentId: narrowed.length === 1 && (row.grade || row.school || row.cls) ? narrowed[0].id : '', reasons: ['동명이인 ' + named.length + '명'] };
    }
    const left = students.some(student => student.status === 'withdrawn' && nameKey(student.name) === key && key);
    return { studentId: '', reasons: [left ? '퇴원생 명단에만 있음' : '일치하는 학생 없음'] };
  }

  // chosen[줄번호] = 원장이 고른 학생ID('' = 선택 안 함). 결과의 reasons가 비어 있지 않으면 원장 확인이 필요하다.
  function analyze(rows, students, contacts, { chosen = {}, classNames, unsure = false } = {}) {
    const items = rows.map(row => {
      const auto = matchStudent(row, students, classNames);
      const picked = Object.hasOwn(chosen, row.line);
      return { ...row, studentId: picked ? chosen[row.line] : auto.studentId, reasons: [...auto.reasons], picked };
    });
    const owners = new Map();
    const own = (phone, id) => id && owners.set(phone, (owners.get(phone) || new Set()).add(id));
    for (const [id, doc] of Object.entries(contacts)) for (const item of doc.contacts || []) own(item.phone, id);
    for (const item of items) for (const { phone } of item.phones) own(phone, item.studentId);
    for (const item of items) {
      const stored = contacts[item.studentId]?.contacts || [];
      item.stored = stored;
      item.fresh = item.phones.filter(({ phone }) => !stored.some(old => old.phone === phone));
      if (!item.phones.length) { item.status = 'invalid'; continue; }
      if (item.studentId && !item.fresh.length) { item.status = 'same'; continue; }
      if (item.invalid) item.reasons.push('일부 번호 형식 오류');
      if (unsure) item.reasons.push('학부모 번호인지 확인');
      if (item.studentId && stored.length) item.reasons.push('기존 번호와 다름');
      if (item.studentId && items.some(other => other !== item && other.studentId === item.studentId && other.phones.length)) item.reasons.push('같은 학생이 여러 줄');
      if (item.studentId && item.phones.some(({ phone }) => owners.get(phone)?.size > 1)) item.reasons.push('다른 학생과 같은 번호(형제·자매?)');
      item.status = item.reasons.length ? 'check' : 'ready';
    }
    return items;
  }

  // 저장할 내용만 학생별로 모은다. actions[줄번호] = add | replace | skip. 확인이 필요한 줄은 원장이 고르기 전에는 skip이다.
  function savePlan(items, actions = {}, consentAll = false) {
    const plan = new Map();
    for (const item of items) {
      if (!['ready', 'check'].includes(item.status) || !item.studentId) continue;
      const action = item.status === 'ready' ? actions[item.line] || 'add' : actions[item.line] || 'skip';
      if (action === 'skip') continue;
      const entry = plan.get(item.studentId) || { mode: 'add', contacts: [] };
      if (action === 'replace') entry.mode = 'replace';
      for (const contact of item.phones) if (!entry.contacts.some(old => old.phone === contact.phone)) entry.contacts.push({ ...contact, consent: consentAll || item.consent });
      plan.set(item.studentId, entry);
    }
    return plan;
  }

  // 바뀌기 전 번호는 history에 남긴다. 이미 있던 번호의 관계·수신 확인은 유지한다.
  function mergeContacts(current, incoming, mode, now, source) {
    const before = current?.contacts || [];
    const contacts = mode === 'replace' ? [] : before.map(item => ({ ...item }));
    for (const item of incoming) {
      const old = before.find(row => row.phone === item.phone);
      const existing = contacts.find(row => row.phone === item.phone);
      const next = { phone: item.phone, relation: source === 'manual' ? item.relation : old?.relation || item.relation, consent: source === 'manual' ? Boolean(item.consent) : Boolean(old?.consent || item.consent) };
      if (next.consent) next.consentAt = old?.consent && old.consentAt || now;
      if (existing) Object.keys(existing).forEach(key => delete existing[key]), Object.assign(existing, next);
      else contacts.push(next);
    }
    const same = JSON.stringify(before) === JSON.stringify(contacts);
    return same ? null : { contacts, revision: (current?.revision || 0) + 1, updatedAt: now, history: [...current?.history || [], { at: now, source, before }].slice(-20) };
  }

  function recipients(student, doc) {
    if (!student || student.status === 'withdrawn') return [];
    return (doc?.contacts || []).filter(item => item.consent === true && phonesIn(item.phone).phones[0] === item.phone).map(item => item.phone);
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { phonesIn, relationOf, guessColumns, readRows, matchStudent, analyze, savePlan, mergeContacts, recipients };
    return;
  }

  // ---------- 엑셀 읽기 (이미 쓰고 있는 JSZip만 사용) ----------
  async function readWorkbook(file) {
    if (file.size > 10 * 1024 * 1024) throw Error('엑셀 파일이 너무 큽니다(10MB 이하).');
    if (typeof JSZip === 'undefined') throw Error('엑셀 읽기 도구를 불러오지 못했습니다. 새로고침해 주세요.');
    let zip;
    try { zip = await JSZip.loadAsync(await file.arrayBuffer()); }
    catch { throw Error('엑셀(.xlsx) 파일을 열지 못했습니다. 암호가 걸려 있거나 예전 형식(.xls)이면 엑셀에서 .xlsx로 다시 저장해 주세요.'); }
    const xml = async path => zip.file(path) ? new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml') : null;
    const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
    const textOf = node => all(node, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
    const book = await xml('xl/workbook.xml');
    if (!book) throw Error('엑셀(.xlsx) 파일이 아닙니다.');
    const rels = new Map(all(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').map(row => [row.getAttribute('Id'), row.getAttribute('Target')]));
    const shared = await xml('xl/sharedStrings.xml');
    const strings = shared ? all(shared, 'si').map(textOf) : [];
    const sheets = [];
    for (const sheet of all(book, 'sheet')) {
      if (sheet.getAttribute('state') && sheet.getAttribute('state') !== 'visible') continue;
      const id = [...sheet.attributes].find(attr => attr.localName === 'id' && attr.prefix)?.value;
      const target = rels.get(id) || '';
      const doc = await xml(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
      if (!doc) continue;
      const rows = [];
      for (const row of all(doc, 'row')) {
        const cells = [];
        for (const cell of all(row, 'c')) {
          const letters = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
          const col = letters ? [...letters].reduce((sum, ch) => sum * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
          const type = cell.getAttribute('t'), raw = all(cell, 'v')[0]?.textContent ?? '';
          if (col < 200) cells[col] = type === 's' ? strings[Number(raw)] ?? '' : type === 'inlineStr' ? textOf(cell) : type === 'str' || type === 'b' || type === 'e' || raw === '' ? raw : String(Number(raw));
        }
        rows[(Number(row.getAttribute('r')) || rows.length + 1) - 1] = Array.from(cells, value => value ?? '');
      }
      sheets.push({ name: sheet.getAttribute('name') || '시트', rows: Array.from(rows, row => row || []) });
    }
    if (!sheets.some(sheet => sheet.rows.length)) throw Error('엑셀 파일에 내용이 없습니다.');
    return sheets;
  }

  // ---------- 화면 ----------
  let active;
  const h = value => escapeHtml(String(value ?? ''));
  const ref = id => fsdb.collection('parentContacts').doc(id);
  const director = () => session?.mode === 'director';
  const errorText = error => error?.code ? '저장·조회에 실패했습니다. 연결과 로그인을 확인해 주세요.' : error?.message || '처리하지 못했습니다.';
  const options = (rows, value) => rows.map(([id, name]) => `<option value="${h(id)}" ${String(id) === String(value) ? 'selected' : ''}>${h(name)}</option>`).join('');
  const studentLabel = student => [student.name, student.grade, student.school, classNamesForStudent(student.id)].filter(Boolean).join(' · ');

  function close() { const dialog = active?.dialog; active = undefined; dialog?.remove(); }
  function openDialog(title) {
    close();
    const dialog = document.createElement('dialog');
    dialog.className = 'card';
    dialog.style.cssText = 'width:min(820px,calc(100% - 24px));max-height:88vh;overflow:auto;';
    dialog.setAttribute('aria-labelledby', 'parentContactsTitle');
    dialog.innerHTML = `<div class="row between"><h3 id="parentContactsTitle">${h(title)}</h3><button type="button" class="btn sm outline" data-close>닫기</button></div>
      <p role="status">불러오는 중…</p><div data-body></div>`;
    const ctx = active = { dialog, body: dialog.querySelector('[data-body]'), say: text => { dialog.querySelector('[role=status]').textContent = text; } };
    dialog.querySelector('[data-close]').onclick = close;
    dialog.addEventListener('close', () => { if (active === ctx) close(); });
    document.body.append(dialog);
    dialog.showModal();
    return ctx;
  }

  // 저장 직전에 다시 읽어, 미리보기 뒤에 바뀐 번호를 덮어쓰지 않는다.
  function save(studentId, revision, change) {
    return fsdb.runTransaction(async tx => {
      const current = (await tx.get(ref(studentId))).data();
      if ((current?.revision || 0) !== revision) throw Error('다른 화면에서 번호가 바뀌었습니다. 다시 열어 확인해 주세요.');
      const next = change(current);
      if (next) tx.set(ref(studentId), { ...current, studentId, ...next });
      return next || current;
    });
  }

  async function openStudent(studentId) {
    const student = studentById(studentId);
    if (!director() || !student) return;
    const ctx = openDialog(student.name + ' 학생 학부모 연락처');
    let doc;
    const draw = () => {
      const rows = doc?.contacts || [];
      ctx.body.innerHTML = `<ul style="padding-left:0;list-style:none;">${rows.map(item => `<li class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:6px;"><b>${h(item.relation)}</b> ${h(showPhone(item.phone))}
          <label><input type="checkbox" data-consent="${h(item.phone)}" ${item.consent ? 'checked' : ''}> 알림톡 수신 확인</label>
          <button type="button" class="btn sm outline" data-remove="${h(item.phone)}">삭제</button></li>`).join('') || '<li>등록된 번호가 없습니다.</li>'}</ul>
        <form class="row" style="gap:8px;flex-wrap:wrap;"><label>관계 <select name="relation">${options(RELATIONS.map(name => [name, name]))}</select></label>
          <label>휴대폰 번호 <input name="phone" inputmode="tel" autocomplete="off" required placeholder="010-0000-0000" style="width:150px;"></label>
          <label><input type="checkbox" name="consent"> 수신 확인</label><button class="btn gold">추가</button></form>
        <p><small>‘수신 확인’은 보호자에게 알림톡을 받겠다고 확인한 번호에만 표시하세요. 표시된 번호로만 발송합니다.</small></p>`;
      const run = async (change, done) => {
        if (ctx.busy || active !== ctx || !director()) return;
        ctx.busy = true;
        try { doc = await save(studentId, doc?.revision || 0, change); if (active === ctx) { draw(); ctx.say(done); } }
        catch (error) { if (active === ctx) { draw(); ctx.say(errorText(error)); } }
        finally { ctx.busy = false; }
      };
      const now = () => new Date().toISOString();
      ctx.body.querySelectorAll('[data-consent]').forEach(box => { box.onchange = () => {
        const item = rows.find(row => row.phone === box.dataset.consent);
        run(current => mergeContacts(current, [{ ...item, consent: box.checked }], 'add', now(), 'manual'), '수신 확인을 저장했습니다.');
      }; });
      ctx.body.querySelectorAll('[data-remove]').forEach(button => { button.onclick = () => {
        if (!confirm(showPhone(button.dataset.remove) + ' 번호를 삭제할까요?')) return;
        run(current => mergeContacts(current, (current?.contacts || []).filter(row => row.phone !== button.dataset.remove), 'replace', now(), 'manual'), '번호를 삭제했습니다.');
      }; });
      ctx.body.querySelector('form').onsubmit = event => {
        event.preventDefault();
        const fields = event.target.elements, { phones } = phonesIn(fields.phone.value);
        if (phones.length !== 1) { ctx.say('휴대폰 번호 하나를 정확히 입력해 주세요.'); return; }
        run(current => mergeContacts(current, [{ phone: phones[0], relation: fields.relation.value, consent: fields.consent.checked }], 'add', now(), 'manual'), '번호를 저장했습니다.');
      };
    };
    try { doc = (await ref(studentId).get({ source: 'server' })).data(); if (active !== ctx) return; draw(); ctx.say(''); }
    catch (error) { if (active === ctx) ctx.say(errorText(error)); }
  }

  async function openAll() {
    if (!director()) return;
    const ctx = openDialog('학부모 연락처');
    const students = () => sortedStudents((db.students || []).filter(student => student.status !== 'withdrawn'));
    const loadContacts = async () => { ctx.contacts = Object.fromEntries((await fsdb.collection('parentContacts').get({ source: 'server' })).docs.map(doc => [doc.id, doc.data()])); };
    const home = () => {
      const list = students();
      const ready = list.filter(student => recipients(student, ctx.contacts[student.id]).length);
      const none = list.filter(student => !ctx.contacts[student.id]?.contacts?.length);
      ctx.body.innerHTML = `<p>재원생 ${list.length}명 · 번호 등록 ${list.length - none.length}명 · <b>알림톡 받을 수 있음 ${ready.length}명</b></p>
        <div class="card"><b>엑셀 파일로 한꺼번에 등록</b><p><small>파일은 이 기기에서만 읽습니다. 미리보기에서 확인하고 저장을 누르기 전에는 아무것도 바뀌지 않습니다.</small></p>
          <label>엑셀 파일 선택 <input type="file" accept=".xlsx"></label></div>
        <details ${list.length - none.length ? '' : 'open'}><summary>학생별 확인·수정</summary><ul>${list.map(student => {
          const rows = ctx.contacts[student.id]?.contacts || [];
          return `<li>${h(studentLabel(student))} — ${rows.map(item => h(item.relation + ' ' + showPhone(item.phone) + (item.consent ? ' ✓' : ' (수신 확인 전)'))).join(', ') || '번호 없음'} <button type="button" class="btn sm outline" data-student="${h(student.id)}">수정</button></li>`;
        }).join('')}</ul></details>`;
      ctx.body.querySelectorAll('[data-student]').forEach(button => { button.onclick = () => openStudent(button.dataset.student); });
      ctx.body.querySelector('input[type=file]').onchange = async event => {
        const [file] = event.target.files;
        if (!file) return;
        ctx.say('엑셀 파일을 읽는 중…');
        try {
          const sheets = (await readWorkbook(file)).map(sheet => ({ ...sheet, map: guessColumns(sheet.rows) }));
          if (active !== ctx) return;
          sheets.forEach(sheet => { if (sheet.map.score === 0) sheet.map = { header: 0, name: -1, phones: [], grade: -1, school: -1, cls: -1, code: -1, relation: -1, consent: -1 }; });
          ctx.sheets = sheets;
          ctx.sheet = sheets.indexOf(sheets.reduce((best, sheet) => (sheet.map.score || 0) > (best.map.score || 0) ? sheet : best));
          ctx.chosen = {}; ctx.actions = {}; ctx.consentAll = false;
          review();
        } catch (error) { if (active === ctx) { event.target.value = ''; ctx.say(errorText(error)); } }
      };
    };

    const review = () => {
      const sheet = ctx.sheets[ctx.sheet], { map } = sheet;
      const width = Math.max(0, ...sheet.rows.slice(0, 200).map(row => row.length));
      const columns = Array.from({ length: width }, (_, i) => [i, (clean(sheet.rows[map.header]?.[i]) || '제목 없음') + ' (' + (i + 1) + '번째 칸)']);
      const list = students();
      const items = ctx.items = map.name >= 0 && map.phones.length ? analyze(readRows(sheet.rows, map), db.students || [], ctx.contacts, { chosen: ctx.chosen, classNames: classNamesForStudent, unsure: map.unsure }) : [];
      const plan = savePlan(items, ctx.actions, ctx.consentAll);
      const of = status => items.filter(item => item.status === status);
      const phones = rows => rows.map(item => h(item.relation + ' ' + showPhone(item.phone))).join(', ');
      const picker = item => `<select data-pick="${item.line}" aria-label="${item.line}줄 학생">${options([['', '학생 선택 안 함'], ...list.map(student => [student.id, studentLabel(student)])], item.studentId)}</select>`;
      const check = of('check'), waiting = check.filter(item => !ctx.actions[item.line]).length;
      ctx.body.innerHTML = `<details ${items.length ? '' : 'open'}><summary>엑셀 칸 맞추기 — 학생 이름: ${h(columns[map.name]?.[1] || '선택 필요')} / 학부모 번호: ${h(map.phones.map(i => columns[i]?.[1]).join(', ') || '선택 필요')}</summary>
          <div class="row" style="gap:8px;flex-wrap:wrap;"><label>시트 <select data-sheet>${options(ctx.sheets.map((row, i) => [i, row.name]), ctx.sheet)}</select></label>
          <label>제목 줄 <input type="number" data-header min="1" max="${sheet.rows.length}" value="${map.header + 1}" style="width:64px;"></label>
          ${[['name', '학생 이름'], ['grade', '학년'], ['school', '학교'], ['cls', '반'], ['code', '학생 코드'], ['consent', '수신 동의']].map(([key, label]) => `<label>${label} <select data-column="${key}">${options([[-1, '없음'], ...columns], map[key])}</select></label>`).join('')}</div>
          <p>학부모 번호 칸: ${columns.map(([i, label]) => `<label style="margin-right:10px;"><input type="checkbox" data-phone="${i}" ${map.phones.includes(i) ? 'checked' : ''}> ${h(label)}</label>`).join('')}</p></details>
        <p><b>자동 매칭 ${of('ready').length}건 · 확인 필요 ${check.length}건 · 이미 등록 ${of('same').length}건 · 번호 없음·오류 ${of('invalid').length}건</b></p>
        ${check.length ? `<h4>확인 필요</h4><p><small>고르지 않은 줄은 저장하지 않습니다.</small></p><div style="overflow-x:auto;"><table><tr><th>엑셀</th><th>확인할 내용</th><th>학생</th><th>번호</th><th>처리</th></tr>${check.map(item => `<tr>
          <td>${item.line}줄<br>${h([item.name, item.grade, item.school, item.cls].filter(Boolean).join(' · '))}</td><td>${item.reasons.map(h).join('<br>')}</td><td>${picker(item)}</td>
          <td style="white-space:nowrap;">${phones(item.phones)}${item.stored.length ? `<br><small>기존: ${phones(item.stored)}</small>` : ''}</td>
          <td><select data-action="${item.line}" aria-label="${item.line}줄 처리" ${item.studentId ? '' : 'disabled'}>${options([['', '저장 안 함'], ['add', item.stored.length ? '기존 번호에 추가' : '저장'], ...(item.stored.length ? [['replace', '기존 번호를 지우고 바꾸기']] : [])], ctx.actions[item.line] || '')}</select></td></tr>`).join('')}</table></div>` : ''}
        <details><summary>자동 매칭 ${of('ready').length}건 보기</summary><ul>${of('ready').map(item => `<li><label><input type="checkbox" data-ready="${item.line}" ${ctx.actions[item.line] === 'skip' ? '' : 'checked'}> ${h(studentLabel(studentById(item.studentId)))} — ${phones(item.phones)}</label></li>`).join('')}</ul></details>
        ${of('invalid').length ? `<details><summary>번호 없음·오류 ${of('invalid').length}건 보기</summary><ul>${of('invalid').map(item => `<li>${item.line}줄 ${h(item.name || '이름 없음')} — ${item.invalid ? '휴대폰 번호 형식이 아님' : '번호 없음'}</li>`).join('')}</ul></details>` : ''}
        <p><label><input type="checkbox" data-consent-all ${ctx.consentAll ? 'checked' : ''}> 저장하는 번호는 모두 알림톡 수신을 확인한 보호자입니다</label><br><small>확인하지 않으면 번호만 저장되고 발송 대상에는 들어가지 않습니다. 나중에 학생별로 표시할 수 있습니다.</small></p>
        <button type="button" class="btn gold" data-save ${plan.size ? '' : 'disabled'}>${plan.size}명 저장</button> <button type="button" class="btn outline" data-back>취소</button>`;
      ctx.say(!items.length ? '학생 이름과 학부모 번호가 있는 칸을 골라 주세요.' : waiting ? `확인이 필요한 줄이 ${waiting}건 있습니다.` : '내용을 확인하고 저장을 눌러 주세요.');
      const on = (selector, apply) => ctx.body.querySelectorAll(selector).forEach(el => { el.onchange = () => { if (ctx.busy) return; apply(el); review(); }; });
      const remap = patch => { Object.assign(map, patch, { unsure: false }); ctx.chosen = {}; ctx.actions = {}; };
      on('[data-sheet]', el => { ctx.sheet = Number(el.value); ctx.chosen = {}; ctx.actions = {}; });
      on('[data-header]', el => remap({ header: Math.max(0, Math.min(sheet.rows.length, Number(el.value) || 1) - 1) }));
      on('[data-column]', el => remap({ [el.dataset.column]: Number(el.value) }));
      on('[data-phone]', el => remap({ phones: columns.map(([i]) => i).filter(i => i === Number(el.dataset.phone) ? el.checked : map.phones.includes(i)) }));
      // 학생을 바꾸면 '기존 번호를 지우고 바꾸기'가 다른 학생에게 적용되지 않도록 처리 선택을 비운다.
      on('[data-pick]', el => { ctx.chosen[el.dataset.pick] = el.value; delete ctx.actions[el.dataset.pick]; });
      on('[data-action]', el => { ctx.actions[el.dataset.action] = el.value; });
      on('[data-ready]', el => { ctx.actions[el.dataset.ready] = el.checked ? 'add' : 'skip'; });
      on('[data-consent-all]', el => { ctx.consentAll = el.checked; });
      ctx.body.querySelector('[data-back]').onclick = () => { if (!ctx.busy) { home(); ctx.say(''); } };
      ctx.body.querySelector('[data-save]').onclick = async () => {
        const replaced = [...plan.values()].filter(entry => entry.mode === 'replace').length;
        if (ctx.busy || !confirm(`${plan.size}명의 학부모 연락처를 저장할까요?${replaced ? `\n기존 번호를 바꾸는 학생: ${replaced}명` : ''}${ctx.consentAll ? '' : '\n(수신 확인 표시는 하지 않습니다)'}`)) return;
        ctx.busy = true;
        ctx.body.inert = true;
        const failed = [];
        let done = 0;
        for (const [id, entry] of plan) {
          if (active !== ctx || !director()) return;
          try { await save(id, ctx.contacts[id]?.revision || 0, current => mergeContacts(current, entry.contacts, entry.mode, new Date().toISOString(), 'excel')); done++; }
          catch (error) { failed.push(studentById(id)?.name + ': ' + errorText(error)); }
          ctx.say(`저장 중… ${done + failed.length}/${plan.size}`);
        }
        ctx.busy = false;
        ctx.body.inert = false;
        try { await loadContacts(); } catch { /* 저장 결과는 아래에 그대로 알린다 */ }
        if (active !== ctx) return;
        home();
        ctx.say(`${done}명 저장 완료${failed.length ? ` · 실패 ${failed.length}명 (${failed.join(' / ')})` : ''}`);
      };
    };
    try { await loadContacts(); if (active !== ctx) return; home(); ctx.say(''); }
    catch (error) { if (active === ctx) ctx.say(errorText(error)); }
  }

  window.parentContacts = { openAll, openStudent, close, recipients };
})();
