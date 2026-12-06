(function (scope) {
  'use strict';
  const core = scope.SchoolExamCore;
  const esc = escapeHtml;
  const label = (entry,edition='')=>[entry.school,entry.year+'학년도',entry.grade+'학년',
    entry.semester+'학기',entry.examName,edition].filter(Boolean).join(' · ');
  const stem = (entry,edition='')=>label(entry,edition).replaceAll(' · ','_').replace(/[\\/:*?"<>|]/g,'_');
  const para = value => esc(value).replace(/\n/g,'<br>');
  const keyReady = item => item.key?.verification==='director-confirmed-v1'&&!!item.key.verifiedAt&&!!String(item.key.answer??'').trim();
  const detailReady = item => keyReady(item)&&!!item.key.explanation&&!!item.key.quickMethod&&!!item.key.commonMistakes;
  const itemType = item => item.problemSnapshot?.type||'';
  const isText = value => String(value||'').trim();
  const reportTotals = (items, field) => {
    const counts = new Map();
    for (const row of items) {
      const key = field(row);
      counts.set(key,(counts.get(key)||0)+1);
    }
    return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'));
  };
  const img = item => {
    const image=item.problemSnapshot?.imageUrl||'';
    return /^(?:https:\/\/|http:\/\/localhost:|data:image\/(?:png|jpeg|webp);base64,)/i.test(image)?
      '<img class="question-image" alt="원문 도형 또는 문제 이미지" src="'+esc(image)+'">':'';
  };

  function write(win,title,subtitle,body) {
    const doc=win.document;
    doc.open();
    doc.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      @page{size:A4 portrait;margin:13mm}*{box-sizing:border-box}
      body{margin:0;background:#eef2ed;color:#20251f;font:10pt/1.55 'Noto Sans CJK KR','Noto Sans KR',sans-serif}
      main{margin:12px auto;background:white;max-width:210mm;padding:13mm;min-height:275mm}
      h1{font-size:20pt;margin:0}h2{font-size:13pt;margin:16px 0 7px}
      .head{border-bottom:2px solid #234a38;padding:0 0 10px}.head small{display:block;color:#365948}
      .tools{background:#234a38;color:white;text-align:center;padding:8px;position:sticky;top:0}
      button{font:inherit;cursor:pointer;background:white;color:#234a38;padding:5px 10px;border:0;border-radius:4px}
      table{border-collapse:collapse;width:100%;font-size:9.5pt}
      td,th{padding:3px 6px;border-bottom:1px solid #d8dfd6;text-align:left}
      thead{display:table-header-group} tr,.question,.report-grid{break-inside:avoid}
      .question{border-bottom:1px solid #b4bdb7;padding:7px 0 10px}
      .question-image{display:block;max-width:100%;max-height:95mm;object-fit:contain}
      .student-questions{columns:2;column-gap:9mm;column-rule:1px solid #dedede;color:#111}
      .student-question{break-inside:avoid;display:inline-block;width:100%;padding:6px 0}.student-question b{margin-right:6px}
      .student-question p{margin:5px 0}.space{height:12mm}.space.constructed{height:25mm}
      .se-print-sheet+.se-print-sheet{break-before:page}
      dl{display:grid;grid-template-columns:80px 1fr;gap:5px;margin:8px 0}
      dd,dt{margin:0}.report-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
      .report-grid>section,.metric,.roadmap{background:#edf2e9;border-radius:8px;padding:10px 13px}
      .metric{margin-top:10px}.metric b{font-size:22pt;color:#234a38}
      .bars{list-style:none;padding:0;margin:0}.bars li{margin:4px 0}.bar{height:5px;background:#cedaca}
      .bar span{display:block;background:#375b43;height:5px}
      .donut{width:28mm;height:28mm;border-radius:50%;position:relative;display:grid;place-items:center;margin:0 auto 4px}
      .donut:after{content:'';width:17mm;height:17mm;background:#edf2e9;border-radius:50%}
      .roadmap ol{padding-left:20px;margin:4px 0}.roadmap li{padding:4px 0;overflow-wrap:anywhere}
      @media print{body{background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}.tools{display:none}main{margin:0;padding:0;min-height:0;max-width:none}}
      </style></head><body><div class="tools"><button onclick="print()">인쇄 / PDF 저장</button></div>
      <main><header class="head"><small>M&amp;m 수학훈련소</small><h1>${esc(title)}</h1><div>${esc(subtitle)}</div></header>${body}</main></body></html>`);
    doc.close();
  }

  function answerBody(set,detailed) {
    if (!set.items.every(detailed?detailReady:keyReady)) throw Error(detailed?'상세 답지에 필요한 검증 정답·5초 풀이·단계별 풀이·흔한 실수를 확인하세요.':'정답이 검수되지 않은 문항이 있습니다.');
    if (!detailed) {
      const hasPoints=set.items.every(row=>Number.isFinite(row.points)&&row.points>=0);
      return `<p>${set.items.length}문항 · ${hasPoints?'총 '+esc(set.items.reduce((sum,row)=>sum+row.points,0))+'점':'배점 미확인'}</p>
      <table><thead><tr><th>번호</th><th>정답</th><th>배점</th><th>출제 검토</th></tr></thead><tbody>
      ${set.items.map(item=>`<tr><td>${item.itemOrder}</td><td>${para(item.key.answer)}${item.key.answerValue?' · '+para(item.key.answerValue):''}</td>
        <td>${item.points??'미확인'}</td><td>${para(item.key.examIssue||'')}</td></tr>`).join('')}</tbody></table>`;
    }
    return set.items.map(item=>`<article class="question"><h2>${item.itemOrder}번 · ${item.points??'배점 미확인'}점</h2>
      ${img(item)}${item.problemSnapshot?.problemText?'<p>'+para(item.problemSnapshot.problemText)+'</p>':''}
      <dl><dt>5초 풀이</dt><dd>${para(item.key.quickMethod)}</dd><dt>상세 풀이</dt><dd>${para(item.key.explanation)}</dd>
        <dt>최종 정답</dt><dd>${para(item.key.answer)}</dd><dt>흔한 실수</dt><dd>${para(item.key.commonMistakes)}</dd>
        ${item.key.alternativeMethod?'<dt>대안 풀이</dt><dd>'+para(item.key.alternativeMethod)+'</dd>':''}</dl></article>`).join('');
  }

  function studentBody(set) {
    const total=set.items.every(item=>Number.isFinite(item.points))?set.items.reduce((sum,item)=>sum+item.points,0):null;
    return `<p>이름 ____________________ · ${set.items.length}문항 · ${total===null?'총점 확인 필요':'총 '+esc(total)+'점'}</p>
      <section class="student-questions">${set.items.map(item=>`<article class="student-question"><header><b>${item.itemOrder}.</b><span>${item.points===null?'배점 확인 필요':esc(item.points)+'점'}</span></header>
      ${img(item)||`<p>${para(item.problemSnapshot?.problemText||'')}</p>`}
      <div class="space ${itemType(item)==='constructed'?'constructed':''}"></div></article>`).join('')}</section>`;
  }

  function commonReport(link,set) {
    const memo=link.commonAnalysis;
    if (link.status!=='approved'||!memo) throw Error('학교 공통 시험 평가를 검수하고 승인하세요.');
    const total=set.items.length;
    const units=reportTotals(set.items,row=>row.problemSnapshot?.majorUnit||'단원 미분류');
    const levels=reportTotals(set.items,row=>row.analysis?.difficulty?'LEVEL '+row.analysis.difficulty:'난이도 미분류');
    const major=set.items.filter(item=>item.problemSnapshot?.isKeyProblem||item.problemSnapshot?.majorQuestion);
    const colors=['#285841','#557757','#75906c','#a1b69a','#ccd6c5'];
    const group=units.length>5?[...units.slice(0,4),['그 밖의 단원',units.slice(4).reduce((sum,row)=>sum+row[1],0)]]:units;
    let angle=0;
    const donut=group.map(([,count],i)=>{const start=angle;angle+=count*360/total;return colors[i]+' '+start+'deg '+angle+'deg';}).join(',');
    const sections=rows=>`<ul class="bars">${rows.map(([name,count])=>`<li>${esc(name)} · ${count}문항
      <div class="bar"><span style="width:${count*100/total}%"></span></div></li>`).join('')}</ul>`;
    return `<div class="metric"><b>${total}문항</b> · ${esc(memo.difficulty)} · 객관식 ${set.items.filter(i=>itemType(i)==='mc').length}문항</div>
      <h2>시험 총평</h2><p>${para(memo.summary)}</p>
      <div class="report-grid"><section><h2>단원별 출제</h2><div class="donut" style="background:conic-gradient(${donut})" aria-hidden="true"></div>${sections(group)}</section>
      <section><h2>난이도별 구성</h2>${sections(levels)}<h2>주요 문항</h2>
      ${major.length?major.slice(0,4).map(row=>`<div>${row.itemOrder}번 ${para(row.analysis?.intent||'')}</div>`).join(''):'주요 문항 지정 대기'}</section></div>
      <h2>후속 지도 계획</h2><div class="roadmap"><ol><li>출제 범위와 풀이 점검</li><li>${para(memo.direction)}</li><li>${para(memo.guide)}</li></ol></div>`;
  }

  function personalReport(record,confirmed) {
    const review=record.evaluation;
    if (record.status!=='approved'||review?.status!=='approved') throw Error('학생 평가를 승인한 후 리포트를 열어주세요.');
    const [min,max]=review.scoreRange;
    const results=Object.values(review.itemResults).sort((a,b)=>a.itemOrder-b.itemOrder);
    const missed=results.filter(row=>['wrong','blank','partial'].includes(row.state));
    return `<div class="metric"><b>${esc(confirmed?.score??'미등록')}${confirmed?.score!=null?'점':''}</b> · 학교 확정 점수
      <div>${max===null?'예상 점수 · 배점 확인 필요':'원장 예상 '+(min===max?min:min+'~'+max)+'점'} · 확인 ${review.resolved}/${results.length}문항</div></div>
      <h2>실제 답안에서 확인한 문항</h2><p>${missed.length?missed.map(row=>esc(row.itemOrder)+'번 '+core.outcomes[row.state]).join(' · '):'확인한 답안에서 오답·미응답·부분점수 문항이 없습니다.'}</p>
      <div class="report-grid"><section><h2>잘한 부분</h2>${para(review.strengths)}</section><section><h2>보완할 부분</h2>${para(review.concerns)}</section></div>
      <h2>후속 학습</h2><div class="roadmap"><ol><li>시험 풀이와 오답 확인</li><li>${para(review.next)}</li><li>재시험 후 개선 여부 확인</li></ol></div>`;
  }

  function analysisBody(link,set) {
    const major=reportTotals(set.items,row=>row.problemSnapshot?.majorUnit||'단원 미분류');
    return `<h2>시험 구성</h2><p>${esc(link.range||'범위 미등록')} · ${set.items.length}문항</p>
      <p>${esc(major.map(([name,n])=>name+' '+n+'문항').join(' · '))}</p>
      ${link.commonAnalysis?.summary?'<h2>원장 총평</h2><p>'+para(link.commonAnalysis.summary)+'</p>':''}
      <table><thead><tr><th>문항</th><th>단원</th><th>난이도</th><th>출제 의도</th></tr></thead><tbody>${set.items.map(row=>`<tr>
        <td>${row.itemOrder}</td><td>${esc(row.problemSnapshot?.majorUnit||'미분류')}</td><td>${esc(row.analysis?.difficulty??'미검수')}</td>
        <td>${para(row.analysis?.intent||'미등록')}</td></tr>`).join('')}</tbody></table>`;
  }

  function comparisonBody(rows) {
    return `<p>원장이 시험 문항과 교재 원문을 대조하여 기록한 결과입니다. 비교 자료에서 직접 출제됐는지는 별도 근거가 필요합니다.</p>
      <table><thead><tr><th>문항</th><th>교재 출처</th><th>유사성</th><th>조건·발문 비교</th><th>풀이 구조 근거</th></tr></thead><tbody>
        ${rows.map(row=>`<tr><td>${esc(row.number)}번</td><td>${esc(row.origin.book)} · PDF ${esc(row.origin.page)}쪽 · ${esc(row.origin.number)}번</td>
          <td>${esc(row.level)} · ${esc(row.comparisonLevel)}</td><td>${para(row.conditions)}</td><td>${para(row.method)}</td></tr>`).join('')}
      </tbody></table>`;
  }

  function notice(entry,link) {
    const memo=link.commonAnalysis;
    if (link.status!=='approved'||!memo) throw Error('학교 공통 시험 평가를 검수하고 승인하세요.');
    return ['안녕하세요. M&m 수학훈련소입니다.',label(entry)+' 시험은 '+link.itemCount+'문항으로 구성됐습니다.',
      memo.summary,memo.direction,memo.guide,isText(memo.notice),core.parentClosing].filter(Boolean).join('\n\n');
  }

  scope.SchoolExamPrint={label,stem,write,studentBody,answerBody,commonReport,personalReport,analysisBody,comparisonBody,notice,keyReady,detailReady};
})(globalThis);
