
(function(){
const palette={'빨강':'#E65B59','주황':'#F29B48','노랑':'#B58A16','초록':'#65AE70','파랑':'#5796D5','남색':'#465A9E','보라':'#A477C5'};
const colors={'초':{'개념책':'남색','유형책':'파랑','연산책':'보라','쎈':'초록','최상위':'노랑','에이급':'빨강'},'중':{'개념책':'남색','익힘책':'파랑','연산책':'보라','최상위라이트':'초록','일품':'노랑','고쟁이':'빨강'},'고':{'CODI':'보라','라쎈':'남색','마플시너지':'초록','고쟁이':'주황','올림포스(고난도)':'빨강'}};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=x=>String(x||'').replace(/^복습책(?=\s|$)/,'유형책').replace(/^올림포스고난도$/,'올림포스(고난도)');
const state={course:'',book:'',student:'',draft:null,selected:new Set(),busy:false};
const approvedAreaCache=new Map(), areaLoads=new Map();
const data=()=>db.settings?.bookTrackerV1||{templates:{},cards:{}};
const key=(c,b)=>encodeURIComponent(c)+'|'+encodeURIComponent(norm(b));
const opt=(v,n,s)=>'<option value="'+esc(v)+'" '+(v===s?'selected':'')+'>'+esc(n)+'</option>';
const btn=(label,action)=>'<button class="btn sm outline" onclick="'+esc(action)+'">'+esc(label)+'</button>';
function safeCatalog(c){try{return courseBookCatalog(c)||[];}catch(e){console.warn('tracker catalog',e);return [];}}
function books(c){const lv=courseGradeLevel(c);const registered=Object.values(data().cards||{}).filter(card=>card.textbookId&&card.course===c).map(card=>card.book);return [...new Set([...Object.values(BOOK_PRESETS[lv]||{}).flat(2),...safeCatalog(c),...registered].map(norm))];}
const curriculum2022={"초3-1":"덧셈과 뺄셈:세 자리 수 덧셈,받아올림,세 자리 수 뺄셈,받아내림,어림과 검산,활용|평면도형:선분과 직선과 반직선,각,직각,직각삼각형,직사각형,정사각형|나눗셈:똑같이 나누기,묶어 나누기,곱셈과 나눗셈 관계,나눗셈 계산,활용|곱셈:두 자리 수와 한 자리 수,올림 없는 곱셈,올림 있는 곱셈,활용|길이와 시간:mm와 cm,km와 m,길이 계산,초와 분,시간 덧셈,시간 뺄셈|분수와 소수:등분할,분수의 뜻,단위분수,분모가 같은 분수 비교,단위분수 비교,소수의 뜻,소수의 크기 비교","초3-2":"곱셈:세 자리 수와 한 자리 수,몇십과 몇십의 곱셈,두 자리 수와 두 자리 수,곱셈 어림,활용|나눗셈:두 자리 수와 한 자리 수,세 자리 수와 한 자리 수,나머지,검산,활용|원:원의 중심,반지름,지름,원의 성질,컴퍼스 사용|분수:분수로 나타내기,진분수,가분수,대분수,분수의 변환,크기 비교|들이와 무게:L와 mL,kg와 g,들이 계산,무게 계산,어림과 측정|그림그래프:자료 수집,자료 정리,그림그래프 읽기,그림그래프 그리기,자료 해석","초4-1":"큰 수:만,억과 조,수의 크기,뛰어 세기|각도:각도 재기,각도 어림,삼각형 각의 합,사각형 각의 합|곱셈과 나눗셈:세 자리 곱셈,두 자리 나눗셈,몫과 나머지,활용|평면도형의 이동:밀기,뒤집기,돌리기,점의 이동,규칙|막대그래프:읽기,그리기,해석|규칙 찾기:수 배열,도형 배열,계산식 규칙,등호와 동치 관계","초4-2":"분수의 덧셈과 뺄셈:동분모 덧셈,동분모 뺄셈,대분수 계산,활용|삼각형:이등변삼각형,정삼각형,예각삼각형,둔각삼각형|소수의 덧셈과 뺄셈:소수 자릿값,크기 비교,덧셈,뺄셈|사각형:수직과 평행,사다리꼴,평행사변형,마름모,직사각형과 정사각형|꺾은선그래프:읽기,그리기,해석|다각형:다각형,정다각형,대각선,도형 구성","초5-1":"자연수의 혼합 계산:덧셈과 뺄셈,곱셈과 나눗셈,괄호,혼합 계산|약수와 배수:약수,배수,공약수,최대공약수,공배수,최소공배수|규칙과 대응:대응 관계,식으로 표현|약분과 통분:분수의 성질,약분,통분,크기 비교|분수의 덧셈과 뺄셈:이분모 덧셈,이분모 뺄셈,대분수 계산,활용|다각형의 둘레와 넓이:둘레,넓이 단위,직사각형,평행사변형,삼각형,마름모,사다리꼴","초5-2":"수의 범위와 어림하기:이상과 이하,초과와 미만,올림,버림,반올림|분수의 곱셈:분수와 자연수,분수끼리 곱셈,대분수 곱셈,활용|합동과 대칭:합동,대응점과 대응변,선대칭,점대칭|소수의 곱셈:소수와 자연수,소수끼리 곱셈,곱의 크기,활용|직육면체:구성 요소,겨냥도,전개도|평균과 가능성:평균,평균 활용,가능성 비교,가능성 예상","초6-1":"분수의 나눗셈:자연수의 나눗셈,분수와 자연수,대분수 나눗셈,활용|각기둥과 각뿔:각기둥,각뿔,구성 요소,전개도|소수의 나눗셈:소수와 자연수,몫의 소수점,활용|비와 비율:비,비율,백분율,활용|여러 가지 그래프:띠그래프,원그래프,자료 해석|직육면체의 부피와 겉넓이:부피 단위,부피,겉넓이,활용","초6-2":"분수의 나눗셈:분수끼리 나눗셈,대분수 나눗셈,혼합 계산,활용|소수의 나눗셈:소수끼리 나눗셈,몫의 어림,나머지,활용|공간과 입체:쌓기나무,위 앞 옆,입체 추론|비례식과 비례배분:비의 성질,비례식,비례배분,활용|원의 넓이:원주율,원주,원의 넓이,활용|원기둥 원뿔 구:구성 요소,원기둥 전개도,입체 비교","중1-1":"소인수분해:소수와 합성수,거듭제곱,소인수분해,약수,최대공약수,최소공배수|정수와 유리수:정수와 유리수,수직선,절댓값,대소 비교,덧셈,뺄셈,곱셈,나눗셈,혼합 계산|문자와 식:문자 사용,식의 값,일차식,동류항,식의 계산,방정식과 항등식,등식의 성질,일차방정식,활용|좌표평면과 그래프:순서쌍,좌표평면,그래프 해석,정비례,반비례","중1-2":"기본도형:점 선 면,각,위치 관계,평행선의 성질,작도,삼각형 합동|평면도형:다각형,내각과 외각,부채꼴,호의 길이,넓이|입체도형:다면체,회전체,겉넓이,부피|자료와 가능성:평균,중앙값,최빈값,대푯값 선택,줄기와 잎 그림,도수분포표,히스토그램,도수분포다각형,상대도수,자료 해석,통계적 탐구","중2-1":"유리수와 순환소수:유한소수,순환소수,분수로 표현|식의 계산:지수법칙,단항식 계산,다항식 계산|일차부등식:부등식 성질,일차부등식 풀이,활용|연립일차방정식:미지수 두 개,대입법,가감법,해의 개수,활용|일차함수:함수,그래프,기울기,절편,식 구하기,그래프 관계,연립방정식과 그래프","중2-2":"삼각형의 성질:이등변삼각형,직각삼각형 합동,외심,내심|사각형의 성질:평행사변형,직사각형,마름모,정사각형,사다리꼴|도형의 닮음:닮음비,삼각형 닮음 조건,평행선과 선분비,중점 연결,무게중심,넓이비와 부피비|피타고라스 정리:정리,역,평면 활용,입체 활용|확률:경우의 수,합과 곱,확률,확률의 계산","중3-1":"실수와 그 계산:제곱근의 뜻,근호,제곱근 성질,대소 비교,무리수,실수,근호 곱셈,근호 나눗셈,분모 유리화,근호 덧셈과 뺄셈,혼합 계산|다항식의 곱셈과 인수분해:다항식 곱셈,곱셈 공식,공식 활용,공식 변형,공통인수,완전제곱식,제곱의 차,이차식 인수분해,복잡한 인수분해|이차방정식:뜻과 해,인수분해 풀이,중근,제곱근 풀이,완전제곱식,근의 공식,복잡한 방정식,활용|이차함수:뜻,기본 그래프,평행이동,표준형,일반형,계수 부호,식 구하기,그래프 활용","중3-2":"삼각비:삼각비의 뜻,특수각,삼각비 값,길이 구하기,넓이 활용|원의 성질:현,접선,원주각,원주각의 성질,원에 내접하는 사각형,접선과 현|통계:편차,분산,표준편차,사분위수,상자그림,공학 도구로 상자그림,분포 비교,산점도,상관관계","공통수학1":"다항식:다항식 연산,곱셈공식,공식 변형,다항식 나눗셈,항등식,미정계수법,나머지정리,인수정리,조립제법,인수분해|방정식과 부등식:복소수,복소수 연산,이차방정식,판별식,근과 계수,이차함수 그래프,직선과 포물선,최대 최소,삼차방정식,사차방정식,연립이차방정식,연립일차부등식,절댓값 부등식,이차부등식,연립이차부등식|경우의 수:합의 법칙,곱의 법칙,순열,조건부 순열,조합,조건부 조합|행렬:행렬의 뜻,같은 행렬,덧셈과 뺄셈,실수배,곱셈,곱셈 성질","공통수학2":"도형의 방정식:두 점 사이 거리,내분점,직선의 방정식,평행과 수직,점과 직선 거리,원의 방정식,원과 직선,평행이동,대칭이동|집합과 명제:집합 표현,포함 관계,집합 연산,원소 개수,명제,조건,역과 대우,필요충분조건,증명,절대부등식|함수와 그래프:함수,합성함수,역함수,유리함수,무리함수","대수":"지수와 로그:거듭제곱근,지수 확장,지수법칙,로그 정의,로그 성질,상용로그,지수함수,로그함수,그래프,방정식,부등식|삼각함수:일반각,호도법,삼각함수 정의,그래프,삼각함수 성질,사인법칙,코사인법칙,삼각형 넓이|수열:등차수열,등차수열 합,등비수열,등비수열 합,시그마,여러 수열의 합,귀납적 정의,수학적 귀납법","미적분1":"함수의 극한과 연속:극한의 뜻,극한 계산,좌극한과 우극한,연속,연속함수 성질|미분:미분계수,도함수,다항함수 미분,접선,평균값 정리,증가와 감소,극대 극소,그래프,최대 최소,방정식과 부등식,속도와 가속도|적분:부정적분,정적분,정적분 성질,넓이,속도와 거리","확률과통계":"경우의 수:원순열,중복순열,같은 것이 있는 순열,중복조합,이항정리|확률:확률의 뜻,확률의 성질,덧셈정리,조건부확률,독립과 종속,곱셈정리,독립시행|통계:확률변수,이산확률분포,기댓값과 분산,이항분포,정규분포,표준정규분포,모집단과 표본,표본평균,모평균 추정"};
function curriculumRows(c){const n=String(courseById(c)?.name||'').replace(/\s/g,'');const normalized=n.replace(/Ⅰ/g,'1').replace(/Ⅱ/g,'2').replace(/공수/g,'공통수학').replace(/확통/g,'확률과통계');let k=Object.keys(curriculum2022).find(k=>normalized.includes(k));if(!k){const m=n.match(/([초중])(?:등\]?)?([345612])(?:학년)?[-–]([12])/);if(m)k=m[1]+m[2]+'-'+m[3];}if(!k||typeof curriculum2022[k]!=='string')return null;return curriculum2022[k].split('|').flatMap(g=>{const [unit,types]=g.split(':');return (types||'').split(',').filter(Boolean).map(name=>({unit,name,label:name,range:''}));});}
function seed(c,b){const course=courseById(c),lv=courseGradeLevel(c),base=b.replace(/ 2회독$/,'');let rows=curriculumRows(c)||(course?.steps||[]).map(x=>{let p=String(x?.name||'').split('>');return {unit:p[0].trim(),name:p.slice(1).join('>').trim()||p[0].trim(),label:p[p.length-1].trim(),range:''}});rows=rows.filter(r=>r.unit&&r.name);return {course:c,book:b,color:colors[lv]?.[base]||'남색',size:'auto',condition:'',rows,verified:false};}
function currentAreas(tracker){return approvedAreaCache.get(tracker.approvedAreaVersion);}
function areaVersionRef(version){return fsdb.collection('meta').doc('bookmark_'+version);}
async function loadAreaVersion(version,tx){
  if(!version||approvedAreaCache.has(version))return approvedAreaCache.get(version);
  if(!/^areas_[a-f0-9]{64}$/.test(version))throw new Error('검수 기준 버전을 찾지 못했습니다.');
  const ref=areaVersionRef(version), snapshot=tx?await tx.get(ref):await ref.get();
  if(!snapshot.exists)throw new Error('저장된 학습 영역의 승인 버전을 찾지 못했습니다.');
  const source=snapshot.data();
  approvedAreaCache.set(version,source);
  return source;
}
function approvedTemplate(tracker,c,b,book){
  const course = courseById(c);
  const named = bookTrackerAreas.courseKey(course?.name);
  const metadata = bookTrackerAreas.courseKey('',book?.grade,book?.semester);
  if(named&&metadata&&named!==metadata)return null;
  const courseKey = named||metadata;
  const snapshot = currentAreas(tracker);
  const rows = bookTrackerAreas.rowsFor(snapshot,courseKey);
  if(!rows.length)return null;
  const source = snapshot.courses.find(item=>item.id===courseKey);
  const base = seed(c,norm(b)), saved=tracker.templates?.[key(c,b)];
  const level=courseKey.startsWith('bm-e')?'초':courseKey.startsWith('bm-m')?'중':'고';
  const preset=colors[level]?.[norm(book?.series||b).replace(/ 2회독$/,'')];
  return {...base,book:b,courseName:course?.name||source.name,color:saved?.color||preset||base.color,
    size:saved?.size||base.size,condition:saved?.condition||base.condition,verified:true,rows,
    source:'승인된 학년·학기 소분',bookmarkCourseId:source.id,bookmarkRevision:snapshot.seedRevision,
    bookmarkVersionId:tracker.approvedAreaVersion};
}
function storeTemplateSnapshot(template){
  if(!template.bookmarkVersionId)return template;
  const {rows,...reference}=template;
  return reference;
}
async function getCardRows(record){
  if(Array.isArray(record.rows))return record;
  const rows=bookTrackerAreas.rowsFor(await loadAreaVersion(record.bookmarkVersionId),record.bookmarkCourseId);
  if(!rows.length)throw new Error('저장된 학습 영역의 승인 버전을 찾지 못했습니다.');
  return {...record,rows};
}
function effectiveTemplate(c,b){
  const tracker=data();
  return tracker.templates?.[key(c,b)]||approvedTemplate(tracker,c,b)||seed(c,norm(b));
}
function automaticTemplate(tracker,track){
  const shared=approvedTemplate(tracker,track.courseId,track.book);
  if(shared||tracker.approvedAreaVersion)return shared;
  const saved=tracker.templates?.[key(track.courseId,track.book)];
  return saved?.verified&&saved.rows?.length?{...saved,book:track.book}:null;
}
function load(){state.draft=JSON.parse(JSON.stringify(effectiveTemplate(state.course,state.book)));}
function saveField(field,value){state.draft[field]=value;if(!['verified','color','size'].includes(field)){state.draft.verified=false;const e=document.getElementById('btVerified');if(e)e.checked=false;}}
async function commitTracker(update){
  if(session?.mode!=='director')throw new Error('원장 전용 기능입니다.');
  const ref=fsdb.collection('meta').doc('settings');
  return fsdb.runTransaction(async tx=>{
    const snap=await tx.get(ref), previous=snap.data()?.bookTrackerV1||{};
    const {changes,result}=await update(previous,tx);
    if(changes){
      const bookTrackerV1={...previous,...changes};
      if(snap.exists)tx.update(ref,{bookTrackerV1});else tx.set(ref,{bookTrackerV1});
    }
    return result;
  });
}
async function write(field,id,value){
  if(session?.mode!=='director'||state.busy)return false;
  state.busy=true;
  try{
    return await commitTracker(tracker=>{
      const next={...tracker[field]};
      if(value===null)delete next[id];else next[id]=value;
      return {changes:{[field]:next},result:true};
    });
  }catch(error){alert('저장 실패: '+error.message);return false;}
  finally{state.busy=false;}
}

function generateTrackCards(targets){
  return commitTracker(async (tracker,tx)=>{
    await loadAreaVersion(tracker.approvedAreaVersion,tx);
    const cards={...tracker.cards},pending=[];
    let created=0;
    for(const {student,track} of targets){
      if(!track.id||track.done)continue;
      const id='track_'+track.id;
      if(Object.hasOwn(cards,id))continue;
      const template=automaticTemplate(tracker,track);
      if(!template){pending.push(track);continue;}
      cards[id]={...storeTemplateSnapshot(template),courseName:courseById(track.courseId)?.name||template.courseName||'',
        student:student.name,studentId:student.id,createdAt:new Date().toISOString()};
      created++;
    }
    return {changes:created?{cards}:null,result:{created,pending}};
  });
}
function currentTrackTargets(){
  return Object.entries(db.practiceProgress||{}).flatMap(([id,record])=>{
    const student=studentById(id);
    return student?(record?.tracks||[]).filter(track=>track.id&&!track.done).map(track=>({student,track})):[];
  });
}
function preparedExistingTargets(){
  const tracker=data();
  return currentTrackTargets().filter(({track})=>!tracker.cards?.['track_'+track.id]&&automaticTemplate(tracker,track));
}
async function openPrint(records){
  if(!records.length)return alert('출력할 카드 또는 학습 영역을 선택하세요.');
  const popup=window.open('','_blank');
  if(!popup)return alert('팝업을 허용하세요.');
  popup.document.write('<!doctype html><html lang="ko"><meta charset="utf-8"><title>책갈피 인쇄 미리보기</title><body></body></html>');
  popup.document.close();
  try{
    const resolved=await Promise.all(records.map(getCardRows));
    await bookTrackerPrint.render(popup.document,resolved.map(record=>({...record,ink:palette[record.color],
      courseName:record.courseName||courseById(record.course)?.name||''})),{onPrint:()=>popup.print()});
  }catch(error){if(!popup.document.body.textContent)popup.document.body.textContent=error.message;}
}
const widths={S:67,M:90,L:137},cols={S:5,M:7,L:10};
function size(t){if(t.size!=='auto')return t.size;let groups=[];for(const r of t.rows){let g=groups[groups.length-1];if(!g||g.unit!==r.unit){g={unit:r.unit,n:0};groups.push(g);}g.n++;}return ['S','M','L'].find(z=>groups.reduce((sum,g)=>sum+Math.ceil(g.n/cols[z])*16+5,0)<=112)||'L';}
function card(t,student){let z=size(t),color=palette[t.color]||palette['남색'];let groups=[];for(const r of t.rows){let g=groups[groups.length-1];if(!g||g.unit!==r.unit){g={unit:r.unit,rows:[]};groups.push(g);}g.rows.push(r);}
return '<article class="btcard" style="width:'+widths[z]+'mm;color:'+color+'"><small>완북 트래커</small><h2>'+esc(t.book)+'</h2><b>'+esc(t.courseName||courseById(t.course)?.name||'')+'</b><p>이름: '+esc(student)+'</p><p>이 책을 통해 무엇을 배우고 싶나요?</p><div class="btline"></div><div class="btline"></div><p>어떤 마음가짐으로 공부할 건가요?</p><div class="btline"></div><div class="btline"></div><p>시작: ________ 목표: ________</p>'+(t.condition?'<p>'+esc(t.condition)+'</p>':'')+groups.map(g=>'<section><b>'+esc(g.unit)+'</b><div class="btgrid" style="grid-template-columns:repeat('+cols[z]+',10mm)">'+g.rows.map(r=>'<div><i></i><span>'+esc(r.label||r.name)+'</span></div>').join('')+'</div></section>').join('')+'<p>이 책을 통해 무엇을 배웠나요?</p><div class="btline"></div><div class="btline"></div><p>완북일: __________</p><p>스스로에게 주는 별점 ☆☆☆☆☆</p></article>';}
const css='.btcard{box-sizing:border-box;height:195mm;border:0.35mm solid currentColor;padding:3mm;background:white;font:9pt sans-serif;overflow:hidden;flex:none}.btcard h2{font-size:16pt;margin:1mm 0;line-height:1.1}.btcard p{margin:1.5mm 0;font-size:8pt}.btcard section{margin:1mm 0}.btcard section b{font-size:8pt}.btline{height:4mm;border-bottom:0.2mm solid currentColor}.btgrid{display:grid;gap:1mm;justify-content:start}.btgrid>div{text-align:center;min-width:0}.btgrid i{display:block;width:10mm;height:10mm;border:0.25mm solid currentColor;border-radius:50%;box-sizing:border-box}.btgrid span{display:block;font-size:6pt;line-height:1.1;overflow-wrap:anywhere}.btpage{display:flex;gap:4mm;width:297mm;height:210mm;box-sizing:border-box;padding:7.5mm 8.5mm;break-after:page;align-items:start}.btpage:last-child{break-after:auto}';
const BT=window.BT={
catalogBooks:books,
async importApprovedAreas(input){
  const file=input.files?.[0];
  input.value='';
  if(!file||session?.mode!=='director'||state.busy)return;
  state.busy=true;
  try{
    if(file.size>512*1024)throw new Error('승인 영역 JSON은 512KB까지 사용할 수 있습니다.');
    const approvedAreas=bookTrackerAreas.readApproved(JSON.parse(await file.text()));
    const count=approvedAreas.courses.reduce((sum,course)=>sum+bookTrackerAreas.rowsFor(approvedAreas,course.id).length,0);
    if(!confirm(approvedAreas.courses.length+'개 과정의 승인 영역 '+count+'개를 앞으로 생성할 책갈피에 적용할까요?'))return;
    const approvedAreaVersion='areas_'+await sha256BlobHex(new Blob([JSON.stringify(approvedAreas)]));
    const tracker=await commitTracker(async (previous,tx)=>{
      const ref=areaVersionRef(approvedAreaVersion), version=await tx.get(ref);
      if(!version.exists)tx.set(ref,approvedAreas);
      const changes={approvedAreaVersion};
      return {changes,result:{...previous,...changes}};
    });
    approvedAreaCache.set(approvedAreaVersion,approvedAreas);
    state.approvedNotice='승인 영역 '+count+'개를 공통 기준으로 저장했습니다.';
    if(state.course){
      state.draft=structuredClone(tracker.templates?.[key(state.course,state.book)]||
        approvedTemplate(tracker,state.course,state.book)||seed(state.course,state.book));
    }
  }catch(error){state.approvedNotice='불러오기 실패 · '+error.message;}
  finally{state.busy=false;render();}
},
async createTextbookBookmark(book){
  return commitTracker(async (tracker,tx)=>{
    const id='textbook_'+book.id, existing=tracker.cards?.[id];
    if(existing)return {result:'exists'};
    await loadAreaVersion(tracker.approvedAreaVersion,tx);
    const template=approvedTemplate(tracker,book.courseId||'',book.title,book);
    if(!template)return {result:'pending'};
    const record={...storeTemplateSnapshot(template),textbookId:book.id,student:'',createdAt:new Date().toISOString()};
    return {changes:{cards:{...tracker.cards,[id]:record}},result:'created'};
  });
},
async createSelected(form){
  const ids=new Set(new FormData(form).getAll('track'));
  if(!ids.size)return alert('책갈피를 만들 교재를 선택하세요.');
  try{
    const result=await generateTrackCards(currentTrackTargets().filter(({track})=>ids.has(track.id)));
    state.approvedNotice='선택한 교재의 책갈피 '+result.created+'개 생성';
  }catch(error){state.approvedNotice='책갈피 생성 실패 · '+error.message;}
  render();
},
preview(){
  const template=state.draft;
  return openPrint(template?.rows?.length?[{...template,student:studentById(state.student)?.name||''}]:[]);
},
printAdaptive(){
  const records=Object.entries(data().cards||{}).filter(([id])=>state.selected.has(id)).map(([,record])=>record);
  return openPrint(records);
},
async linkTextbookOutline(book,alias,revision){
  if(session?.mode!=='director'||!book.courseId||!books(book.courseId).includes(alias))throw new Error('이 교재의 과정과 배정 교재명을 확인해주세요.');
  const bookRef=fsdb.collection('textbooks').doc(book.id);
  const settingsRef=fsdb.collection('meta').doc('settings');
  const templateId=key(book.courseId,alias);
  await fsdb.runTransaction(async tx=>{
    const [currentBook,outline,settings]=await Promise.all([
      tx.get(bookRef),tx.get(bookRef.collection('catalog').doc('outline')),tx.get(settingsRef),
    ]);
    const saved=outline.data();
    if(currentBook.data()?.courseId!==book.courseId||!saved?.reviewed||saved.revision!==revision||!saved.rows?.length){
      throw new Error('현재 교재의 소분을 저장하고 검수 완료로 표시해주세요.');
    }
    const tracker=settings.data()?.bookTrackerV1||{};
    const existing=tracker.templates?.[templateId];
    if(existing&&existing.catalogTextbookId!==book.id)throw new Error('해당 배정 교재명에 이미 별도 책갈피 설정이 있습니다.');
    if(existing?.catalogRevision===revision)return;
    const template={...seed(book.courseId,alias),verified:true,source:'교재 서재 검수 소분',catalogTextbookId:book.id,catalogRevision:revision,
      rows:saved.rows.map(row=>({unit:row.unit,name:row.typeName||row.concept,label:row.typeName||row.concept,
        range:row.printedRange||(row.firstPage===row.lastPage?`PDF ${row.firstPage}쪽`:`PDF ${row.firstPage}–${row.lastPage}쪽`)}))};
    const bookTrackerV1={...tracker,templates:{...tracker.templates,[templateId]:template}};
    if(settings.exists)tx.update(settingsRef,{bookTrackerV1});else tx.set(settingsRef,{bookTrackerV1});
  });
},
choose(c,b){state.course=c;state.book=b||books(c)[0]||'';load();render();},
field:saveField,
row(i,f,v){state.draft.rows[i][f]=v;state.draft.verified=false;const e=document.getElementById('btVerified');if(e)e.checked=false;},
add(){state.draft.verified=false;state.draft.rows.push({unit:state.draft.rows.at(-1)?.unit||'',name:'',label:'',range:''});render();},
del(i){state.draft.verified=false;state.draft.rows.splice(i,1);render();},
move(i,d){let a=state.draft.rows;if(a[i+d]){state.draft.verified=false;[a[i],a[i+d]]=[a[i+d],a[i]];render();}},
merge(i){let a=state.draft.rows;if(i>0&&a[i].unit===a[i-1].unit){state.draft.verified=false;for(const f of ['name','label','range'])a[i-1][f]=[a[i-1][f],a[i][f]].filter(Boolean).join(' / ');a.splice(i,1);render();}},
async save(){let t=state.draft;if(!t.rows.length||t.rows.some(r=>!r.name.trim()||!r.unit.trim()))return alert('단원명과 유형명을 입력하세요.');const {catalogTextbookId,catalogRevision,...manual}=t;if(catalogTextbookId)manual.source='원장 교재 설정';if(await write('templates',key(t.course,t.book),manual)){alert('교재 설정 저장 완료');render();}},
student(v){state.student=v;render();},
async queue(){let t=state.draft,s=studentById(state.student);if(!s||!t.rows.length||t.rows.some(r=>!r.name.trim()||!r.unit.trim()))return alert('학생과 유효한 단원·유형을 입력하세요.');if(!t.verified)return alert('교재 분량 검수 완료를 체크하세요.');let id=uid('bt');if(await write('cards',id,{...JSON.parse(JSON.stringify(t)),courseName:courseById(t.course)?.name||'',student:s.name,studentId:s.id,createdAt:new Date().toISOString()})){state.selected.add(id);render();}},
select(id,v){v?state.selected.add(id):state.selected.delete(id);},
async remove(id){if(confirm('출력 보관함에서 삭제할까요?')&&await write('cards',id,null)){state.selected.delete(id);render();}},

async print(){
  const records=Object.entries(data().cards||{}).filter(([id])=>state.selected.has(id)).map(([,record])=>record);
  if(!records.length)return alert('출력할 카드를 선택하세요.');
  const win=window.open('','_blank');
  if(!win)return alert('팝업을 허용하세요.');
  let cards;
  try{cards=await Promise.all(records.map(getCardRows));}
  catch(error){win.document.body.textContent=error.message;return;}
  const pages=[];
  let page=[],width=0;
  for(const record of cards){
    const cardWidth=widths[size(record)];
    if(width+cardWidth+(page.length?4:0)>280){pages.push(page);page=[];width=0;}
    width+=cardWidth+(page.length?4:0);
    page.push(record);
  }
  if(page.length)pages.push(page);
  win.document.write('<!doctype html><html lang="ko"><meta charset="utf-8"><style>@page{size:A4 landscape;margin:0}body{margin:0}'+css+'</style><body>'+
    pages.map(records=>'<div class="btpage">'+records.map(record=>card(record,record.student)).join('')+'</div>').join('')+'</body></html>');
  win.document.close();
  await win.document.fonts.ready;
  if([...win.document.querySelectorAll('.btcard')].some(node=>node.scrollHeight>node.clientHeight+1||node.scrollWidth>node.clientWidth+1)){
    win.alert('카드가 기존 크기를 초과했습니다. 선택 카드 인쇄 미리보기를 이용하세요.');
  }else win.print();
}

};
function renderTrackerInner(){
  if(session?.mode!=='director')return '';
  const courses=sortedCourses();
  if(courses.length&&(!state.course||!courses.some(c=>c.id===state.course))){
    state.course=(courses.find(c=>curriculumRows(c.id))||courses[0]).id;
    state.book=books(state.course)[0]||'';
    load();
  }
  const t=state.draft, tracker=data(), version=tracker.approvedAreaVersion;
  if(version&&!currentAreas(tracker)&&!areaLoads.has(version)){
    const pending=loadAreaVersion(version).then(()=>{
      if(currentView==='bookTracker'&&data().approvedAreaVersion===version){
        if(courses.length&&state.draft===t)load();
        render();
      }
    }).catch(error=>{
      state.approvedNotice=error.message;
      if(currentView==='bookTracker')render();
    });
    areaLoads.set(version,pending);
  }
  const snapshot=currentAreas(tracker);
  const summary=courses.length
    ? '선택 과정 승인 영역 '+bookTrackerAreas.rowsFor(snapshot,bookTrackerAreas.courseKey(courseById(state.course)?.name)).length+'개'
    : '저장된 승인 영역 '+(snapshot?.courses.reduce((total,course)=>total+bookTrackerAreas.rowsFor(snapshot,course.id).length,0)??0)+'개';
  const approvalPanel='<h2>완북공작소</h2><section class="card" style="padding:12px"><h3>학년·학기 공통 책갈피 소분</h3>'+
    '<label>승인 영역 JSON 불러오기 <input type="file" accept=".json,application/json" onchange="BT.importApprovedAreas(this)"></label>'+
    '<p role="status">'+esc(state.approvedNotice||'')+'</p><p>'+summary+'</p></section>';
  const printQueue='<div class="card" style="padding:12px"><h3>출력 보관함</h3>'+Object.entries(tracker.cards||{}).map(([id,c])=>'<p><label><input type="checkbox" '+
    (state.selected.has(id)?'checked':'')+' onchange="BT.select('+esc(JSON.stringify(id))+',this.checked)"> '+esc([c.student||'교재용',c.courseName,c.book].filter(Boolean).join(' · '))+
    '</label> '+btn('삭제','BT.remove('+JSON.stringify(id)+')')+'</p>').join('')+btn('선택 카드 인쇄 미리보기','BT.printAdaptive()')+
    ' '+btn('기존 크기로 인쇄','BT.print()')+'</div>';
  if(!courses.length)return approvalPanel+
    '<p>교재용 책갈피는 교재 서재에서 학년·학기를 지정해 만들 수 있습니다. 학생별 배정을 편집하려면 커리큘럼 설정에 과정을 등록해 주세요.</p>'+
    '<p>'+btn('교재 서재 열기',"goto('textbookShelf')")+'</p>'+printQueue;

  const input=(i,f)=>'<input style="width:100%;min-width:0" value="'+esc(t.rows[i][f])+'" onchange="BT.row('+i+',\''+f+'\',this.value)">';
  const eligible=preparedExistingTargets().filter(({track})=>track.courseId===state.course);
  const existing='<form onsubmit="event.preventDefault();BT.createSelected(this)" style="margin:8px 0">'+
    (eligible.length?eligible.map(({student,track})=>'<div><label><input type="checkbox" name="track" value="'+esc(track.id)+'"> '+esc(student.name+' · '+track.book)+'</label></div>').join('')+
      '<button class="btn outline" type="submit">선택한 진행 교재 책갈피 생성</button>':'<p>이 과정에 생성할 진행 중 교재가 없습니다.</p>')+'</form>';
  return approvalPanel+
    '<details><summary>설정 필요 교재 '+BT.pending().length+'건</summary>'+BT.pending().slice(0,100).map(p=>'<div>'+esc(p.student+' · '+(courseById(p.course)?.name||'')+' · '+p.book)+' '+btn('설정','BT.choose('+JSON.stringify(p.course)+','+JSON.stringify(p.book)+')')+'</div>').join('')+'</details>'+
    '<div class="card" style="padding:12px"><label>과정 <select onchange="BT.choose(this.value)">'+courses.map(c=>opt(c.id,c.name,state.course)).join('')+
    '</select></label> <label>교재 <select onchange="BT.choose(BTcourse(),this.value)">'+books(state.course).map(b=>opt(b,b,state.book)).join('')+'</select></label>'+
    '<p>색상 <select onchange="BT.field(\'color\',this.value)">'+Object.keys(palette).map(c=>opt(c,c,t.color)).join('')+
    '</select> 크기 <select onchange="BT.field(\'size\',this.value)">'+['auto','S','M','L'].map(c=>opt(c,c,t.size)).join('')+'</select></p>'+
    '<p>완북 조건 <input value="'+esc(t.condition)+'" onchange="BT.field(\'condition\',this.value)"></p>'+
    '<div style="overflow:auto"><table style="width:100%"><thead><tr><th>단원</th><th>학습 영역</th><th>출력 키워드</th><th>범위</th><th>편집</th></tr></thead><tbody>'+
    t.rows.map((r,i)=>'<tr>'+['unit','name','label','range'].map(f=>'<td>'+input(i,f)+'</td>').join('')+
      '<td>'+btn('↑','BT.move('+i+',-1)')+btn('↓','BT.move('+i+',1)')+btn('합치기','BT.merge('+i+')')+btn('삭제','BT.del('+i+')')+'</td></tr>').join('')+
    '</tbody></table></div>'+btn('+ 영역 추가','BT.add()')+' <label><input id="btVerified" type="checkbox" '+(t.verified?'checked':'')+
    ' onchange="BT.field(\'verified\',this.checked)"> 교재 설정 검수 완료</label> '+btn('교재 설정 저장','BT.save()')+
    '<hr><label>학생 <select onchange="BT.student(this.value)"><option value="">학생 선택</option>'+sortedStudents().map(s=>opt(s.id,s.name,state.student)).join('')+
    '</select></label> '+btn('출력 보관함 추가','BT.queue()')+' '+btn('카드 인쇄 미리보기','BT.preview()')+
    '<details><summary>기존 진행 교재 책갈피 생성 ('+eligible.length+'건)</summary>'+existing+'</details></div>'+printQueue;
}
window.renderBookTracker=function(){try{return renderTrackerInner();}catch(e){console.error('완북공작소',e);return '<div class="card" style="padding:20px"><h3>완북공작소 오류</h3><p>'+esc(e.message)+'</p><button onclick="BT.reset()">초기화 후 다시 시도</button></div>';}};
BT.reset=function(){state.course='';state.book='';state.draft=null;render();};
window.BTcourse=()=>state.course;
BT.pending=function(){
  const tracker=data();
  return currentTrackTargets().filter(({track})=>!tracker.cards?.['track_'+track.id]&&!automaticTemplate(tracker,track))
    .map(({student,track})=>({course:track.courseId,book:track.book,student:student.name}));
};
window.BTassigned=async function(stuId,tracks,{offerSetup=true}={}){
  if(session?.mode!=='director')return;
  const student=studentById(stuId);
  if(!student||!tracks.length)return;
  const {pending}=await generateTrackCards(tracks.map(track=>({student,track})));
  if(offerSetup&&pending.length&&confirm('책갈피 설정이 필요한 교재 '+pending.length+'개가 있습니다. 지금 설정할까요?')){
    const track=pending[0];
    goto('bookTracker');
    BT.choose(track.courseId,norm(track.book));
    BT.student(stuId);
  }
};
})();
