'use strict';
/* PDF.js 어댑터 — 브라우저·Node 공용. 유료 AI·네트워크 호출 없음.
 * PDF.js 가 주는 텍스트 항목·화소를 textbook-text-pdf.js / textbook-extract-rules.js 가 쓰는 형태(words, img)로 바꾸고,
 * 문항 번호 → 영역 → 정답 위치 → 정답 글자 → 객관식 ✓ 판정을 수행한다. 문제 이미지는 파란(정답·해설) 글자를 지운 뒤에만 만든다. */
(function(root){
  const E=(typeof require!=='undefined'&&typeof module!=='undefined')?require('./textbook-extract-rules.js'):root.MnmTextbookExtract;
  const T=(typeof require!=='undefined'&&typeof module!=='undefined')?require('./textbook-text-pdf.js'):root.MnmTextbookTextPdf;
  const NUM_MIN_H=12;           // 문항 번호 글자 높이(pt) 하한 — 4자리 번호는 12.6pt, 본문은 11pt 이하(유형만렙 규칙, 교재 규칙으로 덮어쓸 수 있음)
  // 캔버스 재사용: 쪽마다·문항마다 새로 만들면 기본 메모리(특히 모바일)가 쌓이므로 이름표별로 하나를 크기만 바꿔 쓴다
  function slot(pool,name,mk,w,h){let c=pool&&pool[name];if(!c){c=mk(w,h);if(pool)pool[name]=c}else{c.width=w;c.height=h}return c}
  const release=c=>{try{c.width=1;c.height=1}catch(_){}};
  const clean=s=>String(s||'').replace(/[\u0000-\u001f]/g,'');
  // PDF.js 항목 → 단어(공백 기준 분할, 가로 위치는 글자 수 비례). 쪽 위쪽이 y=0
  function itemsToWords(items,vt,fontName){
    // vt: PDF.js viewport.transform(scale 1) — 텍스트 항목 좌표는 용지 좌표라서 잘림선(CropBox) 기준 쪽 좌표로 바꿔야 렌더 화소와 맞는다
    vt=Array.isArray(vt)?vt:[1,0,0,-1,0,vt];
    const out=[];
    for(const it of items){
      const s=clean(it.str);if(!s.trim()||!it.transform)continue;
      const tx=it.transform[4],ty=it.transform[5],x0=vt[0]*tx+vt[2]*ty+vt[4],base=vt[1]*tx+vt[3]*ty+vt[5],h=it.height||Math.abs(it.transform[3])||0,w=it.width||0,n=s.length;
      const font=fontName?fontName(it.fontName):'';
      let pos=0;
      for(const part of s.split(/(\s+)/)){
        if(part&&!/^\s+$/.test(part)){out.push({t:part,x0:x0+w*pos/n,x1:x0+w*(pos+part.length)/n,y0:base-h,y1:base,h,font})}
        pos+=part.length;
      }
    }
    return out;
  }
  async function pageImage(page,scale,makeCanvas,pool,name){
    const vp=page.getViewport({scale}),c=slot(pool,name||'page',makeCanvas,Math.ceil(vp.width),Math.ceil(vp.height)),ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
    await page.render({canvasContext:ctx,viewport:vp,canvas:c}).promise;
    const d=ctx.getImageData(0,0,c.width,c.height);return {w:c.width,h:c.height,a:d.data,canvas:c};
  }
  // 문제 이미지: 영역을 잘라 파란(정답·해설) 글자·✓ 표시를 지운다. 반환 {canvas,leak}: leak=지운 뒤에도 남은 파란 화소 비율
  function cropProblem(img,region,makeCanvas,opt){
    const o=Object.assign({pad:4,slot:'crop'},opt||{}),x0=Math.max(0,Math.floor(region.left*img.w)-o.pad),x1=Math.min(img.w,Math.ceil(region.right*img.w)+o.pad),y0=Math.max(0,Math.floor(region.top*img.h)-o.pad),y1=Math.min(img.h,Math.ceil(region.bottom*img.h)+o.pad);
    const w=Math.max(1,x1-x0),h=Math.max(1,y1-y0),c=slot(o.pool,o.slot,makeCanvas,w,h),ctx=c.getContext('2d'),out=ctx.createImageData(w,h);
    let blueLeft=0,erased=0;
    // 1) 파란 기운 화소 표시 → 2) 2화소 번짐(옅은 가장자리까지) → 3) 어두운 글자(검정)는 보존하고 나머지를 흰색으로
    const mask=new Uint8Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const si=((y0+y)*img.w+x0+x)*4,r=img.a[si],g=img.a[si+1],b=img.a[si+2];if(b-r>10&&b-g>5)mask[y*w+x]=1}
    const R=o.grow==null?2:o.grow,grown=new Uint8Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(mask[y*w+x]){for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const yy=y+dy,xx=x+dx;if(yy>=0&&yy<h&&xx>=0&&xx<w)grown[yy*w+xx]=1}}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const si=((y0+y)*img.w+x0+x)*4,di=(y*w+x)*4,r=img.a[si],g=img.a[si+1],b=img.a[si+2],dark=r<110&&g<110&&b<110;
      if(grown[y*w+x]&&!dark){out.data[di]=out.data[di+1]=out.data[di+2]=255;out.data[di+3]=255;erased++}
      else{out.data[di]=r;out.data[di+1]=g;out.data[di+2]=b;out.data[di+3]=255;if(E.isBlue(r,g,b))blueLeft++}
    }
    ctx.putImageData(out,0,0);return {canvas:c,w,h,erased,leak:blueLeft/(w*h)};
  }
  // 지문(stem)이 있으면 지문 위, 문항 아래로 세로로 이어 붙인다
  function cropWithStem(img,item,makeCanvas,pool){
    const a=cropProblem(img,item.region,makeCanvas,{pool,slot:'a'});if(!item.stem)return a;
    const s=cropProblem(img,item.stem,makeCanvas,{pool,slot:'s'}),w=Math.max(a.w,s.w),h=s.h+a.h,c=slot(pool,'f',makeCanvas,w,h),ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(s.canvas,0,0);ctx.drawImage(a.canvas,0,s.h);
    return {canvas:c,w,h,erased:a.erased+s.erased,leak:(a.leak*a.w*a.h+s.leak*s.w*s.h)/(w*h)};
  }
  // 한 쪽 처리: 문항 번호 → 영역 → 정답 위치/글자/✓
  function analyzePage(words,img,page,opt){
    const o=opt||{},minH=o.numMinH||NUM_MIN_H;
    const nums=words.filter(w=>/^\d{4}$/.test(w.t)&&(w.y1-w.y0)>=minH).map(w=>({no:+w.t,x:w.x0/page.w,y:w.y0/page.h}));
    if(!nums.length)return {regions:[],items:[]};
    const regions=E.buildProblemRegions(nums);
    const bw=T.markBlueWords(words,img,page);
    const {boxes}=E.findBlueRegions(img.a,img.w,img.h,{cell:6,minRatio:0.015});
    const m=E.matchBlueToProblems(boxes,regions),ans=T.extractAnswers(regions,bw,page);
    // 묶음 문항 머리글 "[0008~0010] 세 다항식 …" — 첫 문항 위의 글 상자를 묶음 전체의 지문으로 연결한다
    const stems=[];
    for(const h of words){const m=/^\[(\d{4})[^\d\]]{1,2}(\d{4})\]$/.exec(h.t);if(!m)continue;
      const a=+m[1],b=+m[2],first=regions.find(r=>+r.problemNo===a);if(!first)continue;
      const col=first.left<0.5?[0,0.5]:[0.5,1],top=Math.max(0,(h.y0-2)/page.h),bottom=first.top;
      if(bottom>top)stems.push({a,b,box:{problemNo:'stem'+a,left:col[0],right:col[1],top,bottom}});
    }
    const items=regions.map((r,i)=>{
      const ch=T.detectChosenChoice(r,words,img,page),a=ans[i];
      const text=bw.filter(w=>!w.blue&&w.x0/page.w>=r.left&&w.x0/page.w<r.right&&w.y0/page.h>=r.top&&w.y0/page.h<r.bottom&&!/^\d{4}$/.test(w.t));
      const st=stems.find(x=>+r.problemNo>=x.a&&+r.problemNo<=x.b);
      return {problemNo:r.problemNo,region:r,stem:st?st.box:null,located:m.matches[i].status==='matched',answerText:a.answerText,shape:a.shape,choice:ch,cross:T.crossCheck(a,ch).status,problemWords:text};
    });
    return {regions,items};
  }
  // 전체 PDF. pdf: pdfjs 문서. opt: {makeCanvas, scale(분류·판정용, 기본 100/72), cropScale(문제 이미지용, 기본 2), fontRules, onProgress(done,total), keepCrops}
  async function extractPdf(pdf,opt){
    const o=Object.assign({scale:100/72,cropScale:2},opt||{}),pool={},items=[],pagesInfo=[],pagesWords=[];let t0=Date.now();
    const pn=pdf.numPages;
    for(let p=1;p<=pn;p++){
      if(o.pageList&&!o.pageList.includes(p))continue;
      const page=await pdf.getPage(p),vp=page.getViewport({scale:1}),pg={w:vp.width,h:vp.height};
      const tc=await page.getTextContent();
      const img=await pageImage(page,o.scale,o.makeCanvas,pool,'page');
      const fonts={};const fontName=id=>{if(id in fonts)return fonts[id];let n='';try{n=(page.commonObjs.has(id)&&page.commonObjs.get(id).name)||''}catch(_){}return fonts[id]=String(n).split('+').pop()};
      const words=itemsToWords(tc.items,vp.transform,fontName);
      const textChars=words.reduce((s,w)=>s+w.t.length,0);
      // 이미지 덮임: 페이지 전체가 한 장의 그림이면 스캔형 — 연산자 목록으로 큰 이미지 확인
      let imageCover=0;
      try{const ops=await page.getOperatorList(),OPS=(o.OPS)||{};const big=ops.fnArray.some((f,i)=>OPS.paintImageXObject&&f===OPS.paintImageXObject);imageCover=big&&textChars<120?1:(big?0.1:0)}catch(_){}
      pagesInfo.push({page:p,textChars,imageCover});pagesWords.push(words.map(w=>({t:w.t,x0:w.x0,y0:w.y0,x1:w.x1,y1:w.y1})));
      const r=analyzePage(words,img,pg,o);
      img.a=null;
      for(const it of r.items){it.page=p;it.pageW=pg.w;it.pageH=pg.h;items.push(it)}
      if(o.keepCrops&&r.items.length){
        const big=await pageImage(page,o.cropScale,o.makeCanvas,pool,'big');
        for(const it of r.items){const c=cropWithStem(big,it,o.makeCanvas,pool);it.crop=c.canvas;it.cropLeak=c.leak;it.cropErased=c.erased}
        big.a=null;
      }
      page.cleanup();if(p%4===0){try{await pdf.cleanup()}catch(_){}}
      if(o.onProgress)o.onProgress(p,pn);
    }
    return {items,pagesInfo,pagesWords,pdfType:T.classifyPdf(pagesInfo),ms:Date.now()-t0};
  }
  // 등록 단계: 한 쪽의 문제 이미지를 잘라 toBlob(canvas)로 바꿔 돌려준다(메모리를 쪽 단위로만 사용)
  async function cropPage(pdf,pageNo,items,opt){
    const o=Object.assign({cropScale:2},opt||{}),pool=o.pool||(o.pool={}),page=await pdf.getPage(pageNo),big=await pageImage(page,o.cropScale,o.makeCanvas,pool,'big'),out=[];
    for(const it of items.filter(x=>x.page===pageNo)){const c=cropWithStem(big,it,o.makeCanvas,pool);const blob=await o.toBlob(c.canvas);out.push({problemNo:it.problemNo,blob,leak:c.leak,w:c.w,h:c.h})}
    big.a=null;page.cleanup();try{await pdf.cleanup()}catch(_){}return out;
  }
  // 분류용 표본: 전체가 아니라 고르게 뽑은 몇 쪽만 읽는다(큰 스캔본을 통째로 읽지 않기 위해)
  async function sampleClassify(pdf,n){
    const pn=pdf.numPages,pick=[];for(let i=0;i<Math.min(n||12,pn);i++)pick.push(1+Math.floor(i*(pn-1)/Math.max(1,Math.min(n||12,pn)-1||1)));
    const infos=[];
    for(const p of [...new Set(pick)]){const page=await pdf.getPage(p),tc=await page.getTextContent(),chars=tc.items.reduce((s,i)=>s+clean(i.str).length,0);let cover=0;
      try{const ops=await page.getOperatorList(),OPS=(opt0.OPS)||{};if(OPS.paintImageXObject&&ops.fnArray.some(f=>f===OPS.paintImageXObject))cover=chars<120?1:0.1}catch(_){}
      infos.push({page:p,textChars:chars,imageCover:cover});page.cleanup()}
    return T.classifyPdf(infos);
  }
  let opt0={};
  function setOps(OPS){opt0={OPS}}
  const api={cropPage,sampleClassify,setOps,itemsToWords,pageImage,cropProblem,cropWithStem,analyzePage,extractPdf,NUM_MIN_H};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmTextbookPdfjs=api;
})(typeof self!=='undefined'?self:this);
