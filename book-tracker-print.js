const bookTrackerPrint = (() => {
  const four = {width:67,columns:5,capacity:4};
  const six = {width:130/3,columns:3,capacity:6};
  const compoundBreaks = new Map([['소인수분해',3],['최대공약수',2],['최소공배수',2],['일차방정식',2]]);
  const sheetCss = `
    @page{size:A4 landscape;margin:0}
    body{margin:0;background:#eeede7;color:#243347;font:14px system-ui;-webkit-text-size-adjust:100%;text-size-adjust:100%}
    .bt-print-controls{padding:12px 20px}.bt-print-controls button{font:inherit;padding:6px 12px}
    .bt-paper{display:grid;align-content:start;box-sizing:border-box;gap:4mm;width:297mm;height:210mm;
      padding:7.5mm 8.5mm;background:white;margin:0 auto 10px;break-after:page;break-inside:avoid}
    .bt-paper:last-child{break-after:auto}
    .bt-card{box-sizing:border-box;height:195mm;border:.3mm solid var(--ink);padding:4.5mm var(--inner-pad);
      background:white;color:#243347;font:8pt/1.22 "Noto Sans CJK KR","Malgun Gothic",sans-serif;
      overflow-wrap:anywhere;display:flex;flex-direction:column;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    .bt-heading{display:flex;justify-content:space-between;align-items:baseline;gap:1mm;
      color:color-mix(in srgb,var(--ink) 48%,#0f2540);font-weight:bold}
    .bt-course{text-align:right}
    .bt-card h2{font-size:19pt;line-height:1.06;margin:2mm 0 1.4mm;padding-bottom:1.35mm;border-bottom:.25mm solid var(--ink);
      color:color-mix(in srgb,var(--ink) 48%,#0f2540)}
    .bt-field{display:flex;align-items:baseline;gap:1mm;min-width:0;font-size:7.5pt}
    .bt-field-label{flex:none}.bt-field-value{flex:1;min-width:0;border-bottom:.18mm solid var(--ink);min-height:1em}
    .bt-field-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2.8mm;margin-top:2mm}
    .bt-card[data-capacity="6"] .bt-field-pair{grid-template-columns:1fr;gap:1mm}
    .bt-part,.bt-condition{margin:1.5mm 0 0;font-size:7.5pt}
    .bt-units{margin:2.4mm 0 1.4mm}
    .bt-unit+.bt-unit{margin-top:1.9mm}
    .bt-unit h3{margin:0 0 1.1mm;padding:.68mm 1.15mm;border-left:.8mm solid var(--ink);font-size:8pt;line-height:1.2;
      background:color-mix(in srgb,var(--ink) 12%,white);color:color-mix(in srgb,var(--ink) 48%,#0f2540)}
    .bt-grid{display:grid;row-gap:2mm;margin-inline:-1mm;grid-template-columns:repeat(var(--columns),12mm)}
    .bt-grid div{text-align:center;min-width:0}.bt-grid i{display:block;box-sizing:border-box;
      width:10mm;height:10mm;margin-inline:auto;border:.25mm solid var(--ink);border-radius:50%}
    .bt-grid span{display:block;padding:.35mm .15mm 0;font-size:8pt;line-height:2.9mm;word-break:keep-all;overflow-wrap:anywhere}
    .bt-footer{margin-top:auto;padding-top:.5mm;border-top:.25mm solid var(--ink)}
    .bt-rating{justify-content:space-between}.bt-stars{font-size:9pt;white-space:nowrap}
    .bt-reflection{margin-top:2mm}
    .bt-measure{position:absolute;top:0;left:-10000px;visibility:hidden;pointer-events:none}
    @media print{body{background:white}.bt-print-controls{display:none}.bt-paper{margin:0}}
  `;

  function element(doc,tag,text,className) {
    const node=doc.createElement(tag);
    if(text)node.textContent=text;
    if(className)node.className=className;
    return node;
  }

  function field(doc,label,name,value) {
    const node=element(doc,'div','','bt-field bt-'+name);
    node.append(element(doc,'span',label,'bt-field-label'),element(doc,'span',value,'bt-field-value'));
    return node;
  }

  function sticker(doc,row) {
    const cell=element(doc,'div');
    if(row.areaId)cell.dataset.areaId=row.areaId;
    const name=row.label||row.name;
    const label=element(doc,'span',name);
    const offset=compoundBreaks.get(name)??name.indexOf('(');
    if(offset>0)label.replaceChildren(name.slice(0,offset),element(doc,'wbr'),name.slice(offset));
    cell.append(element(doc,'i'),label);
    return cell;
  }

  function card(doc,record,format,rows,part=0) {
    const node=element(doc,'article','','bt-card');
    node.dataset.capacity=format.capacity;
    node.style.width=format.width+'mm';
    node.style.setProperty('--ink',/^#[a-f0-9]{6}$/i.test(record.ink)?record.ink:'#465A9E');
    node.style.setProperty('--columns',format.columns);
    node.style.setProperty('--inner-pad',(format.width-(format.columns*12-2))/2+'mm');
    const header=element(doc,'header');
    const heading=element(doc,'div','','bt-heading');
    heading.append(element(doc,'span','완북 트래커'),element(doc,'span',record.courseName,'bt-course'));
    const dates=element(doc,'div','','bt-field-pair');
    dates.append(field(doc,'시작일','start',record.startDate),field(doc,'목표일','target',record.targetDate));
    header.append(heading,element(doc,'h2',record.book),field(doc,'학생명','student',record.student),dates);
    if(part)header.append(element(doc,'p','이어지는 책갈피 '+part,'bt-part'));
    if(record.condition)header.append(element(doc,'p',record.condition,'bt-condition'));
    node.append(header);

    const units=element(doc,'div','','bt-units');
    let unitKey, grid;
    for(const {row,number} of rows){
      const key=row.unitId||row.unit;
      if(!grid||key!==unitKey){
        unitKey=key;
        const section=element(doc,'section','','bt-unit');
        grid=element(doc,'div','','bt-grid');
        section.append(element(doc,'h3',number+' '+row.unit),grid);
        units.append(section);
      }
      grid.append(sticker(doc,row));
    }
    node.append(units);

    const footer=element(doc,'footer','','bt-footer');
    const outcome=element(doc,'div','','bt-field-pair');
    const rating=element(doc,'div','','bt-field bt-rating');
    rating.append(element(doc,'span','별점','bt-field-label'),element(doc,'span','☆☆☆☆☆','bt-stars'));
    outcome.append(field(doc,'완북일','finished'),rating);
    footer.append(outcome,field(doc,'완북 소감','reflection'));
    node.append(footer);
    return node;
  }

  function numberUnits(rows){
    let previous, number=0;
    return rows.map(row=>{
      const key=row.unitId||row.unit;
      if(key!==previous)number++;
      previous=key;
      return {row,number};
    });
  }

  async function render(doc,records,{onPrint}={}){
    doc.title='책갈피 인쇄 미리보기';
    doc.documentElement.lang='ko';
    doc.head.append(element(doc,'style',sheetCss));
    const controls=element(doc,'div','','bt-print-controls');
    const status=element(doc,'p','책갈피 배치를 확인하고 있습니다.');
    const print=element(doc,'button','인쇄 / PDF 저장');
    print.disabled=true;
    controls.append(status,print);
    const sheets=element(doc,'main'), measure=element(doc,'div','','bt-measure');
    measure.setAttribute('aria-hidden','true');
    doc.body.replaceChildren(controls,sheets,measure);
    const fitted=node=>{
      measure.replaceChildren(node);
      return node.scrollHeight<=node.clientHeight+1 && node.scrollWidth<=node.clientWidth+1;
    };

    const numbered=records.map(record=>numberUnits(record.rows));
    const sample=records[0];
    if(sample)measure.append(card(doc,sample,four,numbered[0]));
    await doc.fonts.ready;
    try{
      if(!sample)throw new Error('출력할 카드 또는 학습 영역을 선택하세요.');
      // Keep the same dimensions throughout a batch. Use six only if every card fits.
      const format=records.length>four.capacity &&
        records.every((record,i)=>fitted(card(doc,record,six,numbered[i]))) ? six : four;
      let sheet, count=0;
      function add(node){
        if(!sheet||sheet.children.length===format.capacity){
          sheet=element(doc,'div','','bt-paper');
          sheet.dataset.capacity=format.capacity;
          sheet.style.gridTemplateColumns='repeat('+format.capacity+','+format.width+'mm)';
          sheets.append(sheet);
        }
        sheet.append(node);
        count++;
      }
      records.forEach((record,i)=>{
        const rows=numbered[i];
        const complete=card(doc,record,format,rows);
        if(fitted(complete)){add(complete);return;}
        for(let offset=0,part=1;offset<rows.length;part++){
          let length=0,selected;
          for(let end=offset+1;end<=rows.length;end++){
            const next=card(doc,record,format,rows.slice(offset,end),part);
            if(!fitted(next))break;
            length++;
            selected=next;
          }
          if(!selected)throw new Error('한 영역이 출력 범위를 초과합니다. 교재명과 영역 명칭을 확인해주세요.');
          add(selected);
          offset+=length;
        }
      });
      status.textContent='A4 가로 '+sheets.childElementCount+'쪽 · '+format.capacity+'개 배치 · 10mm 스티커 · 실제 크기(100%)로 인쇄';
      print.disabled=false;
      print.onclick=()=>onPrint?.();
      return {sheets:sheets.childElementCount,counts:{4:format===four?count:0,6:format===six?count:0}};
    }catch(error){
      sheets.replaceChildren();
      status.textContent=error.message;
      throw error;
    }finally{measure.remove();}
  }
  return {render};
})();
