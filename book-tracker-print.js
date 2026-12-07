const bookTrackerPrint = (() => {
  const slot=71/3, gap=4;
  const four = {width:3*slot-gap,columns:5,capacity:4,slots:3};
  const six = {width:2*slot-gap,columns:3,capacity:6,slots:2};
  const compoundBreaks = new Map([['소인수분해',3],['최대공약수',2],['최소공배수',2],['일차방정식',2]]);
  const sheetCss = `
    @page{size:A4 landscape;margin:0}
    body{margin:0;background:#eeede7;color:#243347;font:14px system-ui;-webkit-text-size-adjust:100%;text-size-adjust:100%}
    .bt-print-controls{padding:12px 20px}.bt-print-controls button{font:inherit;padding:6px 12px}
    .bt-paper{position:relative;box-sizing:border-box;width:297mm;height:210mm;
      background:white;margin:0 auto 10px;break-after:page;break-inside:avoid}
    .bt-paper>.bt-card{position:absolute;top:7.5mm}
    .bt-paper:last-child{break-after:auto}
    .bt-card{box-sizing:border-box;height:195mm;border:.3mm solid var(--ink);padding:3mm var(--inner-pad);
      background:white;color:#243347;font:8pt/1.22 "Noto Sans CJK KR","Malgun Gothic",sans-serif;
      overflow-wrap:anywhere;display:flex;flex-direction:column;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    .bt-heading{display:flex;justify-content:space-between;align-items:baseline;gap:1mm;
      color:color-mix(in srgb,var(--ink) 48%,#0f2540);font-weight:bold}
    .bt-course{text-align:right}
    .bt-card header,.bt-units,.bt-footer{flex:none}
    .bt-card h2{font-size:15pt;line-height:1.08;margin:.8mm 0 .9mm;padding-bottom:.7mm;border-bottom:.25mm solid var(--ink);
      color:color-mix(in srgb,var(--ink) 48%,#0f2540)}
    .bt-field{display:flex;align-items:baseline;gap:1mm;min-width:0;font-size:7.5pt}
    .bt-field-label{flex:none}.bt-field-value{flex:1;min-width:0;border-bottom:.18mm solid var(--ink);min-height:1em}
    .bt-field-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2mm;margin-top:.8mm}
    .bt-card[data-capacity="6"] .bt-field-pair{grid-template-columns:1fr;gap:1mm}
    .bt-condition{margin:.7mm 0 0;font-size:7.5pt}
    .bt-units{margin:1.5mm 0 .8mm}
    .bt-unit+.bt-unit{margin-top:1.3mm}
    .bt-unit h3{margin:0 0 .65mm;padding:.3mm .85mm;border-left:.7mm solid var(--ink);font-size:8pt;line-height:1.18;
      background:color-mix(in srgb,var(--ink) 12%,white);color:color-mix(in srgb,var(--ink) 48%,#0f2540)}
    .bt-grid{display:grid;row-gap:2mm;margin-inline:-1mm;grid-template-columns:repeat(var(--columns),12mm)}
    .bt-grid div{text-align:center;min-width:0}.bt-grid i{display:block;box-sizing:border-box;
      width:10mm;height:10mm;margin-inline:auto;border:.25mm solid var(--ink);border-radius:50%}
    .bt-grid span{display:block;padding:.25mm .15mm 0;font-size:8pt;line-height:2.85mm;word-break:keep-all;overflow-wrap:anywhere}
    .bt-footer{margin-top:auto;padding-top:.5mm;border-top:.25mm solid var(--ink)}
    .bt-rating{justify-content:space-between}.bt-stars{font-size:9pt;white-space:nowrap}
    .bt-reflection{margin-top:.8mm}
    .bt-blank-back{--ink:#c7c7c7}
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
    const breaks=new Set([compoundBreaks.get(name)]);
    for(const match of name.matchAll(/[·/(]/g))breaks.add(match.index+(match[0]==='('?0:1));
    const offsets=[...breaks].filter(offset=>offset>0&&offset<name.length).sort((a,b)=>a-b);
    if(offsets.length){
      label.replaceChildren();
      let start=0;
      for(const offset of offsets){
        label.append(name.slice(start,offset),element(doc,'wbr'));
        start=offset;
      }
      label.append(name.slice(start));
    }
    cell.append(element(doc,'i'),label);
    return cell;
  }

  function card(doc,record,format,rows,side) {
    const node=element(doc,'article','','bt-card');
    node.dataset.capacity=format.capacity;
    node.dataset.side=side;
    node.style.width=format.width+'mm';
    node.style.setProperty('--ink',/^#[a-f0-9]{6}$/i.test(record.ink)?record.ink:'#465A9E');
    node.style.setProperty('--columns',format.columns);
    node.style.setProperty('--inner-pad',(format.width-(format.columns*12-2))/2+'mm');
    const header=element(doc,'header');
    const heading=element(doc,'div','','bt-heading');
    heading.append(element(doc,'span',side==='back'?'완북 트래커 · 뒷면':'완북 트래커'),element(doc,'span',record.courseName,'bt-course'));
    header.append(heading,element(doc,'h2',record.book),field(doc,'학생명','student',record.student));
    if(side==='front'){
      const dates=element(doc,'div','','bt-field-pair');
      dates.append(field(doc,'시작일','start',record.startDate),field(doc,'목표일','target',record.targetDate));
      header.append(dates);
      if(record.condition)header.append(element(doc,'p',record.condition,'bt-condition'));
    }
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
    if(side==='back')return node;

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

  async function render(doc,records,{onPrint,warning}={}){
    doc.title='책갈피 인쇄 미리보기';
    doc.documentElement.lang='ko';
    doc.head.append(element(doc,'style',sheetCss));
    const controls=element(doc,'div','','bt-print-controls');
    const status=element(doc,'p','책갈피 배치를 확인하고 있습니다.');
    const print=element(doc,'button','인쇄 / PDF 저장');
    print.disabled=true;
    controls.append(status,print);
    if(warning)controls.prepend(element(doc,'p',warning));
    const sheets=element(doc,'main'), measure=element(doc,'div','','bt-measure');
    measure.setAttribute('aria-hidden','true');
    doc.body.replaceChildren(controls,sheets,measure);
    const fitted=node=>{
      measure.replaceChildren(node);
      return node.scrollHeight<=node.clientHeight+1 && node.scrollWidth<=node.clientWidth+1;
    };

    const numbered=records.map(record=>numberUnits(record.rows));
    const sample=records[0];
    if(sample)measure.append(card(doc,sample,four,numbered[0],'front'));
    await doc.fonts.ready;
    try{
      if(!sample)throw new Error('출력할 카드 또는 학습 영역을 선택하세요.');
      function newSheet(side){
        const sheet=element(doc,'div','','bt-paper');
        sheet.dataset.side=side;
        sheets.append(sheet);
        return sheet;
      }
      const cards=records.map((record,i)=>{
        const rows=numbered[i];
        if(records.length>four.capacity){
          const narrow=card(doc,record,six,rows,'front');
          if(fitted(narrow))return {index:i,format:six,front:narrow};
        }
        const complete=card(doc,record,four,rows,'front');
        if(fitted(complete))return {index:i,format:four,front:complete};
        let low=0, high=rows.length-1;
        while(low<high){
          const split=Math.ceil((low+high)/2);
          if(fitted(card(doc,record,four,rows.slice(0,split),'front')))low=split;
          else high=split-1;
        }
        const front=card(doc,record,four,rows.slice(0,low),'front');
        const back=card(doc,record,four,rows.slice(low),'back');
        if(!low||!fitted(back))throw new Error('「'+record.book+'」의 영역이 책갈피 한 장의 양면에 들어가지 않습니다.');
        return {index:i,format:four,front,back};
      });
      const duplex=cards.filter(card=>card.back);
      const wide=cards.filter(card=>!card.back&&card.format===four);
      const narrow=cards.filter(card=>card.format===six);
      // Four wide cards or six narrow cards fill 12 slots. Packing the wide cards
      // first (duplex before simplex) leaves at most one odd slot in the batch.
      const bundles=[];
      let used=0;
      for(const item of [...duplex,...wide,...narrow]){
        if(!bundles.length||used+item.format.slots>12){bundles.push([]);used=0;}
        bundles.at(-1).push({item,offset:used});
        used+=item.format.slots;
      }
      for(const bundle of bundles){
        const frontSheet=newSheet('front');
        const backSheet=duplex.length?newSheet('back'):null;
        for(const {item:{index,format,front,back},offset} of bundle){
          front.dataset.cardIndex=String(index);
          const left=8.5+offset*slot;
          front.style.left=left+'mm';
          frontSheet.append(front);
          if(!backSheet)continue;
          const reverse=back||element(doc,'article','','bt-card bt-blank-back');
          reverse.dataset.side='back';
          reverse.dataset.cardIndex=front.dataset.cardIndex;
          reverse.style.width=format.width+'mm';
          // A4 가로에서 짧은 쪽으로 넘기면 한 장 안에서 좌우 좌표가 반전된다.
          reverse.style.left=297-left-format.width+'mm';
          backSheet.append(reverse);
        }
      }
      status.textContent='책갈피 '+cards.length+'장 · A4 용지 '+bundles.length+'장 · PDF '+sheets.childElementCount+
        '쪽 · 10mm 스티커 · 실제 크기(100%)'+(duplex.length?' · A4 가로 양면 인쇄: 짧은 쪽으로 넘김':' · A4 가로 단면 인쇄');
      print.disabled=false;
      print.onclick=()=>onPrint?.();
      return {sheets:sheets.childElementCount,papers:bundles.length,duplexCards:duplex.length,counts:{4:wide.length+duplex.length,6:narrow.length}};
    }catch(error){
      sheets.replaceChildren();
      status.textContent=error.message;
      throw error;
    }finally{measure.remove();}
  }
  return {render};
})();
