const PDF_AUTO_AUDIT_VERSION='pdf-evidence-v2';
const PDF_AUTO_AUDIT_LABELS={
  missing:'문항 누락',duplicate:'문항 중복',clipped:'문항 잘림',formula:'수식 영역 누락',figure:'도형·비텍스트 영역 누락',
  condition:'조건 영역 누락',title:'유형 제목 혼입',exposure:'정답·해설 노출',answerMatch:'출처 정답 불일치',
  math:'계산 결과 불일치',unmatched:'출처 매칭 불확실',scan:'텍스트 번호 확인 불가',inventory:'추가 인쇄 번호 확인 필요'
};
function pdfAuditValidBox(box){
  return !!box&&['left','top','right','bottom'].every(key=>Number.isFinite(box[key])&&box[key]>=0&&box[key]<=1)&&box.left<box.right&&box.top<box.bottom;
}
function pdfAuditCoverage(box,part){
  if(!pdfAuditValidBox(box)||!pdfAuditValidBox(part))return 0;
  const width=Math.max(0,Math.min(box.right,part.right)-Math.max(box.left,part.left));
  const height=Math.max(0,Math.min(box.bottom,part.bottom)-Math.max(box.top,part.top));
  return width*height/((part.right-part.left)*(part.bottom-part.top));
}
function pdfAuditRational(input){
  const text=String(input??'').trim().replace(/[−–]/g,'-');
  const match=text.match(/^([+-]?)(\d{1,10})(?:\.(\d{1,10})|\/(\d{1,10}))?$/);
  if(!match)return null;
  const [,sign,whole,decimal,divisor]=match;
  const denominator=divisor?BigInt(divisor):10n**BigInt((decimal||'').length);
  return denominator?[BigInt((sign==='-'?'-':'')+whole+(decimal||'')),denominator]:null;
}
function pdfAuditSameAnswer(a,b){
  const left=pdfAuditRational(a),right=pdfAuditRational(b);
  if(left&&right)return left[0]*right[1]===right[0]*left[1];
  return String(a).replace(/\s/g,'')===String(b).replace(/\s/g,'');
}
function pdfAuditSolveArithmetic(prompt){
  const text=String(prompt||'').trim().replace(/[−–]/g,'-').replace(/。/g,'.');
  const match=text.match(/^(?:calculate\s+|evaluate\s+|다음을 계산하시오[.:]\s*)?([+-]?\d{1,10}(?:\.\d{1,10})?)\s*([+\-×*÷/])\s*([+-]?\d{1,10}(?:\.\d{1,10})?)(?:\s*(?:의 값을 구하시오[.]?|을 계산하시오[.]?|=\s*\?|[?]|[.]))?$/i);
  if(!match)return null;
  const [,x,op,y]=match,[a,b]=pdfAuditRational(x),[c,d]=pdfAuditRational(y);
  if(op==='+'||op==='-')return [a*d+(op==='+'?1n:-1n)*c*b,b*d];
  if(op==='×'||op==='*')return [a*c,b*d];
  return c===0n?null:[a*d,b*c];
}
function pdfAuditOccurrence(page,key){return JSON.stringify([page,key]);}
function pdfAuditGroup(rows,keyOf){
  const groups=new Map();
  for(const row of rows){
    const key=keyOf(row);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  return groups;
}
function pdfAuditCropIssues(reference,crop){
  const issues=new Set();
  if(reference.page!==crop.page||!pdfAuditValidBox(crop.rect))issues.add('clipped');
  else{
    for(const evidence of reference.evidence||[]){
      if(pdfAuditCoverage(crop.rect,evidence.rect)<.78)issues.add(evidence.kind);
    }
    for(const area of reference.restricted||[]){
      if(pdfAuditCoverage(crop.rect,area.rect)>.17)issues.add(area.kind);
    }
  }
  if(crop.teacherOnly||crop.containsAnswer)issues.add('exposure');
  const observed=crop.answer||crop.linkedAnswer||reference.answer;
  const supplied=crop.linkedAnswer||crop.answer;
  if((reference.answer&&supplied&&!pdfAuditSameAnswer(reference.answer,supplied))
    ||(crop.answer&&crop.linkedAnswer&&!pdfAuditSameAnswer(crop.answer,crop.linkedAnswer))||crop.linkedSourceOk===false)issues.add('answerMatch');
  const solution=pdfAuditSolveArithmetic(reference.prompt),candidate=pdfAuditRational(observed);
  if(solution&&observed&&(!candidate||candidate[0]*solution[1]!==solution[0]*candidate[1]))issues.add('math');
  return {issues:[...issues],mathChecked:!!(solution&&observed)};
}
function auditPdfEvidence({references,crops,diagnostics=[]}){
  const start=performance.now(),findings=[],repairs=[],clearCrops=[],attention=new Set();
  const referenceGroups=pdfAuditGroup(references,row=>pdfAuditOccurrence(row.labelPage,row.key));
  const cropGroups=pdfAuditGroup(crops,row=>pdfAuditOccurrence(row.labelPage,row.key));
  const identical=pdfAuditGroup(crops.filter(row=>row.hash),row=>row.hash);
  const duplicateIds=new Set([...identical.values()].filter(rows=>rows.length>1).flatMap(rows=>rows.map(row=>row.id)));
  let checked=0,mathChecked=0,crossMatched=0;
  function report(row,issues,phase='open'){
    if(!issues.length)return;
    findings.push({id:row.id||'',key:row.key||'',page:row.labelPage||row.page,issues,phase});
    if(phase==='open')attention.add(pdfAuditOccurrence(row.labelPage||row.page,row.key||''));
  }
  for(const [key,expected] of referenceGroups){
    const actual=cropGroups.get(key)||[];
    const reference=expected[0];
    if(expected.length>1){report(reference,['unmatched']);continue;}
    if(!actual.length){report(reference,['missing']);continue;}
    if(actual.length>1){report(reference,['duplicate']);continue;}
    const crop=actual[0],result=pdfAuditCropIssues(reference,crop);
    checked++;
    if(result.mathChecked)mathChecked++;
    if((reference.answer&&(crop.linkedAnswer||crop.answer))||(crop.answer&&crop.linkedAnswer))crossMatched++;
    if(duplicateIds.has(crop.id))result.issues.push('duplicate');
    if(!result.issues.length&&crop.reviewable&&reference.evidence?.some(item=>item.kind==='clipped')){
      clearCrops.push({id:crop.id,key:crop.key,page:crop.page,labelPage:crop.labelPage,rect:crop.rect,
        revision:crop.revision,cropKey:crop.cropKey,hash:crop.hash});
    }
    const canRepair=crop.repairable&&reference.page===crop.page&&pdfAuditValidBox(reference.rect)&&pdfAuditValidBox(crop.rect)
      &&reference.evidence?.some(item=>item.kind==='clipped')&&result.issues.some(issue=>['clipped','formula','figure','condition','title','exposure'].includes(issue));
    // Only the working copy changes. Re-check the proposed region with the same source evidence.
    if(canRepair){
      const after=pdfAuditCropIssues(reference,{...crop,rect:reference.rect}).issues;
      const remaining=result.issues.filter(issue=>!['clipped','formula','figure','condition','title','exposure'].includes(issue)||after.includes(issue));
      if(remaining.length<result.issues.length&&after.every(issue=>result.issues.includes(issue))){
        repairs.push({id:crop.id,key:crop.key,page:crop.page,labelPage:crop.labelPage,before:crop.rect,after:reference.rect,issues:result.issues,remaining});
        report(crop,result.issues.filter(issue=>!remaining.includes(issue)),'proposal');
        report(crop,remaining);
        continue;
      }
    }
    report(crop,result.issues);
  }
  for(const [key,actual] of cropGroups){
    if(!referenceGroups.has(key))for(const crop of actual)report(crop,crop.teacherOnly||crop.containsAnswer?['unmatched','exposure']:['unmatched']);
  }
  for(const flag of diagnostics)report(flag,flag.issues);
  return {version:PDF_AUTO_AUDIT_VERSION,counts:{references:references.length,crops:crops.length,checked,mathChecked,crossMatched,unresolved:attention.size},
    elapsedMs:Math.round(performance.now()-start),findings,repairs,clearCrops,ai:{calls:0,tokens:0,apiUsd:0}};
}
function attachPdfAuditSecondOpinion(run,packet){
  if(packet?.schema!=='mnm-pdf-audit-second-opinion-v1'||packet.runId!==run.id||packet.version!==run.version
    ||!['ocr','ai','human'].includes(packet.method)||typeof packet.model!=='string'||!packet.model.trim()||packet.model.length>100
    ||!Number.isFinite(packet.apiUsd)||packet.apiUsd<0||!Number.isInteger(packet.tokens)||packet.tokens<0
    ||!Array.isArray(packet.findings)||packet.findings.length>10000)throw new Error('같은 검수 실행의 형식에 맞는 교차 검수 JSON을 선택하세요.');
  const allowed=new Set(run.targets.map(row=>pdfAuditOccurrence(row.page,row.key)));
  const seen=new Set();
  const findings=packet.findings.map(row=>{
    const key=pdfAuditOccurrence(row.page,row.key);
    if(!allowed.has(key)||seen.has(key)||!Array.isArray(row.issues)||row.issues.some(issue=>!Object.hasOwn(PDF_AUTO_AUDIT_LABELS,issue)))throw new Error('검수 결과에 없거나 중복된 문항·오류 종류입니다.');
    seen.add(key);
    return {page:row.page,key:row.key,issues:[...new Set(row.issues)]};
  });
  return {method:packet.method,model:packet.model.trim(),apiUsd:packet.apiUsd,tokens:packet.tokens,findings};
}
function pdfAuditClearCandidates(run){
  const blockers=[...run.findings.filter(row=>row.issues.length),...(run.opinions||[]).flatMap(opinion=>opinion.findings.filter(row=>row.issues.length))];
  const specific=new Set(blockers.map(row=>pdfAuditOccurrence(row.page,row.key)));
  const pages=new Set(blockers.filter(row=>row.issues.some(issue=>['scan','inventory','missing','unmatched'].includes(issue))).map(row=>row.page));
  return (run.clearCrops||[]).filter(row=>!specific.has(pdfAuditOccurrence(row.labelPage,row.key))&&!pages.has(row.page)&&!pages.has(row.labelPage));
}
if(typeof module==='object'&&module.exports)module.exports={auditPdfEvidence,attachPdfAuditSecondOpinion,pdfAuditClearCandidates};

function pdfAuditBox(left,top,right,bottom,width,height){
  const bounded=(value,size)=>Math.max(0,Math.min(1,value/size));
  return {left:bounded(left,width),top:bounded(top,height),right:bounded(right,width),bottom:bounded(bottom,height)};
}
function pdfAuditTextParts(plan){
  return plan.items.flatMap(item=>{
    const tr=item.transform||[],x=Number(tr[4]),y=plan.height-Number(tr[5]);
    const text=String(item.str||'').trim(),height=Math.abs(Number(item.height||tr[3]))||8;
    const width=Number(item.width)||0;
    if(!text||!Number.isFinite(x+y)||width<=0)return [];
    const rect=pdfAuditBox(x,y-height*.77,x+width,y+height*.20,plan.width,plan.height);
    if(!pdfAuditValidBox(rect))return [];
    return [{text,x,y,rect}];
  });
}
function pdfAuditRestrictedParts(plan){
  const rows=problemPdfJoinedTextLines(plan.items.map(item=>({
    text:item.str,x:item.transform?.[4],y:item.transform?.[5],w:item.width,h:item.height
  })),true);
  return rows.flatMap(line=>{
    const t=line.text.trim();
    const kind=/^유형\s*\d{1,3}(?:\s|$)/.test(t)?'title':
      /^(?:정답|모범\s*답안|해설|풀이|Answer|Solution)(?:\s|[:：①②③④⑤]|$)/i.test(t)?'exposure':'';
    if(!kind)return [];
    const y=plan.height-line.y;
    const rect=pdfAuditBox(line.x,y-9,line.x+Math.min(45,Math.max(15,t.length*4)),y+2,plan.width,plan.height);
    return pdfAuditValidBox(rect)?[{kind,rect}]:[];
  });
}
async function pdfAuditNonTextInk(page,plan,parts,regions){
  if(!regions.length)return new Map();
  const viewport=page.getViewport({scale:Math.min(1,820/Math.max(plan.width,plan.height))});
  const canvas=document.createElement('canvas');
  const width=canvas.width=Math.ceil(viewport.width),height=canvas.height=Math.ceil(viewport.height);
  const context=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  try{
    await page.render({canvasContext:context,viewport}).promise;
    context.fillStyle='#fff';
    for(const {rect} of parts)context.fillRect(Math.floor(rect.left*width)-2,Math.floor(rect.top*height)-4,
      Math.ceil((rect.right-rect.left)*width)+4,Math.ceil((rect.bottom-rect.top)*height)+7);
    const pixels=context.getImageData(0,0,width,height).data, result=new Map();
    for(const region of regions){
      const {left,top,right,bottom}=region.rect, found=[];
      const yEnd=Math.floor(bottom*height)-2,xEnd=Math.floor(right*width)-2;
      for(let y=Math.ceil(top*height)+2;y<yEnd;y+=16){
        for(let x=Math.ceil(left*width)+2;x<xEnd;x+=16){
          const xLimit=Math.min(xEnd,x+16),yLimit=Math.min(yEnd,y+16);
          let lowX=xLimit,highX=x,lowY=yLimit,highY=y,ink=0;
          for(let iy=y;iy<yLimit;iy++){
            for(let ix=x;ix<xLimit;ix++){
              const offset=(iy*width+ix)*4;
              if(pixels[offset]+pixels[offset+1]+pixels[offset+2]>420)continue;
              ink++;lowX=Math.min(lowX,ix);highX=Math.max(highX,ix);lowY=Math.min(lowY,iy);highY=Math.max(highY,iy);
            }
          }
          if(ink>=13&&highX-lowX>=3&&highY-lowY>=3)found.push({kind:'figure',rect:pdfAuditBox(lowX,lowY,highX+1,highY+1,width,height)});
        }
      }
      result.set(region,found);
    }
    return result;
  }finally{canvas.width=canvas.height=0;}
}
function pdfAuditQuestionKey(row){return problemPdfRegionAnswerKey(row)||problemReviewNumber(row.problemNo);}
function pdfAuditRepairable(row){
  return ['review','ready'].includes(row.status)&&!row.cropEditedAt&&!row.imageSourceVerified&&row.answerMethod!=='director-review'&&
    !row.canonicalProblemId&&!!row.originalRegion;
}
async function preparePdfEvidence(analysis,{drafts,assetKind,answerSources,onPage}={}){
  const references=[],diagnostics=[];
  const allRegions=[...analysis.byPage.values()].flat();
  const totals=problemPdfAnswerKeyCounts(allRegions);
  const answers=await problemPdfExtractAnswerCandidates(analysis.pdf,{plans:analysis.plans,detectConflicts:true});
  for(const plan of analysis.plans){
    onPage?.(plan.pageNo,analysis.plans.length);
    if(plan.isAnswerPage)continue;
    const regions=analysis.byPage.get(plan.pageNo)||[],parts=pdfAuditTextParts(plan),restricted=pdfAuditRestrictedParts(plan);
    if(!parts.length||(!analysis.useText&&plan.candidates.length))diagnostics.push({page:plan.pageNo,key:'PDF',issues:['scan']});
    const pageRefs=regions.map(region=>{
      const rect=problemRegionRatios(region,plan),key=pdfAuditQuestionKey(region);
      const evidence=parts.filter(part=>pdfAuditCoverage(rect,part.rect)>.96&&!restricted.some(area=>pdfAuditCoverage(part.rect,area.rect)>.5)).flatMap(part=>{
        const kinds=['clipped'];
        if(/[=√^∫∑≤≥π²³⁴±]|[A-Za-z]\s*[+\-×÷]/.test(part.text))kinds.push('formula');
        if(/단[,:：]|이면|일\s*때|인\s*경우|조건|만족|\b(?:if|given|where|assuming)\b/i.test(part.text))kinds.push('condition');
        return kinds.map(kind=>({kind,rect:part.rect}));
      });
      const answerKey=problemPdfRegionAnswerKey(region),answer=answers.get(answerKey);
      return {key,page:plan.pageNo,labelPage:region.labelOrigin?.page||plan.pageNo,rect,evidence,restricted,
        prompt:problemPdfRegionText(plan.items,region,plan.height),answer:totals.get(answerKey)===1&&!answer?.conflict?answer?.answer||'':''};
    });
    const raster=await pdfAuditNonTextInk(analysis.pages[plan.pageNo],plan,parts,pageRefs);
    for(const reference of pageRefs)reference.evidence.push(...(raster.get(reference)||[]));
    references.push(...pageRefs);
  }
  const numeric=new Set(references.filter(item=>/^\d+$/.test(item.key)).map(item=>Number(item.key)));
  const expectedLabels=new Set(references.map(item=>pdfAuditOccurrence(item.labelPage,item.key)));
  for(const plan of analysis.plans){
    if(plan.isAnswerPage)continue;
    const rails=[analysis.meta.leftRail,analysis.meta.rightRail].filter(Number.isFinite);
    for(const mark of plan.candidates||[]){
      const key=pdfAuditOccurrence(plan.pageNo,mark.no);
      if(mark.strength>=3&&rails.some(x=>Math.abs(x-mark.xn)<.012)&&!expectedLabels.has(key)&&numeric.has(mark.n-1)&&numeric.has(mark.n+1)){
        diagnostics.push({page:plan.pageNo,key:mark.no,issues:['inventory']});
        expectedLabels.add(key);
      }
    }
  }
  const crops=drafts?drafts.map(draft=>{
    const suggestion=draft.answerSuggestion,linkedAsset=answerSources?.get(suggestion?.sourceId);
    const answerPage=Number(suggestion?.answerPage)||0;
    const linkedSourceOk=!answerSources||!suggestion?.value||!!linkedAsset&&answerPage>=1&&answerPage<=Number(linkedAsset.pageCount);
    return {id:draft.id,key:pdfAuditQuestionKey(draft),page:Number(draft.page),labelPage:Number(draft.labelOrigin?.page||draft.page),
      rect:draft.originalRegion,hash:draft.cropHash||'',answer:draft.answer||'',linkedAnswer:suggestion?.value||'',linkedSourceOk,
      teacherOnly:assetKind==='teacher',containsAnswer:/^(?:정답|해설|풀이)(?:[ :：①②③④⑤]|$)/m.test(String(draft.rawText||draft.problemText||'')),
      reviewable:problemCanVerifyImage(draft)&&!draft.imageSourceVerified&&!!draft.cropKey&&!!draft.cropHash,
      repairable:pdfAuditRepairable(draft),revision:draft.updatedAt||'',cropKey:draft.cropKey||''};
  }):references.map((reference,i)=>({...reference,id:'reference-'+(i+1),teacherOnly:assetKind==='teacher'}));
  return {references,crops,diagnostics};
}
async function runPdfEvidenceAudit(analysis,options){
  const start=performance.now(),inputs=await preparePdfEvidence(analysis,options);
  const result=auditPdfEvidence(inputs),targetKeys=new Map();
  for(const row of [...inputs.references,...inputs.crops,...inputs.diagnostics]){
    const page=row.labelPage||row.page;
    targetKeys.set(pdfAuditOccurrence(page,row.key),{page,key:row.key});
  }
  const originalCrops=new Map(inputs.crops.map(row=>[row.id,row]));
  for(const repair of result.repairs){
    const row=originalCrops.get(repair.id);
    repair.revision=row.revision;repair.cropKey=row.cropKey;
  }
  return {...result,id:crypto.randomUUID(),createdAt:new Date().toISOString(),targets:[...targetKeys.values()],
    durationMs:Math.round(performance.now()-start)};
}

function pdfAuditJournal(sourceId){
  return fsdb.collection('problemSources').doc(sourceId).collection('auditRuns');
}
async function persistPdfEvidenceRun(sourceId,run){
  const {targets,findings,repairs,clearCrops,...summary}=run;
  const ref=pdfAuditJournal(sourceId).doc(run.id);
  for(const [kind,rows] of Object.entries({targets,findings,repairs,clearCrops})){
    for(let i=0;i<rows.length;i+=100)await ref.collection('results').doc(kind+'_'+i).set({kind,offset:i,rows:rows.slice(i,i+100)});
  }
  await ref.set({...summary,sourceId});
}
async function readPdfEvidenceRun(sourceId,runId=''){
  const journal=pdfAuditJournal(sourceId);
  const doc=runId?await journal.doc(runId).get():(await journal.orderBy('createdAt','desc').limit(1).get()).docs[0];
  if(!doc?.exists)return null;
  const run={...doc.data(),targets:[],findings:[],repairs:[],clearCrops:[]};
  const chunks=await doc.ref.collection('results').get();
  for(const {kind,rows} of chunks.docs.map(row=>row.data()).sort((a,b)=>a.offset-b.offset)){
    if(['targets','findings','repairs','clearCrops'].includes(kind))run[kind].push(...rows);
  }
  const [opinions,approvals]=await Promise.all([doc.ref.collection('opinions').get(),doc.ref.collection('approvals').get()]);
  run.opinions=opinions.docs.map(row=>row.data());
  const completed=new Set(approvals.docs.map(row=>row.id));
  run.clearCrops=run.clearCrops.filter(row=>!completed.has(row.id));
  return run;
}
async function examineTextbookPdf(source,{parentRunId=''}={}){
  const blob=await readTextbookOriginal(source);
  const snapshot=await fsdb.collection('problemDrafts').where('sourceId','==',source.id).get();
  const drafts=snapshot.docs.map(textbookRow).filter(row=>!['excluded','superseded'].includes(row.status));
  const analysis=await analyzeLocalProblemPdf(blob,(page,total)=>pdfBackgroundMessage('원본 번호·영역 확인 '+page+'/'+total+'쪽'));
  try{
    const answerSources=new Map(textbookSources(source.textbookId).filter(row=>['answers','teacher'].includes(row.assetKind)&&row.backgroundImportState==='archived').map(row=>[row.id,row]));
    const run=await runPdfEvidenceAudit(analysis,{drafts,assetKind:source.assetKind,answerSources,onPage:(page,total)=>pdfBackgroundMessage('원본 근거 검사 '+page+'/'+total+'쪽')});
    run.sourceId=source.id;run.parentRunId=parentRunId;run.sourceEvidence=textbookAssetEvidence(source);
    await persistPdfEvidenceRun(source.id,run);
    return run;
  }finally{await analysis.pdf.destroy();}
}
async function confirmCleanTextbookCrops(){
  const previous=textbookShelf.autoAudit,source=textbookAutoAuditSource(previous?.sourceId);
  if(!source||previous.version!==PDF_AUTO_AUDIT_VERSION)return;
  const count=pdfAuditClearCandidates(previous).length;
  if(!count||!confirm('경고 없는 문항 '+count+'건의 이미지와 원본 출처를 일괄 확인할까요?'))return;
  await textbookAction(async()=>{
    const journal=pdfAuditJournal(source.id).doc(previous.id);
    const run=await readPdfEvidenceRun(source.id,previous.id);
    if(!run||run.sourceEvidence!==textbookAssetEvidence(source))throw new Error('원본 정보가 바뀌었습니다. 자동 검수를 다시 실행해주세요.');
    const candidates=pdfAuditClearCandidates(run),sourceRef=fsdb.collection('problemSources').doc(source.id);
    let confirmed=0;
    for(let start=0;start<candidates.length;start+=30){
      const group=candidates.slice(start,start+30);
      confirmed+=await fsdb.runTransaction(async tx=>{
        const refs=group.map(row=>fsdb.collection('problemDrafts').doc(row.id));
        const [savedRun,savedSource,...drafts]=await Promise.all([tx.get(journal),tx.get(sourceRef),...refs.map(ref=>tx.get(ref))]);
        if(!savedRun.exists||textbookAssetEvidence(savedSource.data())!==run.sourceEvidence||
          (savedRun.data().opinionRevision||'')!==(run.opinionRevision||'')){
          throw new Error('원본 또는 교차 검수 결과가 바뀌었습니다. 자동 검수를 다시 열어주세요.');
        }
        let updated=0;
        for(const [i,snapshot] of drafts.entries()){
          const row=snapshot.data(),candidate=group[i];
          if(!snapshot.exists||!problemCanVerifyImage(row)||row.sourceId!==source.id||row.imageSourceVerified||
            (row.updatedAt||'')!==candidate.revision||row.cropKey!==candidate.cropKey||row.cropHash!==candidate.hash||
            Number(row.page)!==candidate.page||pdfAuditQuestionKey(row)!==candidate.key||
            !pdfAuditValidBox(row.originalRegion)||Object.keys(candidate.rect).some(edge=>row.originalRegion[edge]!==candidate.rect[edge]))continue;
          const now=new Date().toISOString();
          tx.update(refs[i],{imageSourceVerified:true,imageSourceVerifiedAt:now,imageSourceAuditId:run.id,
            status:problemDraftStatus({...row,imageSourceVerified:true}),updatedAt:now});
          tx.set(journal.collection('approvals').doc(candidate.id),{draftId:candidate.id,page:candidate.page,at:now});
          updated++;
        }
        return updated;
      });
    }
    textbookShelf.autoAudit=await readPdfEvidenceRun(source.id,run.id);
    problemStore.ingest.loaded=false;
    textbookShelf.notice='이미지·출처 '+confirmed+'건 확인 · 보류 '+Math.max(0,count-confirmed)+'건';
  });
}
function textbookAutoAuditSource(id){
  return textbookSources(textbookSelected()?.id).find(row=>row.id===id&&row.assetKind==='problems'&&row.sourceUploaded&&['complete','partial'].includes(row.backgroundImportState));
}
async function openTextbookAutoAudit(id,reopen=false){
  const source=textbookAutoAuditSource(id);
  if(!source)return;
  await textbookAction(async()=>{
    textbookShelf.autoAudit=reopen?await readPdfEvidenceRun(id,typeof reopen==='string'?reopen:''):await examineTextbookPdf(source);
    if(!textbookShelf.autoAudit)textbookShelf.notice='저장한 자동 검수 기록이 없습니다.';
  });
}
function isCurrentPdfAuditCrop(row,repair){
  return !!row&&pdfAuditRepairable(row)&&row.page===repair.page&&(row.updatedAt||'')===repair.revision&&(row.cropKey||'')===repair.cropKey&&
    ['left','top','right','bottom'].every(edge=>row.originalRegion[edge]===repair.before[edge]);
}
function pdfAuditCanApply(run,repair){
  return !repair.remaining.length&&!(run.opinions||[]).some(opinion=>opinion.findings.some(row=>
    row.page===repair.labelPage&&row.key===repair.key&&row.issues.length));
}
async function applyTextbookAuditRepairs(){
  const run=textbookShelf.autoAudit,source=textbookAutoAuditSource(run?.sourceId);
  if(!source||run.version!==PDF_AUTO_AUDIT_VERSION||!run.repairs.length)return;
  await textbookAction(async()=>{
    const journal=pdfAuditJournal(source.id).doc(run.id),events=journal.collection('changes');
    run.opinions=(await journal.collection('opinions').get()).docs.map(doc=>doc.data());
    const blob=await pdfBackgroundApi('/'+encodeURIComponent(source.backgroundJobId)+'/source',{binary:true});
    const analysis=await analyzeLocalProblemPdf(blob);
    let applied=0,skipped=0;
    try{
      for(const repair of run.repairs){
        if(!pdfAuditCanApply(run,repair)||!pdfAuditValidBox(repair.after)){skipped++;continue;}
        try{
          const draft=fsdb.collection('problemDrafts').doc(repair.id),event=events.doc(repair.id);
          if(!isCurrentPdfAuditCrop((await draft.get()).data(),repair)){skipped++;continue;}
          const plan=analysis.plans[repair.page-1],page=analysis.pages[repair.page];
          const regions=(analysis.byPage.get(repair.page)||[]).filter(region=>pdfAuditQuestionKey(region)===repair.key
            &&Object.entries(problemRegionRatios(region,plan)).every(([edge,value])=>value===repair.after[edge]));
          if(plan?.isAnswerPage||regions.length!==1){skipped++;continue;}
          const region=regions[0],crop=await problemPdfCropBlob(page,region),cropHash=await sha256BlobHex(crop);
          const photo=await storeProblemCropFile(new File([crop],'audit-repair-'+repair.page+'.jpg',{type:'image/jpeg'}));
          const cropKey=photoStorageKey(photo),now=new Date().toISOString();
          const rawText=problemPdfRegionText(plan.items,region,plan.height);
          await fsdb.runTransaction(async tx=>{
            const current=(await tx.get(draft)).data();
            if(!isCurrentPdfAuditCrop(current,repair))throw new Error('수정 전에 초안이 변경되었습니다.');
            const patch={originalRegion:repair.after,cropKey,cropHash,rawText,problemText:rawText,rawTextDecoded:true,cropUrl:'',imageUrl:'',
              media:[{...photo,cropHash},...(current.media||[]).slice(1)],imageSourceVerified:false,imageSourceVerifiedAt:null,
              answerNeedsRecheck:true,segmentationMethod:'audit-repair',cropEditedAt:now,updatedAt:now};
            tx.set(draft,patch,{merge:true});
            tx.set(event,{id:repair.id,page:repair.page,at:now,before:repair.before,after:repair.after,priorCropKey:repair.cropKey,newCropKey:cropKey,issues:repair.issues});
          });
          applied++;
        }catch(error){skipped++;console.warn('PDF audit repair skipped',error);}
      }
    }finally{await analysis.pdf.destroy();}
    textbookShelf.autoAudit=await examineTextbookPdf(source,{parentRunId:run.id});
    problemStore.ingest.loaded=false;
    textbookShelf.notice='수정 초안 '+applied+'건 재검수 · 보류 '+skipped+'건';
  });
}
async function importTextbookAuditOpinion(input){
  const file=input.files[0],run=textbookShelf.autoAudit,source=textbookAutoAuditSource(run?.sourceId);
  input.value='';
  if(!file||!source)return;
  await textbookAction(async()=>{
    if(file.size>2*1024*1024)throw new Error('검수 JSON은 2MB 이하로 선택하세요.');
    const opinion=attachPdfAuditSecondOpinion(run,JSON.parse(await file.text()));
    const journal=pdfAuditJournal(source.id).doc(run.id),batch=fsdb.batch();
    const revision=crypto.randomUUID();
    batch.set(journal.collection('opinions').doc(),{...opinion,at:new Date().toISOString()});
    batch.update(journal,{opinionRevision:revision});
    await batch.commit();
    run.opinionRevision=revision;
    (run.opinions??=[]).push(opinion);
  });
}
function renderPdfEvidenceFindings(run){
  const rows=new Map();
  function group(row,model=''){
    if(!row.issues.length)return;
    const key=pdfAuditOccurrence(row.page,row.key);
    if(!rows.has(key))rows.set(key,{page:row.page,key:row.key,issues:new Set(),models:new Set()});
    const target=rows.get(key);
    for(const issue of row.issues)target.issues.add(issue);
    if(model)target.models.add(model);
  }
  for(const row of run.findings.filter(row=>row.phase==='open'))group(row);
  for(const opinion of run.opinions||[])for(const row of opinion.findings)group(row,opinion.model);
  const effective=[...rows.values()];
  return '<p>대조 문항 '+run.counts.checked+'/'+run.counts.references+'건 · 계산 대조 '+run.counts.mathChecked+'건 · 재검수된 수정안 '+run.repairs.length+'건</p>'+
    '<p>확인할 항목 '+effective.length+'건 · 자동 검사에서 경고가 없는 문항도 표본 확인 대상입니다.</p>'+
    '<ul>'+effective.map(row=>'<li>PDF '+escapeHtml(row.page||'확인 필요')+'쪽 · '+escapeHtml(row.key||'문항')+' · '+
      escapeHtml([...row.issues].map(key=>PDF_AUTO_AUDIT_LABELS[key]).join(' / '))+(row.models.size?' · '+escapeHtml([...row.models].join(', ')):'')+'</li>').join('')+'</ul>';
}
function renderTextbookAutoAudit(){
  const run=textbookShelf.autoAudit;
  if(!run)return '';
  const details=renderPdfEvidenceFindings(run),clear=run.version===PDF_AUTO_AUDIT_VERSION&&run.repairs.some(row=>pdfAuditCanApply(run,row));
  const normal=run.version===PDF_AUTO_AUDIT_VERSION?pdfAuditClearCandidates(run).length:0;
  return '<section class="card"><h3>자동 검수 결과</h3><p>실행 ID '+escapeHtml(run.id)+' · '+run.durationMs+'ms · '+escapeHtml(run.version)+'</p>'+
    details+'<div class="row">'+(normal?'<button class="btn outline" onclick="confirmCleanTextbookCrops()">이미지·출처 '+normal+'건 일괄 확인</button>':'')+
    (clear?'<button class="btn outline" onclick="applyTextbookAuditRepairs()">수정안 일괄 반영 및 재검수</button>':'')+
    '<label>교차 검수 JSON 가져오기 <input type="file" accept="application/json,.json" onchange="importTextbookAuditOpinion(this)"></label>'+
    '<button class="btn outline" onclick="downloadTextbookAuditTargets()">교차 검수 대상 목록 저장</button>'+
    (run.parentRunId?'<button class="btn outline" onclick="openTextbookAutoAudit(textbookShelf.autoAudit.sourceId,textbookShelf.autoAudit.parentRunId)">수정 전 검수 결과 보기</button>':'')+
    '<button class="btn outline" onclick="textbookShelf.autoAudit=null;render()">닫기</button></div></section>';
}
function downloadTextbookAuditTargets(){
  const run=textbookShelf.autoAudit;
  if(session?.mode!=='director'||!run)return;
  const {id,version,targets}=run;
  const template={schema:'mnm-pdf-audit-second-opinion-v1',runId:id,version,targets};
  const url=URL.createObjectURL(new Blob([JSON.stringify(template,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='검수-대상-'+id+'.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),15000);
}
