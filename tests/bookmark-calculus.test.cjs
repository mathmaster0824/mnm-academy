const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(path.join(__dirname, '..', 'book-tracker-areas.js'), 'utf8');
const areas = runInNewContext(`${source}\nbookTrackerAreas`);

function calculus(units) {
  return {
    id: 'existing-calculus-id',
    name: '[고등] 미적분',
    steps: units.map((unit, index) => ({ name: `Unit ${index + 1}. ${unit} > STEP 1 용어` })),
  };
}

test('operating course label resolves to 미적분Ⅰ by its three registered units', () => {
  const existing = calculus(['함수의 극한과 연속', '미분', '적분']);
  assert.equal(areas.courseKeyForRecord(existing), 'bm-h-calculus1');
  assert.equal(existing.id, 'existing-calculus-id');
  assert.equal(existing.name, '[고등] 미적분');
  assert.equal(areas.courseKey('미적분'), '');
});

test('an ambiguous name does not match a different or incomplete curriculum', () => {
  assert.equal(areas.courseKeyForRecord(calculus(['수열의 극한', '미분법', '적분법'])), '');
  assert.equal(areas.courseKeyForRecord(calculus(['함수의 극한과 연속', '미분'])), '');
  assert.equal(areas.courseKeyForRecord(calculus(['함수의 극한과 연속', '미분', '적분', '급수'])), '');
});

test('existing explicit mathematics course links stay valid', () => {
  for (const [name, id] of [
    ['[고등] 미적분Ⅰ', 'bm-h-calculus1'],
    ['[고등] 공수 2', 'bm-h-common2'],
    ['[중등] 중1-1학기', 'bm-m1-1'],
    ['[초등] 초4-2학기', 'bm-e4-2'],
  ]) assert.equal(areas.courseKeyForRecord({ name }), id);
  assert.equal(areas.courseKeyForRecord(undefined), '');
});
