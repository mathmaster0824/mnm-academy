const assert = require('node:assert/strict');
const { test } = require('node:test');
const { phonesIn, guessColumns, readRows, analyze, savePlan, mergeContacts, recipients } = require('../parent-contacts');

test('restores phone formats and rejects anything that is not one mobile number', () => {
  for (const value of ['010-0000-1001', '01000001001', 1000001001, '+82 10-0000-1001', '821000001001', '(010) 0000 1001', '모 010.0000.1001']) assert.deepEqual(phonesIn(value).phones, ['01000001001'], String(value));
  assert.deepEqual(phonesIn('010-0000-1001 / 010-0000-1002').phones, ['01000001001', '01000001002']);
  for (const value of ['010-12-34', '02-123-4567', '010-0000-10012', '010-000-1001']) assert.deepEqual(phonesIn(value), { phones: [], invalid: true }, value);
  assert.deepEqual(phonesIn(''), { phones: [], invalid: false });
});

test('finds the header and never takes the student own phone as a parent phone', () => {
  const map = guessColumns([['명단'], ['번호', '학생명', '학년', '학생 연락처', '모(연락처)', '부 연락처', '어머니 성함']]);
  assert.deepEqual([map.header, map.name, map.phones, map.grade, map.unsure], [1, 1, [4, 5], 2, false]);
  assert.equal(guessColumns([['이름', '학생 전화번호']]).phones.length, 0);
  const vague = guessColumns([['이름', '연락처']]);
  assert.deepEqual([vague.phones, vague.unsure], [[1], true]);
});

const students = [{ id: 'a', name: '가', grade: '중2', status: 'active' }, { id: 'd1', name: '동명', grade: '중2' }, { id: 'd2', name: '동명', grade: '중3' },
  { id: 'c', name: '변경', grade: '중1' }, { id: 'w', name: '퇴원', status: 'withdrawn' }];
const row = (line, name, phone, extra = {}) => ({ line, name, phones: phone ? [{ phone, relation: '모' }] : [], invalid: false, grade: '', school: '', cls: '', code: '', consent: false, ...extra });
const contacts = { c: { contacts: [{ phone: '01000000009', relation: '모', consent: true, consentAt: 't0' }], revision: 3 } };

test('only an exact single match saves without a decision', () => {
  const rows = [row(1, '가', '01000000001'), row(2, '동명', '01000000002', { grade: '3' }), row(3, '동명', '01000000003'), row(4, '변경', '01000000004'), row(5, '없음', '01000000005'), row(6, '퇴원', '01000000006'), row(7, '변경', '01000000009')];
  const items = analyze(rows, students, contacts);
  assert.deepEqual(items.map(item => [item.status, item.studentId]), [['ready', 'a'], ['check', 'd2'], ['check', ''], ['check', 'c'], ['check', ''], ['check', ''], ['same', 'c']]);
  assert.deepEqual([...savePlan(items)].map(([id, entry]) => [id, entry.mode]), [['a', 'add']]);
  // 학생을 고르지 않은 줄은 처리를 골라도 저장되지 않는다.
  assert.deepEqual([...savePlan(items, { 2: 'add', 3: 'add', 4: 'replace', 5: 'add' }).keys()], ['a', 'd2', 'c']);
});

test('grade mismatch, shared numbers and repeated rows need a decision', () => {
  const reasons = (rows, options) => analyze(rows, students, contacts, options).map(item => item.reasons);
  assert.deepEqual(reasons([row(1, '가', '01000000001', { grade: '중3' })]), [['학년이 다름']]);
  assert.deepEqual(reasons([row(1, '가', '01000000009')]), [['다른 학생과 같은 번호(형제·자매?)']]);
  assert.deepEqual(reasons([row(1, '가', '01000000001'), row(2, '가', '01000000002')]), [['같은 학생이 여러 줄'], ['같은 학생이 여러 줄']]);
  assert.deepEqual(reasons([row(1, '가', '01000000001')], { unsure: true }), [['학부모 번호인지 확인']]);
  assert.equal(analyze([row(1, '없음', '01000000005')], students, {}, { chosen: { 1: 'a' } })[0].studentId, 'a');
});

test('keeps previous numbers in history and never drops a consent by re-import', () => {
  const added = mergeContacts(contacts.c, [{ phone: '01000000009', relation: '부', consent: false }, { phone: '01000000004', relation: '모', consent: false }], 'add', 't1', 'excel');
  assert.deepEqual(added.contacts, [{ phone: '01000000009', relation: '모', consent: true, consentAt: 't0' }, { phone: '01000000004', relation: '모', consent: false }]);
  assert.equal(added.revision, 4);
  const replaced = mergeContacts(contacts.c, [{ phone: '01000000004', relation: '모', consent: true }], 'replace', 't1', 'excel');
  assert.deepEqual(replaced.contacts.map(item => item.phone), ['01000000004']);
  assert.deepEqual(replaced.history[0].before, contacts.c.contacts);
  assert.equal(mergeContacts(contacts.c, contacts.c.contacts, 'add', 't1', 'excel'), null);
});

test('alimtalk recipients are confirmed numbers of enrolled students only', () => {
  const doc = { contacts: [{ phone: '01000000001', consent: true }, { phone: '01000000002', consent: false }, { phone: '010', consent: true }] };
  assert.deepEqual(recipients({ status: 'active' }, doc), ['01000000001']);
  assert.deepEqual(recipients({ status: 'withdrawn' }, doc), []);
  assert.deepEqual(recipients({ status: 'active' }, undefined), []);
});

test('reads rows with relations taken from the column title', () => {
  const rows = [['이름', '어머니', '아버지'], ['가', '010-0000-0001', '010-0000-0002'], ['', '', '']];
  assert.deepEqual(readRows(rows, guessColumns(rows)).map(item => item.phones), [[{ phone: '01000000001', relation: '모' }, { phone: '01000000002', relation: '부' }]]);
});
