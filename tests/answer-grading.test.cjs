const test=require('node:test'),assert=require('node:assert/strict');
const {grade,specError}=require('../answer-grading.js');
const all=(spec,rows)=>{for(const [answer,want] of rows)assert.equal(grade(spec,answer),want,JSON.stringify(spec)+' ← '+answer)};
test('정수·음수: 값이 같으면 정답, 다르면 오답, 읽지 못하면 확인중',()=>{
  all({kind:'number',value:'-5'},[['-5','correct'],['−5','correct'],[' - 5 ','correct'],['５','wrong'],['5','wrong'],['-5.0','correct'],['-10/2','pending'],['x=-5','pending'],['','pending'],['-5번','pending']]);
  all({kind:'number',value:'1136'},[['1,136','correct'],['1136','correct'],['1,13','pending'],['11,36','pending'],['113','wrong']]);
  all({kind:'number',value:'0'},[['0','correct'],['-0','correct'],['1','wrong']]);
});
test('분수: 같은 값의 소수는 정답, 약분 전 분수·대분수는 확인중',()=>{
  all({kind:'number',value:'5/6'},[['5/6','correct'],['10/12','pending'],['-5/6','wrong'],['6/5','wrong'],['0.83','wrong'],['5/0','pending'],['1과 5/6','pending']]);
  all({kind:'number',value:'-3/4'},[['-3/4','correct'],['-0.75','correct'],['3/-4','pending'],['3/4','wrong']]);
  assert.match(specError({kind:'number',value:'2/4'}),/약분/);assert.match(specError({kind:'number',value:'2√3'}),/읽을 수/);
});
test('단위: 등록된 단위만 떼고 본다',()=>all({kind:'number',value:'15',unit:'cm'},[['15','correct'],['15cm','correct'],['15 cm','correct'],['15m','pending'],['14cm','wrong']]));
test('복수 정답: 순서는 상관없고 전부 맞아야 정답',()=>{
  all({kind:'choice',unordered:true,value:[2,5]},[['2,5','correct'],['5, 2','correct'],['②⑤','correct'],['②, ⑤','correct'],['2번 5번','correct'],['2','wrong'],['2,3,5','wrong'],['2,4','wrong'],['25','pending'],['6','pending']]);
  all({kind:'labelSet',unordered:true,value:['ㄱ','ㄷ']},[['ㄱ,ㄷ','correct'],['ㄷㄱ','correct'],['ㄱ','wrong'],['ㄱ,ㄴ,ㄷ','wrong'],['가,다','pending']]);
  assert.match(specError({kind:'choice',unordered:true,value:[2,5]},'mc'),/하나만/);assert.equal(specError({kind:'choice',value:[2]},'mc'),'');
});
test('수식: 글자까지 같을 때만 정답이고 오답으로 단정하지 않는다',()=>all({kind:'expression',value:'2x²+5x+1'},[['2x² + 5x + 1','correct'],['5x+2x²+1','pending'],['2x2+5x+1','pending'],['3x','pending']]));
test('기준이 잘못되면 채점하지 않는다',()=>{for(const s of [null,{},{kind:'모름',value:'1'},{kind:'choice',value:[]},{kind:'choice',value:[7]},{kind:'choice',value:[1,1]}]){assert.ok(specError(s));assert.equal(grade(s,'1'),'pending')}});
test('순서가 의미 있는 답은 자리까지 본다: 순서쌍·⑴⑵ 답',()=>{
  all({kind:'tuple',value:['-2','2']},[['(-2, 2)','correct'],['-2,2','correct'],['(2,-2)','wrong'],['(-2,2,0)','wrong'],['-2','pending'],['(-4/2,2)','pending'],['x=-2,y=2','pending']]);
  all({kind:'tuple',value:['11','36']},[['11, 36','correct'],['36, 11','wrong'],['1136','pending']]);
  assert.match(specError({kind:'tuple',value:['1','2'],unordered:true}),/순서쌍은/);
});
test('순서가 의미 없는 답만 순서 무관: 두 근, 순서쌍 여러 개',()=>{
  all({kind:'numberSet',unordered:true,value:['-1/2','3']},[['3, -1/2','correct'],['-0.5,3','correct'],['3','pending'],['3,1/2','wrong'],['3,3,-1/2','wrong']]);
  all({kind:'tupleSet',unordered:true,value:[['-2','2'],['2','-2']]},[['(2,-2),(-2,2)','correct'],['(-2,2)(2,-2)','correct'],['(-2,2)','wrong'],['(2,2),(-2,-2)','wrong'],['-2,2,2,-2','pending']]);
});
test('순서 무관 표시가 없으면 여러 답을 자동 채점하지 않는다',()=>{for(const s of [{kind:'choice',value:[2,5]},{kind:'labelSet',value:['ㄱ','ㄷ']},{kind:'numberSet',value:['1','2']},{kind:'tupleSet',value:[['1','2']]}]){assert.match(specError(s),/순서가 의미 없는/);assert.equal(grade(s,'2,5'),'pending')}});
