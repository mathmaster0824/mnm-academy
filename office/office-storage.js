'use strict';
/* 원본 PDF·문제 이미지 보관(Cloudflare R2, 기존 Worker 경유). 브라우저·Node 공용.
 * 14MB 이하: 기존 /upload 한 번에. 그보다 크면 Worker가 이미 가진 조각 업로드(/pdf-imports, 8MB 조각·최대 512MB)로 자동 분할 —
 * 원본 바이트를 압축·변형하지 않는다. 같은 파일을 다시 올려도 같은 작업(파일 지문)으로 이어진다. */
(function(root){
  const PART=8*1024*1024,SMALL_MAX=14*1024*1024;
  // env: {api, token()->Promise<string>, fetch, pageCount(data)->Promise<number>, onPart(i,n)}
  function makeStorage(env){
    const F=env.fetch||fetch.bind(root);
    const hdr=async(x)=>Object.assign({Authorization:'Bearer '+await env.token(),'X-MNM-Role':'director'},x||{});
    async function call(path,opt,tries){
      let last;for(let i=0;i<(tries||3);i++){
        try{const r=await F(env.api+path,Object.assign({},opt,{headers:await hdr(opt&&opt.headers)}));
          if(r.status===401||r.status===403)throw Object.assign(new Error('원장 로그인 또는 보관 권한을 확인해 주세요 (HTTP '+r.status+')'),{fatal:true});
          const o=await r.json().catch(()=>({}));if(r.ok&&o.ok!==false)return o;last=new Error((o.error||'서버 오류')+' (HTTP '+r.status+')');if(r.status<500&&r.status!==409&&r.status!==429)throw Object.assign(last,{fatal:true})}
        catch(e){last=e;if(e.fatal)throw e}
        await new Promise(r=>setTimeout(r,500*(i+1)));
      }throw last}
    const post=(p,b)=>call(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});
    return {
      async putPdf(file,job){
        const data=file.data,size=data.length;
        if(size<=SMALL_MAX){const f=new FormData();f.append('file',new Blob([data],{type:'application/pdf'}),file.name||'book.pdf');f.append('kind','office-pdf');f.append('category','office-pdf');f.append('studentId','office');
          const o=await call('/upload',{method:'POST',body:f});if(!o.key)throw new Error('원본 보관 실패');return {key:o.key}}
        const pages=await env.pageCount(data);
        const made=await post('/pdf-imports',{fileHash:job.sha256,fileName:String(file.name||'book.pdf').slice(0,180),pageCount:pages,sourceMeta:{materialKind:'textbook'}});
        const id=made.job&&made.job.id;if(!id)throw new Error('큰 PDF 보관 작업을 만들지 못했습니다');
        let st=null;try{st=await call('/pdf-imports/'+id+'/original-status',{method:'GET'},1)}catch(_){}
        if(!(st&&st.stored)){
          await post('/pdf-imports/'+id+'/source-init',{size});
          const n=Math.ceil(size/PART);
          for(let i=1;i<=n;i++){
            const part=data.subarray((i-1)*PART,Math.min(size,i*PART));
            await call('/pdf-imports/'+id+'/source-part/'+i,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:part},4);
            if(env.onPart)env.onPart(i,n);
          }
          await post('/pdf-imports/'+id+'/source-complete',{});
        }
        return {key:'pdfjob:'+id,large:true};
      },
      async getPdf(key){
        if(String(key).startsWith('pdfjob:')){const r=await F(env.api+'/pdf-imports/'+key.slice(7)+'/source',{headers:await hdr()});if(!r.ok)throw new Error('보관된 원본을 읽지 못함 (HTTP '+r.status+')');return new Uint8Array(await r.arrayBuffer())}
        const r=await F(env.api+'/photo?key='+encodeURIComponent(key),{headers:await hdr()});if(!r.ok)throw new Error('보관된 원본을 읽지 못함 (HTTP '+r.status+')');return new Uint8Array(await r.arrayBuffer())},
      // 로그인 없이는 교재·정답 그림이 열리지 않는 상태인지. 아니면 교재 자료를 올리지 않는다.
      async isLocked(){const r=await F(env.api+'/photo?key='+encodeURIComponent('mnm/problem-bank/lock-check/none'));return r.status===401},
      async imageOk(url){try{const r=await F(url,{headers:await hdr()});return r.ok&&/^image\//.test(r.headers.get('content-type')||'')&&(await r.arrayBuffer()).byteLength>100}catch(_){return false}},
      async putCrop(blob,m){const f=new FormData();const cat=m.category||'problem-crop';f.append('file',blob,'p'+m.no+(blob.type==='image/png'?'.png':'.jpg'));f.append('kind',cat);f.append('category',cat);f.append('studentId','problem-bank');
        const o=await call('/upload',{method:'POST',body:f});if(!o.key)throw new Error('문제 이미지 저장 실패');return {key:o.key,url:env.api+'/photo?key='+encodeURIComponent(o.key)}}
    };
  }
  const api={makeStorage,PART,SMALL_MAX};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmOfficeStorage=api;
})(typeof self!=='undefined'?self:this);
