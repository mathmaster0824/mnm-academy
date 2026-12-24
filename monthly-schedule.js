/* M&m 월간 운영 달력. 원장 전용 meta 문서에 월별로 저장; 기존 수업/성적 기록은 변경하지 않는다. */
(function(root){
  'use strict';
  const groups={'mon-wed':{name:'월수반',days:[1,3],color:'#245943',bg:'#e4f1e8'},'tue-thu':{name:'화목반',days:[2,4],color:'#295b91',bg:'#e5eefb'}};
  const types={friday:{name:'특별 보강',color:'#a3212a',bg:'#ffe4e6'},holiday:{name:'학원 휴무',color:'#a73238',bg:'#fce8e8'},special:{name:'특강',color:'#d5a000',labelColor:'#805b00',bg:'#fff5cf'},notice:{name:'기타 일정',color:'#4d5360',bg:'#edf0f4'},personal:{name:'개별 일정 (공유 제외)',color:'#755296',bg:'#f3eaf9'}};
  // 2027년도 월력요항 (우주항공청, 2026-06-29; 한국천문연구원 달력자료)
  // https://astro.kasi.re.kr/kor/life/post/calendarData?search_year=2027
  // 공휴일 표시는 안내 전용이다. 원장이 정한 학원 휴무나 수업일을 바꾸지 않는다.
  const publicHolidays2027=Object.freeze({
    '01-01':'신정','02-06':'설 연휴','02-07':'설날','02-08':'설 연휴','02-09':'대체공휴일(설날)',
    '03-01':'삼일절','05-01':'노동절','05-03':'대체공휴일(노동절)','05-05':'어린이날','05-13':'부처님오신날',
    '06-06':'현충일','07-17':'제헌절','07-19':'대체공휴일(제헌절)','08-15':'광복절','08-16':'대체공휴일(광복절)',
    '09-14':'추석 연휴','09-15':'추석','09-16':'추석 연휴','10-03':'개천절','10-04':'대체공휴일(개천절)',
    '10-09':'한글날','10-11':'대체공휴일(한글날)','12-25':'성탄절','12-27':'대체공휴일(성탄절)'
  });
  function publicHolidayName(date){return date.slice(0,4)==='2027'?(publicHolidays2027[date.slice(5)]||''):'';}
  function displayHolidayName(date){const name=publicHolidayName(date);return name.startsWith('대체공휴일')?'대체공휴일':name;}
  function displayEventTitle(event,date=event.start){
    if(event.type==='friday'){
      const defaultTitle=!event.title||event.title==='금요보강'||event.title==='특별 보강';
      if(defaultTitle)return publicHolidayName(date)?'공휴일 보강':'특별 보강';
    }
    return event.title;
  }
  // Rounded, plump five-point star. One shared cubic path for the UI and
  // exported PNG, so corner rounding and curved sides never diverge.
  const makeupStarCommands=[
    ['M',67,14],['C',69,8,72,5,75,5],['C',78,5,81,8,83,14],
    ['C',88,26,94,35,101,38],['C',111,41,124,37,133,41],
    ['C',142,44,145,50,138,57],['C',131,64,122,70,121,78],
    ['C',120,88,126,102,121,111],['C',118,117,113,119,106,115],
    ['C',95,109,84,101,75,101],['C',66,101,55,109,44,115],
    ['C',37,119,32,117,29,111],['C',24,102,30,88,29,78],
    ['C',28,70,19,64,12,57],['C',5,50,8,44,17,41],
    ['C',26,37,39,41,49,38],['C',56,35,62,26,67,14],['Z']
  ];
  const makeupStarPath=makeupStarCommands.map(([op,...args])=>op+args.join(' ')).join(' ');
  const makeupStarStyle={fill:'#ffd966',ink:'#8c2634',border:'#d8a32e',shadow:'#b98928'};
  function makeupStarSvg(){
    return '<svg class="ms-makeup-star-shape" viewBox="0 0 150 125" preserveAspectRatio="none" aria-hidden="true"><path d="'+makeupStarPath+'" fill="'+makeupStarStyle.shadow+'" opacity=".18" transform="translate(0 3)"/><path class="ms-makeup-star-body" d="'+makeupStarPath+'" fill="'+makeupStarStyle.fill+'" stroke="'+makeupStarStyle.border+'" stroke-width="2.6" stroke-linejoin="round"/></svg>';
  }
  function makeupDetail(label){return ['특별보강','공휴일보강','금요보강','보강진행합니다'].includes(String(label).replace(/\s/g,''))?'':label;}
  const dstr=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const asDate=s=>new Date(s+'T00:00:00');
  const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(asDate(s))&&dstr(asDate(s))===s;
  const plus=(s,n)=>{const d=asDate(s);d.setDate(d.getDate()+n);return dstr(d);};
  const shift=(ym,n)=>{const [y,m]=ym.split('-').map(Number);return dstr(new Date(y,m-1+n,1)).slice(0,7);};
  const within=(d,a,b)=>d>=a&&d<=b;
  const firstDay=(ym,g)=>{let d=ym+'-01';while(!groups[g].days.includes(asDate(d).getDay()))d=plus(d,1);return d;};
  function generate(ym,g,start,holidays=[]){
    if(!groups[g]||!validDate(start)||start.slice(0,7)!==ym||!groups[g].days.includes(asDate(start).getDay()))throw Error('선택한 반의 요일에 맞는 해당 월 첫 수업일을 입력해주세요.');
    const dates=[];let d=start;
    for(let i=0;i<100&&dates.length<8;i++,d=plus(d,1)){
      if(groups[g].days.includes(asDate(d).getDay())&&!holidays.some(e=>within(d,e.start,e.end))) dates.push(d);
    }
    if(dates.length!==8)throw Error('휴무 기간을 확인해주세요. 8회차를 생성할 수 없습니다.');
    return dates;
  }
  function eventDates(event){let result=[];if(!validDate(event.start)||!validDate(event.end)||event.end<event.start)return result;
    for(let d=event.start,i=0;d<=event.end&&i<93;d=plus(d,1),i++)if(!event.weekdays||[1,2,3,4,5].includes(asDate(d).getDay()))result.push(d);
    return result;
  }
  function normalize(data){
    const fresh={revision:Number(data?.revision)||0,lessons:{},events:[]};
    for(const g of Object.keys(groups))fresh.lessons[g]=[...new Set((Array.isArray(data?.lessons?.[g])?data.lessons[g]:[]).filter(validDate))].sort().slice(0,8);
    fresh.events=(Array.isArray(data?.events)?data.events:[]).filter(e=>e&&typeof e.id==='string'&&types[e.type]&&validDate(e.start)&&validDate(e.end)&&e.start<=e.end).map(e=>({id:e.id,type:e.type,title:String(e.title||types[e.type].name).slice(0,150),start:e.start,end:e.end,weekdays:e.type==='special'&&e.weekdays===true}));
    return fresh;
  }
  function itemsForDay(data, date, exams, share=false){
    let out=[];
    for(const [g,dates] of Object.entries(data.lessons)){const i=dates.indexOf(date);if(i>=0)out.push({kind:'lesson',group:g,label:groups[g].name+' '+(i+1)+'회'+(i===7?' · 납부일':''),color:groups[g].color,bg:groups[g].bg});}
    for(const e of data.events){if(share&&e.type==='personal')continue;if(eventDates(e).includes(date)){const t=types[e.type];out.push({kind:'event',id:e.id,label:displayEventTitle(e,date),color:t.color,bg:t.bg,type:e.type});}}
    for(const e of exams)if(within(date,e.start,e.end))out.push({kind:'exam',id:e.id,label:e.school+' '+e.grade+'학년 '+e.examName,color:e.color||'#6d4980',bg:e.bg||'#f1e8f6',start:e.start,end:e.end});
    return out;
  }
  // A special course is one date-range outline, not a chip copied into each day.
  // Only exposed edges get a stroke, including across adjacent calendar weeks.
  function specialOutlines(data,days){
    const map=new Map(days.map(d=>[d,[]]));
    for(const e of data.events.filter(e=>e.type==='special')){
      const dates=new Set(eventDates(e));
      const first=days.find(d=>dates.has(d));
      if(!first)continue;
      for(let i=0;i<days.length;i++){
        const d=days[i];if(!dates.has(d))continue;
        const col=i%7,has=n=>n>=0&&n<days.length&&dates.has(days[n]);
        map.get(d).push({id:e.id,label:e.title,color:types.special.color,labelColor:types.special.labelColor,first:d===first,
          edges:{top:!has(i-7),right:col===6||!has(i+1),bottom:!has(i+7),left:col===0||!has(i-1)}});
      }
    }
    return map;
  }
  function specialEdgeHtml(s){
    const width=['top','right','bottom','left'].map(k=>s.edges[k]?'2px':'0').join(' ');
    return '<span class="ms-special-edge" aria-hidden="true" style="border-color:'+s.color+';border-width:'+width+'"></span>';
  }
  function specialLabelHtml(s,date){
    return '<button class="ms-special-label" style="color:'+s.labelColor+'" data-date="'+date+'" data-kind="event" data-id="'+esc(s.id)+'" onclick="MonthlySchedule.edit(this)" title="특강 일정 수정">'+esc(s.label)+'</button>';
  }
  // Payment dates are derived from the sorted lesson schedule, never saved as
  // separate events. One footer per cell, even if both groups finish together.
  function isPaymentDate(data,date){return Object.values(data.lessons).some(dates=>dates.length===8&&dates[7]===date);}
  function calendarItemLabel(item){return item.kind==='lesson'?item.label.replace(/ · 납부일$/,''):item.label;}
  function calendarItemHtml(i,date){
    const attrs=' data-date="'+date+'" data-kind="'+i.kind+'" data-id="'+esc(i.group||i.id||'')+'" onclick="MonthlySchedule.edit(this)"';
    if(i.type==='friday'){
      const detail=makeupDetail(i.label);
      return '<button class="ms-makeup-sticker"'+attrs+' title="'+esc(i.label)+'"><span class="ms-makeup-star">'+makeupStarSvg()+'<span class="ms-makeup-star-text" style="color:'+makeupStarStyle.ink+'">보강<br>진행합니다</span></span>'+(detail?'<span class="ms-makeup-detail">'+esc(detail)+'</span>':'')+'</button>';
    }
    return '<button class="ms-chip" style="background:'+i.bg+';color:'+i.color+';border-color:'+i.color+'"'+attrs+'>'+esc(calendarItemLabel(i))+'</button>';
  }
  function calendarDays(ym,data){
    let first=ym+'-01',last=plus(shift(ym,1)+'-01',-1);
    const lessons=Object.values(data.lessons).flat();
    // 월을 넘긴 정규 수업도 숨기지 않는다. 날짜는 해당 월의 일정에 속한다.
    for(const d of lessons){if(d<first)first=d;if(d>last)last=d;}
    first=plus(first,-asDate(first).getDay());last=plus(last,6-asDate(last).getDay());
    const out=[];for(let d=first;d<=last&&out.length<140;d=plus(d,1))out.push(d);
    return out;
  }
  function shareText(ym,data,exams){
    const [y,m]=ym.split('-').map(Number);
    const lines=['[M&m 수학훈련소] '+y+'년 '+m+'월 수업일정',''];
    for(const [g,dates] of Object.entries(data.lessons)){
      lines.push(groups[g].name+' ('+dates.length+'/8회): '+(dates.map((d,i)=>d.slice(5).replace('-','/')+'('+['일','월','화','수','목','금','토'][asDate(d).getDay()]+')'+(i===7?' [납부일]':'')).join(', ')||'미정'));
    }
    const publicEvents=data.events.filter(e=>e.type!=='personal');
    if(publicEvents.length){lines.push('','기타 일정:');for(const e of publicEvents)lines.push('• '+e.start+(e.end!==e.start?'~'+e.end:'')+' '+displayEventTitle(e)+(e.weekdays?' (월~금)':''));}
    const covered=calendarDays(ym,data); const relevant=exams.filter(e=>e.start<=covered.at(-1)&&e.end>=covered[0]);
    if(relevant.length){lines.push('','학교 시험 일정:');for(const e of relevant)lines.push('• '+e.start+(e.end!==e.start?'~'+e.end:'')+' '+e.school+' '+e.grade+'학년 '+e.examName);}
    return lines.join('\n');
  }
  const core={groups,types,generate,eventDates,normalize,itemsForDay,calendarDays,shareText,shift,validDate,firstDay,plus,specialOutlines,isPaymentDate,calendarItemLabel,publicHolidayName,displayHolidayName,displayEventTitle};
  if(typeof module!=='undefined'&&module.exports){module.exports=core;return;}
  const esc=s=>escapeHtml(s), states=new Map();
  let active='', dialog=null;
  function director(){return session?.mode==='director'&&currentView==='monthlySchedule';}
  function current(){return states.get(active);}
  function repaint(){if(director())scheduleRender();}
  async function load(ym,force=false){
    if(!director())return;
    if(!force&&states.has(ym))return;
    const st={status:'loading',data:normalize(),busy:false};states.set(ym,st);
    try{const snap=await fsdb.collection('meta').doc('monthlySchedule_'+ym).get({source:'server'});st.data=normalize(snap.exists?snap.data():null);st.status='ready';}
    catch(e){console.error('[월간일정 읽기]',e);st.status='error';}
    if(states.get(ym)===st&&active===ym)repaint();
  }
  function setMonth(ym){if(!director()||!/^\d{4}-\d{2}$/.test(ym)||Number(ym.slice(5))<1||Number(ym.slice(5))>12)return;if(current()?.busy)return;active=ym;currentSubState.scheduleMonth=ym;load(ym,true);render();}
  async function commit(change){
    const ym=active, st=current();if(!director()||!st||st.status!=='ready'||st.busy)return false;
    const next=normalize(st.data);
    try{change(next);}catch(e){alert(e.message);return false;}
    st.busy=true;repaint();
    try{
      const ref=fsdb.collection('meta').doc('monthlySchedule_'+ym);
      await fsdb.runTransaction(async tx=>{const snap=await tx.get(ref);const old=normalize(snap.exists?snap.data():null);if(old.revision!==st.data.revision)throw Error('CALENDAR_CONFLICT');next.revision=old.revision+1;tx.set(ref,{...next,month:ym,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});});
      st.data=next;return true;
    }catch(e){console.error('[월간일정 저장]',e);if(e.message==='CALENDAR_CONFLICT'){alert('다른 기기에서 일정이 변경되었습니다. 최신 일정을 다시 불러옵니다.');await load(ym,true);}else alert('일정을 저장하지 못했어요. 연결 상태를 확인해주세요.');return false;}
    finally{st.busy=false;repaint();}
  }
  function getExams(){
    return (db.schoolExams||[]).map(e=>{const start=normalizeSchoolExamDate(e);if(!validDate(start))return null;const end=normalizeExamEndDate(e,start);const color=schoolColor(e.school);
      return {id:e.id,school:String(e.school||''),grade:Number(e.grade)||'',examName:String(e.examName||e.name||'시험'),start,end:validDate(end)?end:start,color:color.bd,bg:color.bg};}).filter(Boolean);
  }
  function gen(g){
    const st=current(),start=document.getElementById('ms-start-'+g)?.value;
    if(!st)return;if(st.data.lessons[g].length&&!confirm(groups[g].name+' 수업일을 새로 생성할까요? 기존 수정일이 바뀝니다.'))return;
    commit(d=>{const ds=generate(active,g,start,d.events.filter(e=>e.type==='holiday'));if(ds.some(x=>x.slice(0,7)!==active)&&!confirm('8회차 중 다음 달 날짜가 있습니다. 이대로 생성할까요?'))throw Error('생성을 취소했어요.');d.lessons[g]=ds;});
  }
  function renderPage(){
    if(!director())return '';
    const ym=currentSubState.scheduleMonth||shift(todayISO().slice(0,7),1);active=ym;currentSubState.scheduleMonth=ym;
    if(!states.has(ym)){load(ym);}
    const st=current()||{status:'loading'};
    const title=ym.replace('-','년 ')+'월';
    const top='<h1 class="page-title">📅 월간 수업일정</h1><p class="page-sub">월 8회 정규수업과 학원 일정, 학교 시험을 한 달력으로 관리합니다.</p><div class="card"><div class="row between" style="flex-wrap:wrap;gap:8px;"><div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm outline" onclick="MonthlySchedule.move(-1)">‹</button><input type="month" value="'+ym+'" onchange="MonthlySchedule.setMonth(this.value)" aria-label="일정 월 선택"><button class="btn sm outline" onclick="MonthlySchedule.move(1)">›</button><button class="btn sm outline" onclick="MonthlySchedule.setMonth(todayISO().slice(0,7))">이번 달</button><button class="btn sm outline" onclick="MonthlySchedule.setMonth(MonthlySchedule.shift(todayISO().slice(0,7),1))">다음 달 준비</button></div><button class="btn sm outline" onclick="MonthlySchedule.reload()">새로고침</button></div></div>';
    if(st.status!=='ready')return top+'<div class="card">'+(st.status==='error'?'일정 불러오기 실패. 새로고침을 눌러주세요.':'일정을 불러오는 중…')+'</div>';
    const data=st.data,exams=getExams(), days=calendarDays(ym,data), outlines=specialOutlines(data,days), actual=data.events.filter(e=>e.type==='holiday');
    const missing=Object.entries(data.lessons).filter(([g,d])=>d.length!==8).map(([g,d])=>groups[g].name+' '+d.length+'/8회');
    const conflicts=Object.entries(data.lessons).flatMap(([g,ds])=>ds.filter(d=>actual.some(e=>within(d,e.start,e.end))).map(d=>groups[g].name+' '+d));
    const outside=Object.values(data.lessons).flat().some(d=>d.slice(0,7)!==ym);
    const disabled=st.busy?'disabled':'';
    const examReady=loadedViewData.has('schoolExams');
    return top+'<style>.ms-grid{display:grid;grid-template-columns:repeat(7,minmax(112px,1fr));gap:4px;min-width:815px;padding:3px;box-sizing:border-box}.ms-day{position:relative;display:flex;flex-direction:column;min-height:112px;border:1px solid #e5e2d9;border-radius:8px;background:#fff;padding:5px;min-width:0}.ms-payment{margin-top:auto;padding:5px 0 1px;color:#b4232e;font-size:11px;font-weight:700;text-align:center;line-height:1.35}.ms-special-edge{position:absolute;inset:-3px;border:0 solid;box-sizing:border-box;pointer-events:none;z-index:1}.ms-special-label{display:block;border:0;background:transparent;padding:3px 2px;margin-top:3px;font:inherit;font-size:11px;font-weight:700;text-align:left;overflow-wrap:anywhere;width:100%;cursor:pointer}.ms-special-label:hover,.ms-special-label:focus-visible{text-decoration:underline}.ms-chip{display:block;font-size:11px;text-align:left;line-height:1.3;border:0;border-radius:5px;border-left:3px solid;margin-top:3px;padding:4px 5px;width:100%;overflow-wrap:anywhere;cursor:pointer;font-family:inherit}.ms-makeup-sticker{display:flex;flex-direction:column;align-items:center;align-self:center;border:0;background:transparent;cursor:pointer;width:100%;max-width:132px;padding:2px 0;margin-top:3px;font-family:inherit}.ms-makeup-star{position:relative;width:100%;height:84px;display:flex;align-items:center;justify-content:center;text-align:center}.ms-makeup-star-shape{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}.ms-makeup-star-text{position:relative;z-index:1;font-size:12px;font-weight:800;line-height:1.3}.ms-makeup-detail{font-size:11px;color:#8c2634;text-align:center;overflow-wrap:anywhere;line-height:1.3}.ms-holiday-name{font-size:10px;font-weight:700;line-height:1.2;overflow-wrap:anywhere}.ms-add{flex-shrink:0;border:0;background:transparent;font-size:15px;cursor:pointer;color:#755e2a}.ms-head{text-align:center;font-weight:700;color:#57574c;font-size:12px;padding:4px}</style><div class="card"><h3 style="margin-top:0">정규수업 8회 자동 생성</h3><div style="display:flex;flex-wrap:wrap;gap:12px">'+Object.entries(groups).map(([g,opt])=>'<div style="flex:1;min-width:225px;padding:10px;border:1px solid #e4e1d7;border-radius:9px"><b style="color:'+opt.color+'">'+opt.name+'</b> <span class="badge gray">'+data.lessons[g].length+'/8회</span><div class="row" style="gap:6px;flex-wrap:wrap;margin-top:7px"><input type="date" id="ms-start-'+g+'" value="'+(data.lessons[g][0]||firstDay(ym,g))+'" min="'+ym+'-01" max="'+plus(shift(ym,1)+'-01',-1)+'"><button class="btn sm gold" '+disabled+' onclick="MonthlySchedule.gen(\''+g+'\')">8회 생성</button></div><div class="muted" style="margin-top:7px;font-size:11px">'+(data.lessons[g][7]?'8회차 납부일: '+fmtDate(data.lessons[g][7]):'8회차 확정 시 납부일 자동 표시')+'</div></div>').join('')+'</div><div class="muted" style="font-size:11px;margin-top:8px">등록된 학원 휴무일만 자동 생성에서 제외합니다. 공휴일은 안내용이며 수업은 그대로 유지됩니다.</div>'+ (missing.length?'<p style="color:#90622a;font-size:12px">미확정: '+missing.join(' · ')+'</p>':'')+(conflicts.length?'<p style="color:#a73238;font-size:12px">휴무와 겹침: '+conflicts.map(esc).join(', ')+' — 수업일을 이동하세요.</p>':'')+(outside?'<p style="color:#90622a;font-size:12px">다른 달에 걸친 수업일은 달력 끝까지 이어 표시합니다.</p>':'')+'</div><div class="card"><div class="row between" style="flex-wrap:wrap;gap:8px"><h3 style="margin:0">'+title+'</h3><div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm outline" '+disabled+' onclick="MonthlySchedule.day(\''+ym+'-01\')">+ 일정 추가</button><button class="btn sm outline" onclick="openExamDialog(\''+ym+'-01\')">+ 학교 시험</button><button class="btn sm gold" '+disabled+' onclick="MonthlySchedule.copy()">안내문 복사</button><button class="btn sm gold" '+disabled+' onclick="MonthlySchedule.image()">캘린더 이미지 저장</button></div></div><div style="display:flex;flex-wrap:wrap;gap:8px;font-size:11px;margin:10px 0">'+[...Object.values(groups),...Object.values(types),{name:'학교 시험',color:'#6d4980',bg:'#f1e8f6'},{name:'공휴일(날짜)',color:'#b4232e',bg:'#fff'}].map(t=>'<span style="padding:3px 6px;'+(t===types.special?'border:2px solid '+t.color+';background:transparent':t===types.friday?'background:'+makeupStarStyle.fill+';color:'+makeupStarStyle.ink:'border-left:3px solid '+t.color+';background:'+t.bg)+'">'+t.name+'</span>').join('')+'</div>'+(!examReady?'<div class="muted">학교 시험 일정 불러오는 중…</div>':'')+'<div style="overflow-x:auto;"><div class="ms-grid">'+['일','월','화','수','목','금','토'].map(x=>'<div class="ms-head">'+x+'</div>').join('')+days.map(date=>'<div class="ms-day" style="'+(date.slice(0,7)!==ym?'background:#f6f5f1;':'')+'"><div class="row between"><b class="ms-date" style="font-size:12px;color:'+(publicHolidayName(date)?'#b4232e':([0,6].includes(asDate(date).getDay())?'#a34c42':'#555'))+'">'+(date.slice(0,7)!==ym?Number(date.slice(5,7))+'/':'')+Number(date.slice(8))+(publicHolidayName(date)?' <span class="ms-holiday-name" title="'+esc(publicHolidayName(date))+'">'+esc(displayHolidayName(date))+'</span>':'')+'</b><button class="ms-add" title="일정 추가" onclick="MonthlySchedule.day(\''+date+'\')">+</button></div>'+outlines.get(date).map(s=>specialEdgeHtml(s)+(s.first?specialLabelHtml(s,date):'')).join('')+itemsForDay(data,date,exams).filter(i=>i.type!=='special').map(i=>calendarItemHtml(i,date)).join('')+(isPaymentDate(data,date)?'<div class="ms-payment">수강료 납부일</div>':'')+'</div>').join('')+'</div></div><p class="muted" style="font-size:11px;margin-top:8px">공유 이미지와 안내문에는 개별 일정이 포함되지 않습니다. 학부모에게 직접 전송해 주세요.</p></div>';
  }
  function close(){dialog?.remove();dialog=null;}
  function modal(title,body){
    close();const w=document.createElement('div');dialog=w;w.style.cssText='position:fixed;inset:0;background:#0008;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px';w.onclick=e=>{if(e.target===w)close();};
    w.innerHTML='<div style="background:white;padding:18px;border-radius:14px;max-width:450px;width:100%;max-height:90vh;overflow:auto"><h3 style="margin:0 0 12px">'+esc(title)+'</h3>'+body+'<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn outline" onclick="MonthlySchedule.close()">닫기</button></div></div>';document.body.appendChild(w);
  }
  function lesson(g,date=null,initial=active+'-01'){
    modal((date?'수업일 이동/삭제':'수업 추가')+' · '+groups[g].name,'<label>수업일 <input type="date" id="ms-lesson-date" value="'+(date||initial)+'"></label><div class="row" style="gap:8px;margin-top:12px"><button class="btn gold" onclick="MonthlySchedule.saveLesson(\''+g+'\',\''+(date||'')+'\')">저장</button>'+(date?'<button class="btn danger" onclick="MonthlySchedule.deleteLesson(\''+g+'\',\''+date+'\')">삭제</button>':'')+'</div>');
  }
  async function saveLesson(g,old){
    const d=document.getElementById('ms-lesson-date').value;
    if(!validDate(d)||d<shift(active,-1)+'-01'||d>=shift(active,2)+'-01'){alert('이전 달부터 다음 달 사이의 날짜를 입력해주세요.');return;}
    if(await commit(n=>{const a=n.lessons[g].filter(x=>x!==old);if(a.includes(d))throw Error('같은 반의 수업일이 이미 있어요.');if(a.length>=8)throw Error('8회차가 모두 있습니다. 기존 수업일을 이동하거나 삭제해주세요.');n.lessons[g]=[...a,d].sort();}))close();
  }
  async function deleteLesson(g,date){if(confirm('이 날짜의 수업 표시를 삭제할까요? 실제 출석·숙제 기록은 유지됩니다.')&&await commit(n=>{n.lessons[g]=n.lessons[g].filter(d=>d!==date);}))close();}
  function day(date){modal('일정 추가 · '+date,'<div style="display:grid;gap:8px"><button class="btn outline" onclick="MonthlySchedule.lesson(\'mon-wed\',null,\''+date+'\')">월수반 수업</button><button class="btn outline" onclick="MonthlySchedule.lesson(\'tue-thu\',null,\''+date+'\')">화목반 수업</button><button class="btn gold" onclick="MonthlySchedule.event(\''+date+'\')">특별 보강 · 학원 휴무 · 특강 · 기타</button><button class="btn outline" onclick="MonthlySchedule.close();openExamDialog(\''+date+'\')">학교 시험</button></div>');}
  function event(date,id){
    const e=current()?.data.events.find(x=>x.id===id);
    modal(e?'일정 수정':'일정 추가','<div style="display:grid;gap:8px"><select id="ms-type" onchange="MonthlySchedule.eventType()">'+Object.entries(types).map(([k,t])=>'<option value="'+k+'" '+(e?.type===k?'selected':'')+'>'+t.name+'</option>').join('')+'</select><input id="ms-title" maxlength="150" placeholder="일정 이름 (비워두면 종류 이름)" value="'+esc(e?.title||'')+'"><label>시작일 <input type="date" id="ms-event-start" value="'+(e?.start||date)+'"></label><label>종료일 <input type="date" id="ms-event-end" value="'+(e?.end||date)+'"></label><label id="ms-weekdays" style="display:'+(e?.type==='special'?'block':'none')+'"><input type="checkbox" id="ms-event-weekdays" '+(e?.weekdays?'checked':'')+'> 월~금만 표시</label><div class="row" style="gap:8px"><button class="btn gold" data-id="'+esc(id||'')+'" onclick="MonthlySchedule.saveEvent(this.dataset.id)">저장</button>'+(e?'<button class="btn danger" data-id="'+esc(id)+'" onclick="MonthlySchedule.deleteEvent(this.dataset.id)">삭제</button>':'')+'</div></div>');
  }
  async function saveEvent(id){
    const get=id=>document.getElementById(id),type=get('ms-type').value,start=get('ms-event-start').value,end=get('ms-event-end').value||start;
    const custom=get('ms-title').value.trim();if(!types[type]||!validDate(start)||!validDate(end)||end<start||end>plus(start,92)){alert('시작일과 종료일을 확인해주세요. 최대 93일 범위입니다.');return;}
    if(start<shift(active,-1)+'-01'||start>=shift(active,2)+'-01'){alert('선택한 월 전후 한 달 범위의 일정을 입력해주세요.');return;}
    const row={id:id||('event_'+Date.now()+'_'+Math.random().toString(36).slice(2,8)),type,title:custom||types[type].name,start,end,weekdays:type==='special'&&get('ms-event-weekdays').checked};
    if(await commit(n=>{n.events=[...n.events.filter(x=>x.id!==row.id),row];}))close();
  }
  async function deleteEvent(id){if(confirm('이 일정을 삭제할까요?')&&await commit(n=>{n.events=n.events.filter(x=>x.id!==id);}))close();}
  function edit(el){const {date,kind,id}=el.dataset;if(kind==='lesson')lesson(id,date);else if(kind==='event')event(date,id);else if(kind==='exam')openExamDialog(date,id);}
  function readyToShare(){
    const st=current();if(!director()||!st||st.busy||st.status!=='ready')return false;
    if(!loadedViewData.has('schoolExams')){alert('학교 시험 일정을 불러온 뒤 다시 시도해주세요.');return false;}
    const missing=Object.values(st.data.lessons).some(a=>a.length!==8);
    const conflict=Object.values(st.data.lessons).flat().some(d=>st.data.events.some(e=>e.type==='holiday'&&within(d,e.start,e.end)));
    return !(missing||conflict)||confirm('8회차 미확정 또는 휴무와 겹친 수업이 있습니다. 그래도 공유용 일정을 만들까요?');
  }
  async function copy(){if(!readyToShare())return;const value=shareText(active,current().data,getExams());try{await navigator.clipboard.writeText(value);alert('안내문을 복사했어요.');}catch(e){modal('안내문 복사','<textarea readonly style="width:100%;height:220px" onclick="this.select()">'+esc(value)+'</textarea>');}}
  function wrapped(ctx,t,max){let lines=[],line='';for(const ch of String(t)){if(line&&ctx.measureText(line+ch).width>max){lines.push(line);line=ch;}else line+=ch;}if(line)lines.push(line);return lines;}
  function traceMakeupStar(ctx,left,top,w,h){
    const X=n=>left+w*n/150,Y=n=>top+h*n/125;
    ctx.beginPath();
    for(const [op,...v] of makeupStarCommands){
      if(op==='M')ctx.moveTo(X(v[0]),Y(v[1]));
      else if(op==='C')ctx.bezierCurveTo(X(v[0]),Y(v[1]),X(v[2]),Y(v[3]),X(v[4]),Y(v[5]));
      else ctx.closePath();
    }
  }
  function drawMakeupSticker(ctx,x,y,cw,entry){
    const w=Math.min(cw-12,156),h=100,left=x+(cw-w)/2;
    ctx.save();
    traceMakeupStar(ctx,left,y+3,w,h);ctx.fillStyle=makeupStarStyle.shadow;ctx.globalAlpha=.18;ctx.fill();
    ctx.globalAlpha=1;traceMakeupStar(ctx,left,y,w,h);ctx.fillStyle=makeupStarStyle.fill;ctx.fill();ctx.strokeStyle=makeupStarStyle.border;ctx.lineWidth=2.6;ctx.lineJoin='round';ctx.stroke();
    ctx.fillStyle=makeupStarStyle.ink;ctx.font='bold 21px sans-serif';ctx.textAlign='center';
    ctx.fillText('보강',x+cw/2,y+48);ctx.fillText('진행합니다',x+cw/2,y+69);
    ctx.font='bold 19px sans-serif';entry.lines.forEach((line,j)=>ctx.fillText(line,x+cw/2,y+100+23+j*29,cw-12));
    ctx.restore();return 104+entry.lines.length*29+5;
  }
  function image(){
    if(!readyToShare())return;
    const ym=active,data=current().data,exams=getExams(),days=calendarDays(ym,data), width=1400,pad=35,cw=(width-pad*2)/7,can=document.createElement('canvas');can.width=width;
    let ctx=can.getContext('2d');ctx.font='23px sans-serif';
    const outlines=specialOutlines(data,days);
    const entries=days.map(d=>[...outlines.get(d).filter(s=>s.first).map(s=>({...s,color:s.labelColor,type:'special'})),...itemsForDay(data,d,exams,true).filter(i=>i.type!=='special')].map(i=>{ctx.font=i.type==='special'||i.type==='friday'?'bold 23px sans-serif':'23px sans-serif';return {...i,lines:wrapped(ctx,i.type==='friday'?makeupDetail(i.label):calendarItemLabel(i),cw-26)};}));
    const heights=[];for(let i=0;i<days.length;i+=7)heights.push(Math.max(150,...entries.slice(i,i+7).map((l,j)=>48+l.reduce((n,e)=>n+e.lines.length*29+10+(e.type==='friday'?104:0),0)+(isPaymentDate(data,days[i+j])?34:0))));
    can.height=174+heights.reduce((a,b)=>a+b,0)+75;ctx=can.getContext('2d');ctx.fillStyle='#f9f6ed';ctx.fillRect(0,0,can.width,can.height);
    ctx.fillStyle='#214934';ctx.font='bold 38px sans-serif';ctx.fillText(ym.replace('-','년 ')+'월 M&m 수업일정',pad,60);
    ctx.font='22px sans-serif';ctx.fillStyle='#776a49';ctx.fillText('성적을 넘어 성장하다  |  8회차 수강료 납부일',pad,99);
    ctx.font='bold 23px sans-serif';['일','월','화','수','목','금','토'].forEach((v,i)=>{ctx.fillStyle=i===0||i===6?'#a43c3c':'#345842';ctx.fillText(v,pad+i*cw+cw/2-12,150);});
    let y=170;
    for(let week=0;week<heights.length;week++){const h=heights[week];
      for(let col=0;col<7;col++){let idx=week*7+col,d=days[idx];if(!d)continue;let x=pad+col*cw;ctx.fillStyle=d.slice(0,7)===ym?'#fff':'#eeece6';ctx.fillRect(x,y,cw-3,h-3);ctx.fillStyle=publicHolidayName(d)?'#b4232e':(col===0||col===6?'#a43c3c':'#365542');ctx.font='bold 25px sans-serif';
        const dateLabel=(d.slice(0,7)!==ym?Number(d.slice(5,7))+'/':'')+Number(d.slice(8));ctx.fillText(dateLabel,x+10,y+32);
        if(publicHolidayName(d)){const offset=ctx.measureText(dateLabel).width+9;ctx.font='bold 18px sans-serif';ctx.fillText(displayHolidayName(d),x+10+offset,y+32,cw-20-offset);}
        let py=y+43;for(const e of entries[idx]){if(e.type==='friday'){py+=drawMakeupSticker(ctx,x,py,cw,e);continue;}const ht=e.lines.length*29+5;if(e.type!=='special'){ctx.fillStyle=e.bg;ctx.fillRect(x+5,py,cw-13,ht);ctx.fillStyle=e.color;ctx.fillRect(x+5,py,4,ht);}ctx.fillStyle=e.color;ctx.font=e.type==='special'||e.type==='friday'?'bold 23px sans-serif':'23px sans-serif';e.lines.forEach((s,j)=>ctx.fillText(s,x+13,py+24+j*29));py+=ht+5;}
        if(isPaymentDate(data,d)){ctx.fillStyle='#b4232e';ctx.font='bold 23px sans-serif';ctx.textAlign='center';ctx.fillText('수강료 납부일',x+cw/2,y+h-13);ctx.textAlign='start';}
      }y+=h;
    }
    // Use the same exposed edges for the exported image. Draw after the cells so
    // adjacent fills never cover a range edge. Each edge meets its neighbor.
    let edgeY=170;
    ctx.lineWidth=4;ctx.lineCap='square';
    for(let week=0;week<heights.length;week++){
      const h=heights[week];
      for(let col=0;col<7;col++){
        const date=days[week*7+col];if(!date)continue;
        const x=pad+col*cw-1.5,top=edgeY-1.5,right=x+cw,bottom=top+h;
        for(const s of outlines.get(date)){
          ctx.strokeStyle=s.color;ctx.beginPath();
          if(s.edges.top){ctx.moveTo(x,top);ctx.lineTo(right,top);}
          if(s.edges.right){ctx.moveTo(right,top);ctx.lineTo(right,bottom);}
          if(s.edges.bottom){ctx.moveTo(right,bottom);ctx.lineTo(x,bottom);}
          if(s.edges.left){ctx.moveTo(x,bottom);ctx.lineTo(x,top);}
          ctx.stroke();
        }
      }edgeY+=h;
    }
    ctx.fillStyle='#365542';ctx.font='22px sans-serif';ctx.fillText('월수반 · 화목반 / 특별 보강 / 학원 휴무 / 특강 / 학교 시험 / 공휴일',pad,y+40);
    can.toBlob(blob=>{if(!blob){alert('이미지를 만들지 못했어요.');return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Mnm_'+ym+'_수업일정.png';document.body.appendChild(a);a.click();a.remove();modal('공유용 캘린더 이미지','<img alt="수업일정 이미지" style="width:100%;height:auto" src="'+url+'"><p class="muted">다운로드가 시작됩니다. 태블릿에서는 이미지를 길게 눌러 저장할 수도 있습니다.</p><a class="btn gold" href="'+url+'" download="Mnm_'+ym+'_수업일정.png">이미지 다시 저장</a>');setTimeout(()=>URL.revokeObjectURL(url),300000);},'image/png');
  }
  root.MonthlySchedule={render:renderPage,setMonth,shift,move:n=>setMonth(shift(active,n)),reload:()=>{load(active,true);render();},gen,day,edit,lesson,saveLesson,deleteLesson,event,saveEvent,deleteEvent,eventType:()=>{document.getElementById('ms-weekdays').style.display=document.getElementById('ms-type').value==='special'?'block':'none';},copy,image,close,reset:()=>{states.clear();close();active='';}};
})(typeof window==='undefined'?globalThis:window);



