const test=require('node:test'),assert=require('node:assert/strict');
const X=require('../textbook-extract-rules.js');
function page(w,h,rects){const a=new Uint8ClampedArray(w*h*4).fill(255);for(const r of rects){for(let y=r.y;y<r.y+r.h;y++)for(let x=r.x;x<r.x+r.w;x++){const i=(y*w+x)*4;a[i]=r.c[0];a[i+1]=r.c[1];a[i+2]=r.c[2];a[i+3]=255}}return a}
const BLUE=[20,60,200],BLACK=[0,0,0],RED=[220,30,30];
test('blue answers found; black and red text ignored',()=>{
  const w=400,h=400,img=page(w,h,[{x:20,y:20,w:80,h:12,c:BLACK},{x:30,y:60,w:40,h:14,c:BLUE},{x:220,y:200,w:30,h:14,c:BLUE},{x:30,y:300,w:60,h:12,c:RED}]);
  const r=X.findBlueRegions(img,w,h);assert.equal(r.boxes.length,2);assert.ok(r.blueRatio>0);
});
test('match blue boxes to problem regions; unmatched stays unconfirmed',()=>{
  const probs=[{problemNo:'1',left:0,top:0,right:.5,bottom:.5},{problemNo:'2',left:.5,top:0,right:1,bottom:.5},{problemNo:'3',left:0,top:.5,right:.5,bottom:1}];
  const blue=[{left:.1,top:.1,right:.2,bottom:.15},{left:.6,top:.2,right:.7,bottom:.25}];
  const m=X.matchBlueToProblems(blue,probs);assert.deepEqual(m.matches.map(x=>x.status),['matched','matched','unmatched']);assert.equal(m.orphans.length,0);
});
test('blue just below a problem in same column is attached to it; stray blue is orphan',()=>{
  const probs=[{problemNo:'1',left:0,top:0,right:.5,bottom:.3}];
  const m=X.matchBlueToProblems([{left:.1,top:.35,right:.2,bottom:.4},{left:.8,top:.9,right:.9,bottom:.95}],probs);
  assert.equal(m.matches[0].status,'matched');assert.equal(m.orphans.length,1);
});
test('rule store reuses only matching structure, not by title',()=>{
  const s=new X.RuleStore(),fa=X.structureFingerprint({pageW:595,pageH:842,columns:2,numberStyle:'dot',answerTable:true,blueRatio:0.03});
  s.save(fa,{x:1},{series:'A'});
  assert.ok(s.find(fa).exact);
  const fb=X.structureFingerprint({pageW:595,pageH:842,columns:1,numberStyle:'paren',answerTable:false,blueRatio:0});
  assert.equal(s.find(fb),null);
  const fc=X.structureFingerprint({pageW:600,pageH:842,columns:2,numberStyle:"dot",answerTable:true,blueRatio:0.005});
  assert.ok(s.find(fc)&&!s.find(fc).exact);
  assert.equal(s.save(fa,{x:2}).version,2);
});
test('error record never counts an AI call',()=>{assert.equal(X.errorRecord('boundary',{page:3,note:'x'}).aiCalls,0)});
