const TEACHER_ANNOTATION_VERSION='teacher-annotation-v1';
const TEACHER_LAYER_TITLE=/^(?:정답(?:\s*(?:및|·|\/)\s*(?:풀이|해설))?|풀이|해설|교사용\s*(?:정답|풀이|해설)|(?:teacher\s+)?answers?(?:\s*(?:and|&|\+)\s*solutions?)?|solutions?|answer\s+key)$/i;
const TEACHER_QUESTION_CUE=/구하시오|찾으시오|고르시오|나타내시오|쓰시오|증명하시오|설명하시오|[?？]$|^(?:if|given|find|calculate)\b/i;
const TEACHER_CONDITION_CUE=/(?:일\s*때|인\s*경우|조건)|\b(?:if|given|provided)\b/i;

function teacherAnnotationLabel(text){
  const match=text.trim().match(TEXTBOOK_MATERIAL_LABEL);
  if(!match)return null;
  const marker=(match[1]||match[2]).toLowerCase().replace(/\s/g,'');
  const role=TEXTBOOK_MATERIAL_EXPLANATION.test(marker)?'explanation':'answer';
  const remainder=text.trim().slice(match[0].length).trim().replace(/^[:：]\s*/,'');
  if(role==='answer'&&(TEACHER_QUESTION_CUE.test(remainder)||TEACHER_CONDITION_CUE.test(remainder)))return null;
  return {marker,role,hasValue:!!remainder};
}
function teacherPaintBox(item,style,viewport){
  const [,b,c,d,x,y]=item.transform||[];
  if(![b,c,d,x,y,item.width].every(Number.isFinite)||Math.abs(b)>.01||Math.abs(c)>.01||d<=0||item.width<=0)return null;
  const [left,baseline]=viewport.convertToViewportPoint(x,y), scale=viewport.scale;
  const font=d*scale,ascent=Math.max(.72,Math.min(1.0,style?.ascent??.85)),desc=Math.max(.16,Math.min(.30,-(style?.descent??-.19)));
  return {left:Math.max(0,Math.floor(left)-2),top:Math.max(0,Math.floor(baseline-font*ascent)-2),
    right:Math.min(Math.ceil(viewport.width),Math.ceil(left+item.width*scale)+2),
    bottom:Math.min(Math.ceil(viewport.height),Math.ceil(baseline+font*desc)+2),baseline,fontPx:font};
}
function teacherRedactionIntersects(a,b){
  return Math.min(a.right,b.right)-Math.max(a.left,b.left)>0&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>0;
}
function teacherRasterRectMask(width,height,boxes){
  const mask=new Uint8Array(width*height);
  for(const box of boxes){
    for(let y=box.top;y<box.bottom;y++)mask.fill(1,y*width+box.left,y*width+box.right);
  }
  return mask;
}
// Independent output check. It sees only the before/after pixels and annotated regions.
function auditTeacherRedaction(before,after,allowed,protectedBoxes,removedBoxes){
  const {width,height,data:source}=before;
  const change=after.data,allowedMask=teacherRasterRectMask(width,height,allowed),guard=teacherRasterRectMask(width,height,protectedBoxes);
  let changed=0,outside=0,protectedChanged=0;
  for(let i=0;i<width*height;i++){
    const offset=i*4;
    if(Math.max(Math.abs(source[offset]-change[offset]),Math.abs(source[offset+1]-change[offset+1]),Math.abs(source[offset+2]-change[offset+2]))<=3)continue;
    changed++;
    if(!allowedMask[i])outside++;
    if(guard[i])protectedChanged++;
  }
  let remaining=0,verified=0;
  for(const boxes of removedBoxes){
    let originalInk=0,remainingInk=0;
    for(const rect of boxes)for(let y=rect.top;y<rect.bottom;y++)for(let x=rect.left;x<rect.right;x++){
      const offset=(y*width+x)*4;
      if(Math.min(source[offset],source[offset+1],source[offset+2])<211)originalInk++;
      if(Math.min(change[offset],change[offset+1],change[offset+2])<211)remainingInk++;
    }
    if(originalInk>=4&&remainingInk<=Math.max(2,originalInk*.01))verified++;
    else remaining++;
  }
  return {changed,outside,protectedChanged,verified,remaining,passed:changed>0&&!outside&&!protectedChanged&&!remaining};
}
function teacherRgb(frame,box){
  const colors=new Map();
  for(let y=box.top;y<box.bottom;y++)for(let x=box.left;x<box.right;x++){
    const i=(y*frame.width+x)*4,r=frame.data[i],g=frame.data[i+1],b=frame.data[i+2];
    if(Math.min(r,g,b)>188)continue;
    const chroma=Math.max(r,g,b)-Math.min(r,g,b);
    const shades=[r,g,b].map(v=>Math.round(v/24)*24);
    const key=shades.map(v=>Math.min(255,v).toString(16).padStart(2,'0')).join('');
    colors.set(key,(colors.get(key)||0)+(chroma>30?2:1));
  }
  return [...colors].sort((a,b)=>b[1]-a[1])[0]?.[0]||'';
}
function teacherStyledRows(content,viewport,frame,fontOf){
  const items=content.items.flatMap(item=>{
    if(!String(item.str||'').trim())return [];
    const paint=teacherPaintBox(item,content.styles[item.fontName],viewport);
    return paint?[{...paint,text:item.str,font:fontOf(item),size:Math.round(paint.fontPx/viewport.scale*2)/2,color:teacherRgb(frame,paint)}]:[];
  }).sort((a,b)=>a.baseline-b.baseline||a.left-b.left);
  const rows=[];
  for(const item of items){
    const previous=rows.at(-1);
    if(previous&&Math.abs(previous.baseline-item.baseline)<=viewport.scale*2.4)previous.parts.push(item);
    else rows.push({baseline:item.baseline,parts:[item]});
  }
  return rows.flatMap(row=>{
    const groups=[];
    for(const item of row.parts.sort((a,b)=>a.left-b.left)){
      const group=groups.at(-1);
      if(group&&item.left-group.at(-1).right<viewport.scale*23)group.push(item);
      else groups.push([item]);
    }
    return groups.map(parts=>{
      let text='';
      for(const [index,part] of parts.entries()){
        const prev=parts[index-1];
        text+=(prev&&part.left-prev.right>viewport.scale?' ':'')+part.text;
      }
      const first=parts[0];
      const decoded=problemPdfDecodeText(text).trim();
      const separated=teacherAnnotationLabel(problemPdfDecodeText(first.text).trim());
      const label=teacherAnnotationLabel(decoded)||(!TEACHER_QUESTION_CUE.test(decoded)&&parts.length>1&&
        separated?.role==='explanation'&&first.font!==parts[1].font?{...separated,hasValue:true,layoutOnly:true}:null);
      return {text:problemPdfDecodeText(text).trim(),parts,label,x:first.left/frame.width,
        baseline:row.baseline,y:row.baseline/frame.height,right:parts.at(-1).right,style:{font:first.font,size:first.size,color:first.color}};
    });
  });
}
function teacherRowStyleFits(row,style){
  const closeColor=!style.color||style.color===row.style.color||(row.style.color&&[0,2,4].every(offset=>
    Math.abs(parseInt(style.color.slice(offset,offset+2),16)-parseInt(row.style.color.slice(offset,offset+2),16))<=24));
  return style.font===row.style.font&&Math.abs(style.size-row.style.size)<=.6&&closeColor;
}
function teacherRulePatternFits(row,pattern){
  return teacherRowStyleFits(row,pattern)&&Math.abs(row.x-pattern.x)<.035;
}
function teacherHasSplitFraction(row,otherRows){
  const first=row.parts[0],tail=row.parts.at(-1),font=first.fontPx;
  const fragments=otherRows.flatMap(other=>{
    if(other.label||!/^[+−-]?\s*[\dA-Za-zΑ-Ωα-ω√\s]+$/u.test(other.text))return [];
    const start=other.parts[0],end=other.parts.at(-1);
    const offset=start.baseline-first.baseline;
    return start.left>=first.right-3&&start.left<=tail.right+font*.85&&end.right-start.left<=font*2.5
      &&Math.abs(offset)>font*.22&&Math.abs(offset)<=font*.95
      &&other.parts.every(part=>part.size<first.size&&part.size>=first.size*.55)
      ?[{offset,center:(start.left+end.right)/2}]:[];
  });
  return fragments.some(upper=>upper.offset<0&&fragments.some(lower=>lower.offset>0&&Math.abs(upper.center-lower.center)<=font*.48));
}
function teacherClassifyAnnotations(rows,frame,rule){
  const candidates=[],used=new Set();
  for(const row of rows){
    if(!row.label?.hasValue||row.y>.94)continue;
    const ruleMatch=!!rule?.patterns?.some(pattern=>pattern.marker===row.label.marker&&teacherRulePatternFits(row,pattern));
    const supporting=rows.some(near=>near!==row&&!near.label&&near.x>=row.x-.09&&near.x<row.x+.34&&near.right>row.parts[0].left
      &&near.baseline<row.baseline&&row.baseline-near.baseline<frame.height*.27);
    const parallel=rows.some(near=>near.label?.marker===row.label.marker&&Math.abs(near.x-row.x)>.26
      &&Math.abs(near.y-row.y)<.013&&teacherRowStyleFits(row,near.style));
    if(!supporting&&!parallel&&!ruleMatch)continue;
    const boxes=row.parts.map(part=>({left:part.left,top:part.top,right:part.right,bottom:part.bottom}));
    const candidate={row,boxes,role:row.label.role,ruleMatch};
    used.add(row);
    candidates.push(candidate);
  }
  // A continuation is only selected between two explicitly marked teacher rows in the same column.
  for(const explanation of candidates.filter(candidate=>candidate.role==='explanation')){
    const start=explanation.row;
    const end=candidates.find(candidate=>candidate.role==='answer'&&candidate.row.y>start.y&&candidate.row.y-start.y<.075&&Math.abs(candidate.row.x-start.x)<.018);
    if(!end)continue;
    const between=rows.filter(row=>row.y>start.y+.004&&row.y<end.row.y-.004&&row.x>=start.x-.008&&row.x<start.x+.12&&!row.label&&!used.has(row));
    const styleWitnesses=[start,...between].flatMap(row=>row.parts).filter(part=>part.color);
    if(!styleWitnesses.length||!between.length||between.some(row=>TEACHER_QUESTION_CUE.test(row.text)||/^\s*\d+[.)]\s/.test(row.text))
      ||between.some(row=>row.parts.some(part=>part.color&&part.color!==start.style.color||part.size>start.style.size+.6)))continue;
    for(const row of between){
      used.add(row);
      explanation.boxes.push(...row.parts.map(part=>({left:part.left,top:part.top,right:part.right,bottom:part.bottom})));
    }
  }
  const rest=rows.filter(row=>!used.has(row));
  // A style echo alone stays visible. It includes formulas and conditions sharing the answer ink.
  const colors=new Set(candidates.map(candidate=>candidate.row.style.color).filter(Boolean));
  const shared=rest.filter(row=>row.parts.some(part=>colors.has(part.color)));
  const unresolved=rest.filter(row=>row.label||rule?.patterns?.some(pattern=>teacherRulePatternFits(row,pattern)));
  return {candidates,rest,shared,unresolved};
}
function teacherPlainBorder(frame,box){
  const {width,height,data}=frame;
  if(box.left<1||box.top<1||box.right>=width||box.bottom>=height)return false;
  const light=(x,y)=>{
    const i=(y*width+x)*4;
    return Math.min(data[i],data[i+1],data[i+2])>=246;
  };
  for(let x=box.left-1;x<=box.right;x++)if(!light(x,box.top-1)||!light(x,box.bottom))return false;
  for(let y=box.top;y<box.bottom;y++)if(!light(box.left-1,y)||!light(box.right,y))return false;
  return true;
}
function teacherMergePaintBoxes(boxes){
  const combined=[];
  for(const next of boxes){
    const previous=combined.at(-1);
    if(previous&&Math.abs(previous.top-next.top)<5&&next.left<=previous.right+4){
      previous.left=Math.min(previous.left,next.left);previous.top=Math.min(previous.top,next.top);
      previous.right=Math.max(previous.right,next.right);previous.bottom=Math.max(previous.bottom,next.bottom);
    }else combined.push({...next});
  }
  return combined;
}
function teacherTightBox(part){
  return {...part,left:Math.min(part.left+1,part.right-1),right:Math.max(part.left+2,part.right-1),
    top:Math.max(part.top,Math.floor(part.baseline-part.fontPx*.86)),
    bottom:Math.min(part.bottom,Math.ceil(part.baseline+part.fontPx*.19))};
}
function teacherInkDirection(r,g,b){
  const top=Math.max(r,g,b),range=top-Math.min(r,g,b);
  return range<14?null:[(top-r)/range,(top-g)/range,(top-b)/range];
}
function teacherColorDirection(color){
  return color?teacherInkDirection(...[0,2,4].map(i=>parseInt(color.slice(i,i+2),16))):null;
}
function teacherDirectionsMatch(left,right){
  return !!left&&!!right&&left.every((value,i)=>Math.abs(value-right[i])<=.23);
}
function teacherRetryMathPart(part,candidate,ink){
  if(!teacherDirectionsMatch(ink,teacherColorDirection(part.color))||!/^\s*(?:[\dA-Za-z]+|[√∛∜])\s*$/.test(part.text))return false;
  return candidate.row.parts.some(base=>{
    const rise=base.baseline-part.baseline;
    return /[\dA-Za-z)\]√]/.test(base.text)&&part.fontPx<=base.fontPx*.88&&rise>=base.fontPx*.12&&rise<=base.fontPx*.64
      &&part.left>=base.left-2&&part.left<=base.right+base.fontPx*.14;
  });
}
// The retry proposes a smaller box using positions. A separate check rejects
// mixed ink, protected placements, and strokes that extend past that box.
function teacherRetryRasterCheck(frame,box,ink,protectedParts){
  if(!teacherPlainBorder(frame,box)||protectedParts.some(part=>teacherRedactionIntersects(teacherTightBox(part),box)))return false;
  for(let y=box.top;y<box.bottom;y++)for(let x=box.left;x<box.right;x++){
    const i=(y*frame.width+x)*4,r=frame.data[i],g=frame.data[i+1],b=frame.data[i+2];
    if(Math.min(r,g,b)<222&&!teacherDirectionsMatch(ink,teacherInkDirection(r,g,b)))return false;
  }
  return true;
}
function teacherRetryAnnotation(candidate,rest,blocked,frame){
  const ink=teacherColorDirection(candidate.row.style.color);
  if(!ink||candidate.boxes.length!==candidate.row.parts.length)return null;
  const owned=rest.filter(row=>!row.label&&row.parts.length===1&&teacherRetryMathPart(row.parts[0],candidate,ink));
  const parts=[...candidate.row.parts,...owned.flatMap(row=>row.parts)].map(teacherTightBox);
  const box={left:Math.min(...parts.map(p=>p.left)),top:Math.min(...parts.map(p=>p.top)),
    right:Math.max(...parts.map(p=>p.right)),bottom:Math.max(...parts.map(p=>p.bottom))};
  const protectedParts=[...rest.filter(row=>!owned.includes(row)).flatMap(row=>row.parts),...blocked];
  return teacherRetryRasterCheck(frame,box,ink,protectedParts)?{...candidate,boxes:[box],owned}:null;
}
async function teacherRenderPage(page,viewport,optionalContentConfigPromise){
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  await page.render({canvasContext:ctx,viewport,optionalContentConfigPromise}).promise;
  return {canvas,ctx,frame:ctx.getImageData(0,0,canvas.width,canvas.height)};
}
async function teacherPageLayerIds(page){
  const {OPS}=await loadMnmPdfJs(),{fnArray,argsArray}=await page.getOperatorList();
  const ids=new Set();
  function collect(value){
    if(Array.isArray(value)){for(const part of value)collect(part);}
    else if(typeof value==='string')ids.add(value);
  }
  for(const [index,op] of fnArray.entries()){
    if(op!==OPS.beginMarkedContentProps)continue;
    const [tag,properties]=argsArray[index]||[];
    if(tag!=='OC'||!properties)continue;
    collect([properties.id,properties.ids,properties.expression]);
  }
  return ids;
}
async function reviewTeacherPdfPage(pdf,pageNo,rule=null){
  const page=await pdf.getPage(pageNo),base=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:Math.min(1.6,1150/Math.max(base.width,base.height))});
  const before=await teacherRenderPage(page,viewport),content=await page.getTextContent();
  const fontOf=item=>{
    if(page.commonObjs.has(item.fontName)){
      const font=page.commonObjs.get(item.fontName);
      if(font?.name)return font.name.replace(/^[A-Z0-9]{6}\+/,'').slice(0,100);
    }
    return String(content.styles[item.fontName]?.fontFamily||'').slice(0,100);
  };
  const rows=page.rotate===0?teacherStyledRows(content,viewport,before.frame,fontOf):[];
  const {candidates,rest,shared,unresolved}=teacherClassifyAnnotations(rows,before.frame,rule);
  // A PDF can encode a fraction as two smaller rows outside the marked answer row.
  // Keep the complete candidate visible unless its entire footprint can be verified.
  const splitFormula=candidates.filter(candidate=>teacherHasSplitFraction(candidate.row,rest));
  const blocked=splitFormula.flatMap(candidate=>candidate.row.parts);
  const guard=[...rest.flatMap(row=>row.parts),...blocked];
  const selected=candidates.filter(candidate=>!splitFormula.includes(candidate)&&!candidate.row.label.layoutOnly)
    .map(candidate=>({...candidate,boxes:teacherMergePaintBoxes(candidate.boxes)}))
    .filter(candidate=>candidate.boxes.every(box=>!guard.some(part=>teacherRedactionIntersects(part,box))));
  const masks=selected.filter(candidate=>candidate.boxes.every(box=>teacherPlainBorder(before.frame,box)));
  const unmasked=candidates.filter(candidate=>!splitFormula.includes(candidate)&&!masks.some(mask=>mask.row===candidate.row));
  const retries=unmasked.flatMap(candidate=>{
    const retry=teacherRetryAnnotation(candidate,rest,[...blocked,...candidates.filter(other=>other!==candidate).flatMap(other=>other.row.parts)],before.frame);
    return retry?[retry]:[];
  }).filter((candidate,index,all)=>!all.some((other,i)=>i!==index&&teacherRedactionIntersects(candidate.boxes[0],other.boxes[0])));
  const config=await pdf.getOptionalContentConfig({intent:'display'});
  const groups=Object.entries(config.getGroups()||{});
  const pageLayers=groups.length?await teacherPageLayerIds(page):new Set();
  const layers=groups.filter(([id,group])=>{
    const name=String(group.name||'').trim();
    return pageLayers.has(id)&&group.visible&&(TEACHER_LAYER_TITLE.test(name)||rule?.layerNames?.includes(name));
  });
  let after=null,audit=null,method='none',rejectedLayer=false;
  if(layers.length&&selected.length){
    for(const [id] of layers)config.setVisibility(id,false,false);
    const attempt=await teacherRenderPage(page,viewport,Promise.resolve(config));
    const allowed=selected.flatMap(candidate=>candidate.boxes);
    const result=auditTeacherRedaction(before.frame,attempt.frame,allowed,guard,selected.map(candidate=>candidate.boxes));
    audit=result;
    if(result.passed){after=attempt;method='layer';}
    else{rejectedLayer=result.changed>0;attempt.canvas.width=attempt.canvas.height=0;}
  }
  if(!after&&(masks.length||retries.length)&&!rejectedLayer){
    const canvas=document.createElement('canvas');
    canvas.width=before.frame.width;canvas.height=before.frame.height;
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.drawImage(before.canvas,0,0);ctx.fillStyle='#fff';
    const attempts=[...masks,...retries];
    const allowed=attempts.flatMap(candidate=>candidate.boxes);
    for(const box of allowed)ctx.fillRect(box.left,box.top,box.right-box.left,box.bottom-box.top);
    const frame=ctx.getImageData(0,0,canvas.width,canvas.height);
    const owned=new Set(retries.flatMap(candidate=>candidate.owned));
    const maskGuard=[...rest.filter(row=>!owned.has(row)).flatMap(row=>row.parts),...blocked].map(teacherTightBox);
    const result=auditTeacherRedaction(before.frame,frame,allowed,maskGuard,attempts.map(candidate=>candidate.boxes));
    if(result.passed){after={canvas};audit=result;method='mask';}
    else{audit=result;canvas.width=canvas.height=0;}
  }
  const applied=method==='layer'?selected:method==='mask'?[...masks,...retries]:[];
  const patterns=applied.map(({row})=>({marker:row.label.marker,x:Number(row.x.toFixed(4)),...row.style}));
  const unmarkedInk=!candidates.length&&rows.some(row=>row.parts.some(part=>teacherColorDirection(part.color)));
  return {pageNo,before:before.canvas,after:after?.canvas||null,report:{version:TEACHER_ANNOTATION_VERSION,page:pageNo,method,
    areas:candidates.length,isolated:selected.length,plain:masks.length,removed:applied.length,shared:shared.length,unresolved:unresolved.length+candidates.length-applied.length,
    splitFormula:splitFormula.length,
    retried:method==='mask'?retries.length:0,
    loadedRule:!!rule,matchedRule:applied.filter(candidate=>candidate.ruleMatch).length,layerCount:groups.length,
    layerNames:layers.map(([,group])=>String(group.name).slice(0,100)),rejectedLayer,
    unavailable:!rows.length,unmarkedInk,patterns,audit}};
}

function teacherSeriesIdentity(book){
  const normalize=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const publisher=normalize(book?.publisher),series=normalize(book?.series||book?.title);
  return publisher&&series?JSON.stringify([publisher,series]):'';
}
async function teacherSeriesRuleRef(book){
  const identity=teacherSeriesIdentity(book);
  return identity?fsdb.collection('teacherAnnotationRules').doc('series_'+await sha256BlobHex(new Blob([identity]))):null;
}
function teacherUniquePatterns(patterns){
  return [...new Map(patterns.map(pattern=>[
    JSON.stringify([pattern.marker,pattern.font,pattern.color,pattern.size,Math.round(pattern.x*100)]),pattern
  ])).values()].slice(-32);
}
async function saveTeacherSeriesRule(ref,report,source,book){
  if(session?.mode!=='director'||!ref||!report?.audit?.passed||!report.patterns.length||report.version!==TEACHER_ANNOTATION_VERSION)return null;
  const version=ref.collection('versions').doc(),at=new Date().toISOString();
  return fsdb.runTransaction(async tx=>{
    const current=(await tx.get(ref)).data();
    const existing=current?.version===TEACHER_ANNOTATION_VERSION?current.patterns:[];
    const layerNames=report.method==='layer'?report.layerNames:[];
    const rule={version:TEACHER_ANNOTATION_VERSION,identity:teacherSeriesIdentity(book),
      patterns:teacherUniquePatterns([...(existing||[]),...report.patterns]),
      layerNames:[...new Set([...(current?.layerNames||[]),...layerNames])].slice(-12),updatedAt:at,latestVersionId:version.id};
    tx.set(ref,rule);
    tx.set(version,{bookId:book.id,sourceId:source.id,page:report.page,method:report.method,patterns:report.patterns,
      at,audit:report.audit,shared:report.shared,unresolved:report.unresolved,splitFormula:report.splitFormula||0,layerNames});
    return rule;
  });
}
async function openTeacherAnnotationReview(sourceId=''){
  if(session?.mode!=='director'||document.getElementById('teacherAnnotationReview'))return;
  if(pdfBackgroundState.archiveOnly===true||(sourceId&&pdfBackgroundState.archiveOnly!==false))return;
  const book=sourceId?textbookSelected():null;
  const source=book&&textbookSources(book.id).find(row=>row.id===sourceId&&row.assetKind==='teacher'&&row.backgroundImportState==='archived'&&row.sourceUploaded);
  if(sourceId&&!source)return;
  const dialog=document.createElement('dialog');
  dialog.id='teacherAnnotationReview';dialog.setAttribute('aria-labelledby','teacherAnnotationTitle');
  dialog.style.cssText='width:min(96vw,1150px);max-height:92vh;overflow:auto;margin:auto;padding:16px;border:1px solid var(--line);border-radius:12px;';
  dialog.innerHTML='<div class="row between"><h3 id="teacherAnnotationTitle">교사용 정답 제거 검수</h3><button type="button" class="btn outline" data-close>닫기</button></div>'+
    (source?'<p>'+escapeHtml(source.fileName)+'</p>':'<label>로컬 교사용 PDF <input type="file" accept="application/pdf,.pdf" data-file></label>')+
    '<div class="row"><label>PDF 쪽 <input type="number" min="1" step="1" value="1" style="width:65px;" data-page></label>'+
    '<button type="button" class="btn gold" data-review disabled>제거 전후 검사</button>'+
    '<button type="button" class="btn outline" data-review-all disabled>전체 쪽 검사</button>'+
    '<label data-queue-label hidden>검수 필요 PDF 쪽 <select data-queue></select></label></div>'+
    '<p role="status" data-status></p><p data-detail></p>'+
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:10px;"><figure style="margin:0"><figcaption>원본</figcaption><div data-before></div></figure>'+
    '<figure style="margin:0"><figcaption>정답·해설 제거 미리보기</figcaption><div data-after></div></figure></div>'+
    (source?'<div data-rule hidden><label><input type="checkbox" data-confirm> 이 쪽의 제거 범위와 문제 내용 보존을 확인했습니다.</label>'+
      '<button type="button" class="btn outline" data-save>출판사·시리즈 규칙 저장</button></div>':'');
  document.body.append(dialog);dialog.showModal();
  const get=selector=>dialog.querySelector(selector),status=get('[data-status]'),pageInput=get('[data-page]'),review=get('[data-review]');
  const reviewAll=get('[data-review-all]'),queue=get('[data-queue]'),queueLabel=get('[data-queue-label]');
  const history=source?fsdb.collection('problemSources').doc(source.id).collection('teacherAnnotationRuns'):null;
  let pdf,ruleRef,rule,result,busy=false;
  function clear(){
    for(const selector of ['[data-before]','[data-after]'])get(selector).replaceChildren();
    if(get('[data-rule]')){get('[data-rule]').hidden=true;get('[data-confirm]').checked=false;}
    get('[data-detail]').textContent='';result=null;
  }
  async function withBusy(action){
    if(busy||session?.mode!=='director')return;
    busy=true;
    for(const element of dialog.querySelectorAll('button,input,select'))element.disabled=true;
    try{await action();}
    catch(error){status.textContent=problemErrorText(error);}
    finally{
      busy=false;
      for(const element of dialog.querySelectorAll('button,input,select'))element.disabled=false;
      review.disabled=reviewAll.disabled=!pdf;
    }
  }
  async function load(blob){
    clear();showQueue([]);
    if(pdf){await pdf.destroy();pdf=null;}
    status.textContent='교사용 원본 읽는 중…';
    pdf=await openBackgroundPdf(blob);
    pageInput.value='1';pageInput.max=String(pdf.numPages);
    status.textContent=pdf.numPages+'쪽 · '+(rule?'저장한 시리즈 규칙을 불러왔습니다.':'페이지를 골라 정답 표기 방식을 확인하세요.');
  }
  get('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{if(pdf)void pdf.destroy().catch(()=>{});dialog.remove();},{once:true});
  const local=get('[data-file]');
  if(local)local.onchange=()=>{if(local.files[0])void withBusy(()=>load(local.files[0]));};
  pageInput.oninput=clear;
  function showQueue(rows){
    queue.replaceChildren(new Option('쪽 선택',''),...rows.map(row=>new Option(`${row.page}쪽 · ${row.reasons.join(', ')}`,String(row.page))));
    queueLabel.hidden=!rows.length;
  }
  queue.onchange=()=>{
    if(!queue.value)return;
    pageInput.value=queue.value;review.click();
  };
  reviewAll.onclick=()=>withBusy(async()=>{
    clear();showQueue([]);
    const started=performance.now(),flags=[];
    let removed=0,retried=0,failed=0;
    for(let n=1;n<=pdf.numPages;n++){
      if(session?.mode!=='director')return;
      status.textContent=`전체 쪽 검사 ${n}/${pdf.numPages}쪽`;
      try{
        const {before,after,report}=await reviewTeacherPdfPage(pdf,n,rule);
        for(const canvas of [before,after].filter(Boolean))canvas.width=canvas.height=0;
        removed+=report.removed;retried+=report.retried;
        const reasons=[];
        if(report.unresolved)reasons.push('표시 보류 '+report.unresolved+'개');
        if(report.unmarkedInk)reasons.push('표식 없는 유색 글자');
        if(report.shared)reasons.push('유사한 잉크');
        if(report.unavailable)reasons.push('글자층 확인 필요');
        if(reasons.length)flags.push({page:n,reasons});
      }catch{failed++;flags.push({page:n,reasons:['처리 오류']});}
    }
    const record={version:TEACHER_ANNOTATION_VERSION,createdAt:new Date().toISOString(),pageCount:pdf.numPages,flags,
      removed,retried,failed,elapsedMs:Math.round(performance.now()-started)};
    showQueue(flags);
    if(history)await history.add(record);
    status.textContent=`전체 검사 완료 · 확인 필요 ${flags.length}쪽 · 재처리 ${retried}개 · 처리 오류 ${failed}쪽`;
  });
  review.onclick=()=>withBusy(async()=>{
    const n=pageInput.valueAsNumber;
    if(!Number.isInteger(n)||n<1||n>pdf.numPages)throw new Error('PDF 쪽 번호를 확인해주세요.');
    clear();status.textContent='글자·레이어와 전후 이미지를 대조하는 중…';
    const {before,after,report}=await reviewTeacherPdfPage(pdf,n,rule);
    result=report;
    for(const canvas of [before,after].filter(Boolean))canvas.style.cssText='display:block;max-width:100%;max-height:52vh;object-fit:contain;margin:8px auto;';
    get('[data-before]').append(before);
    if(after)get('[data-after]').append(after);
    status.textContent=after?'독립 픽셀 대조 완료 · '+(report.unresolved?'일부 제거, 보류 영역 확인 필요':'표시된 범위의 미리보기'):'자동 제거 보류 · 원본 확인 필요';
    get('[data-detail]').textContent='제거 '+report.removed+'/'+report.areas+'개 · 같은 색을 그대로 둔 행 '+report.shared+'개 · 검수 보류 '+report.unresolved+'개'+
      (report.splitFormula?' · 보류 중 분수 의심 '+report.splitFormula+'개':'')+
      (report.retried?' · 보존 검사 후 재처리 '+report.retried+'개':'')+
      (report.audit?' · 보호 픽셀 변경 '+report.audit.protectedChanged+'개 · 검사 대상 잔존 '+report.audit.remaining+'개':'')+
      (report.rejectedLayer?' · 레이어를 끄면 본문에도 영향이 있어 미리보기를 보류했습니다.':'')+
      (report.loadedRule?' · 시리즈 규칙 일치 '+report.matchedRule+'개':'')+
      (report.shared?' · 같은 색의 빈칸 답안이나 조건은 별도 확인이 필요합니다.':'');
    if(ruleRef&&report.audit?.passed)get('[data-rule]').hidden=false;
  });
  if(source){
    get('[data-save]').onclick=()=>withBusy(async()=>{
      if(!get('[data-confirm]').checked)throw new Error('원본과 미리보기를 비교한 뒤 확인란을 선택하세요.');
      rule=await saveTeacherSeriesRule(ruleRef,result,source,book);
      status.textContent=rule?'출판사·시리즈 규칙과 검수 이력을 저장했습니다.':'저장할 검수 근거가 없습니다.';
    });
    await withBusy(async()=>{
      ruleRef=await teacherSeriesRuleRef(book);
      const prior=ruleRef?(await ruleRef.get()).data():null;
      rule=prior?.version===TEACHER_ANNOTATION_VERSION?prior:null;
      await load(await pdfBackgroundApi('/'+encodeURIComponent(source.backgroundJobId)+'/source',{binary:true}));
      const recent=(await history.orderBy('createdAt','desc').limit(1).get()).docs[0]?.data();
      if(recent?.version===TEACHER_ANNOTATION_VERSION&&recent.pageCount===pdf.numPages)showQueue(recent.flags||[]);
    });
  }
}
