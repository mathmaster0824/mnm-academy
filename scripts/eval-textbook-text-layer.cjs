// 사용: node scripts/eval-textbook-text-layer.cjs (작업 폴더에 nums.json, sizes.json, ppm/ 필요 — pdftotext -bbox, pdftoppm -r 100 결과). 문항 번호 영역과 파란 정답 매칭률을 측정한다.
const fs=require('fs'),X=require('../textbook-extract-rules.js');
const nums=JSON.parse(fs.readFileSync('nums.json'));
function ppm(f){const b=fs.readFileSync(f);let p=0,t=[];while(t.length<4){while(b[p]<=32)p++;let s=p;while(b[p]>32)p++;t.push(b.slice(s,p).toString())}p++;const w=+t[1],h=+t[2],a=new Uint8ClampedArray(w*h*4);for(let i=0,j=p;i<w*h;i++,j+=3){a[i*4]=b[j];a[i*4+1]=b[j+1];a[i*4+2]=b[j+2];a[i*4+3]=255}return{w,h,a}}
const files=fs.readdirSync('ppm').sort();const SZ=JSON.parse(fs.readFileSync('sizes.json'));
const byPage={};nums.forEach(n=>(byPage[n[0]]=byPage[n[0]]||[]).push(n));
let total=0,matched=0,t0=Date.now(),unm=[],orph=0,pagesBlue=0;
for(const pg of Object.keys(byPage)){
  const img=ppm('ppm/'+files[pg-1]);const PW=SZ[pg-1][0],PH=SZ[pg-1][1];const {boxes}=X.findBlueRegions(img.a,img.w,img.h,{cell:6,minRatio:0.015});
  const probs=X.buildProblemRegions(byPage[pg].map(n=>({no:n[1],x:n[2]/PW,y:n[3]/PH})));
  const m=X.matchBlueToProblems(boxes,probs);orph+=m.orphans.length;
  m.matches.forEach(x=>{total++;if(x.status==='matched')matched++;else unm.push([pg,x.problemNo])});
}
console.log({total,matched,unmatched:unm.length,orphanBlueBoxes:orph,ms:Date.now()-t0});console.log(unm.slice(0,40).map(u=>u.join(':')).join(' '));
