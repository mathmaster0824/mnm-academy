'use strict';
/* 정답 종류별 채점 기준(problemKeys.answerSpec). 결과: 'correct' | 'wrong' | 'pending'
 * 확실할 때만 O/X를 매긴다. 값은 같은데 꼴이 다르거나 읽지 못한 답은 'pending'(확인중)으로 남겨 원장이 정한다.
 *  number     정수·분수·소수. 값이 같으면 정답. 약분하지 않은 분수·대분수처럼 꼴이 다르면 확인중
 *             unit: 붙여 써도 되는 단위. unitRequired:true(문제가 단위를 알려 주지 않아 꼭 써야 하는 문항)면 단위 없는 답은 확인중 + '단위 누락'
 *  choice     선택지 번호 묶음. 답이 여럿이면 unordered:true(순서가 의미 없음을 확인한 문항)일 때만 순서 무관으로 채점
 *  labelSet   ㄱ·ㄴ·ㄷ 고르기. 채점 방식은 choice와 같다
 *  numberSet  두 근처럼 순서가 의미 없는 수 여러 개. unordered:true 필수
 *  tuple      순서쌍 (a, b)·⑴⑵ 답·"차례로" 답. 자리까지 같아야 정답, 순서가 바뀌면 오답
 *  tupleSet   순서쌍 여러 개. 순서쌍끼리의 차례는 무관, 순서쌍 안의 자리는 구분. unordered:true 필수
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
  const num=x=>{const n=readNumber(x);return n&&{key:n.n+'/'+n.d,plain:n.plain}};
  // '-2, 2' 또는 '(-2, 2)' → 수 목록. 못 읽으면 null
  function readList(text){const t=base(text).replace(/^\((.*)\)$/,'$1');if(/[()]/.test(t))return null;const v=t.split(',').map(num);return v.length>1&&v.every(Boolean)?v:null}
  function readTuples(text){const t=base(text);if(!/^\([^()]+\)(,?\([^()]+\))*$/.test(t))return null;const v=t.match(/\([^()]+\)/g).map(readList);return v.every(Boolean)?v:null}
  const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
  const KINDS=['number','choice','labelSet','numberSet','tuple','tupleSet','expression'],LISTS=['numberSet','tuple','tupleSet'];
  // 기준값(배열)을 읽는다. 수는 문자열로 적는다: tuple ["-2","2"], tupleSet [["-2","2"],["2","-2"]]
  const keyList=v=>Array.isArray(v)&&v.length?v.map(num):null;
  // 기준 자체가 올바른지. 등록 전에 반드시 확인한다. 문제가 없으면 ''
  function specError(spec,type){
    if(!spec||!KINDS.includes(spec.kind))return '채점 기준 종류를 알 수 없습니다.';
    if(spec.unitRequired&&(spec.kind!=='number'||!base(spec.unit)))return '필수 단위가 적혀 있지 않습니다.';
    if(spec.kind==='number'){const n=readNumber(spec.value);return !n?'숫자 정답을 읽을 수 없습니다.':n.plain?'':'정답 분수가 약분되지 않았습니다.';}
    if(spec.kind==='expression')return base(spec.value)?'':'정답이 비어 있습니다.';
    if(LISTS.includes(spec.kind)){
      const sets=spec.kind==='tupleSet'?(Array.isArray(spec.value)?spec.value:[]).map(keyList):[keyList(spec.value)];
      if(!sets.length||!sets.every(s=>s&&s.length>1&&s.every(x=>x&&x.plain)))return '여러 개인 숫자 정답을 읽을 수 없습니다.';
      if(spec.kind!=='tuple'&&spec.unordered!==true)return '순서가 의미 없는 문항인지 확인되지 않았습니다.';
      if(spec.kind==='tuple'&&spec.unordered)return '순서쌍은 순서 무관으로 채점할 수 없습니다.';
      return type==='mc'?'객관식에는 쓸 수 없는 기준입니다.':'';
    }
    const list=Array.isArray(spec.value)?spec.value.map(String):[],ok=spec.kind==='choice'?/^[1-5]$/:/^[ㄱ-ㅎ]$/;
    if(!list.length||!list.every(v=>ok.test(v))||new Set(list).size!==list.length)return '고르는 정답이 올바르지 않습니다.';
    if(list.length>1&&spec.unordered!==true)return '순서가 의미 없는 문항인지 확인되지 않았습니다.';
    return type==='mc'&&list.length>1?'답이 여러 개인 문항은 하나만 고르는 객관식으로 등록할 수 없습니다.':'';
  }
  // ㎡·m²·m^2 는 같은 단위로 읽는다
  const unit=v=>base(v).replace(/㎡/g,'m^2').replace(/㎥/g,'m^3').replace(/㎠/g,'cm^2').replace(/㎤/g,'cm^3').replace(/²/g,'^2').replace(/³/g,'^3').replace(/㎝/g,'cm').replace(/㎏/g,'kg').toLowerCase();
  // 값은 맞고 단위만 빠졌는지. 원장이 확인중 문항을 정할 때 이유로 보여 준다
  function unitMissing(spec,answer){return !!(spec&&spec.kind==='number'&&spec.unit&&spec.unitRequired===true)&&readNumber(answer)!==null&&grade({...spec,unitRequired:false},answer)==='correct'}
  function grade(spec,answer){
    if(specError(spec))return 'pending';
    if(!base(answer))return 'pending';
    if(spec.kind==='number'){
      const key=readNumber(spec.value);let given=readNumber(answer);
      const bare=!!given;
      if(!given&&spec.unit){const t=unit(answer),u=unit(spec.unit);if(t.endsWith(u))given=readNumber(t.slice(0,-u.length));}
      if(!given)return 'pending';
      if(given.n!==key.n||given.d!==key.d)return 'wrong';
      return given.plain&&!(bare&&spec.unitRequired)?'correct':'pending';
    }
    if(LISTS.includes(spec.kind)){
      const many=spec.kind==='tupleSet',given=many?readTuples(answer):readList(answer);if(!given)return 'pending';
      const flat=many?given.flat():given,text=v=>many?v.map(s=>s.map(x=>x.key).join()):v.map(x=>x.key),key=text(many?spec.value.map(keyList):keyList(spec.value)),got=text(given);
      if(!(spec.kind==='tuple'?same(key,got):same([...key].sort(),[...got].sort())))return 'wrong';
      return flat.every(x=>x.plain)?'correct':'pending';
    }
    if(spec.kind==='expression')return base(answer)===base(spec.value)?'correct':'pending';
    const given=readSet(answer,spec.kind==='choice'?/^[1-5]$/:/^[ㄱ-ㅎ]$/);
    if(!given)return 'pending';
    return given.size===spec.value.length&&spec.value.every(v=>given.has(String(v)))?'correct':'wrong';
  }
  const api={grade,unitMissing,specError,readNumber};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmAnswerGrading=api;
})(typeof self!=='undefined'?self:this);
