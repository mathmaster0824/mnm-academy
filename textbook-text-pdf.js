'use strict';
/* 텍스트형 PDF 등록 보조 — 순수 함수(브라우저·Node 공용), 유료 AI·네트워크·운영 데이터 접근 없음.
 * words: [{t,x0,y0,x1,y1}] (쪽 좌표 pt, PDF.js 텍스트 항목 또는 pdftotext -bbox 단어), img: {w,h,a:RGBA}, page:{w,h} */
(function(root){
  const E=(typeof require!=='undefined'&&typeof module!=='undefined')?require('./textbook-extract-rules.js'):root.MnmTextbookExtract;
  const isBlue=E.isBlue;
  // 1) PDF 유형 자동 판별 — 쪽별: 글자 수(textChars)와 이미지 덮임 비율(imageCover 0~1)
  function classifyPage(p){
    if((p.textChars||0)>=30)return (p.imageCover||0)>0.85&&(p.textChars||0)<120?'scan':'text';
    return (p.imageCover||0)>0.5?'scan':'blank';
  }
  function classifyPdf(pages){
    const kinds=pages.map(classifyPage),n=kinds.filter(k=>k!=='blank').length||1;
    const text=kinds.filter(k=>k==='text').length,scan=kinds.filter(k=>k==='scan').length;
    const type=text/n>=0.9?'text':scan/n>=0.9?'scan':'mixed';
    return {type,text,scan,blank:kinds.length-text-scan,pages:kinds.length,scanPages:kinds.map((k,i)=>k==='scan'?i+1:0).filter(Boolean)};
  }
  // 2) 단어 단위 파란색 판정 — 단어 상자 안 파란 픽셀 비율
  function blueRatioIn(img,page,r){
    const sx=img.w/page.w,sy=img.h/page.h,x0=Math.max(0,Math.floor(r.x0*sx)),x1=Math.min(img.w,Math.ceil(r.x1*sx)),y0=Math.max(0,Math.floor(r.y0*sy)),y1=Math.min(img.h,Math.ceil(r.y1*sy));
    let n=0,t=0;for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){t++;const i=(y*img.w+x)*4;if(isBlue(img.a[i],img.a[i+1],img.a[i+2]))n++}
    return t?n/t:0;
  }
  function markBlueWords(words,img,page,min){const m=min==null?0.02:min;return words.map(w=>Object.assign({},w,{blue:blueRatioIn(img,page,w)>=m}))}
  // 글꼴 지수 규칙: 이 교재 글꼴은 위첨자를 # @ 등으로 내보낸다(교재별 규칙으로 저장) — 원본 이미지는 항상 함께 보존
  const SUP_DEFAULT={'#':'^3','@':'^2','!':'^1','$':'^4'};
  function normalizeMathText(s,sup){
    const m=sup||SUP_DEFAULT;return String(s||'').replace(/[#@!$]/g,c=>m[c]).replace(/[{}]/g,c=>c==='{'?'(':')').replace(/\s+/g,' ').replace(/\s+\^/g,'^').trim();
  }
  // 글꼴별 위첨자 규칙(scripts/learn-font-map.py 가 글리프 모양으로 학습): fontRules = {NPIE:{'#':{sup:'3'},...}}
  function normalizeByFont(text,fontFamily,fontRules){const m=fontRules&&fontRules[String(fontFamily||'').split('+').pop()];if(!m)return String(text||'').trim();return String(text||'').replace(/ ?([^\s])/g,(a,c)=>m[c]?'^'+m[c].sup:a).replace(/\^(\d)\^(\d)/g,'^$1$2').replace(/[{}]/g,c=>c==='{'?'(':')').replace(/\s+/g,' ').trim()}
  const CH='①②③④⑤';
  function answerShape(t){
    const s=String(t||'').trim();if(!s)return 'empty';
    if(/^[①②③④⑤]$|^[1-5]$/.test(s))return 'choice';
    if(/√/.test(s))return 'radical';
    if(/\^|[xyabcn]/.test(s)&&/[+\-=]/.test(s))return 'expression';
    if(/\//.test(s)||/분수/.test(s))return 'fraction';
    if(/^-?\d+(\.\d+)?(개|명|번|°|cm|m)?$/.test(s))return 'number';
    if(/[ㄱ-힣]/.test(s))return 'text';
    return 'other';
  }
  // 3) 문항별 파란 단어 모으기 → 정답 내용(L1). regions: buildProblemRegions 결과(정규화), 단어는 쪽 pt 좌표
  function extractAnswers(regions,words,page,opt){
    const o=Object.assign({sup:null},opt||{});
    return regions.map(r=>{
      const inside=words.filter(w=>w.blue&&!/^\d{4}$/.test(w.t)&&((w.x0+w.x1)/2/page.w)>=r.left&&((w.x0+w.x1)/2/page.w)<=r.right&&((w.y0+w.y1)/2/page.h)>=r.top&&((w.y0+w.y1)/2/page.h)<=r.bottom)
        .sort((a,b)=>Math.round(a.y0/4)-Math.round(b.y0/4)||a.x0-b.x0);
      const raw=inside.map(w=>w.t).join(' '),text=normalizeMathText(raw,o.sup);
      return {problemNo:r.problemNo,answerRaw:raw,answerText:text,shape:answerShape(text),words:inside.length};
    });
  }
  // 객관식 ✓: 선택지 번호 단어 왼쪽(14pt) 안의 파란 픽셀 → 고른 선택지. 선택지 내용은 번호 뒤 같은 줄 단어
  function detectChosenChoice(region,words,img,page){
    const nums=words.filter(w=>CH.includes(w.t)&&w.t.length===1&&((w.x0+w.x1)/2/page.w)>=region.left&&((w.x0+w.x1)/2/page.w)<=region.right&&((w.y0+w.y1)/2/page.h)>=region.top&&((w.y0+w.y1)/2/page.h)<=region.bottom);
    if(nums.length<2)return null;
    let best=null;
    for(const n of nums){const r=blueRatioIn(img,page,{x0:n.x0-16,x1:n.x0-1,y0:n.y0,y1:n.y1});if(r>0.03&&(!best||r>best.r))best={r,choice:CH.indexOf(n.t)+1,word:n}}
    if(!best)return {choices:nums.length,chosen:0};
    const line=words.filter(w=>!w.blue&&Math.abs((w.y0+w.y1)/2-(best.word.y0+best.word.y1)/2)<5&&w.x0>best.word.x1-1&&w.x0<best.word.x1+170).sort((a,b)=>a.x0-b.x0);
    return {choices:nums.length,chosen:best.choice,chosenText:normalizeMathText(line.map(w=>w.t).join(' '))};
  }
  // 4) 자동 교차검증(L2): 고른 선택지의 내용이 파란 해설 안에 나타나는지(객관식 한정)
  const sq=s=>String(s||'').replace(/[\s()]/g,'');
  function crossCheck(ans,choice){
    if(!choice||!choice.chosen)return {status:'none'};
    if(!choice.chosenText)return {status:'none'};
    const ct=sq(choice.chosenText);if(ct.length<2)return {status:'none'};
    return sq(ans.answerText).includes(ct)?{status:'agree'}:{status:'unknown'};
  }
  // 5) 검증 표본: 형태별 균등 간격 N개(기본 3) — 원장에게는 이 표본만 원본·추출 결과 나란히 보인다
  function pickSample(items,perShape){
    const k=perShape==null?3:perShape,by={};
    items.forEach(it=>{(by[it.shape]=by[it.shape]||[]).push(it)});
    const out=[];for(const shape of Object.keys(by).sort()){const L=by[shape];if(shape==='empty'){L.forEach(x=>out.push(Object.assign({},x,{reason:'정답 없음'})));continue}
      const n=Math.min(k,L.length);for(let i=0;i<n;i++)out.push(Object.assign({},L[Math.floor((i+0.5)*L.length/n)],{reason:'형태 대표: '+shape}))}
    return out;
  }
  // 검증 현황: 위치 연결 ≠ 내용 추출 ≠ 자동 교차검증 ≠ 표본 확인 ≠ 전수 확인
  function verificationSummary(items){
    const t=items.length,c=f=>items.filter(f).length;
    return {total:t,located:c(i=>i.located),contentExtracted:c(i=>i.answerText),autoVerified:c(i=>i.cross==='agree'),sampleChecked:c(i=>i.sample==='ok'),sampleFailed:c(i=>i.sample==='bad'),fullyVerified:c(i=>i.verified===true)};
  }
  // 정답 안전성: 위치 연결·표본 확인만으로는 자동채점 허용하지 않는다.
  //  - choice-mark: 객관식에서 책의 ✓ 표시로 고른 번호(수식 글꼴과 무관) → 허용
  //  - cross-agree: 고른 선택지 내용이 해설과 일치 → 허용
  //  - verified: 원장이 이 문항을 직접 확인 → 허용
  //  - 그 외(unverified): 문제저장소에는 검수 대기로 보존하고 자동채점은 막는다. 표본 확인(sample-ok)도 허용 근거가 아니다.
  function answerSafety(item){
    const base={extracted:item.answerText||'',cross:item.cross||'none',imageKey:item.answerImageKey||''};
    if(item.verified===true)return Object.assign(base,{verify:'verified',autoGradeAllowed:true,basis:'원장 확인'});
    if(item.cross==='agree'){const ch=item.choice&&item.choice.chosen>0&&item.choice.choices>=4;return Object.assign(base,ch?{answer:String(item.choice.chosen)}:{},{verify:'cross-agree',autoGradeAllowed:true,basis:'선택지·해설 일치'})}
    if(item.choice&&item.choice.chosen>0&&item.choice.choices>=4)return Object.assign(base,{verify:'choice-mark',autoGradeAllowed:true,answer:String(item.choice.chosen),basis:'✓ 표시 선택지(객관식 번호)'});
    return Object.assign(base,{verify:item.answerText?'unverified':'missing',autoGradeAllowed:false,basis:item.answerText?'추출 글자 미검증':'정답 없음'});
  }
  // 6) 내용 기반 중복 검사
  function normPageText(words){return words.map(w=>w.t).join('').replace(/[\s\x00-\x1f]/g,'').replace(/[0-9]{1,4}(?=쪽)/g,'')}
  function fnv(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(16)}
  function bookFingerprint(pagesWords,problemNos){
    const ph=pagesWords.map(w=>fnv(normPageText(w)));
    const sh=new Set();pagesWords.forEach(w=>{const s=normPageText(w);for(let i=0;i+24<=s.length;i+=24)sh.add(fnv(s.slice(i,i+24)))});
    return {pages:pagesWords.length,pageHashes:ph,shingles:[...sh],problemNos:problemNos||[],bookHash:fnv(ph.join('|'))};
  }
  function jaccard(a,b){const A=new Set(a),B=new Set(b);let i=0;for(const x of A)if(B.has(x))i++;const u=A.size+B.size-i;return u?i/u:0}
  // 판정: duplicate(내용 동일) / revision(같은 계열 개정·증보로 보임 — 중복 처리 안 함) / different
  function compareBooks(a,b,opt){
    const o=Object.assign({dup:0.97,rev:0.5},opt||{});
    if(a.bookHash===b.bookHash)return {verdict:'duplicate',score:1,reason:'쪽 내용 지문 전체 일치'};
    const s=jaccard(a.shingles,b.shingles),pn=jaccard(a.problemNos,b.problemNos),same=a.pages===b.pages;
    if(s>=o.dup&&same&&pn>=0.99)return {verdict:'duplicate',score:s,reason:'글 내용 '+Math.round(s*100)+'% 일치, 쪽 수·문항 번호 동일'};
    if(s>=o.rev||(pn>=0.8&&s>=0.2))return {verdict:'revision',score:s,reason:'내용이 상당 부분 같지만 쪽 수·문항·글이 달라 개정판/유사 교재로 보류'};
    return {verdict:'different',score:s,reason:'내용 다름'};
  }
  const api={normalizeByFont,answerSafety,classifyPage,classifyPdf,blueRatioIn,markBlueWords,normalizeMathText,answerShape,extractAnswers,detectChosenChoice,crossCheck,pickSample,verificationSummary,bookFingerprint,compareBooks,jaccard,fnv};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmTextbookTextPdf=api;
})(typeof self!=='undefined'?self:this);
