// Text-only extraction. Content and provenance stay in director-only candidates.
const TEXTBOOK_MATERIAL_LABEL=/^(?:[→⇒]\s*)?(?:(정답|모범\s*답안|답|풀이|해설)(?=$|[^가-힣])|(Answer|Solution|Explanation)(?=$|[^A-Za-z]))/i;
const TEXTBOOK_MATERIAL_EXPLANATION=/^(?:풀이|해설|Solution|Explanation)$/i;
const TEXTBOOK_MATERIAL_NUMBER=/^(?:문제\s*)?(\d{1,3})\s*(?:[.):：]|번)\s*(.*)$/;

function textbookMaterialLines(plan,region){
  const items=plan.items.flatMap(item=>{
    const [, , , , x,y]=item.transform||[], text=String(item.str||'').trim();
    if(!text||!Number.isFinite(x)||!Number.isFinite(y))return [];
    if(plan.height-y>plan.height*.92)return [];
    if(region&&(x<region.x0+3||x>region.x1-4||plan.height-y<region.markerY+7||plan.height-y>region.y1+2))return [];
    return [{text:item.str,x,y,w:item.width,h:item.height}];
  });
  return problemPdfJoinedTextLines(items,true).map(line=>({...line,text:problemPdfDecodeText(line.text).trim()}));
}
function textbookMaterialLabel(text){
  const label=text.match(TEXTBOOK_MATERIAL_LABEL);
  if(!label)return null;
  return {explanation:TEXTBOOK_MATERIAL_EXPLANATION.test(label[1]||label[2]),value:text.slice(label[0].length).replace(/^\s*[:：]\s*/,'').trim()};
}
function textbookMaterialFields(lines,followAnswer=false){
  let answer='',explanation=[],started=false,previousY=null;
  const inline=/\s*(?:[\/|·]\s*|\s+)(?:풀이|해설|Solution|Explanation)\s*[:：]?\s*/i;
  for(const line of lines){
    const label=textbookMaterialLabel(line.text);
    if(label?.explanation){
      started=true;
      if(label.value)explanation.push(label.value);
    }else if(label){
      if(answer)break;
      const split=label.value.match(inline);
      answer=problemPdfCleanAnswerText(split?label.value.slice(0,split.index):label.value);
      if(split)explanation.push(label.value.slice(split.index+split[0].length));
      started=!!split||followAnswer;
    }else if(started&&previousY!==null&&previousY-line.y<=26&&line.y<previousY){
      if(TEXTBOOK_MATERIAL_NUMBER.test(line.text))break;
      explanation.push(line.text);
    }else if(started)break;
    previousY=line.y;
  }
  return {answer,explanation:explanation.join('\n').trim().slice(0,3000)};
}
function textbookQuestionProof(text){
  const body=problemPdfNfkcKeepMath(problemPdfDecodeText(text)).replace(/\s+/g,'');
  return body.length>=8&&/[가-힣a-z]/.test(body)?body:'';
}
function textbookMaterialCells(plan){
  return plan.items.flatMap(item=>{
    const text=problemPdfDecodeText(item.str).trim(), x=item.transform?.[4],y=item.transform?.[5];
    return text&&[x,y,item.width,item.height].every(Number.isFinite)?[{text,x,y,w:item.width,h:item.height}]:[];
  });
}
function textbookFormulaCells(cells,baseline,font){
  const byX=[...cells].sort((a,b)=>a.x-b.x||b.y-a.y),used=new Set(),out=[];
  const canStack=cell=>cell.h<=font*.99&&/^[A-Za-zπ\d.√+±−()\s-]+$/.test(cell.text);
  const upper=[];
  for(const cell of byX.filter(cell=>cell.y-baseline>=font*.19&&cell.y-baseline<=font*.68&&canStack(cell))){
    const group=upper.at(-1),previous=group?.at(-1);
    if(previous&&cell.x-previous.x-previous.w<=font*.31&&Math.abs(cell.y-previous.y)<=font*.18)group.push(cell);
    else upper.push([cell]);
  }
  for(const numerator of upper){
    const x0=numerator[0].x,x1=Math.max(...numerator.map(cell=>cell.x+cell.w));
    const bottoms=byX.filter(cell=>!used.has(cell)&&baseline-cell.y>=font*.19&&baseline-cell.y<=font*.78&&canStack(cell)
      &&Math.abs(cell.x+cell.w/2-(x0+x1)/2)<=font*.29);
    if(bottoms.length!==1)continue;
    const [bottom]=bottoms;
    if(byX.some(cell=>Math.abs(cell.y-baseline)<font*.19&&cell.x<Math.max(x1,bottom.x+bottom.w)-1
      &&cell.x+cell.w>Math.min(x0,bottom.x)+1))continue;
    for(const cell of numerator)used.add(cell);
    used.add(bottom);
    const grouped=value=>/^[+−-]?[A-Za-zπ\d.]+$/.test(value)?value:`(${value})`;
    const left=Math.min(x0,bottom.x),right=Math.max(x1,bottom.x+bottom.w);
    out.push({text:grouped(problemPdfJoinAnswerCells(numerator))+'/'+grouped(bottom.text),x:left,y:baseline,w:right-left,h:font});
  }
  out.push(...byX.filter(cell=>!used.has(cell)));
  return problemPdfCleanAnswerText(problemPdfJoinAnswerCells(out.sort((a,b)=>a.x-b.x||b.y-a.y)));
}
function textbookPartHeads(plan){
  return textbookMaterialLines(plan).flatMap(line=>{
    const match=line.text.match(/^PART\s*([1-9]\d?)\b/i);
    return match?[{part:Number(match[1]),y:line.y}]:[];
  }).sort((a,b)=>b.y-a.y);
}
function textbookScopedQuickAnswers(plans){
  const out=new Map(),answerPages=new Set();
  for(const plan of plans){
    if(!textbookMaterialLines(plan).some(line=>line.y>plan.height*.8&&/빠른\s*정답/.test(line.text)))continue;
    const heads=textbookPartHeads(plan),cells=textbookMaterialCells(plan);
    if(!heads.length)continue;
    const numbers=cells.filter(cell=>/^\d{3}$/.test(cell.text)&&Number(cell.text)>0);
    const rails=[];
    for(const cell of numbers){
      const near=rails.find(rail=>Math.abs(rail.x-cell.x)<=2);
      if(near)near.items.push(cell);
      else rails.push({x:cell.x,items:[cell]});
    }
    const columns=rails.filter(rail=>rail.items.length>=5).sort((a,b)=>a.x-b.x);
    if(columns.length<3||columns.length>5)continue;
    const gaps=columns.slice(1).map((rail,i)=>rail.x-columns[i].x);
    if(gaps.some(gap=>gap<plan.width*.13||Math.abs(gap-gaps[0])>plan.width*.025))continue;
    answerPages.add(plan.pageNo);
    columns.forEach((rail,index)=>{
      const end=(columns[index+1]?.x??rail.x+gaps[0])-4;
      for(const cell of rail.items){
        const heading=heads.findLast(head=>head.y>cell.y+5),number=problemPdfAnswerNoKey(cell.text);
        if(!heading||!number)continue;
        const adjacent=rail.items.filter(item=>item!==cell&&Math.abs(item.y-cell.y)<plan.height*.05);
        const distance=Math.min(cell.h*1.3,...adjacent.map(item=>Math.abs(item.y-cell.y)*.48));
        const fragments=cells.filter(item=>item.x>=cell.x+cell.w+2&&item.x<end&&Math.abs(item.y-cell.y)<distance);
        const answer=textbookFormulaCells(fragments,cell.y,cell.h);
        if(!answer)continue;
        const key=`PART ${heading.part} · ${cell.text}`,old=out.get(key);
        const answerRegion={left:Math.max(0,cell.x-2)/plan.width,top:Math.max(0,plan.height-cell.y-distance-3)/plan.height,
          right:Math.min(end,Math.max(...fragments.map(item=>item.x+item.w))+3)/plan.width,
          bottom:Math.min(plan.height,plan.height-cell.y+distance)/plan.height};
        out.set(key,{answer,number,part:heading.part,explanation:'',answerPage:plan.pageNo,conflict:!!old,
          answerRegion,basis:`빠른정답 PART ${heading.part} · ${cell.text}`});
      }
    });
  }
  if(!out.size)return out;
  const rails=problemPdfClusterRails(plans.filter(plan=>!answerPages.has(plan.pageNo)));
  const locations=new Map();
  let part=null;
  for(const plan of plans){
    if(answerPages.has(plan.pageNo))continue;
    const headings=textbookPartHeads(plan).filter(head=>head.y>plan.height*.73);
    if(headings.length===1)part=headings[0].part;
    if(!part)continue;
    const anchors=plan.candidates.filter(mark=>/^\d{3}$/.test(mark.raw)&&[rails.left,rails.right].some(rail=>rail&&Math.abs(mark.xn-rail.mean)<.009));
    for(const mark of anchors){
      const key=`PART ${part} · ${mark.raw}`,item=out.get(key);
      if(!item)continue;
      const next=anchors.filter(other=>other.y<mark.y-8&&Math.abs(other.xn-mark.xn)<.018).sort((a,b)=>b.y-a.y)[0];
      const x0=mark.xn>.49?plan.width*.495:0,x1=mark.xn>.49||!rails.right?plan.width:plan.width*.505;
      const markerY=plan.height-mark.y;
      const region={x0,x1,y0:markerY-3,y1:next?plan.height-next.y-5:plan.height*.94,markerX:mark.x,markerY};
      const annotation=textbookMaterialLines(plan,region).find(line=>textbookMaterialLabel(line.text));
      if(!annotation)continue;
      region.y1=plan.height-annotation.y-6;
      const proof=textbookQuestionProof(problemPdfRegionText(plan.items,region,plan.height));
      if(!proof)continue;
      if(locations.has(key)){item.proof='';item.problemPage=null;continue;}
      locations.set(key,plan.pageNo);
      Object.assign(item,{proof,problemPage:plan.pageNo});
    }
  }
  return out;
}
function textbookStandaloneDetails(plans){
  const details=new Map();
  for(const plan of plans){
    const lines=textbookMaterialLines(plan);
    const heads=lines.flatMap(line=>{
      const number=line.text.match(TEXTBOOK_MATERIAL_NUMBER);
      const key=number&&problemPdfAnswerNoKey(number[1]);
      if(!key||!number[2])return [];
      return [{...line,key,text:number[2]}];
    });
    for(const head of heads){
      const next=heads.find(row=>row.y<head.y-3&&Math.abs(row.x-head.x)<=10);
      const adjacent=heads.filter(row=>row.x>head.x+120).sort((a,b)=>a.x-b.x)[0];
      const tail=lines.filter(line=>line.y<head.y-3&&line.y>(next?.y??head.y-145)&&line.x>=head.x-4&&line.x<(adjacent?.x??plan.width));
      const fields=textbookMaterialFields([head,...tail]);
      const outsideBrackets=head.text.replace(/\([^()]*\)|\[[^\[\]]*\]/g,'');
      if(!fields.answer&&!textbookMaterialLabel(head.text)&&!/\s\d{1,3}\s*[.):：]/.test(outsideBrackets)){
        fields.answer=problemPdfCleanAnswerText(head.text);
      }
      if(!fields.answer&&!fields.explanation)continue;
      const old=details.get(head.key);
      const answer=fields.answer||old?.answer||'';
      const explanation=fields.explanation||old?.explanation||'';
      const conflict=!!(old?.conflict||(old?.answer&&fields.answer&&old.answer!==fields.answer)
        ||(old?.explanation&&fields.explanation&&old.explanation!==fields.explanation));
      details.set(head.key,{answer,explanation,conflict,answerPage:fields.answer?plan.pageNo:old?.answerPage||null,
        explanationPage:fields.explanation?plan.pageNo:old?.explanationPage||null,basis:'정답·해설 PDF 문항번호 '+head.key});
    }
  }
  return details;
}
async function extractTextbookAnswerMaterial(pdf,teacher){
  const {pages,plans}=await problemPdfPlanDocument(pdf);
  if(teacher){
    const scoped=textbookScopedQuickAnswers(plans);
    if(scoped.size)return scoped;
  }
  const table=await problemPdfExtractAnswerCandidates(pdf,{answerDocument:!teacher,detectConflicts:true,plans});
  for(const [key,detail] of textbookStandaloneDetails(teacher?plans.filter(plan=>plan.isAnswerPage):plans)){
    const plain=table.get(key);
    // Explicit answer labels take precedence over a plain table candidate from the same numbered row.
    table.set(key,{...plain,...detail,answer:detail.answer||plain?.answer||'',answerPage:detail.answerPage||plain?.answerPage||null,conflict:!!(detail.conflict||plain?.conflict)});
  }
  if(!teacher)return table;
  const {regions,meta}=problemPdfBuildRegions(plans),out=new Map();
  if(Number(meta.quality)<.65)return out;
  const repetitions=problemPdfAnswerKeyCounts(regions),tableOnly=[];
  for(const region of regions){
    const key=problemPdfRegionAnswerKey(region),plan=plans[region.page-1];
    if(!key||repetitions.get(key)!==1||!plan)continue;
    const listed=table.get(key);
    if(listed?.conflict)continue;
    const lines=textbookMaterialLines(plan,region);
    const start=lines.findIndex(line=>textbookMaterialLabel(line.text));
    if(start<0){
      if(listed?.answer||listed?.explanation)tableOnly.push({region,plan,key,listed});
      continue;
    }
    const boundary=plan.height-lines[start].y-12;
    if(boundary<=region.markerY+3)continue;
    const fields=textbookMaterialFields(lines.slice(start),true);
    const proof=textbookQuestionProof(problemPdfRegionText(plan.items,{...region,y1:boundary},plan.height));
    if(!proof||(!fields.answer&&!fields.explanation&&!listed?.answer&&!listed?.explanation))continue;
    if(fields.answer&&listed?.answer&&problemPdfNfkcKeepMath(fields.answer).replace(/\s/g,'')!==problemPdfNfkcKeepMath(listed.answer).replace(/\s/g,''))continue;
    const answer=fields.answer||listed?.answer||'';
    out.set(key,{answer,explanation:fields.explanation||listed?.explanation||'',proof,answerPage:fields.answer?region.page:listed?.answerPage||null,
      explanationPage:fields.explanation?region.page:listed?.explanationPage||null,problemPage:region.page,basis:'문항번호 '+key+' · 학생용 발문 대조'});
  }
  await problemPdfTrimTrailingRegions(pages,plans,tableOnly.map(row=>row.region));
  for(const {region,plan,key,listed} of tableOnly){
    const proof=textbookQuestionProof(problemPdfRegionText(plan.items,region,plan.height));
    if(proof)out.set(key,{...listed,proof,problemPage:region.page,basis:'문항번호 '+key+' · 학생용 발문 및 뒤쪽 정답표 대조'});
  }
  return out;
}
function textbookMatchPageNumbers(draft,item){
  return [Number(draft.labelOrigin?.page||draft.page),Number(item.problemPage||item.answerPage||item.explanationPage)];
}
function textbookMatchingEvidence(draft,item,context){
  const part=String(draft.numberingSection||'').match(/^PART\s+(\d+)$/i);
  if(part&&item.part&&Number(part[1])!==item.part)return false;
  if(!context)return true;
  const [studentPage,teacherPage]=textbookMatchPageNumbers(draft,item);
  const student=context.studentPages.get(studentPage),answer=context.answerPages.get(teacherPage);
  if(student?.pass||answer?.pass)return false;
  if(student?.counterpartSourceId===context.answerSourceId&&student.counterpartPage!==teacherPage)return false;
  if(answer?.counterpartSourceId===context.studentSourceId&&answer.counterpartPage!==studentPage)return false;
  const comparable=value=>String(value||'').normalize('NFKC').replace(/\s/g,'').toLowerCase();
  return ['unit','subunit','numberingSection'].every(field=>!student?.[field]||!answer?.[field]||
    comparable(student[field])===comparable(answer[field]));
}
function matchTextbookAnswerMaterial(drafts,material,teacher,context){
  const live=drafts.filter(draft=>!['superseded','excluded'].includes(draft.status));
  const counts=problemPdfAnswerKeyCounts(live);
  const scoped=new Map();
  for(const item of material.values()){
    if(!item.number||!item.proof||item.conflict)continue;
    const id=JSON.stringify([item.number,item.proof]);
    const same=scoped.get(id)||[];same.push(item);scoped.set(id,same);
  }
  if(scoped.size){
    const uses=new Map();
    const matches=live.flatMap(draft=>{
      const key=problemPdfRegionAnswerKey(draft);
      const id=JSON.stringify([key,textbookQuestionProof(problemReadableProblemText(draft))]);
      const candidates=(scoped.get(id)||[]).filter(item=>textbookMatchingEvidence(draft,item,context));
      for(const item of candidates)uses.set(item,(uses.get(item)||0)+1);
      return candidates.length===1?[{draft,key,item:candidates[0]}]:[];
    });
    return matches.filter(({item})=>uses.get(item)===1);
  }
  return live.flatMap(draft=>{
    const key=problemPdfRegionAnswerKey(draft),item=material.get(key);
    if(counts.get(key)!==1||!item||item.conflict||(!item.answer&&!item.explanation)||!textbookMatchingEvidence(draft,item,context))return [];
    if(teacher&&(!item.proof||textbookQuestionProof(problemReadableProblemText(draft))!==item.proof))return [];
    return [{draft,key,item}];
  });
}
