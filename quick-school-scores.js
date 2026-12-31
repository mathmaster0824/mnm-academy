/* 학교·학년별 기말/중간 점수 바로 입력. 날짜를 모르면 생성하지 않는다. */
(function(root){
'use strict';
const kinds=['중간고사','기말고사'];
function periodOf(e,date){
  const name=String(e.examName||e.name||'').replace(/\s+/g,'');
  let year=Number(e.academicYear)||Number(name.match(/(20\d{2})학년도?/)?.[1])||0;
  if(!year&&/^\d{4}-\d{2}-\d{2}$/.test(date||''))year=Number(date.slice(0,4))-(Number(date.slice(5,7))<=2?1:0);
  const month=Number(String(date||'').slice(5,7));
  const term=Number(e.term)||Number(name.match(/([12])학기/)?.[1])||(month>=1&&month<=12?(month>=3&&month<=7?1:2):0);
  const kind=kinds.includes(e.examType)?e.examType:kinds.find(k=>name.includes(k))||(name.includes('기말')?'기말고사':name.includes('중간')?'중간고사':'');
  return {year,term,kind};
}
function matches(e,p,date){const a=periodOf(e,date);return a.year===p.year&&a.term===p.term&&a.kind===p.kind;}
function title(p){return p.year+'학년도 '+p.term+'학기 '+p.kind;}
function docId(school,grade,p){return 'period_'+p.year+'_'+p.term+'_'+(p.kind==='기말고사'?'final':'mid')+'_'+grade+'_'+encodeURIComponent(school);}
if(typeof module!=='undefined'&&module.exports){module.exports={periodOf,matches,title,docId};return;}
const esc=x=>escapeHtml(x);
let filter=null, drafts=new Map(), choices=new Map(), pending=false;
function initial(){const now=todayISO(),m=Number(now.slice(5,7));return{year:Number(now.slice(0,4))-(m<=2?1:0),term:m>=3&&m<=7?1:2,kind:(m===4||m===5||m===9||m===10)?'중간고사':'기말고사'};}
const state=()=>filter||(filter=initial());
function key(p){return p.year+'_'+p.term+'_'+p.kind;}
function groupKey(school,grade){return JSON.stringify([school,grade]);}
function examsFor(exams,school,grade,p){return exams.filter(e=>e.school===school&&Number(e.grade)===grade&&matches(e,p,normalizeSchoolExamDate(e)));}
function draftKey(p,id){return key(p)+'_'+id;}
function groups(){
  const m=new Map();for(const s of db.students||[]){if(s.status==='withdrawn'||!s.school||!/^([중고])/.test(s.grade||''))continue;const grade=extractGradeNumber(s.grade);if(!grade)continue;const k=groupKey(s.school,grade);if(!m.has(k))m.set(k,{school:s.school,grade,students:[]});m.get(k).students.push(s);}
  return [...m.values()].sort((a,b)=>a.school.localeCompare(b.school,'ko')||a.grade-b.grade);
}
function select(p,k,exams){const chosen=choices.get(key(p)+k);return exams.find(e=>e.id===chosen)||(exams.length===1?exams[0]:null);}
function panel(){
  const p=state(),ready=loadedViewData.has('schoolExams')&&loadedViewData.has('schoolScores');
  const gs=groups(),missing=(db.students||[]).filter(s=>s.status!=='withdrawn'&&/^[중고]/.test(s.grade||'')&&!s.school).length;
  return '<div class="card"><div class="row between" style="flex-wrap:wrap;gap:8px"><h3 style="margin:0">성적 바로 입력</h3><button onclick="QuickSchoolScores.save()" class="btn gold" '+(!ready||pending?'disabled':'')+'>입력한 점수 저장</button></div><div class="row" style="flex-wrap:wrap;gap:8px;margin:10px 0"><label>학년도 <input type="number" min="2000" max="2100" value="'+p.year+'" onchange="QuickSchoolScores.change(\'year\',this.value)" style="width:90px"></label><select onchange="QuickSchoolScores.change(\'term\',this.value)"><option value="1" '+(p.term===1?'selected':'')+'>1학기</option><option value="2" '+(p.term===2?'selected':'')+'>2학기</option></select><select onchange="QuickSchoolScores.change(\'kind\',this.value)">'+kinds.map(k=>'<option '+(p.kind===k?'selected':'')+'>'+k+'</option>').join('')+'</select></div><p class="muted" style="font-size:11px">기존 시험 일정이 있으면 연결하고, 없으면 날짜 없이 성적을 저장합니다. 빈칸은 변경하지 않습니다.</p>'+(missing?'<p style="color:#a8712d;font-size:12px">학교 미입력 학생 '+missing+'명은 아래 학생 학교 입력에서 등록해주세요.</p>':'')+(!ready?'<p>기존 성적을 불러오는 중…</p>':gs.map(g=>{
    const k=groupKey(g.school,g.grade),ex=examsFor(db.schoolExams||[],g.school,g.grade,p),selected=select(p,k,ex);
    return '<div style="border-top:1px solid var(--line);padding:10px 0"><div class="row between" style="flex-wrap:wrap;gap:6px"><b>'+esc(g.school)+' '+g.grade+'학년</b><span class="muted" style="font-size:11px">'+(selected?(normalizeSchoolExamDate(selected)?'기존 시험 연결 · '+fmtDate(normalizeSchoolExamDate(selected)):'기존 성적 기록 연결'):ex.length?'시험 선택 필요':'첫 점수 저장 시 시험 기록 생성')+'</span></div>'+(ex.length>1?'<select style="margin:6px 0" data-group="'+esc(k)+'" onchange="QuickSchoolScores.choose(this.dataset.group,this.value)"><option value="">연결할 시험 선택</option>'+ex.map(e=>'<option value="'+esc(e.id)+'" '+(selected?.id===e.id?'selected':'')+'>'+esc(e.examName)+' · '+(normalizeSchoolExamDate(e)||'날짜 미입력')+'</option>').join('')+'</select>':'')+'<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">'+sortedStudents(g.students).map(s=>{const dk=draftKey(p,s.id);const saved=selected?db.schoolScores[selected.id+'_'+s.id]?.score??'':'';const v=drafts.has(dk)?drafts.get(dk):saved;return '<label style="display:flex;align-items:center;gap:6px;background:#f8f6ef;padding:5px 8px;border-radius:7px">'+esc(s.name)+' <input type="number" min="0" max="100" step="0.1" style="width:67px" value="'+esc(v)+'" aria-label="'+esc(s.name)+' 점수" data-student="'+esc(s.id)+'" oninput="QuickSchoolScores.draft(this.dataset.student,this.value)" '+(pending?'disabled':'')+'></label>';}).join('')+'</div></div>';
  }).join(''))+'</div>';
}
function change(field,value){const p=state();if(pending)return;if(field==='year'){const n=Number(value);if(!Number.isInteger(n)||n<2000||n>2100){alert('학년도를 확인해주세요.');render();return;}p.year=n;}else if(field==='term')p.term=Number(value);else if(kinds.includes(value))p.kind=value;render();}
async function save(){
  if(session?.mode!=='director'||currentView!=='schoolExams'||pending||!loadedViewData.has('schoolExams')||!loadedViewData.has('schoolScores'))return;
  const p={...state()}, work=[];
  for(const g of groups()){const rows=g.students.filter(s=>drafts.has(draftKey(p,s.id))&&drafts.get(draftKey(p,s.id))!=='').map(s=>({s,score:Number(drafts.get(draftKey(p,s.id)))}));if(!rows.length)continue;
    if(rows.some(r=>!Number.isFinite(r.score)||r.score<0||r.score>100)){alert('점수는 0~100점 사이로 입력해주세요.');return;}work.push({...g,rows});}
  if(!work.length){alert('새로 입력한 점수가 없어요.');return;}
  pending=true;render();let written=0;
  try{
    const snap=await fsdb.collection('schoolExams').get({source:'server'}), server=snap.docs.map(d=>({id:d.id,...d.data()}));
    const plans=work.map(g=>{const es=examsFor(server,g.school,g.grade,p),ex=select(p,groupKey(g.school,g.grade),es);if(es.length&&!ex)throw Error(g.school+' '+g.grade+'학년의 연결할 시험을 먼저 선택해주세요.');return {...g,ex};});
    for(const g of plans){
      const id=g.ex?.id||docId(g.school,g.grade,p),ref=fsdb.collection('schoolExams').doc(id);
      await fsdb.runTransaction(async tx=>{
        const old=await tx.get(ref);
        if(old.exists){const e=old.data();if(e.school!==g.school||Number(e.grade)!==g.grade||!matches(e,p,normalizeSchoolExamDate(e)))throw Error('시험 정보가 변경됐어요. 다시 확인해주세요.');}
        else if(g.ex)throw Error('기존 시험이 삭제됐어요. 다시 확인해주세요.');
        else tx.set(ref,{school:g.school,grade:g.grade,examName:title(p),academicYear:p.year,term:p.term,examType:p.kind,range:'',date:''});
        for(const r of g.rows){tx.set(fsdb.collection('schoolScores').doc(id+'_'+r.s.id),{examId:id,studentId:r.s.id,score:r.score},{merge:true});}
      });
      for(const r of g.rows){drafts.delete(draftKey(p,r.s.id));db.schoolScores[id+'_'+r.s.id]={examId:id,studentId:r.s.id,score:r.score};written++;}
      if(!db.schoolExams.some(e=>e.id===id))db.schoolExams.push({id,school:g.school,grade:g.grade,examName:title(p),academicYear:p.year,term:p.term,examType:p.kind,date:''});
    }
    alert(written+'명 성적을 저장했어요.');
  }catch(e){console.error('[성적 바로 입력]',e);alert((written?written+'명 저장 완료. ':'')+'나머지 성적을 저장하지 못했어요. '+(e.message||'연결을 확인해주세요.'));}
  finally{pending=false;if(session?.mode==='director'&&currentView==='schoolExams')render();}
}
root.QuickSchoolScores={panel,save,change,periodOf,matches,title,choose:(g,id)=>{choices.set(key(state())+g,id);render();},draft:(id,v)=>drafts.set(draftKey(state(),id),v),reset:()=>{filter=null;drafts.clear();choices.clear();pending=false;}};
})(typeof window==='undefined'?globalThis:window);
