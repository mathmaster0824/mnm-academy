'use strict';
/* 교재·정답 자료(문제은행 보관함)는 주소만으로 열리지 않는다. 원장 로그인 표를 붙여 받아 이 화면에서만 보여 준다.
 * 보관소가 막기 전에도 그대로 동작한다: 먼저 평소처럼 열어 보고, 막히면 로그인으로 다시 받는다. */
(function(root){
  // 학생 숙제·질문·답변 사진. 보관소가 잠겨 있을 때만 로그인으로 다시 받는다(학생은 본인 것과 받은 답변만 열린다).
  const MAX=300,cache=new Map();   // 원래 주소 → blob 주소(오래된 것부터 비운다)
  const isPrivate=url=>{try{const u=new URL(url,'https://x.invalid');return u.pathname==='/photo'&&/^mnm\/(problem-bank|office|director\/pdf-import)\//.test(u.searchParams.get('key')||'')}catch(_){return false}};
  const photoKey=url=>{try{const u=new URL(url,'https://x.invalid');return u.pathname==='/photo'&&/^https?:/.test(u.protocol)?u.searchParams.get('key')||'':''}catch(_){return ''}};
  const isShared=url=>/^mnm\//.test(photoKey(url))&&!isPrivate(url);
  const mode=()=>typeof session!=='undefined'&&/^(director|student)$/.test(session?.mode||'')?session.mode:'';
  const director=()=>typeof session!=='undefined'&&session?.mode==='director';
  function now(url){const hit=cache.get(url);return hit&&hit.blob?hit.blob:url}
  // 답변 사진은 어느 질문에 붙은 것인지 함께 알려 준다. 보관소가 그 질문을 직접 읽어 확인한다.
  function questionOf(key){
    if(mode()!=='student'||typeof db==='undefined')return '';
    const has=p=>{const k=p&&typeof p==='object'?p.storageKey||p.key||'':'';return k?k===key:photoKey(typeof p==='string'?p:p?.url||'')===key};
    return (db.questions||[]).find(q=>(q.answerPhotos||[]).some(has))?.id||'';
  }
  async function authed(url){
    const q=isShared(url)?questionOf(photoKey(url)):'';
    return fetch(url+(q?'&q='+encodeURIComponent(q):''),{headers:{Authorization:'Bearer '+await photoApiToken(),'X-MNM-Role':mode()}});
  }
  const readable=blob=>/^(image\/(jpeg|png|gif|webp|svg)|application\/pdf)/.test(blob.type)||typeof heicToJpegBlob!=='function'?blob:heicToJpegBlob(blob).catch(()=>blob);
  // 내려받기용: 평소처럼 받고, 막히면 로그인으로 받는다
  async function open(url,init){const r=await fetch(url,init);return r.status===401&&isShared(url)&&mode()?authed(url):r}
  function load(url){
    if(isShared(url)?!mode():!isPrivate(url)||!director())return Promise.resolve(url);
    const hit=cache.get(url);if(hit)return hit.wait;
    const row={blob:''};
    row.wait=(async()=>{
      const res=await authed(url);
      if(!res.ok)throw new Error('문제 그림을 열지 못했습니다 (HTTP '+res.status+')');
      return row.blob=URL.createObjectURL(await readable(await res.blob()));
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
    // 확대 보기처럼 한 칸에 여러 사진을 바꿔 끼우므로 '이 주소를 시도했는지'로 기억한다
    const url=img.src,shared=isShared(url);if(img.dataset.privateTried===url||(shared?!mode():!isPrivate(url)||!director()))return false;
    img.dataset.privateTried=url;
    load(url).then(src=>{if(img.src===url)img.src=src},()=>{if(img.src!==url)return;if(shared&&typeof repairPhotoImage==='function')return repairPhotoImage(img);img.alt=img.title='문제 그림을 열지 못했습니다. 새로고침해 주세요.'});
    return true;
  }
  const api={isPrivate,isShared,open,load,now,clear,handle};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmPrivatePhotos=api;
})(typeof self!=='undefined'?self:this);
