// 일부만 등록된 교재는 등록된 문항을 다 풀어도 교재 완료(100%)가 되지 않는다
const test=require('node:test'),assert=require('node:assert/strict'),{bankLayout,bookProgress}=require('../textbook-page-progress.js');
const p=(page,no)=>({status:'active',sourcePage:String(page),sourceProblemNo:String(no),problemNo:'01 단원 '+no+'번',middleUnit:'단원'});
test('아직 등록되지 않은 쪽도 학습 범위에 들어간다',()=>{
  const rows=[p(9,1),p(9,2),p(12,7)];
  assert.deepEqual(bankLayout(rows).ranges,[{start:9,end:9},{start:12,end:12}]);
  const l=bankLayout(rows,{9:3,10:3,12:1});assert.deepEqual(l.ranges,[{start:9,end:10},{start:12,end:12}]);assert.deepEqual([l.count,l.pageCount],[3,12]);
  const rec=(pdfPage,ids,reviewed)=>({sourceId:'s',pdfPage,reviewed,identity:ids.map(id=>({id,number:id})),marks:Object.fromEntries(ids.map(id=>[id,{mark:'O',firstMark:'O',firstDate:'2026-12-31'}]))});
  // 9쪽은 3문항 중 2문항만 등록 → 쪽 완료로 저장되지 않는다(reviewed=false). 10쪽은 문항 없음
  const r=bookProgress(l.ranges.map(x=>({...x,sourceId:'s'})),[rec(9,['a','b'],false),rec(12,['c'],true)]);
  assert.deepEqual([r.total,r.complete,r.attempted],[3,1,3]);assert.ok(r.complete<r.total);
});
