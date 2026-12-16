'use strict';

const textbookNorm=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const pdfCatalogText=value=>textbookNorm(value).replace(/[^a-z0-9가-힣]+/g,'');
function pdfCatalogTerms(name){
  const stem=textbookNorm(name).replace(/^\[[^\]]+\]\s*/,'').replace(/\.pdf$/i,'');
  return pdfCatalogText(stem.replace(/(미적분|공통\s*수학|공수)\s*(ii|i)(?![a-z])/g,(_,subject,n)=>subject+n.length))
    .replace(/공통수학/g,'공수').replace(/확률과통계/g,'확통');
}
function pdfCatalogSchoolTerms(name){
  return [...textbookNorm(name).matchAll(/([초중고])(?:등(?:학교)?|학교)?\s*([1-6])\s*(?:학년\s*[-·_ ]*|[-·_ ]+)\s*([12])(?:\s*학기)?(?![0-9])/g)]
    .map(match=>match.slice(1).join(''));
}
// Only explicit edition markers are inferred; grade/semester and bare years are not editions.
function pdfFilenameEdition(name){
  const stem=textbookNorm(name).replace(/\.pdf$/i,'');
  const revisions=[...new Set([...stem.matchAll(/(?<![0-9])((?:20)?(?:15|22))\s*(?:년\s*)?개정(?:\s*교육과정)?/g)].map(m=>'20'+m[1].slice(-2)+' 개정'))];
  const prints=[...new Set([...stem.matchAll(/(?<![0-9])(20[0-9]{2})\s*(?:년\s*)?(?:(\d{1,2})\s*)?판(?![가-힣0-9])/g)].map(m=>m[1]+(m[2]?' '+Number(m[2])+'판':' 판')))];
  if(revisions.length>1||prints.length>1)return {};
  const curriculum=revisions[0]||'';
  return {edition:prints[0]||curriculum,curriculum};
}
function pdfKnownPublisher(name){
  const n=pdfCatalogText(name);
  const rules=[['디딤돌','디딤돌'],['최상위수학','디딤돌'],['마플시너지','희망에듀'],['라쎈','좋은책신사고'],['쎈','좋은책신사고'],['일품','좋은책신사고']];
  const hits=new Set(rules.filter(([key])=>n.includes(key)).map(([,publisher])=>publisher));
  return hits.size===1?[...hits][0]:'';
}
function pdfBatchSeriesKey(row,catalogs){
  const entry=catalogs.get(row.courseId)?.get(row.title);
  if(!entry)return '';
  const series=[...new Set(entry.editions.map(book=>textbookNorm(book.series)).filter(Boolean))];
  return series.length===1?'series:'+series[0]:'title:'+textbookNorm(entry.title);
}
function pdfBatchCommonFields(source,target){
  // Do not overwrite explicit filename hints, manual inputs or differing editions.
  const updates={};
  if(['edition','curriculum'].some(field=>textbookNorm(source[field])&&textbookNorm(target[field])&&textbookNorm(source[field])!==textbookNorm(target[field])))return updates;
  for(const field of ['edition','publisher','curriculum']){
    if(!textbookNorm(target[field])&&textbookNorm(source[field]))updates[field]=source[field];
  }
  return updates;
}
function suggestTextbookPdf(name,courses,catalogs){
  const schoolTerms=new Set(pdfCatalogSchoolTerms(name));
  const subject=pdfCatalogTerms(name);
  const possible=courses.filter(course=>{
    const school=pdfCatalogSchoolTerms(course.name)[0], term=pdfCatalogTerms(course.name);
    return school?schoolTerms.has(school):term.length>=2&&subject.includes(term);
  });
  if(possible.length!==1||schoolTerms.size>1)return {};
  const courseId=possible[0].id;
  const matches=[...catalogs.get(courseId)].filter(([,book])=>{
    const title=pdfCatalogText(book.title);
    return title.length>=2&&subject.includes(pdfCatalogTerms(title));
  }).sort(([,a],[,b])=>pdfCatalogText(b.title).length-pdfCatalogText(a.title).length);
  if(!matches.length)return {courseId};
  const [title,book]=matches[0];
  // Prefer a longer title only when the shorter matches are within that title.
  if(matches.slice(1).some(([,other])=>!pdfCatalogTerms(book.title).includes(pdfCatalogTerms(other.title))))return {courseId};
  const editions=book.editions.filter(edition=>{
    const label=pdfCatalogText(edition.edition);
    return label.length>=3&&pdfCatalogText(name).includes(label);
  });
  if(editions.length===1)return {courseId,title,bookId:editions[0].id};
  if(editions.length>1)return {courseId,title,bookId:''};
  const hint=pdfFilenameEdition(name);
  if(!hint.edition)return {courseId,title,bookId:''};
  const equivalent=book.editions.filter(item=>{
    const existing=pdfFilenameEdition(item.edition);
    return existing.edition===hint.edition;
  });
  if(equivalent.length===1)return {courseId,title,bookId:equivalent[0].id};
  if(equivalent.length>1)return {courseId,title,bookId:''};
  // An unlabelled legacy edition might be the same book: require manual selection.
  if(book.editions.some(item=>!textbookNorm(item.edition)))return {courseId,title,bookId:''};
  return {courseId,title,bookId:'new',edition:hint.edition,curriculum:hint.curriculum||'',publisher:pdfKnownPublisher(book.title)};
}


if(typeof module==='object'&&module.exports)module.exports={textbookNorm,pdfCatalogText,pdfCatalogTerms,pdfCatalogSchoolTerms,pdfFilenameEdition,pdfKnownPublisher,pdfBatchSeriesKey,pdfBatchCommonFields,suggestTextbookPdf};
