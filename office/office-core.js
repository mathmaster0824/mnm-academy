'use strict';
/* M&m AI 사무실 — 업무 엔진(순수 로직, 브라우저·Node 공용). 유료 AI 호출 없음(aiCalls=0 고정).
 * 저장소·파일보관·PDF엔진은 모두 주입(db / storage / engine)하므로 같은 코드를 실제 화면과 시험에서 그대로 쓴다.
 * 흐름: 총괄비서 접수 → 교무행정 담당 배정 → (원본 보관 → 분석 → 중복·유형·품질 검사 → 문제저장소 등록) → 결과 보고.
 * 모든 단계는 officeJobs 문서에 남아서, 브라우저를 닫았다 다시 열면 같은 자리에서 이어 한다(이어서 실행). */
(function(root){
  const T=(typeof require!=='undefined'&&typeof module!=='undefined')?require('../textbook-text-pdf.js'):root.MnmTextbookTextPdf;
  const M=(typeof require!=='undefined'&&typeof module!=='undefined')?require('../textbook-material.js'):root.MnmTextbookMaterial;
  const B=(typeof require!=='undefined'&&typeof module!=='undefined')?require('../textbook-batch-pipeline.js'):root.MnmTextbookBatch;
  const Y=(typeof require!=='undefined'&&typeof module!=='undefined')?require('../problem-types.js'):root.MnmProblemTypes;
  const D=(typeof require!=='undefined'&&typeof module!=='undefined')?require('./office-bundle.js'):root.MnmOfficeBundle;
  const LEASE_MS=45*1000;
  const STATE={queued:'접수',uploading:'원본 보관 중',analyzing:'분석 중',registering:'등록 중',done:'등록 완료',duplicate:'중복(자동 제외)',review:'검수함',scan:'스캔 대기',error:'오류(기술 담당)',handoff:'AI 인계'};
  const RUNNING=['queued','uploading','analyzing','registering'];
  const pad4=n=>String(n).padStart(4,'0');
  const nowIso=()=>new Date().toISOString();

  // ── 1) 총괄비서 접수·배정: 규칙 기반(AI 호출 없음) ──
  function assign(file){
    const name=String(file.name||''),type=String(file.type||'');
    if(/\.pdf$/i.test(name)||type==='application/pdf')return {staff:'ops1',staffName:'교무행정 담당',task:'textbook-register',label:'교재 등록'};
    if(/\.json$/i.test(name))return {staff:'edu1',staffName:'교육콘텐츠 담당',task:'bundle-register',label:'가공한 문제 묶음 등록'};
    return {staff:'sec1',staffName:'총괄 비서',task:'handoff',label:'사람/AI 확인 필요(지원하지 않는 형식)'};
  }
  const bookTitleFromName=n=>String(n||'').replace(/\.pdf$/i,'').replace(/^[0-9a-f]{8}-/,'').replace(/_+/g,' ').trim()||'제목 미확인 교재';

  // 문제저장소 문서 만들기(순수 함수) — 수학훈련소의 saveProblemDraft 가 쓰는 필드 구성과 같은 모양. 공개 문서에는 정답을 넣지 않는다
  function buildProblemDocs(c){
    const it=c.item,j=c.job,up=c.up,now=c.now,pid=c.pid,bookId=c.bookId;
    const sf=T.answerSafety(it),isMc=!!(it.choice&&it.choice.choices>=4),answer=String(sf.answer||sf.extracted||'').trim();
    const key={problemId:pid,answer,acceptedAnswers:answer?[answer].concat(isMc&&sf.answer?['①②③④⑤'[+sf.answer-1]]:[]):[],explanation:'',sourceDraftId:'',
      answerVerify:sf.verify,autoGradeAllowed:sf.autoGradeAllowed===true,answerExtractedText:String(sf.extracted||'').slice(0,500),answerCross:sf.cross||'none',answerImageKey:up.key,answerVerifyBasis:sf.basis||'',
      answerSourceFile:j.name,answerSourcePage:it.page,answerLinkBasis:'office-blue-region',updatedAt:now};
    const text=(it.problemWords||[]).map(w=>w.t).join(' ').replace(/\s+/g,' ').trim().slice(0,600);
    const meta=(j&&j.meta)||{},mf=M.materialFlags(meta.materialType||'textbook');
    const label=String(it.typeName||'').slice(0,80),typeNo=it.typeNo?String(it.typeNo):'',common=Y.linkCommonType(label,meta);
    const problem={
      problemText:text,type:isMc?'mc':'short',questionFormat:isMc?'multiple_choice':'short_answer',points:1,grade:meta.grade||'',semester:meta.semester||'',majorUnit:meta.majorUnit||'',middleUnit:meta.middleUnit||'',smallUnit:'',
      curriculumVersion:'2022-revised',curriculumId:meta.curriculumId||Y.courseOf(meta),primaryUnitId:'',linkedUnitIds:[],primaryTypeId:common?common.id:'',primaryTypeName:common?common.name:'',problemTypeName:common?common.name:'',sourceTypeLabel:label,secondaryTypeIds:[],problemRole:it.representative?'representative':'',difficultyConfirmed:null,conditionTags:[],representationTags:[],
      mainConceptId:'',relatedConceptIds:[],conceptTags:[],geometryStructure:'',askType:'',solutionSkills:[],predictedDifficulty:'',materialKind:mf.materialKind,materialType:mf.materialType,materialTypeSource:meta.materialTypeConfirmed?'director':(meta.source||'default'),isVariant:mf.isVariant,
      school:meta.school||'',examYear:meta.examYear||null,examTerm:meta.examTerm||'',examType:meta.examType||'',pastExam:mf.pastExam,isPastExam:mf.pastExam,majorQuestion:false,isKeyProblem:false,isFrequent:false,
      analysis:{version:'office-1',method:'office-text-pdf',reviewedAt:null},
      imageUrl:up.url,cropKey:up.key,cropHash:'',sourceId:bookId,sourceName:j.title,sourcePage:it.page,sourceProblemNo:String(+it.problemNo),occurrenceId:pid,
      sourceKey:'office:'+bookId,sourceKeys:['office:'+bookId],originTypes:['office-pdf'],
      provenance:{sourceId:bookId,page:it.page,problemNo:String(+it.problemNo),draftId:'',ingestVersion:'office-1',origins:[]},
      dedupFingerprint:'office1:'+bookId+':'+pad4(it.problemNo),dedupFingerprintVersion:'office-1',dedupMode:'office',searchTokens:[],
      officeBookId:bookId,representative:!!it.representative,typeNo:typeNo,classificationPending:!common,classificationSource:common?'common-type':'',status:'active',createdAt:now,updatedAt:now};
    return {key:M.protectExistingKey(key,c.existingKey),problem:M.protectExisting(problem,c.existing),fresh:!c.existing};
  }
  class Office{
    // deps: {db, storage, engine, owner, tick?(ms), log?}
    constructor(deps){Object.assign(this,deps);this.owner=deps.owner||('tab-'+Math.random().toString(36).slice(2,8));this.now=deps.now||nowIso}
    async _job(id){return this.db.get('officeJobs',id)}
    async _patch(id,p){return this.db.update('officeJobs',id,Object.assign({},p,{updatedAt:this.now()}))}
    async _err(id,phase,e,extra){
      const j=await this._job(id)||{},list=(j.errors||[]).slice(-29);
      const msg=String((e&&e.message)||e).slice(0,300);
      list.push(Object.assign({at:this.now(),phase,message:msg},extra||{}));
      await this._patch(id,{errors:list,lastError:msg});return msg;
    }
    // 접수: 파일 목록 → 작업 생성(같은 파일은 같은 작업). 새로 만든 작업 id 목록을 돌려준다
    async intake(files){
      const made=[],seen=new Set();
      for(const f of files){
        const a=assign(f),sha=await this.engine.sha256(f.data||f),id='j_'+sha.slice(0,16);
        if(a.task==='handoff'){
          await this.db.set('officeTasks','t_'+sha.slice(0,16),{kind:'handoff',title:f.name,reason:a.label,status:'대기',staff:a.staff,createdAt:this.now()},{merge:true});
          made.push({id:'t_'+sha.slice(0,16),state:'handoff',name:f.name});continue;
        }
        if(seen.has(id)){made.push({id,state:'queued',name:f.name,existing:true});continue}seen.add(id);
        const ex=await this._job(id);
        if(ex&&a.task==='bundle-register'){   // 문항 ID가 고정이라 다시 넣어도 남은 문항만 이어진다
          await this._patch(id,{state:'queued',lease:null,message:''});made.push({id,state:'queued',name:f.name,file:f,revived:true});continue}
        if(ex&&ex.state==='done'&&!ex.pdfKey){   // 문항은 등록됐지만 원본이 없는 예전 작업: 원본만 보관한다
          try{const k=await this.storage.putPdf(f,ex);await this._patch(id,{pdfKey:k.key,pdfStored:true})}catch(e){await this._err(id,'원본 보관',e)}
          made.push({id,state:ex.state,name:f.name,existing:true});continue}
        if(ex&&(ex.state==='error'||RUNNING.includes(ex.state))){   // 오류·중단된 작업에 같은 파일을 다시 첨부하면 그 파일로 다시 시작
          await this._patch(id,{state:'queued',lease:null,message:'다시 첨부되어 재시도'});made.push({id,state:'queued',name:f.name,file:f,revived:true});continue}
        if(ex){made.push({id,state:ex.state,name:f.name,existing:true});continue}
        const g=a.task==='bundle-register'?{}:M.guessMeta(f.name),explicit=f.meta||{},meta=Object.assign({},g,explicit,{materialTypeConfirmed:!!explicit.materialType});
        await this.db.set('officeJobs',id,{id,name:f.name,size:f.size||0,sha256:sha,title:bookTitleFromName(f.name),meta,staff:a.staff,staffName:a.staffName,task:a.task,
          state:'queued',phase:'접수',progress:{done:0,total:0},pdfKey:'',pdfStored:false,aiCalls:0,errors:[],createdAt:this.now(),updatedAt:this.now(),runner:'browser'});
        made.push({id,state:'queued',name:f.name,file:f});
      }
      return made;
    }
    async claim(id){return this.db.claim('officeJobs',id,this.owner,LEASE_MS)}
    async heartbeat(id){return this.db.claim('officeJobs',id,this.owner,LEASE_MS)}
    // 이어서 실행 대상: 진행 중으로 남은 작업(임대 만료 포함)
    async resumable(){const rows=await this.db.list('officeJobs',{});return rows.filter(j=>RUNNING.includes(j.state))}

    // 한 작업 실행. file은 이번 접속에서 방금 첨부한 원본(있으면 보관 단계부터), 없으면 보관된 원본에서 이어한다
    async run(id,file,hooks){
      const h=hooks||{},say=(m,p)=>{if(h.onProgress)h.onProgress(id,m,p)};
      if(!(await this.claim(id)))return {id,skipped:'다른 화면에서 처리 중'};
      let j=await this._job(id),t0=Date.now(),buf=null;
      if(j.task==='bundle-register')return this._runBundle(id,j,file,say);
      try{
        // 원본 보관(최초 1회). 15MB 넘는 파일은 서버 보관 불가 → 이 접속 안에서만 처리
        if(!j.pdfKey&&file){
          await this._patch(id,{state:'uploading',phase:'원본 보관'});say('원본 보관 중');
          try{const k=await this.storage.putPdf(file,j);await this._patch(id,{pdfKey:k.key,pdfStored:true});j.pdfKey=k.key}
          catch(e){   // 원본이 없으면 나중에 확인할 근거가 없으므로 문항 등록을 시작하지 않는다
            const m=await this._err(id,'원본 보관',e);
            await this._patch(id,{state:'error',phase:'원본 보관 실패',pdfStored:false,lease:null,message:'원본 PDF를 보관하지 못해 문항 등록을 시작하지 않았습니다. 다시 시도해 주세요.'});
            await this._techTask(id,'원본 보관 실패: '+m);return {id,state:'error',error:m,originalMissing:true};
          }
        }
        // 이미 가공해 등록한 자료의 원본이면 보관만 하고 문항을 또 만들지 않는다
        const linked=j.sha256&&(await this.db.list('officeBooks',{})).find(b=>(b.sourceSha||[]).includes(j.sha256));
        if(linked&&j.pdfKey){await this._finish(id,'done','원본 보관 완료 · 문항은 이미 등록된 「'+linked.title+'」과 연결',{linkedBook:linked.id});return {id,state:'done',linkedBook:linked.id}}
        buf=file?(file.data||file):(j.pdfKey?await this.storage.getPdf(j.pdfKey):null);
        if(!buf){await this._patch(id,{state:'error',phase:'원본 없음'});await this._err(id,'원본 읽기',new Error('서버에 보관된 원본이 없습니다. 파일을 다시 첨부해야 합니다.'));await this._techTask(id,'원본이 서버에 없어 이어하기 불가');return {id,state:'error'}}
        const doc=await this.engine.open(buf);this._doc=doc;
        // 분류(표본) → 스캔형이면 스캔 대기열로
        await this._patch(id,{state:'analyzing',phase:'유형 판별'});say('PDF 유형 판별');
        const cls=await this.engine.classify(doc);
        if(cls.type!=='text'){
          await this._finish(id,'scan',(cls.type==='scan'?'스캔형':'혼합형')+' PDF — 스캔 처리 고도화 후 자동 처리됩니다. 다시 첨부하지 않아도 됩니다.',{pdfType:cls.type,pages:cls.pages});
          return {id,state:'scan'};
        }
        await this._patch(id,{phase:'문항 분석',pdfType:'text',pages:cls.pages});say('문항 분석 중');
        const ex=await this.engine.analyze(doc,{onPage:(p,n)=>{if(p%8===0)this.heartbeat(id).catch(()=>{});if(h.onProgress&&(p%10===0||p===n))say('문항 분석 '+p+'/'+n,{done:p,total:n})}});
        const nos=ex.items.map(i=>+i.problemNo),gate=B.qualityGate(ex.items,h.gate);
        const fp=T.bookFingerprint(ex.pagesWords,nos);ex.pagesWords=null;
        // 내용 기반 중복 검사(이미 등록된 교재와 비교)
        await this._patch(id,{phase:'중복 검사'});
        const books=await this.db.list('officeBooks',{});let dupOf=null,similar=null,cmp=null;
        for(const b of books){if(b.id===j.bookId)continue;let bf=b.fp;if(!bf&&b.fpS){try{bf=JSON.parse(b.fpS)}catch(_){}}if(!bf)continue;const c=T.compareBooks(fp,bf);if(c.verdict==='duplicate'){dupOf=b;cmp=c;break}if(c.verdict==='revision'&&!similar){similar=b;cmp=c}}
        if(dupOf){await this._finish(id,'duplicate','이미 등록된 교재와 내용이 같습니다: '+(dupOf.title||dupOf.id)+' ('+cmp.reason+') — 자동 제외',{duplicateOf:dupOf.id});return {id,state:'duplicate'}}
        if(similar&&!(h.allowRevision||j.allowRevision)){await this._finish(id,'review','개정판/유사 교재 가능성: '+(similar.title||similar.id)+' — 중복으로 처리하지 않고 확인을 기다립니다',{similarTo:similar.id,gate});return {id,state:'review'}}
        if(!gate.pass){await this._finish(id,'review','자동 검수 보류: '+gate.issues.join(' / '),{gate});return {id,state:'review'}}
        // 등록
        const bookId=j.bookId||('b_'+j.sha256.slice(0,12));
        await this._patch(id,{state:'registering',phase:'문제저장소 등록',bookId,progress:{done:j.progress&&j.progress.done||0,total:ex.items.length},gate:{pass:true,located:gate.locatedRatio,empty:gate.emptyRatio}});
        const reg=await this._register(id,j,bookId,doc,ex,say,h);
        const ver=T.verificationSummary(ex.items),cnt=await this._countBook(bookId),safeCount=cnt.autoGrade;
        await this.db.set('officeBooks',bookId,{id:bookId,title:j.title,fpS:JSON.stringify(fp),count:ex.items.length,sha256:j.sha256,jobId:id,registeredAt:this.now(),aiCalls:0});
        const report={jobId:id,title:j.title,name:j.name,state:'done',total:ex.items.length,registered:cnt.registered,added:reg.registered,skipped:reg.skipped,autoGradeAllowed:safeCount,
          needReview:cnt.registered-safeCount,verification:ver,sample:T.pickSample(ex.items,3).map(s=>s.problemNo),aiCalls:0,ms:Date.now()-t0,note:'정답은 표본 확인 전까지 전수 검증이 아닙니다. 자동채점은 검증된 정답만 허용합니다.'};
        await this.db.set('officeReports',id,Object.assign({},report,{createdAt:this.now()}));
        await this._finish(id,'done','등록 '+cnt.registered+'문항 · 자동채점 가능 '+safeCount+' · 확인 필요 '+(cnt.registered-safeCount),{report,bookId});
        return {id,state:'done',report};
      }catch(e){
        const msg=await this._err(id,'실행',e);
        await this._patch(id,{state:'error',phase:'오류'});await this._techTask(id,msg);
        return {id,state:'error',error:msg};
      }finally{await this._closeDoc()}
    }
    async _closeDoc(){if(this._doc&&this.engine.close){await this.engine.close(this._doc);this._doc=null}}
    async _finish(id,state,message,extra){await this._patch(id,Object.assign({state,phase:STATE[state],message,lease:null},extra||{}));await this.db.set('officeReports',id,Object.assign({jobId:id,state,message,createdAt:this.now()},extra&&extra.report?{}:{}),{merge:true})}
    async _techTask(id,reason){await this.db.set('officeTasks','tech_'+id,{kind:'improve',dept:'tech',staff:'tech1',jobId:id,title:'교재 등록 오류 개선',reason:String(reason).slice(0,300),status:'대기',createdAt:this.now()},{merge:true})}

    // 쪽 단위 등록. 중간에 끊겨도 progress.pageDone 다음 쪽부터 이어한다(문서 ID가 고정이라 같은 쪽을 다시 해도 중복이 생기지 않는다)
    async _register(id,j,bookId,doc,ex,say,h){
      const cur=await this._job(id),startAfter=(cur.progress&&cur.progress.pageDone)||0;
      const pages=[...new Set(ex.items.map(i=>i.page))].sort((a,b)=>a-b);
      let registered=(cur.progress&&cur.progress.registered)||0,skipped=(cur.progress&&cur.progress.skipped)||[];
      for(const pg of pages){
        if(pg<=startAfter)continue;
        if(h.stopAfterPages!=null&&pages.indexOf(pg)>=h.stopAfterPages)throw new Error('시험용 중단');
        await this.heartbeat(id);
        const crops=await this.engine.cropPage(doc,pg,ex.items);const byNo=new Map(crops.map(c=>[String(c.problemNo),c]));
        for(const it of ex.items.filter(x=>x.page===pg)){
          const c=byNo.get(String(it.problemNo)),pid='of_'+bookId+'_'+pad4(it.problemNo);
          if(!c||c.leak>0.001){skipped.push({no:+it.problemNo,reason:!c?'이미지 생성 실패':'정답이 이미지에 남아 있어 제외'});continue}
          const existing=await this.db.get('problems',pid),existingKey=await this.db.get('problemKeys',pid);
          const up=existing&&existing.cropKey?{key:existing.cropKey,url:existing.imageUrl}:await this.storage.putCrop(c.blob,{bookId,no:it.problemNo});
          const docs=buildProblemDocs({bookId,job:j,item:it,up,now:this.now(),pid,existing,existingKey});
          // 정답키(학생 비공개)를 먼저 쓰고, 공개 문제를 나중에 쓴다 — 보이는 문제는 항상 정답키가 있다
          if(Object.keys(docs.key).length)await this.db.set('problemKeys',pid,docs.key,{merge:true});
          if(Object.keys(docs.problem).length)await this.db.set('problems',pid,docs.problem,{merge:true});
          if(!existing)registered++;
        }
        await this._patch(id,{progress:{done:Math.min(ex.items.length,ex.items.filter(x=>x.page<=pg).length),total:ex.items.length,pageDone:pg,registered,skipped:skipped.slice(0,50)}});
        say('등록 '+registered+'/'+ex.items.length,{done:registered,total:ex.items.length});
      }
      return {registered,skipped};
    }
    // 문서 ID가 필요한 읽기. 화면은 entries를 주고, 시험용 저장소는 문서 안의 ID를 쓴다
    async _entries(c,prefix){
      if(this.db.entries)return this.db.entries(c,prefix);
      return (await this.db.list(c,{})).map(d=>({id:d.occurrenceId||d.problemId||d.id,data:d})).filter(e=>!prefix||String(e.id).startsWith(prefix));
    }
    // 추출한 수가 아니라 실제로 저장된 문제·정답을 다시 읽어 센다
    async _countBook(bookId){
      const pre='of_'+bookId+'_',ps=await this._entries('problems',pre),ks=new Map((await this._entries('problemKeys',pre)).map(k=>[k.id,k.data]));
      return {registered:ps.length,autoGrade:ps.filter(p=>{const k=ks.get(p.id);return k&&k.autoGradeAllowed===true&&String(k.answer||'').trim()!==''}).length};
    }
    async _runBundle(id,j,file,say){
      if(!file){await this._patch(id,{state:'error',phase:'묶음 파일 필요',lease:null,message:'같은 묶음 파일을 다시 선택하면 남은 문항만 이어서 등록합니다.'});return {id,state:'error',error:'묶음 파일을 다시 선택해 주세요'}}
      try{
        const b=D.parseBundle(file.data||file);
        await this._patch(id,{state:'registering',phase:'시험 등록',title:b.book.title,progress:{done:0,total:b.problems.length||b.holds.length}});
        const beat=async()=>{await this.heartbeat(id)};
        let shown=0;
        const r=await D.registerBundle({db:this.db,storage:this.storage,now:this.now,entries:(c,p)=>this._entries(c,p),beat},b,(done,total,label)=>{say(label+' '+done+'/'+total,{done,total});if(done-shown>=40){shown=done;this._patch(id,{phase:label,progress:{done,total}}).catch(()=>{})}});
        const why=(r.failed[0]||r.testFailed[0]||{}).reason||'',kept=r.changedExisting.length?'기존 문서 '+r.changedExisting.length+'개가 등록 중에 바뀜(확인 필요)':'기존 문항·정답 변경 0건';
        await this.db.set('officeReports',id,{jobId:id,title:r.title,kind:'bundle',result:Object.assign({},r,{failed:r.failed.slice(0,50),changedExisting:r.changedExisting.slice(0,50)}),aiCalls:0,createdAt:this.now()});
        if(r.stoppedAt==='test'){await this._finish(id,'review','시험 등록 '+r.tested+'문항에서 멈춤 — 나머지는 등록하지 않았습니다. '+(why||kept));return {id,state:'review',bundle:r}}
        const text='새로 등록 '+r.saved+' · 이미 있어 보존 '+r.exists+(r.keyFilled?' · 빠진 정답 채움 '+r.keyFilled:'')+(r.typeFilled?' · 유형 연결 '+r.typeFilled:'')+(r.unitFilled?' · 단위 필수 표시 '+r.unitFilled:'')+' · 실패 '+r.failed.length+' · 저장 확인 '+r.registered+'/'+r.total+' · '+kept+(r.holds?' · 보류함 보관 '+(r.holds.saved+r.holds.exists)+'/'+r.holds.total:'')+(r.book.total?' · '+D.bookLine({title:r.title,...r.book,complete:r.book.count>=r.book.total}):'');
        await this.db.set('officeBooks','bundle_'+b.book.id,{id:'bundle_'+b.book.id,title:b.book.title,kind:'bundle',count:r.book.count,...(r.book.total?{total:r.book.total,held:r.book.held,pageTotals:b.book.pageTotals,partial:r.book.count<r.book.total}:{}),sourceSha:b.book.sourceSha||[],registeredAt:this.now(),aiCalls:0},{merge:true});
        if(r.registered<r.total||r.holds&&r.holds.saved+r.holds.exists<r.holds.total){await this._patch(id,{state:'error',phase:'일부 남음',lease:null,lastError:why||((r.holds&&r.holds.failed[0]||{}).reason||''),message:text+' — 같은 파일을 다시 선택하면 남은 문항만 이어집니다.'});return {id,state:'error',error:text,bundle:r}}
        await this._finish(id,'done',text,{progress:{done:r.total,total:r.total},partialBook:r.book.total>0&&r.book.count<r.book.total});return {id,state:'done',bundle:r,message:text};
      }catch(e){const m=await this._err(id,'묶음 등록',e);await this._patch(id,{state:'error',phase:'오류',lease:null});return {id,state:'error',error:m}}
    }
    async linkTypes(onStep){return D.linkTypes({db:this.db,entries:(c,p)=>this._entries(c,p)},onStep)}
    async stats(){const [p,k,h,b]=await Promise.all([this._entries('problems'),this._entries('problemKeys'),this._entries('problemHolds'),this._entries('officeBooks')]);return D.stats(p,k,b.map(e=>({title:e.data.title,total:e.data.total||0,bookId:e.id.replace(/^bundle_/,'')})),h)}
    // 원장실 보고 — 작업 상태를 한눈에
    async report(){
      const jobs=await this.db.list('officeJobs',{}),tasks=await this.db.list('officeTasks',{});
      const by={};jobs.forEach(j=>by[j.state]=(by[j.state]||0)+1);
      return {jobs,tasks,by,aiCalls:jobs.reduce((s,j)=>s+(j.aiCalls||0),0)};
    }
    // 대기·오류 작업 다시 시도(원본은 서버에 있으므로 다시 첨부하지 않는다)
    async retry(id,opt){await this._patch(id,Object.assign({state:'queued',phase:'재시도',lease:null,message:''},opt||{}));return this.run(id,null)}
    // AI 사고력이 필요한 업무: Claude/Duet 인계서 + 결과 붙여넣기
    async createHandoff({title,brief,kind}){
      const id='h_'+Date.now().toString(36);
      const prompt=['[업무 인계서] '+title,'소속: 남악수학 M&m 원장실 · 총괄비서 → '+(kind||'홍보마케팅')+' 담당','','■ 요청','  '+brief,'','■ 지켜야 할 것','  - 학원 계정(남악수학 M&m, "성적을 넘어 성장하다")과 개인 계정(백지하 | 성장구조 설계자)은 분리','  - 학생 실명·학년 등 개인정보를 넣지 않는다','  - 외부 게시는 하지 않는다(원장 결재 후 직접 게시)','  - 글과 함께 올릴 이미지 추천을 포함한다','','■ 결과 형식','  - 초안 본문 + 이미지 추천 + 확인이 필요한 사실 목록','  - 확실하지 않은 숫자는 "미확인"으로 표시'].join('\n');
      await this.db.set('officeTasks',id,{kind:'handoff',handoffKind:kind||'marketing',title,brief,prompt,status:'인계 대기',result:'',createdAt:this.now()});return {id,prompt};
    }
    async saveHandoffResult(id,text){await this.db.update('officeTasks',id,{result:String(text||'').slice(0,20000),status:'결과 수신',receivedAt:this.now()})}
  }
  const api={Office,buildProblemDocs,M,assign,STATE,RUNNING,LEASE_MS,bookTitleFromName,pad4};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmOffice=api;
})(typeof self!=='undefined'?self:this);
