const fs=require('fs'),R=__dirname+'/../',E=require(R+'textbook-extract-rules.js'),T=require(R+'textbook-text-pdf.js');
function ppm(f){const b=fs.readFileSync(f);let p=0,t=[];while(t.length<4){while(b[p]<=32)p++;let s=p;while(b[p]>32)p++;t.push(b.slice(s,p).toString())}p++;const w=+t[1],h=+t[2],a=new Uint8ClampedArray(w*h*4);for(let i=0,j=p;i<w*h;i++,j+=3){a[i*4]=b[j];a[i*4+1]=b[j+1];a[i*4+2]=b[j+2];a[i*4+3]=255}return{w,h,a}}
const dec=s=>s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');
function parseBbox(file){const h=fs.readFileSync(file,'utf8'),pages=h.split('<page ').slice(1);
  return pages.map(p=>{const m=p.match(/width="([\d.]+)" height="([\d.]+)"/),words=[];const re=/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g;let x;
    while(x=re.exec(p))words.push({x0:+x[1],y0:+x[2],x1:+x[3],y1:+x[4],t:dec(x[5]).replace(/[\x00-\x1f]/g,'')});return{w:+m[1],h:+m[2],words}})}
module.exports={ppm,parseBbox};
if(require.main===module){
const pages=parseBbox('a.bbox.html'),files=fs.readdirSync('ppm').sort();
const items=[];let t0=Date.now();
pages.forEach((pg,idx)=>{
  const nums=pg.words.filter(w=>{const t=w.t.replace(/\s/g,'');return /^\d{4}$/.test(t)&&w.y1-w.y0>=16}).map(w=>({no:+w.t,x:w.x0/pg.w,y:w.y0/pg.h}));
  if(!nums.length)return;
  const img=ppm('ppm/'+files[idx]),regions=E.buildProblemRegions(nums),bw=T.markBlueWords(pg.words,img,{w:pg.w,h:pg.h});
  const {boxes}=E.findBlueRegions(img.a,img.w,img.h,{cell:6,minRatio:0.015});const m=E.matchBlueToProblems(boxes,regions);
  const ans=T.extractAnswers(regions,bw,{w:pg.w,h:pg.h});
  regions.forEach((r,i)=>{const ch=T.detectChosenChoice(r,pg.words,img,{w:pg.w,h:pg.h});const a=ans[i];
    items.push({problemNo:r.problemNo,page:idx+1,located:m.matches[i].status==='matched',answerText:a.answerText,shape:a.shape,choice:ch,cross:T.crossCheck(a,ch).status})});
});
const sh={};items.forEach(i=>sh[i.shape]=(sh[i.shape]||0)+1);
const chosen=items.filter(i=>i.choice&&i.choice.choices>=2);
console.log('items',items.length,'ms',Date.now()-t0);console.log('shapes',sh);
console.log('with choices',chosen.length,'chosen detected',chosen.filter(i=>i.choice.chosen>0).length,'cross agree',items.filter(i=>i.cross==='agree').length,'cross unknown',items.filter(i=>i.cross==='unknown').length);
console.log('summary',T.verificationSummary(items));
const smp=T.pickSample(items,3);console.log('sample size',smp.length);
fs.writeFileSync('items.json',JSON.stringify(items));
console.log(items.filter(i=>i.shape==='empty').slice(0,12).map(i=>i.page+':'+i.problemNo).join(' '));
console.log(items.slice(300,306).map(i=>i.problemNo+' ['+i.shape+'] '+i.answerText.slice(0,50)+' | ch='+JSON.stringify(i.choice)).join('\n'));
}
