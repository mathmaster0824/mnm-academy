const assert=require('node:assert/strict');
const test=require('node:test');
const {outlineTextbookCandidates,textbookCoverMetadata}=require('../textbook-catalog.js');

test('extracts explicit chapter destinations and printed labels without assuming the last chapter range',async()=>{
  const pdf={numPages:6,getOutline:async()=>[{title:'Ⅰ. 식의 계산',dest:[1]},{title:'UNIT 2 도형',dest:'chapter-two'}],
    getDestination:async()=>[{num:14}],getPageIndex:async()=>4,getPageLabels:async()=>['i','21','22','23','24','25']};
  assert.deepEqual(await outlineTextbookCandidates(pdf),[
    {unit:'Ⅰ. 식의 계산',concept:'Ⅰ. 식의 계산',firstPage:2,lastPage:4,printedRange:'21–23'},
    {unit:'UNIT 2 도형',concept:'UNIT 2 도형',firstPage:5,lastPage:5,printedRange:'24'},
  ]);
  pdf.getDestination=async()=>null;
  assert.deepEqual(await outlineTextbookCandidates(pdf),[]);
});

test('recognizes explicit cover metadata and withholds conflicting semester/edition information',()=>{
  assert.deepEqual(textbookCoverMetadata({Title:' 검증 교재 '},'중학교 2학년 중등 2학년 2학기 2022 개정'),
    {title:'검증 교재',grade:'중2',semester:'2학기',edition:'2022 개정'});
  assert.deepEqual(textbookCoverMetadata({},'2학년 1학기 2학기 2015 개정 2022 개정'),
    {title:'',grade:'',semester:'',edition:''});
});
