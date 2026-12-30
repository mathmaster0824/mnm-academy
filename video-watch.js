/* 영상 숙제 시청 확인: 우리 모션(motion/…)을 숙제 화면 안에서 열고, 실제로 재생된 비율을 videoAssignments[].watch 에 남긴다.
 *  watch = {m: 100칸을 16진수 25자로 적은 것, p: 본 비율(%), at: 마지막으로 늘어난 때}
 *  90% 이상 보고(①) 필기 사진까지 제출해야(②) 숙제 인증이 끝난다. 유튜브 영상과 WATCH_FROM 이전에 낸 과제는 ②만 확인한다. */
const WATCH_NEED=90;
const WATCH_FROM=Date.parse('2026-12-30T00:00:00+09:00');
let videoWatchOpen=null;

function motionPath(url){
  let u; try{ u=new URL(url||''); }catch(e){ return ''; }
  const m=/^\/mnm-academy\/motion\/([\w-]+)\/$/.exec(u.pathname), n=u.searchParams.get('c')||'';
  return u.hostname==='mathmaster0824.github.io' && m && /^\d+(-\d+)?$/.test(n) ? `motion/${m[1]}/?c=${n}` : '';
}
function watchBits(hex){
  return /^[0-9a-f]{25}$/.test(hex||'') ? [...hex].map(h=>parseInt(h,16).toString(2).padStart(4,'0')).join('') : '0'.repeat(100);
}
function watchHex(bits){ return bits.match(/.{4}/g).map(b=>parseInt(b,2).toString(16)).join(''); }
function watchUnion(a,b){ return [...a].map((v,i)=>v==='1'||b[i]==='1'?'1':'0').join(''); }
function watchCount(bits){ return bits.split('1').length-1; }
function watchLocalKey(key,stuId,v){ return 'mnmWatch:'+videoPhotoDraftKey(key,stuId,v); }
function watchLocal(key,stuId,v){ try{ return watchBits(localStorage.getItem(watchLocalKey(key,stuId,v))); }catch(e){ return watchBits(''); } }
function videoWatchBits(v,key,stuId){
  const saved=watchBits(v.watch?.m);
  return session?.mode==='student' && key ? watchUnion(saved,watchLocal(key,stuId,v)) : saved;
}
function videoWatchPct(v,key,stuId){ return watchCount(videoWatchBits(v,key,stuId)); }
function videoWatchRequired(v){ const at=Date.parse(v.assignedAt); return Boolean(motionPath(v.url)) && Number.isFinite(at) && at>=WATCH_FROM; }
function videoWatchOk(v,key,stuId){ return !videoWatchRequired(v) || videoWatchPct(v,key,stuId)>=WATCH_NEED; }
function withVideoWatch(v,bits){
  const all=watchUnion(watchBits(v.watch?.m),bits), p=watchCount(all);
  return p>watchCount(watchBits(v.watch?.m)) ? {...v,watch:{m:watchHex(all),p,at:new Date().toISOString()}} : v;
}
/* 원장 화면 표시 */
function videoWatchBadge(v){
  if(!motionPath(v.url) || (!videoWatchRequired(v) && !v.watch)) return '';
  const p=videoWatchPct(v);
  return ` <span class="badge ${p>=WATCH_NEED?'green':p?'yellow':'gray'}" data-video-watch="${p}">시청 ${p}%${p>=WATCH_NEED?' ✓':''}</span>`;
}
/* 학생 화면: 맨 위 안내와 영상마다 두 단계 */
function videoWatchGuide(items){
  if(!items.some(({v})=>videoWatchRequired(v))) return '';
  const other=items.some(({v,status})=>!status.done && !videoWatchRequired(v));
  return `<div class="vwatch-guide" role="note"><b>📌 숙제 인증은 두 가지를 모두 해야 끝나요</b>
    <ol><li>영상을 <b>${WATCH_NEED}% 이상</b> 보기</li><li>공책 필기 <b>사진을 올리고 「사진 인증 제출」</b> 누르기</li></ol>
    <div>${WATCH_NEED}% 이상 봐야 필기 사진을 올릴 수 있어요. 건너뛴 부분은 본 것으로 세지 않고, 나눠서 봐도 이어서 쌓여요.${other?'<br>시청 % 표시가 없는 영상은 필기 사진만 내면 돼요.':''}</div></div>`;
}
function videoWatchSteps(v,key,stuId,status,deadline){
  if(status.done) return '';
  if(!videoWatchRequired(v)) return `<span style="color:#D65A4A;font-size:11px;">필기 사진 첨부 후 인증 제출 · ${deadline}</span>`;
  const p=videoWatchPct(v,key,stuId), ok=p>=WATCH_NEED;
  return `<div class="vwatch-steps" data-video-watch="${p}"><span class="${ok?'ok':'now'}">${ok?'✅':'①'} 시청 ${p}%${ok?' 완료':` · ${WATCH_NEED-p}% 더 보기`}</span><span class="${ok?'now':''}">② 필기 사진 인증${ok?'하면 숙제 완료!':''}</span><span class="due">${deadline}</span></div>`;
}
function videoWatchClick(v,key,stuId,idx){
  return session?.mode==='student' && motionPath(v.url) ? ` onclick="return openVideoWatch(event,'${key}','${stuId}',${idx})"` : '';
}
/* 시청 창 */
function openVideoWatch(event,key,stuId,idx){
  const v=videoAssignmentsAt(key,stuId)[idx], src=v && motionPath(v.url);
  if(!src || session?.mode!=='student' || session.studentId!==stuId) return true;
  event?.preventDefault();
  if(videoWatchOpen) return false;
  const box=document.createElement('div');
  box.id='videoWatch'; box.setAttribute('role','dialog'); box.setAttribute('aria-modal','true'); box.setAttribute('aria-label',v.title||'영상 보기');
  box.innerHTML=`<div class="vw-top"><b></b><button type="button" class="btn sm outline">닫기</button></div>
    <iframe title="영상" allow="autoplay; fullscreen" allowfullscreen></iframe>
    <div class="vw-foot"><div class="vw-bar" aria-hidden="true"></div><div class="vw-text" role="status"></div><button type="button" class="btn gold vw-next" hidden>📷 필기 사진 올리러 가기</button></div>`;
  box.querySelector('b').textContent=v.title||'';
  const frame=box.querySelector('iframe');
  const w=videoWatchOpen={box,frame,key,stuId,idx,item:v,bits:videoWatchBits(v,key,stuId),saved:watchCount(watchBits(v.watch?.m)),at:Date.now(),busy:null};
  box.querySelector('.vw-top button').onclick=box.querySelector('.vw-next').onclick=()=>closeVideoWatch();
  frame.src=src;
  document.body.append(box); document.body.style.overflow='hidden';
  paintVideoWatch(w);
  return false;
}
function paintVideoWatch(w){
  const p=watchCount(w.bits), ok=p>=WATCH_NEED, need=videoWatchRequired(w.item);
  w.box.querySelector('.vw-bar').innerHTML=[...w.bits].map(b=>`<i${b==='1'?' class="on"':''}></i>`).join('');
  w.box.querySelector('.vw-text').textContent=ok
    ? `✅ ${p}% 봤어요! ${w.item.done?'':'이제 필기 사진을 올리면 숙제 인증이 끝나요.'}`
    : `지금까지 ${p}% 봤어요.${need?` ${WATCH_NEED}%까지 ${WATCH_NEED-p}% 남았어요. 다 보면 필기 사진을 올릴 수 있어요.`:''}`;
  w.box.querySelector('.vw-next').hidden=!ok || w.item.done;
}
async function saveVideoWatch(w){
  if(w.busy || watchCount(w.bits)<=w.saved) return w.busy;
  const bits=w.bits, count=watchCount(bits);
  w.at=Date.now();
  w.busy=editStoredVideo(w.key,w.stuId,w.idx,w.item,v=>withVideoWatch(v,bits))
    .then(()=>{ w.saved=count; })
    .catch(e=>console.warn('[영상 시청 저장]',e?.code||e)) // 못 올린 만큼은 이 기기에 남아 다음에 다시 올린다
    .finally(()=>{ w.busy=null; });
  return w.busy;
}
async function closeVideoWatch(){
  const w=videoWatchOpen; if(!w) return;
  videoWatchOpen=null;
  w.box.remove(); document.body.style.overflow='';
  render();
  await w.busy; await saveVideoWatch(w);
  render();
}
window.addEventListener('message',e=>{
  const w=videoWatchOpen;
  if(!w || e.source!==w.frame.contentWindow || e.origin!==location.origin || !e.data?.mnmWatch) return;
  if(e.data.mnmWatch==='ready'){ w.frame.contentWindow.postMessage({mnmWatch:'resume',mask:w.bits},location.origin); return; }
  if(!/^[01]{100}$/.test(e.data.mask||'')) return;
  const before=watchCount(w.bits);
  w.bits=watchUnion(w.bits,e.data.mask);
  const now=watchCount(w.bits);
  if(now===before) return;
  try{ localStorage.setItem(watchLocalKey(w.key,w.stuId,w.item),watchHex(w.bits)); }catch(err){}
  paintVideoWatch(w);
  if((before<WATCH_NEED && now>=WATCH_NEED) || Date.now()-w.at>=30000) saveVideoWatch(w);
});
document.addEventListener('visibilitychange',()=>{ if(document.hidden && videoWatchOpen) saveVideoWatch(videoWatchOpen); });
