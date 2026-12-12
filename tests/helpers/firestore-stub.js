/* 메모리 Firestore 가짜(운영 Firebase 접속 없음). 시험 전용. */
module.exports = `(function(){
  const store = {};                       // {collection: {id: data}}
  window.__store = store;
  const clone = (o)=>JSON.parse(JSON.stringify(o));
  const resolve = (incoming,current)=>{
    if(incoming&&typeof incoming==='object'&&!Array.isArray(incoming)&&Array.isArray(incoming.__union)){
      return [...new Set([...(Array.isArray(current)?current:[]),...incoming.__union])];
    }
    if(incoming&&typeof incoming==='object'&&!Array.isArray(incoming)&&Array.isArray(incoming.__remove)){
      return (Array.isArray(current)?current:[]).filter(x=>!incoming.__remove.includes(x));
    }
    return clone(incoming);
  };
  const merge = (current,incoming)=>Object.fromEntries(Object.entries(incoming).map(([k,v])=>[k,resolve(v,current?.[k])]));
  const mergeMaps = (current,incoming)=>{
    const result={...current};
    for(const [key,value] of Object.entries(incoming)){
      const plain=value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length&&!('__union' in value)&&!('__remove' in value);
      result[key]=plain?mergeMaps(result[key],value):resolve(value,result[key]);
    }
    return result;
  };
  const col = (c)=> (store[c] = store[c] || {});
  const snapOf = (c,id)=>{ const d=col(c)[id]; return {id, exists:d!==undefined, data:()=>d===undefined?undefined:clone(d), ref:null}; };
  let seq = 0;
  function query(c, filters=[], order=null, lim=null, after=null){
    const q = {
      where:(f,op,v)=>query(c,[...filters,[f,op,v]],order,lim,after),
      orderBy:(f,dir)=>query(c,filters,[f,dir||'asc'],lim,after),
      limit:(n)=>query(c,filters,order,n,after),
      startAfter:(s)=>query(c,filters,order,lim,s),
      get:async()=>{
        let rows = Object.keys(col(c)).map(id=>({id,d:col(c)[id]}));
        for(const [f,op,v] of filters){
          rows = rows.filter(({id,d})=>{
            const value=f==='__name__'?id:d[f];
            return op==='==' ? value===v : op==='>=' ? value>=v : op==='<' ? value<v :
              op==='array-contains' ? Array.isArray(value)&&value.includes(v) : op==='in' ? v.includes(value) : true;
          });
        }
        if(order) rows.sort((a,b)=> (String(a.d[order[0]]??'')<String(b.d[order[0]]??'')?-1:1)*(order[1]==='desc'?-1:1));
        if(after){ const i=rows.findIndex(r=>r.id===after.id); rows=rows.slice(i+1); }
        if(lim!=null) rows=rows.slice(0,lim);
        const docs=rows.map(r=>snapOf(c,r.id));
        return {docs, size:docs.length, empty:docs.length===0, forEach:(f)=>docs.forEach(f)};
      },
      onSnapshot:()=>()=>{},
    };
    return q;
  }
  let lastTransaction=Promise.resolve();
  const fsdb = {
    collection:(c)=>Object.assign(query(c),{
      doc:(id)=>({
        get:async()=>snapOf(c,id),
        set:async(data,opts)=>{ const cur=col(c)[id]; col(c)[id]=(opts?.merge&&cur)?mergeMaps(cur,data):merge({},data); },
        update:async(data)=>{ if(col(c)[id]===undefined) throw Object.assign(new Error('not-found'),{code:'not-found'}); col(c)[id]={...col(c)[id],...merge(col(c)[id],data)}; },
        delete:async()=>{ delete col(c)[id]; },
        onSnapshot:()=>()=>{},
      }),
      add:async(data)=>{ const id='auto'+(++seq); col(c)[id]=clone(data); return {id}; },
    }),
    runTransaction(fn){
      const run=lastTransaction.then(async()=>{
        const writes=[];
        const result=await fn({
          get:ref=>ref.get(),
          set:(ref,data,opts)=>{writes.push(()=>ref.set(data,opts));},
          update:(ref,data)=>{writes.push(()=>ref.update(data));},
          delete:ref=>{writes.push(()=>ref.delete());},
        });
        for(const write of writes) await write();
        return result;
      });
      lastTransaction=run.catch(()=>{});
      return run;
    },
    enablePersistence:()=>Promise.resolve(), settings:()=>{},
  };
  window.firebase={initializeApp:()=>{},auth:()=>({onAuthStateChanged:()=>{},signInAnonymously:()=>Promise.resolve({}),currentUser:null}),
    firestore:Object.assign(()=>fsdb,{FieldPath:{documentId:()=>'__name__'},FieldValue:{serverTimestamp:()=>({}),delete:()=>({}),arrayUnion:(...a)=>({__union:a}),arrayRemove:(...a)=>({__remove:a}),increment:(n)=>({__inc:n})}}),};
  window.firebase.auth.Auth={Persistence:{LOCAL:'local'}};
})();`;
