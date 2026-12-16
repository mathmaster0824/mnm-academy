'use strict';
/* 교재 일괄 등록 오케스트레이션 — 순수 로직(의존성 주입). 총괄비서·교무행정 담당이 같은 함수를 호출한다.
 * 한 권이 실패해도 다음 권을 계속 처리하고, 처리 못 한 교재는 대기 목록에 남겨 다시 첨부하지 않게 한다. 유료 AI 호출 없음(aiCalls=0 고정). */
(function(root){
  const T=(typeof require!=='undefined'&&typeof module!=='undefined')?require('./textbook-text-pdf.js'):root.MnmTextbookTextPdf;
  const DEFAULT_GATE={minLocated:0.98,maxEmptyAnswer:0.05,maxMissingNumbers:0};
  // 번호 연속성 점검: 첫 번호~마지막 번호 사이 빠진 번호와 중복
  function checkNumbers(nos){
    const v=nos.map(Number).filter(Number.isFinite),set=new Set(v),dups=v.length-set.size;
    if(!v.length)return {ok:false,count:0,missing:[],dups:0};
    const lo=Math.min(...v),hi=Math.max(...v),missing=[];for(let i=lo;i<=hi;i++)if(!set.has(i))missing.push(i);
    return {ok:!missing.length&&!dups,count:set.size,lo,hi,missing,dups};
  }
  function qualityGate(items,gate){
    const g=Object.assign({},DEFAULT_GATE,gate||{}),n=items.length,issues=[];
    if(!n)return {pass:false,issues:['문항을 찾지 못함']};
    const nc=checkNumbers(items.map(i=>i.problemNo));if(nc.missing.length>g.maxMissingNumbers||nc.dups)issues.push('번호 누락 '+nc.missing.length+'개'+(nc.dups?', 중복 '+nc.dups+'개':''));
    const loc=items.filter(i=>i.located).length/n;if(loc<g.minLocated)issues.push('정답 위치 연결 '+Math.round(loc*100)+'%');
    const emp=items.filter(i=>i.shape==='empty').length/n;if(emp>g.maxEmptyAnswer)issues.push('정답 내용 없음 '+Math.round(emp*100)+'%');
    return {pass:!issues.length,issues,numbers:nc,locatedRatio:loc,emptyRatio:emp};
  }
  // files: [{id,name,...}]; deps: {fingerprint(f),registered:[{id,title,fp}],classify(f),extract(f),register(f,result),saveRule?(f,result)}
  async function processBatch(files,deps,opt){
    const out={results:[],pending:[],aiCalls:0,startedAt:new Date().toISOString()};
    const seen=(deps.registered||[]).slice();
    for(const f of files){
      const r={id:f.id,name:f.name,status:'',reason:'',steps:[]};const t0=Date.now();
      try{
        r.steps.push('접수');
        const fp=await deps.fingerprint(f);r.steps.push('중복 검사');
        let dupOf=null,similar=null;
        for(const s of seen){const c=T.compareBooks(fp,s.fp);if(c.verdict==='duplicate'){dupOf=s;r.cmp=c;break}if(c.verdict==='revision'&&!similar){similar=s;r.cmp=c}}
        if(dupOf){r.status='중복';r.reason='이미 등록된 교재와 내용이 같음: '+(dupOf.title||dupOf.id)+' ('+r.cmp.reason+')';r.ms=Date.now()-t0;out.results.push(r);continue}
        const cls=await deps.classify(f);r.pdfType=cls.type;r.steps.push('유형 판별: '+cls.type);
        if(cls.type!=='text'){r.status='대기';r.reason=(cls.type==='scan'?'스캔형':'혼합형')+' PDF — 스캔 처리 고도화 후 자동 처리(다시 첨부할 필요 없음)';r.queue='scan';out.pending.push({id:f.id,name:f.name,queue:'scan',reason:r.reason});r.ms=Date.now()-t0;out.results.push(r);continue}
        const ex=await deps.extract(f);r.steps.push('문항 추출 '+ex.items.length+'개');
        const gate=qualityGate(ex.items,opt&&opt.gate);r.gate=gate;r.steps.push('자동 검수: '+(gate.pass?'통과':'보류'));
        if(similar&&!(opt&&opt.allowRevision)){r.status='대기';r.reason='개정판/유사 교재 가능성: '+(similar.title||similar.id)+' — 중복 처리하지 않고 확인 대기';r.queue='review';out.pending.push({id:f.id,name:f.name,queue:'review',reason:r.reason});r.ms=Date.now()-t0;out.results.push(r);continue}
        if(!gate.pass){r.status='대기';r.reason='자동 검수 보류: '+gate.issues.join(' / ');r.queue='review';out.pending.push({id:f.id,name:f.name,queue:'review',reason:r.reason,issues:gate.issues});r.ms=Date.now()-t0;out.results.push(r);continue}
        const reg=await deps.register(f,ex);r.steps.push('문제저장소 등록');
        if(deps.saveRule&&ex.rule){await deps.saveRule(f,ex);r.steps.push('추출 규칙 저장')}
        seen.push({id:f.id,title:reg&&reg.title||f.name,fp});
        const sample=T.pickSample(ex.items,3);
        r.status='등록';r.reason='정답 내용은 표본 '+sample.length+'개 확인 전까지 전수 검증이 아님';r.registered=reg;r.sample=sample.map(s=>s.problemNo);
        r.verification=T.verificationSummary(ex.items);
      }catch(e){r.status='대기';r.reason='처리 중 오류: '+String((e&&e.message)||e).slice(0,160);r.queue='error';out.pending.push({id:f.id,name:f.name,queue:'error',reason:r.reason})}
      r.ms=Date.now()-t0;out.results.push(r);
    }
    out.finishedAt=new Date().toISOString();
    out.summary={total:files.length,registered:out.results.filter(r=>r.status==='등록').length,duplicate:out.results.filter(r=>r.status==='중복').length,pending:out.pending.length};
    return out;
  }
  const api={checkNumbers,qualityGate,processBatch,DEFAULT_GATE};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmTextbookBatch=api;
})(typeof self!=='undefined'?self:this);
