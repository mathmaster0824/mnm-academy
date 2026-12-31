'use strict';
/* 교재·정답 자료(문제은행 보관함)는 주소만으로 열리지 않는다. 원장 로그인 표를 붙여 받아 이 화면에서만 보여 준다.
 * 보관소가 막기 전에도 그대로 동작한다: 먼저 평소처럼 열어 보고, 막히면 로그인으로 다시 받는다. */
(function(root){
  const MAX=300,cache=new Map();   // 원래 주소 → blob 주소(오래된 것부터 비운다)
  const isPrivate=url=>{try{const u=new URL(url,'https://x.invalid');return u.pathname==='/photo'&&/^mnm\/(problem-bank|office|director\/pdf-import)\//.test(u.searchParams.get('key')||'')}catch(_){return false}};
  const director=()=>typeof session!=='undefined'&&session?.mode==='director';
  function now(url){const hit=cache.get(url);return hit&&hit.blob?hit.blob:url}
  function load(url){
    if(!isPrivate(url)||!director())return Promise.resolve(url);
    const hit=cache.get(url);if(hit)return hit.wait;
    const row={blob:''};
    row.wait=(async()=>{
      const res=await fetch(url,{headers:{Authorization:'Bearer '+await photoApiToken(),'X-MNM-Role':'director'}});
      if(!res.ok)throw new Error('문제 그림을 열지 못했습니다 (HTTP '+res.status+')');
      return row.blob=URL.createObjectURL(await res.blob());
    })();
    row.wait.catch(()=>cache.delete(url));
    cache.set(url,row);
    // 화면에 떠 있을 수 있는 그림은 비우지 않도록 넉넉히 두고 가장 오래된 것만 비운다
    if(cache.size>MAX){const [old,x]=cache.entries().next().value;cache.delete(old);if(x.blob)setTimeout(()=>URL.revokeObjectURL(x.blob),60000)}
    return row.wait;
  }
  // 로그아웃하면 받아 둔 그림도 지운다
  function clear(){for(const x of cache.values())if(x.blob)URL.revokeObjectURL(x.blob);cache.clear()}
  // 막힌 그림이면 맡아서 다시 받고 true, 아니면 false(앱의 기존 사진 오류 처리로 넘긴다)
  function handle(img){
    if(img.dataset.privateTried||!isPrivate(img.src)||!director())return false;
    img.dataset.privateTried='1';
    load(img.src).then(src=>{img.src=src},()=>{img.alt=img.title='문제 그림을 열지 못했습니다. 새로고침해 주세요.'});
    return true;
  }
  const api={isPrivate,load,now,clear,handle};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmPrivatePhotos=api;
})(typeof self!=='undefined'?self:this);
