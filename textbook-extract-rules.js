'use strict';
/* 교재 추출 보조 모듈 — 유료 AI 없이 코드로만 처리 (브라우저·Node 공용).
 * 1) 파란색 정답 위치 분석  2) 문항 영역과 정답 매칭  3) 편집 구조 지문  4) 교재별 규칙 저장소(유사 구조 재활용)
 * 이 파일은 순수 함수만 포함한다: 운영 데이터·네트워크·AI에 접근하지 않는다. */
(function(root){
  const isBlue=(r,g,b)=>b>=120&&b-r>=55&&b-g>=25&&r<=120;
  // rgba: Uint8ClampedArray, 격자 셀 단위로 파란 픽셀 밀도를 구해 연결 요소(8방향)를 상자로 묶는다. 좌표는 0~1 정규화.
  function findBlueRegions(rgba,w,h,opt){
    const o=Object.assign({cell:8,minRatio:0.04,minCells:1,gap:1},opt||{});
    const cw=Math.ceil(w/o.cell),ch=Math.ceil(h/o.cell),on=new Uint8Array(cw*ch);
    for(let cy=0;cy<ch;cy++)for(let cx=0;cx<cw;cx++){
      let n=0,t=0;const y1=Math.min(h,(cy+1)*o.cell),x1=Math.min(w,(cx+1)*o.cell);
      for(let y=cy*o.cell;y<y1;y++)for(let x=cx*o.cell;x<x1;x++){t++;const i=(y*w+x)*4;if(rgba[i+3]>128&&isBlue(rgba[i],rgba[i+1],rgba[i+2]))n++}
      if(t&&n/t>=o.minRatio)on[cy*cw+cx]=1;
    }
    const seen=new Uint8Array(cw*ch),boxes=[],g=o.gap;
    for(let s=0;s<on.length;s++){
      if(!on[s]||seen[s])continue;
      const st=[s];seen[s]=1;let x0=cw,y0=ch,x1=-1,y1=-1,cells=0;
      while(st.length){const k=st.pop(),x=k%cw,y=(k-x)/cw;cells++;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
        for(let dy=-g;dy<=g;dy++)for(let dx=-g;dx<=g;dx++){const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=cw||ny>=ch)continue;const q=ny*cw+nx;if(on[q]&&!seen[q]){seen[q]=1;st.push(q)}}}
      if(cells>=o.minCells)boxes.push({left:x0*o.cell/w,top:y0*o.cell/h,right:Math.min(1,(x1+1)*o.cell/w),bottom:Math.min(1,(y1+1)*o.cell/h),cells});
    }
    const ratio=on.reduce((a,b)=>a+b,0)/on.length;
    return {boxes:boxes.sort((a,b)=>a.top-b.top||a.left-b.left),blueRatio:ratio};
  }
  // 문항 영역(정규화 상자 + problemNo)에 파란 상자를 연결. 중심이 영역 안이면 그 문항, 없으면 같은 단에서 바로 위 문항.
  function matchBlueToProblems(blue,problems){
    const res=problems.map(p=>({problemNo:p.problemNo,blue:[]})),orphans=[];
    for(const b of blue){
      const cx=(b.left+b.right)/2,cy=(b.top+b.bottom)/2;
      let idx=problems.findIndex(p=>cx>=p.left&&cx<=p.right&&cy>=p.top&&cy<=p.bottom);
      if(idx<0){let best=-1,bd=1e9;problems.forEach((p,i)=>{if(cx>=p.left-0.02&&cx<=p.right+0.02&&p.top<=cy){const d=cy-p.top;if(d<bd){bd=d;best=i}}});idx=best}
      if(idx<0)orphans.push(b);else res[idx].blue.push(b);
    }
    // 정답이 한 개도 안 잡힌 문항 = 확정하지 않고 '정답 미확인'으로 남긴다
    return {matches:res.map(r=>({problemNo:r.problemNo,answerBoxes:r.blue,status:r.blue.length?'matched':'unmatched'})),orphans};
  }
  // 문항 번호 위치(정규화 좌표)로 문항 영역 만들기. 단(column) 경계는 colSplits(0~1, 예: [0.5])로 주고,
  // 같은 줄(세로 위치가 비슷한)에 번호가 여러 개면 가로로 나눈다(예: 행렬 문제 1115·1116처럼 한 줄 2~3개).
  function buildProblemRegions(numbers,opt){
    const o=Object.assign({colSplits:[0.5],rowTol:0.008,topPad:0.004,bottom:0.955},opt||{});
    const edges=[0].concat(o.colSplits,[1]),out=[];
    for(let c=0;c<edges.length-1;c++){
      const cl=edges[c],cr=edges[c+1];
      const L=numbers.filter(n=>n.x>=cl&&n.x<cr).sort((a,b)=>a.y-b.y||a.x-b.x);
      const rows=[];for(const n of L){const r=rows[rows.length-1];if(r&&Math.abs(n.y-r[0].y)<=o.rowTol)r.push(n);else rows.push([n])}
      rows.forEach((row,ri)=>{
        const top=Math.max(0,row[0].y-o.topPad),bot=ri+1<rows.length?rows[ri+1][0].y-o.topPad:o.bottom;
        row.sort((a,b)=>a.x-b.x).forEach((n,k)=>{
          const left=k===0?cl:n.x-0.01,right=k+1<row.length?row[k+1].x-0.01:cr; // 정답은 번호의 오른쪽에 놓이므로 다음 번호 직전까지를 이 문항으로 본다
          out.push({problemNo:String(n.no),left,right,top,bottom:bot});
        });
      });
    }
    return out;
  }
  // 편집 구조 지문: 쪽 비율, 단 수, 번호 모양, 정답표 유무, 파란 글자 비율 구간
  function structureFingerprint(f){
    const ar=f.pageW&&f.pageH?Math.round(f.pageW/f.pageH*100)/100:0;
    const br=f.blueRatio>=0.02?'blue-high':f.blueRatio>=0.002?'blue-low':'blue-none';
    return {aspect:ar,columns:f.columns||1,numberStyle:f.numberStyle||'unknown',answerTable:!!f.answerTable,blue:br,
      key:[ar.toFixed(2),f.columns||1,f.numberStyle||'unknown',f.answerTable?'tbl':'inline',br].join('|')};
  }
  function similarity(a,b){
    let s=0;if(Math.abs(a.aspect-b.aspect)<=0.03)s+=0.3;if(a.columns===b.columns)s+=0.25;if(a.numberStyle===b.numberStyle)s+=0.2;
    if(a.answerTable===b.answerTable)s+=0.15;if(a.blue===b.blue)s+=0.1;return Math.round(s*100)/100;
  }
  // 규칙 저장소: 교재명만 보고 적용하지 않고 구조 지문이 같거나 충분히 비슷할 때만 재활용(개정판 차이 확인).
  class RuleStore{
    constructor(rules){this.rules=Array.isArray(rules)?rules.slice():[]}
    find(fp,minSim){
      const min=minSim==null?0.85:minSim;let best=null;
      for(const r of this.rules){const sim=r.fingerprint.key===fp.key?1:similarity(fp,r.fingerprint);if(sim>=min&&(!best||sim>best.sim))best={rule:r,sim,exact:sim===1}}
      return best;
    }
    save(fp,params,meta){
      const i=this.rules.findIndex(r=>r.fingerprint.key===fp.key);
      const rule={fingerprint:fp,params:params||{},series:(meta&&meta.series)||'',note:(meta&&meta.note)||'',version:(i>=0?this.rules[i].version+1:1),updatedAt:new Date().toISOString(),hits:i>=0?this.rules[i].hits:0};
      if(i>=0)this.rules[i]=rule;else this.rules.push(rule);return rule;
    }
    recordHit(key){const r=this.rules.find(x=>x.fingerprint.key===key);if(r)r.hits++}
    toJSON(){return this.rules}
  }
  // 오류 기록: AI 재분석 대신 유형·위치를 남겨 기술 담당이 규칙을 고치게 한다.
  function errorRecord(kind,detail){return {kind,page:detail.page||null,problemNo:detail.problemNo||'',note:String(detail.note||'').slice(0,300),at:new Date().toISOString(),aiCalls:0}}
  // 규칙 영구 저장: Firestore 호환 db(db.collection('textbookRules').doc(id).get/set)에 저장·복원. 교재별 문서 1개.
  const ruleDocId=fp=>String(fp.key).replace(/[^0-9A-Za-z가-힣|._-]/g,'_').replace(/\|/g,'__');
  async function saveRules(db,store){const c=db.collection('textbookRules');for(const r of store.toJSON())await c.doc(ruleDocId(r.fingerprint)).set(JSON.parse(JSON.stringify(r)));return store.rules.length}
  async function loadRules(db){const snap=await db.collection('textbookRules').get();const list=[];snap.forEach?snap.forEach(d=>list.push(d.data())):snap.docs.forEach(d=>list.push(d.data()));return new RuleStore(list)}
  const api={saveRules,loadRules,ruleDocId,findBlueRegions,matchBlueToProblems,buildProblemRegions,structureFingerprint,similarity,RuleStore,errorRecord,isBlue};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmTextbookExtract=api;
})(typeof self!=='undefined'?self:this);
