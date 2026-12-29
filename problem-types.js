'use strict';
/* 공통 유형 ID 목록과 연결 규칙(순수 함수, AI 없음).
 * 교재마다 유형 이름이 달라도 같은 공통 유형 ID로 모은다. 이름이 정확히 맞거나 별칭으로 등록된 것만 연결하고,
 * 나머지는 교재 유형 이름만 보존한 채 '분류 대기'로 둔다. 원장이 승인하지 않은 유형표는 여기에 넣지 않는다. */
(function(root){
  // 문제공작소에서 이미 쓰는 중3-1 이차방정식 유형 ID와 같다.
  const M31U03=['이차방정식 여부 판별','주어진 수가 근인지 대입 확인','한 근으로 계수 결정','인수분해로 해 구하기','중근 조건으로 근·계수 구하기','제곱근을 이용해 해 구하기','완전제곱식으로 변형해 해 구하기','근의 공식으로 해 구하기','판별식으로 근의 개수·계수 범위 판정','주어진 근으로 방정식 구성','근과 계수의 관계로 식 계산·조건 추론','켤레근으로 근·계수 결정','정수 관계·수열 합 문장제 모델링','높이·시간 운동 문장제 모델링','도형 넓이 문장제 모델링','상자 부피 문장제 모델링','잘못 본 계수 정보로 방정식 복원','두 방정식의 공통근·근 연결'];
  const TYPES=M31U03.map((name,i)=>({id:'M3-1-U03-T'+String(i+1).padStart(2,'0'),course:'M3-1',name,aliases:[]}));
  // 중2-2 28개 유형(2026-12-29 원장 확정, 유형표 V1.0의 A01~E08). 이름이 단원명처럼 넓어서 이름만으로는 연결하지 않고(byIdOnly) 문항별 연결표로만 쓴다.
  const M22=[["이등변삼각형", "직각삼각형의 합동", "삼각형의 외심", "삼각형의 내심"],
    ["평행사변형의 성질", "평행사변형이 되는 조건", "여러 사각형의 성질", "사각형의 판별과 관계", "도형의 넓이 관계"],
    ["닮은 도형의 기본 관계", "삼각형의 닮음 조건", "닮음을 이용한 길이·각 구하기", "평행선과 선분의 길이의 비", "중점 연결 정리", "각의 이등분선과 선분비", "삼각형의 무게중심", "닮은 도형의 넓이와 부피"],
    ["피타고라스 정리의 기본", "삼각형의 종류 판별", "피타고라스 정리의 활용"],
    ["경우의 수의 기본", "경우의 수의 합과 곱", "순서가 있는 경우의 수", "순서가 없는 경우의 수", "확률의 기본", "일어나지 않을 확률", "여러 사건 중 하나가 일어날 확률", "여러 사건이 함께 일어날 확률"]];
  M22.forEach((list,u)=>list.forEach((name,i)=>TYPES.push({id:'M2-2-U'+String(u+1).padStart(2,'0')+'-T'+String(i+1).padStart(2,'0'),course:'M2-2',name,code:'ABCDE'[u]+String(i+1).padStart(2,'0'),aliases:[],byIdOnly:true})));
  const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/^(유형|type)\s*\d+\s*[.:)\]-]?\s*/,'').replace(/[^0-9a-z가-힣]/g,'');
  function courseOf(m){
    const g=String(m&&m.grade||'').match(/^([초중고])([1-6])$/),s=String(m&&m.semester||'').match(/^([12])/);
    return g&&s?({'초':'E','중':'M','고':'H'}[g[1]]+g[2]+'-'+s[1]):'';
  }
  // 과정을 모르거나 후보가 둘 이상이면 연결하지 않는다(잘못된 연결보다 대기가 낫다).
  function linkCommonType(label,meta,types){
    const n=norm(label),course=(meta&&meta.curriculumId)||courseOf(meta);if(!n||!course)return null;
    const hit=(types||TYPES).filter(t=>!t.byIdOnly&&t.course===course&&[t.name].concat(t.aliases||[]).some(x=>norm(x)===n));
    return hit.length===1?{id:hit[0].id,name:hit[0].name}:null;
  }
  const api={TYPES,linkCommonType,courseOf};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmProblemTypes=api;
})(typeof self!=='undefined'?self:this);
