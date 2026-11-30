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
function matchTextbookAnswerMaterial(drafts,material,teacher){
  const live=drafts.filter(draft=>!['superseded','excluded'].includes(draft.status));
  const counts=problemPdfAnswerKeyCounts(live);
  return live.flatMap(draft=>{
    const key=problemPdfRegionAnswerKey(draft),item=material.get(key);
    if(counts.get(key)!==1||!item||item.conflict||(!item.answer&&!item.explanation))return [];
    if(teacher&&(!item.proof||textbookQuestionProof(problemReadableProblemText(draft))!==item.proof))return [];
    return [{draft,key,item}];
  });
}
