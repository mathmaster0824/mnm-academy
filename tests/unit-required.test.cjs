// 단위 필수 문항: 단위가 빠지면 오답이 아니라 확인중 + 단위 누락. 이미 등록된 문항에는 표시 한 칸만 채운다.
const assert=require('node:assert/strict'),G=require('../answer-grading.js');
const A={kind:'number',value:'32',unit:'m^2',unitRequired:true},B={kind:'number',value:'15',unit:'개'};
for(const x of ['32m^2','32 m²','32㎡','32 M^2'])assert.equal(G.grade(A,x),'correct',x);
assert.equal(G.grade(A,'32'),'pending');assert.equal(G.unitMissing(A,'32'),true);
assert.equal(G.grade(A,'31'),'wrong');assert.equal(G.unitMissing(A,'31'),false);
assert.equal(G.grade(A,'31m^2'),'wrong');assert.equal(G.grade(A,'32m'),'pending');assert.equal(G.unitMissing(A,'32m'),false);assert.equal(G.unitMissing(A,''),false);
assert.equal(G.grade(B,'15'),'correct');assert.equal(G.grade(B,'15개'),'correct');assert.equal(G.unitMissing(B,'15'),false);
assert.ok(G.specError({kind:'number',value:'3',unitRequired:true}));assert.ok(G.specError({kind:'choice',value:['3'],unitRequired:true,unit:'m'}));
console.log('PASS 단위 필수 · 단위 누락 구분');
