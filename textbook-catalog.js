const textbookCatalogFields = [
  ['unit','단원',120], ['concept','개념',120], ['typeId','TYPE ID',80], ['typeName','TYPE 이름',100],
  ['skillIds','SKILL ID (쉼표 구분)',400], ['firstPage','PDF 시작 쪽'], ['lastPage','PDF 끝 쪽'], ['printedRange','인쇄 쪽 범위',48],
];
const textbookCatalogRowLimit = 120;

function textbookCatalogRef(bookId) {
  return fsdb.collection('textbooks').doc(bookId).collection('catalog').doc('outline');
}

function textbookCatalogSources(bookId) {
  return textbookSources(bookId).filter(source => source.assetKind === 'problems' && source.sourceUploaded);
}

async function openTextbookCatalog() {
  const book = textbookSelected();
  if (!book) return;
  await textbookAction(async () => {
    const snap = await textbookCatalogRef(book.id).get();
    const saved = snap.data() || {};
    const sourceId = saved.sourceId || textbookCatalogSources(book.id)[0]?.id || '';
    textbookShelf.catalog = {bookId:book.id,sourceId,revision:saved.revision || 0,reviewed:saved.reviewed === true,
      rows:saved.rows?.length ? saved.rows : [{}]};
  });
}

function readTextbookCatalogFields(form) {
  return [...form.querySelectorAll('[data-textbook-catalog-row]')].map(section => Object.fromEntries(
    textbookCatalogFields.map(([field]) => [field,section.querySelector(`[name=${field}]`).value.trim()])));
}

function editTextbookCatalogRows(form, index) {
  const catalog = textbookShelf.catalog;
  catalog.rows = readTextbookCatalogFields(form);
  catalog.sourceId = form.elements.sourceId.value;
  catalog.reviewed = false;
  if (Number.isInteger(index)) catalog.rows.splice(index,1);
  else if (catalog.rows.length < textbookCatalogRowLimit) catalog.rows.push({});
  if (!catalog.rows.length) catalog.rows.push({});
  render();
}

function validateTextbookCatalogRows(rows, pageCount) {
  const idPattern = /^[A-Za-z0-9_:-]{1,80}$/;
  if (!rows.length || rows.length > textbookCatalogRowLimit) throw new Error('분류·소분 행은 1~120개까지 저장할 수 있습니다.');
  return rows.map((raw,index) => {
    const {unit,concept,typeId,typeName,printedRange} = raw;
    const firstPage = Number(raw.firstPage);
    const lastPage = Number(raw.lastPage);
    const skillIds = [...new Set(raw.skillIds.split(',').map(id => id.trim()).filter(Boolean))];
    if (!unit || !concept || !Number.isInteger(firstPage) || !Number.isInteger(lastPage) ||
        firstPage < 1 || lastPage < firstPage || lastPage > pageCount) {
      throw new Error(`${index+1}행의 단원·개념과 원본 PDF 쪽 범위를 확인해주세요.`);
    }
    if (Boolean(typeId) !== Boolean(typeName) || (typeId && !idPattern.test(typeId)) ||
        skillIds.length > 12 || skillIds.some(id => !idPattern.test(id))) {
      throw new Error(`${index+1}행의 TYPE ID와 이름 또는 SKILL ID를 확인해주세요.`);
    }
    const row = {unit,concept,typeId,typeName,skillIds,firstPage,lastPage,printedRange};
    for (const [field,,max] of textbookCatalogFields) {
      if (max && raw[field].length > max) throw new Error(`${index+1}행의 입력이 너무 깁니다.`);
    }
    return row;
  });
}

async function suggestTextbookCatalog(form) {
  const book = textbookSelected();
  const catalog = textbookShelf.catalog;
  const source = textbookCatalogSources(book.id).find(item => item.id === form.elements.sourceId.value);
  if (!source) return;
  if (readTextbookCatalogFields(form).some(row => row.unit || row.concept || row.typeId || row.skillIds) &&
      !confirm('화면의 편집 내용을 페이지 구조에서 가져온 초안으로 바꿀까요? 저장된 분류는 유지됩니다.')) return;
  await textbookAction(async () => {
    const savedPages = await fsdb.collection('problemSources').doc(source.id).collection('pages').get();
    const pages = savedPages.docs.map(doc => doc.data()).filter(page => Number.isInteger(page.pdfPage) &&
      page.pdfPage >= 1 && page.pdfPage <= source.pageCount && page.unit && !page.pass).sort((a,b) => a.pdfPage-b.pdfPage);
    if (!pages.length) throw new Error('이 PDF에 단원이 입력된 페이지가 없습니다. 페이지 구조에서 단원을 먼저 저장해주세요.');
    const rows = [];
    for (const page of pages) {
      const concept = page.subunit || page.unit;
      const previous = rows.at(-1);
      if (previous?.unit === page.unit && previous.concept === concept && previous.lastPage + 1 === page.pdfPage) {
        previous.lastPage = page.pdfPage;
        previous.printedLast = page.printedPage || '';
      } else {
        rows.push({unit:page.unit,concept,firstPage:page.pdfPage,lastPage:page.pdfPage,
          printedFirst:page.printedPage || '',printedLast:page.printedPage || ''});
      }
    }
    if (rows.length > textbookCatalogRowLimit) throw new Error('페이지 소분이 120개를 넘습니다. 교재 구조를 확인해주세요.');
    Object.assign(catalog,{sourceId:source.id,reviewed:false,rows:rows.map(({printedFirst,printedLast,...row}) => ({...row,
      printedRange:printedFirst && printedLast ? (printedFirst === printedLast ? printedFirst : `${printedFirst}–${printedLast}`) : ''}))});
  });
}

async function outlineTextbookCandidates(pdf) {
  const [outline,labels]=await Promise.all([pdf.getOutline(),pdf.getPageLabels()]);
  const sections=[];
  const unitHeading=/^(?:제?\s*\d{1,2}\s*단원|(?:chapter|unit|part)\s+\d+\b|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩIVX]+[.·\s]|\d{1,2}[.·]\s+)/i;
  for(const section of outline||[]){
    const unit=String(section.title||'').trim().replace(/\s+/g,' ');
    if(!unitHeading.test(unit))continue;
    if(unit.length>120||!section.dest)return [];
    const dest=typeof section.dest==='string'?await pdf.getDestination(section.dest):section.dest;
    if(!Array.isArray(dest)||!dest.length)return [];
    const target=dest[0];
    const firstPage=1+(Number.isInteger(target)?target:target&&Number.isInteger(target.num)?await pdf.getPageIndex(target):-1);
    if(firstPage<1||firstPage>pdf.numPages)return [];
    sections.push({unit,concept:unit,firstPage});
  }
  if(!sections.length||sections.some((row,i)=>i&&row.firstPage<=sections[i-1].firstPage))return [];
  return sections.map((row,i)=>{
    const lastPage=sections[i+1]?sections[i+1].firstPage-1:row.firstPage;
    const first=labels?.[row.firstPage-1],last=labels?.[lastPage-1];
    return {...row,lastPage,printedRange:first&&last?(first===last?first:`${first}–${last}`).slice(0,48):''};
  });
}
function textbookCoverMetadata(info,text) {
  const unique=matches=>[...new Set(matches)].length===1?matches[0]:'';
  const grade=unique([...text.matchAll(/(초등|중등|고등)(?:학교)?\s*([1-6])\s*학년/g)]
    .filter(([,school,number])=>school==='초등'||Number(number)<=3).map(([,school,number])=>school[0]+number));
  const semester=unique([...text.matchAll(/(?:^|\D)([12])\s*학기/g)].map(([,number])=>number+'학기'));
  const edition=unique([...text.matchAll(/(?:^|\D)(20\d{2})\s*개정/g)].map(([,year])=>year+' 개정'));
  return {title:String(info?.Title||'').trim().slice(0,120),grade,semester,edition};
}
if(typeof module==='object'&&module.exports)module.exports={outlineTextbookCandidates,textbookCoverMetadata};

async function displayTextbookCoverMetadata(pdf,target) {
  try{
    const [metadata,page]=await Promise.all([pdf.getMetadata(),pdf.getPage(1)]);
    const {items}=await page.getTextContent();
    const cover=textbookCoverMetadata(metadata?.info,items.slice(0,120).map(item=>item.str||'').join(' '));
    const labels={title:'문서 제목',grade:'학년',semester:'학기',edition:'개정판'};
    const rows=Object.entries(cover).filter(([,value])=>value);
    target.textContent=rows.length?rows.map(([key,value])=>labels[key]+' '+value).join(' · '):'원본에서 자동으로 확인된 교재 정보가 없습니다.';
  }catch{target.textContent='원본 표지에서 교재 정보를 확인해주세요.';}
}

async function suggestTextbookPdfOutline(form) {
  const book=textbookSelected(),catalog=textbookShelf.catalog;
  const source=textbookCatalogSources(book.id).find(item=>item.id===form.elements.sourceId.value);
  if(!source)return;
  if(readTextbookCatalogFields(form).some(row=>row.unit||row.concept||row.typeId||row.skillIds)&&
      !confirm('화면의 편집 내용을 PDF 목차 후보로 바꿀까요?'))return;
  await textbookAction(async()=>{
    const pdf=await openBackgroundPdf(await readTextbookOriginal(source));
    try{
      const rows=await outlineTextbookCandidates(pdf);
      if(!rows.length||rows.length>textbookCatalogRowLimit)throw new Error('자동 확인할 단원 목차가 없습니다. 원본에서 단원과 쪽을 확인해주세요.');
      Object.assign(catalog,{sourceId:source.id,reviewed:false,rows});
      textbookShelf.notice='PDF 목차에서 단원 '+rows.length+'개를 찾았습니다. 마지막 단원의 종료 쪽과 표시 쪽을 확인해주세요.';
    }finally{await pdf.destroy();}
  });
}

async function saveTextbookCatalog(form) {
  const book = textbookSelected();
  const catalog = textbookShelf.catalog;
  if (!book || catalog?.bookId !== book.id) return;
  const sourceId = form.elements.sourceId.value;
  const input = readTextbookCatalogFields(form);
  const reviewed = form.elements.reviewed.checked;
  Object.assign(catalog,{sourceId,rows:input,reviewed:false});
  await textbookAction(async () => {
    const ref = textbookCatalogRef(book.id);
    const sourceRef = fsdb.collection('problemSources').doc(sourceId || '__unselected__');
    const saved = await fsdb.runTransaction(async tx => {
      const [outline,source] = await Promise.all([tx.get(ref),tx.get(sourceRef)]);
      const record = source.data();
      if (!record || record.textbookId !== book.id || record.assetKind !== 'problems' || !record.sourceUploaded) {
        throw new Error('이 교재에 등록된 문제 PDF를 선택해주세요.');
      }
      if ((outline.data()?.revision || 0) !== catalog.revision) throw new Error('다른 화면에서 수정됐습니다. 닫고 다시 열어주세요.');
      const document = {sourceId,rows:validateTextbookCatalogRows(input,record.pageCount),reviewed,
        revision:catalog.revision+1,updatedAt:new Date().toISOString()};
      tx.set(ref,document);
      return document;
    });
    textbookShelf.catalog = {bookId:book.id,...saved};
    textbookShelf.notice = '교재 단원·개념·TYPE·SKILL을 저장했습니다.';
  });
}

async function linkTextbookCatalogBookmark(form) {
  const book = textbookSelected();
  const catalog = textbookShelf.catalog;
  const alias = form.elements.bookmarkAlias.value;
  if (!book || catalog?.bookId !== book.id) return;
  await textbookAction(async () => {
    await window.BT.linkTextbookOutline(book,alias,catalog.revision);
    textbookShelf.notice = '책갈피 교재에 연결했습니다. 새 배정부터 검수한 소분을 사용합니다.';
  });
}

function renderTextbookCatalog(book) {
  const catalog = textbookShelf.catalog;
  if (!book || catalog?.bookId !== book.id) return '';
  const sources = textbookCatalogSources(book.id);
  const aliases = book.courseId ? window.BT.catalogBooks(book.courseId) : [];
  const disabled = textbookShelf.busy ? 'disabled' : '';
  return `<section id="textbookCatalog" class="card">
    <div class="row between"><h3>교재 분류와 소분</h3><button class="btn sm outline" ${disabled} onclick="textbookShelf.catalog=null;render()">닫기</button></div>
    <form onsubmit="event.preventDefault();saveTextbookCatalog(this)" oninput="if(event.target.name!=='reviewed'){this.elements.reviewed.checked=false;this.querySelector('[data-catalog-bookmark-submit]')?.setAttribute('disabled','')}">
      <div class="row textbook-fields"><label>분류의 문제 PDF<select name="sourceId" required>${textbookOption('','선택',catalog.sourceId)}${sources.map(source => textbookOption(source.id,source.fileName,catalog.sourceId)).join('')}</select></label>
      <button type="button" class="btn outline" ${disabled} onclick="suggestTextbookCatalog(this.form)">페이지 구조에서 초안 만들기</button>
      ${pdfBackgroundState.archiveOnly===false?`<button type="button" class="btn outline" ${disabled} onclick="suggestTextbookPdfOutline(this.form)">PDF 목차에서 초안 만들기</button>`:''}</div>
      ${catalog.rows.map((row,index) => `<fieldset data-textbook-catalog-row class="textbook-fields"><legend>소분 ${index+1}</legend>
        ${textbookCatalogFields.map(([field,label,max]) => `<label>${label}<input name="${field}" ${max ? `maxlength="${max}"` : 'type="number" min="1" step="1"'} value="${escapeHtml(Array.isArray(row[field]) ? row[field].join(', ') : row[field] ?? '')}"></label>`).join('')}
        <button type="button" class="btn sm outline" ${disabled} onclick="editTextbookCatalogRows(this.form,${index})">행 삭제</button></fieldset>`).join('')}
      <div class="row textbook-fields"><button type="button" class="btn outline" ${disabled} onclick="editTextbookCatalogRows(this.form)">소분 추가</button>
      <label class="textbook-check"><input type="checkbox" name="reviewed" ${catalog.reviewed?'checked':''}> 소분 검수 완료</label>
      <button class="btn gold" ${disabled}>분류 저장</button>
      ${catalog.reviewed && aliases.length ? `<label>배정 화면 교재명<select name="bookmarkAlias" oninput="event.stopPropagation()">${textbookOption('','선택',aliases.includes(book.title)?book.title:'')}${aliases.map(alias => textbookOption(alias,alias,book.title)).join('')}</select></label>
      <button type="button" data-catalog-bookmark-submit class="btn outline" ${disabled} onclick="linkTextbookCatalogBookmark(this.form)">책갈피 교재에 연결</button>` : ''}</div>
    </form></section>`;
}
