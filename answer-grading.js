/* 답 비교 규칙. AI를 쓰지 않는다. 판단할 수 없는 입력은 오답이 아니라 '확인중'으로 둔다.
 * 아래 블록은 worker/mnm-photo-api.js 와 글자까지 같아야 한다(tests/learning-flow.test.cjs 가 확인). */
/* ANSWER_GRADING_START */
const ANSWER_SPEC_KINDS = ['choice', 'choiceSet', 'labelSet', 'number', 'numberPi', 'ratio'];
const ANSWER_COUNT_UNITS = ['개', '가지', '명', '번'];
const ANSWER_JAMO = { 'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ', 'ㄼ': 'ㄹㅂ', 'ㄽ': 'ㄹㅅ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ' };
function answerText(value) {
  return String(value ?? '').trim()
    .replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[−–—]/g, '-').replace(/[∶：]/g, ':').replace(/[⁄∕]/g, '/');
}
function answerFraction(text) {
  let s = String(text).trim();
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  let m = /^([+-]?)(\d{1,15})\s+(\d{1,15})\s*\/\s*(\d{1,15})$/.exec(s), sign, n, d;
  if (m) { sign = m[1]; d = BigInt(m[4]); n = BigInt(m[2]) * d + BigInt(m[3]); }
  else if ((m = /^([+-]?)\s*(\d{1,15})\s*\/\s*(\d{1,15})$/.exec(s))) { sign = m[1]; n = BigInt(m[2]); d = BigInt(m[3]); }
  else if ((m = /^([+-]?)\s*(\d{1,15})(?:\.(\d{1,12}))?$/.exec(s))) { sign = m[1]; n = BigInt(m[2] + (m[3] || '')); d = 10n ** BigInt((m[3] || '').length); }
  else return null;
  return d === 0n ? null : { n: sign === '-' ? -n : n, d };
}
function answerSameFraction(a, b) { return a.n * b.d === b.n * a.d; }
function answerUnit(text) {
  const u = String(text || '').replace(/\s+/g, '').replace(/\^/g, '').replace(/²/g, '2').replace(/³/g, '3').replace(/㎠/g, 'cm2').replace(/㎤/g, 'cm3').replace(/㎡/g, 'm2').replace(/㎝/g, 'cm')
    .replace(/제곱센티미터/g, 'cm2').replace(/세제곱센티미터/g, 'cm3').replace(/센티미터|센티/g, 'cm').replace(/제곱미터/g, 'm2').replace(/미터/g, 'm').replace(/도$/, '°').toLowerCase();
  return ANSWER_COUNT_UNITS.includes(u) ? '#' : u;
}
// 숫자 부분과 뒤에 붙은 단위를 나눈다. 'x=3' 처럼 앞에 붙은 문자는 뗀다.
function answerNumberParts(text) {
  const s = answerText(text).replace(/^답\s*:?\s*/, '').replace(/^∠?[A-Za-z]\s*=\s*/, '');
  const m = /^([+-]?\s*(?:\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?))?\s*(π|파이|pi)?\s*(?:\/\s*(\d+))?\s*(.*)$/i.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const value = answerFraction(m[1] || '1');
  if (!value) return null;
  if (m[3]) { if (!m[2]) return null; const d = BigInt(m[3]); if (d === 0n) return null; value.d *= d; }
  return { value, pi: !!m[2], unit: m[4].trim() };
}
function answerSet(text, map) {
  const out = new Set();
  for (const c of text) { if (map[c] !== undefined) for (const x of map[c]) out.add(x); else if (!/[\s,.·、/와과()번]/.test(c)) return null; }
  return out.size ? out : null;
}
const ANSWER_CHOICE_MAP = Object.fromEntries([1, 2, 3, 4, 5].flatMap(n => [[String(n), [n]], ['①②③④⑤'[n - 1], [n]], ['➀➁➂➃➄'[n - 1], [n]]]));
const ANSWER_LABEL_MAP = Object.fromEntries([...'ㄱㄴㄷㄹㅁㅂㅅㅇ'].map(c => [c, [c]]).concat(Object.entries(ANSWER_JAMO).map(([k, v]) => [k, [...v]])));
// 반환: 'correct' | 'wrong' | 'pending'
function gradeAnswerSpec(spec, given) {
  const text = answerText(given);
  if (!spec || !ANSWER_SPEC_KINDS.includes(spec.kind) || !text) return 'pending';
  const verdict = ok => ok ? 'correct' : 'wrong';
  if (spec.kind === 'choice' || spec.kind === 'choiceSet' || spec.kind === 'labelSet') {
    const got = answerSet(text, spec.kind === 'labelSet' ? ANSWER_LABEL_MAP : ANSWER_CHOICE_MAP);
    if (!got) return 'pending';
    return verdict(got.size === spec.value.length && spec.value.every(v => got.has(v)));
  }
  if (spec.kind === 'ratio') {
    const parts = text.replace(/대/g, ':').split(':').map(answerFraction);
    if (parts.length !== spec.value.length || parts.some(p => !p || p.n <= 0n)) return 'pending';
    const v = spec.value.map(x => BigInt(x));
    return verdict(parts.every((p, i) => p.n * v[0] * parts[0].d === parts[0].n * v[i] * p.d));
  }
  const got = answerNumberParts(text), want = answerFraction(spec.value);
  if (!got || !want) return 'pending';
  if (got.unit && answerUnit(got.unit) !== answerUnit(spec.unit)) return 'pending'; // 단위를 바꿔 쓴 답은 사람이 확인
  return verdict(got.pi === (spec.kind === 'numberPi') && answerSameFraction(got.value, want));
}
// 정답키 하나로 채점한다. answerSpec 이 없는 예전 정답키는 글자 비교(기존 방식)로 채점한다.
function gradeWithKey(key, type, given) {
  if (String(given ?? '').trim() === '모름') return 'unknown';
  if (type === 'constructed' || !key || key.autoGradeAllowed === false) return 'pending';
  if (key.answerSpec) return gradeAnswerSpec(key.answerSpec, given);
  const norm = v => answerText(v).replace(/\s+/g, '').replace(/[①-⑩]/g, c => String(c.charCodeAt(0) - 0x2460 + 1));
  const list = (Array.isArray(key.acceptedAnswers) && key.acceptedAnswers.length ? key.acceptedAnswers : [key.answer]).map(norm).filter(Boolean);
  if (!list.length || !norm(given)) return 'pending';
  return list.includes(norm(given)) ? 'correct' : 'wrong';
}
/* ANSWER_GRADING_END */
if (typeof module !== 'undefined') module.exports = { gradeAnswerSpec, gradeWithKey, ANSWER_SPEC_KINDS };
