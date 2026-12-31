/* 숙제 화면(index.html) 안에서 열렸을 때만, 실제로 재생된 구간을 세어 부모 화면에 알린다. (video-watch.js와 짝)
 * 영상을 100칸으로 나누고, 화면이 보이는 동안 정상 속도로 지나간 칸만 '봤다'로 친다. 재생 막대로 건너뛴 구간은 세지 않는다. */
(()=>{
  if(parent===window) return;
  const $=id=>document.getElementById(id), seek=$('seek'), play=$('play'), rate=$('rate');
  if(!seek||!play) return;
  const n=new URLSearchParams(location.search).get('c'), sc=window.__sc||[];
  const scene=sc.find((s,i)=>(s.no||String(i+1))===n)||sc[Number(n)-1]||{};
  const cover=new Float64Array(100), seen=new Uint8Array(100);
  let last=null, wasOn=false;
  const send=()=>parent.postMessage({mnmWatch:1,mask:[...seen].join('')},location.origin);
  const tick=()=>{
    const now=performance.now(), pos=seek.value/1000, on=play.textContent.trim()==='멈춤';
    if(last && !document.hidden && (on||wasOn)){
      const step=pos-last.pos, most=(now-last.now)/1000*(rate?+rate.value:1)/(scene.d||180);
      if(step>0 && step<=most*1.35+.006){
        let changed=false;
        for(let b=Math.floor(last.pos*100);b<100&&b/100<pos;b++){
          cover[b]+=Math.min(pos,(b+1)/100)-Math.max(last.pos,b/100);
          if(!seen[b]&&cover[b]>=.006){ seen[b]=1; changed=true; }
        }
        if(changed) send();
      }
    }
    // 막 시작했을 때는 재생을 누른 순간부터 센다.
    const head=!last && on && pos*(scene.d||180)<.6;
    wasOn=on; last=document.hidden?null:{pos:head?0:pos,now:head?now-600:now};
  };
  setInterval(tick,150);
  document.addEventListener('visibilitychange',()=>{ last=null; });
  seek.addEventListener('input',()=>{ last=null; });
  $('again')?.addEventListener('click',()=>{ last=null; });
  addEventListener('message',e=>{
    if(e.source!==parent||e.origin!==location.origin||e.data?.mnmWatch!=='resume') return;
    [...String(e.data.mask||'')].slice(0,100).forEach((v,b)=>{ if(v==='1') seen[b]=1; });
    // 이어 보기: 아직 안 본 첫 구간에서 시작한다.
    const from=seen.findIndex((v,b)=>!v && (b===99||!seen[b+1]));
    if(from>0 && play.textContent.trim()!=='멈춤'){ seek.value=from*10; seek.dispatchEvent(new Event('input',{bubbles:true})); }
  });
  parent.postMessage({mnmWatch:'ready'},location.origin);
})();
