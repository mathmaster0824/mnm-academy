'use strict';
/* 정답 종류별 채점 기준(problemKeys.answerSpec). 결과: 'correct' | 'wrong' | 'pending'
 * 확실할 때만 O/X를 매긴다. 값은 같은데 꼴이 다르거나 읽지 못한 답은 'pending'(확인중)으로 남겨 원장이 정한다.
 *  number     정수·분수·소수. 값이 같으면 정답. 약분하지 않은 분수·대분수처럼 꼴이 다르면 확인중
 *  choice     선택지 번호 묶음. 순서와 무관하게 전부 맞아야 정답(하나라도 빠지거나 더하면 오답)
 *  labelSet   ㄱ·ㄴ·ㄷ 고르기. 채점 방식은 choice와 같다
 *  expression 수식·순서쌍 등. 적은 글자까지 같으면 정답, 아니면 확인중(식의 같고 다름은 기계가 단정하지 않는다) */
(function(root){
  const base=v=>String(v??'').trim().replace(/\s+/g,'').replace(/[\u2460-\u2469]/g,c=>String(c.charCodeAt(0)-0x2460+1)+',')
    .replace(/[\uFF10-\uFF19]/g,c=>String(c.charCodeAt(0)-0xFF10)).replace(/[−–—﹣－]/g,'-').replace(/[／∕⁄]/g,'/').replace(/，/g,',').replace(/．/g,'.').replace(/＋/g,'+');
  const gcd=(a,b)=>b?gcd(b,a%b):a;
  // {n,d,plain}: plain=false 는 약분이 덜 된 분수처럼 답의 꼴을 사람이 봐야 하는 경우
  function readNumber(text){
    const t=base(text).replace(/,$/,'').replace(/^\+/,'');let m;
    if(/^-?\d{1,3}(,\d{3})+$/.test(t))return readNumber(t.replace(/,/g,''));
    if(/^-?\d{1,15}$/.test(t))return {n:Number(t),d:1,plain:true};
    if((m=/^(-?)(\d{1,9})\/(-?)(\d{1,9})$/.exec(t))){
      let n=Number(m[2]),d=Number(m[4]);if(!d)return null;
      const g=gcd(n,d),sign=(m[1]?-1:1)*(m[3]?-1:1);return {n:sign*n/g||0,d:d/g,plain:g===1&&d>1&&!m[3]};
    }
    if((m=/^(-?)(\d{1,9})\.(\d{1,6})$/.exec(t))){const d=10**m[3].length,n=Number(m[2]+m[3]),g=gcd(n,d);return {n:(m[1]?-n:n)/g||0,d:d/g,plain:true};}
    return null;
  }
  function readSet(text,allowed){
    const t=base(text).replace(/번/g,',').replace(/[·、;]/g,',');
    const parts=t.split(',').filter(Boolean);if(!parts.length)return null;
    const items=parts.every(x=>allowed.test(x))?parts:/^[ㄱ-ㅎ]+$/.test(t)?[...t]:null;
    return items&&new Set(items);
  }
  const KINDS=['number','choice','labelSet','expression'];
  // 기준 자체가 올바른지. 등록 전에 반드시 확인한다. 문제가 없으면 ''
  function specError(spec,type){
    if(!spec||!KINDS.includes(spec.kind))return '채점 기준 종류를 알 수 없습니다.';
    if(spec.kind==='number'){const n=readNumber(spec.value);return !n?'숫자 정답을 읽을 수 없습니다.':n.plain?'':'정답 분수가 약분되지 않았습니다.';}
    if(spec.kind==='expression')return base(spec.value)?'':'정답이 비어 있습니다.';
    const list=Array.isArray(spec.value)?spec.value.map(String):[],ok=spec.kind==='choice'?/^[1-5]$/:/^[ㄱ-ㅎ]$/;
    if(!list.length||!list.every(v=>ok.test(v))||new Set(list).size!==list.length)return '고르는 정답이 올바르지 않습니다.';
    return type==='mc'&&list.length>1?'답이 여러 개인 문항은 하나만 고르는 객관식으로 등록할 수 없습니다.':'';
  }
  function grade(spec,answer){
    if(specError(spec))return 'pending';
    if(!base(answer))return 'pending';
    if(spec.kind==='number'){
      const key=readNumber(spec.value);let given=readNumber(answer);
      if(!given&&spec.unit){const t=base(answer),u=base(spec.unit);if(t.endsWith(u))given=readNumber(t.slice(0,-u.length));}
      if(!given)return 'pending';
      if(given.n!==key.n||given.d!==key.d)return 'wrong';
      return given.plain?'correct':'pending';
    }
    if(spec.kind==='expression')return base(answer)===base(spec.value)?'correct':'pending';
    const given=readSet(answer,spec.kind==='choice'?/^[1-5]$/:/^[ㄱ-ㅎ]$/);
    if(!given)return 'pending';
    return given.size===spec.value.length&&spec.value.every(v=>given.has(String(v)))?'correct':'wrong';
  }
  const api={grade,specError,readNumber};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmAnswerGrading=api;
})(typeof self!=='undefined'?self:this);
