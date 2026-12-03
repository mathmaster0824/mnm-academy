const bookTrackerPrint = (() => {
  const formats = [
    {name:'6개',width:90,height:95,columns:7,across:3,capacity:6},
    {name:'4개',width:137,height:95,columns:11,across:2,capacity:4},
    {name:'2개',width:137,height:195,columns:10,across:2,capacity:2},
  ];
  const sheetCss = `
    @page{size:A4 landscape;margin:0}
    body{margin:0;background:#eeede7;color:#233d32;font:14px system-ui}
    .bt-print-controls{padding:12px 20px}.bt-print-controls button{font:inherit;padding:6px 12px}
    .bt-paper{display:grid;align-content:start;box-sizing:border-box;gap:4mm;width:297mm;height:210mm;
      padding:7.5mm 8.5mm;background:white;margin:0 auto 10px;break-after:page;break-inside:avoid}
    .bt-paper:last-child{break-after:auto}
    .bt-card{box-sizing:border-box;border:.35mm solid currentColor;padding:3mm;background:white;
      font:9pt sans-serif;overflow-wrap:anywhere;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    .bt-card h2{font-size:12pt;margin:0 0 1mm;line-height:1.1}.bt-card p{font-size:8pt;margin:.8mm 0}
    .bt-card section{margin:1mm 0}.bt-card section b{font-size:8pt}
    .bt-card .bt-summary{margin-bottom:1.5mm}.bt-card .bt-prompt{margin-top:2mm}
    .bt-line{height:4mm;border-bottom:.2mm solid currentColor}
    .bt-grid{display:grid;gap:1mm;grid-template-columns:repeat(var(--columns),10mm)}
    .bt-grid div{text-align:center;min-width:0}.bt-grid i{display:block;box-sizing:border-box;
      width:10mm;height:10mm;border:.25mm solid currentColor;border-radius:50%}
    .bt-grid i.bt-unit-number{display:grid;place-items:center;font:8pt sans-serif}
    .bt-grid span{display:block;font-size:8pt;line-height:1.12}
    .bt-measure{position:absolute;top:0;left:-10000px;visibility:hidden;pointer-events:none}
    @media print{body{background:white}.bt-print-controls{display:none}.bt-paper{margin:0}}
  `;

  function element(doc,tag,text,className) {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function card(doc, record, format, rows, part=0) {
    const node = element(doc,'article','','bt-card');
    node.style.width=format.width+'mm';
    node.style.height=format.height+'mm';
    node.style.color=/^#[a-f0-9]{6}$/i.test(record.ink) ? record.ink : '#465A9E';
    node.style.setProperty('--columns',format.columns);
    const title = element(doc,'h2',record.book);
    const course = [record.courseName,record.student ? '이름: '+record.student : '이름: __________',part ? '이어지는 책갈피 '+part : '']
      .filter(Boolean).join(' · ');
    node.append(title,element(doc,'p',course,'bt-summary'));
    if (format.capacity===2) {
      node.append(element(doc,'p','이 책을 통해 무엇을 배우고 싶나요?','bt-prompt'),element(doc,'div','','bt-line'),
        element(doc,'p','어떤 마음가짐으로 공부할 건가요?','bt-prompt'),element(doc,'div','','bt-line'));
    }
    node.append(element(doc,'p','시작: __________  목표: __________'));
    if (record.condition) node.append(element(doc,'p',record.condition));
    const compact=format.capacity!==2;
    const unitNumbers=new Map();
    if(compact){
      for(const row of rows){
        const key=row.unitId||row.unit;
        if(!unitNumbers.has(key))unitNumbers.set(key,{number:unitNumbers.size+1,name:row.unit});
      }
      node.append(element(doc,'p',[...unitNumbers.values()].map(unit=>unit.number+' '+unit.name).join(' · ')));
    }
    let unitKey, grid;
    for (const row of rows) {
      const key = row.unitId || row.unit;
      if (!grid || (!compact&&key!==unitKey)) {
        unitKey=key;
        const section=element(doc,'section');
        grid=element(doc,'div','','bt-grid');
        if(!compact)section.append(element(doc,'b',row.unit));
        section.append(grid);
        node.append(section);
      }
      const cell=element(doc,'div');
      if (row.areaId) cell.dataset.areaId=row.areaId;
      const stickerUnit=compact?String(unitNumbers.get(key).number):'';
      cell.append(element(doc,'i',stickerUnit,compact?'bt-unit-number':''),element(doc,'span',row.label||row.name));
      grid.append(cell);
    }
    if (format.capacity===2) node.append(element(doc,'p','이 책을 통해 무엇을 배웠나요?','bt-prompt'),element(doc,'div','','bt-line'));
    node.append(element(doc,'p','완북일: __________  별점: ☆☆☆☆☆'));
    return node;
  }

  async function render(doc, records, {compact=true, onPrint}={}) {
    doc.title='책갈피 인쇄 미리보기';
    doc.documentElement.lang='ko';
    const style=element(doc,'style',sheetCss);
    doc.head.append(style);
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

    // Mount representative text before waiting for the print font used by this window.
    const choices = compact ? formats : formats.slice(-1);
    measure.append(card(doc,records[0],choices[0],records[0].rows));
    await doc.fonts.ready;
    let sheet, previousFormat;
    const counts={6:0,4:0,2:0};
    function add(node,format){
      if (format!==previousFormat || !sheet || sheet.children.length===format.capacity) {
        sheet=element(doc,'div','','bt-paper');
        sheet.dataset.capacity=format.capacity;
        sheet.style.gridTemplateColumns='repeat('+format.across+','+format.width+'mm)';
        previousFormat=format;
        sheets.append(sheet);
      }
      counts[format.capacity]++;
      sheet.append(node);
    }
    try{
      for (const record of records) {
        const candidates=choices.map(format=>({format,node:card(doc,record,format,record.rows)}));
        const fits=candidates.find(candidate=>fitted(candidate.node));
        if (fits) {
          add(fits.node,fits.format);
          continue;
        }
        const format=formats.at(-1);
        // Retain the label and sticker sizes when a full-height card needs continuation.
        for (let offset=0,part=1; offset<record.rows.length;part++) {
          let length=1, selected;
          while(offset+length<=record.rows.length) {
            const next=card(doc,record,format,record.rows.slice(offset,offset+length),part);
            if(!fitted(next))break;
            selected=next;
            length++;
          }
          if(!selected)throw new Error('한 영역이 출력 범위를 초과합니다. 교재명과 영역 명칭을 확인해주세요.');
          add(selected,format);
          offset+=length-1;
        }
      }
      const detail=formats.filter(format=>counts[format.capacity]).map(format=>format.name+' 배치 '+counts[format.capacity]+'장').join(' · ');
      status.textContent='A4 가로 '+sheets.childElementCount+'쪽 · '+detail+' · 10mm 스티커 · 실제 크기(100%)로 인쇄';
      print.disabled=false;
      print.onclick=()=>onPrint?.();
      return {sheets:sheets.childElementCount,counts};
    }catch(error){
      status.textContent=error.message;
      throw error;
    }finally{measure.remove();}
  }
  return {render};
})();
