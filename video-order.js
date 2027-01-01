/* 영상 학습 순서: 영상 보관함, 개별·반 전체 배정, 학생 숙제 화면이 모두 이 파일의 기준 하나만 쓴다.
 * 개념 영상: 학년학기 → 교육과정 단원 → 보관함 '순서'(지정한 경우) → 세부 개념 → 영상 번호
 * 유형 영상: 학년학기 → 교재 → 교재 단원 → 유형 번호 → 보관함 '순서' → 영상 번호
 * 단원 순서는 기존 교육과정 데이터(COURSE_ORDER, courseUnitsList, 과정의 STEP)를 그대로 쓴다. 가나다순·등록순은 쓰지 않는다.
 * 화면에서만 정렬한다. 저장된 숙제 배열은 순서를 바꾸지 않으므로 인증 사진·시청·확인 기록이 그대로 이어진다.
 * index.html의 전역 함수를 쓰므로 그 뒤에 불러온다. */
// 모션 단원: [교육과정 단원 번호(0부터), '묶음 1의 개념들|묶음 2의 개념들|…']. 여기 없는 새 단원은 묶음 번호 순서로 정렬된다.
const VIDEO_MOTION_MAP={
 '4-1-1':[0,'1 2 3 4 5'],
 '4-1-2':[1,'1 2 3 4 5'],
 '4-1-3':[2,'1 2 3 4 5'],
 '4-1-4':[3,'1 2 3 4 5'],
 '4-1-5':[4,'1 2 3 4 5'],
 '4-1-6':[5,'1 2 3 4 5'],
 '5-1-1':[0,'1 2 3 4 5'],
 '5-1-2':[1,'1 2 3 4 5'],
 '5-1-3':[2,'1 2 3|4 5 6'],
 '5-1-4':[3,'1 2 3 4|5 6 7 8'],
 '5-1-5':[4,'1 2 3 4|5 6 7 8'],
 '5-1-6':[5,'1 2|3 4 5|6 7 8 9 10'],
 '6-1-1':[0,'1 2 3 4|5 6 7 8'],
 '6-1-2':[1,'1 2 3 4 5 6|7 8'],
 '6-1-3':[2,'1 2 3 4 5|6 7 8'],
 '6-1-4':[3,'1 2 3 4 5|6 7 8'],
 '6-1-5':[4,'1 2 3|4 5 6|7 8'],
 '6-1-6':[5,'1 2 3 4 5 8|6 7'],
 'h1-1-1':[0,'1-1 1-2 1-3 1-4|1-5 2-1 2-2|3-1 3-2 3-3|3-4 3-5 3-6|3-7 3-8|4-1 4-2|4-3 4-4|4-5 4-6|4-7 4-8|5-1 5-2|5-3|5-4 5-5'],
 'h1-1-2':[0,'1-1 1-2|1-3 1-4|1-5|1-6 1-7|2-1 2-2 2-3|2-4 2-5|2-6 2-7 2-8|3-1 3-2|3-3 3-4|4-1 4-2 4-3|4-4 4-5|4-6|4-7 4-8 4-9|4-10 4-11|4-12|4-13 4-14 4-15'],
 'h1-1-3':[1,'1-1 1-2|1-3 1-4|1-5 1-6|2-1 2-2|2-3|2-4 2-5|3-1 3-2 3-3|3-4 3-5|3-6 3-7|4-1 4-2|4-3 4-4|4-5 4-6|5-1 5-2|5-3 5-4|5-5 5-6|5-7|5-8|6-1 6-2|6-3 6-4'],
 'h1-2-1':[2,'1-1 1-2|1-3 1-4|1-5 1-6|1-7|1-8 1-9|1-10 1-11|1-12|2-1 2-2|2-3 2-4|2-5|2-6 2-7|2-8|3-1 3-2|3-3 3-4|3-5 3-6|3-7|3-8 3-9|3-10|3-11'],
 'h2-1-1':[0,'1-1 1-2|1-3 1-4|1-5 1-6 1-7|1-8 1-9|2-1 2-2 2-3|2-4 2-5|2-6|2-7 2-8|2-9 2-10|3-1 3-2|3-3|3-4 3-5 3-6|3-7 3-8|3-9 3-10 3-11|3-12|3-13 3-14|3-15|3-16 3-17|3-18 3-19|4-1 4-2|4-3 4-4|4-5 4-6|4-7'],
 'h2-1-2':[0,'1-1 1-2 1-3|1-4 1-5|1-6 1-7|1-8 1-9|1-10 1-11|2-1 2-2|2-3|2-4 2-5|2-6 2-7|3-1 3-2|3-3|3-4 3-5|3-6|3-7 3-8|4-1 4-2|4-3 4-4|4-5 4-6|4-7 4-8 4-9|4-10|4-11 4-12|5-1 5-2|5-3 5-4|6-1 6-2 6-3|6-4 6-5 6-6|6-7 6-8'],
 'm1-1-1':[0,'1 2|3 4|5 6 6-1|7 8 9|10 11|12 13 14|15-1 15-2|16-1 16-2 16-3 16-4'],
 'm1-1-2':[1,'1 2-1 2-2|3 4-1 4-2|5-1 5-2|6-1 6-2 6-3|7-1 7-2 8-1 8-2|9-1 9-2 10-1 10-2|11 12'],
 'm1-1-3':[2,'1-1 1-2 1-3|1-4 1-5 1-6|2-1 2-2 3-1 3-2|4-1 4-2 5-1 5-2|6-1 6-2 6-3 7|8'],
 'm1-1-4':[2,'1 2 3|4 5 6|7 8 9 10 11|12 13|14-1 14-2 14-3 14-4 14-5|15-1 15-2 15-3|16-1 16-2|16-3 16-4|17-1 17-2 17-3 17-4|18-1 18-2'],
 'm1-1-5':[3,'1-1 1-2 1-3|2-1 2-2|3 4|5-1 5-2 6-1 6-2|7-1 7-2 7-3|8-1 8-2 8-3|9 10|11-1 11-2'],
 'm2-1-1':[0,'1-1 1-2|2-1 2-2|3-1 3-2|4-1 4-2 4-3|5 6 10|7-1 7-2|8 9'],
 'm2-1-2':[1,'1-1 1-2 1-3 1-4|1-5 2|3-1 3-2 3-3|4-1 4-2|5-1 5-2 5-3|6 7-1 7-2 8'],
 'm2-1-3':[2,'1-1 1-2 1-3|2-1 2-2|3-1 3-2 3-3|3-4 4-2 4-3|4-1 4-4 4-5|5-1 5-2 5-3 5-4|5-5 5-6 5-7|5-8 5-9'],
 'm2-1-4':[3,'1-1 1-2 1-3 1-4|2-1 2-2 2-3 2-4|3-1 3-2 3-3 3-4|4-1 4-2 4-3 4-4|5-1 5-2 5-3|5-4 5-5|5-6 5-7 5-8 5-9|5-10 5-11 5-12'],
 'm2-1-5':[4,'1-1 1-2 1-3|1-4|2-1 2-2 2-3|2-4 2-5|3-1 3-2 3-3 4|5-1 5-2 5-3|6-1 6-2|7-1 7-2 7-3 7-4|7-5 7-6|8-1 8-2 8-3'],
 'm3-1-1':[0,'1-1 1-2 1-3|2-1 2-2 2-3|3-1 3-2|4-1 4-2 4-3|5-1 5-2 5-3 5-4|6-1 6-2 6-3 6-4|6-5 6-6 9|7-1 7-2|8-1 8-2 8-3'],
 'm3-1-2':[1,'1-1 1-2|2-1 2-2 2-3 2-4|3-1 3-2 3-3|4-1 4-2|5-1 5-2 5-3 5-4|6-1 6-2 7-4|7-1 7-2 7-3|8-1 8-2 8-3|9-1 9-2|9-3 9-4|10-1 10-2'],
 'm3-1-3':[2,'1-1 1-2|1-3 1-4|2-1 2-2 2-3|2-4 2-5|2-6 2-7|2-8 2-9|3-1 3-2 3-3|3-4 3-5 3-6|4-1 4-2|4-3 4-4|4-5 4-6|5-1 5-2|5-3 5-4 5-5'],
 'm3-1-4':[3,'1-1 1-2|1-3 1-4|2-1 2-2|3-1 3-2 3-3|3-4 3-5|3-6 3-7|3-8 3-9|4-1 4-2|4-3|5-1 5-2 5-3|6-1 6-2|7-1 7-2|7-3 7-4|8-2 8-3|8-1 8-4']
};
// 모션으로 바꾸기 전에 숙제로 낸 유튜브 영상: 어느 모션 단원의 몇 번 개념에 해당하는지 (유튜브 id:개념 번호)
const VIDEO_LEGACY_MAP={
 'm1-1-1':'6Tc4HbAagUc:1 STH2Vc2Qi-4:2 P5iBe8FScUY:3 b9lUsKbS_Ps:4 6tXKKy9maKI:5 gwfkFn5471o:5 H9-tSZkY8fU:6 xFJsdHX-Alg:6-1 P7YqFLcJEBM:7 hYg3NwFBPRE:8 M6GPYaTWcVc:10 LfXuNY105mE:10 ZDcetn_GyuM:11 ybqhl7IIflc:11 I-ZgIlQ-FSY:12 gXfLDCJ4w2Y:13 sgIR76vX9MQ:14 47_8mjhaqZo:15-1',
 'm1-1-2':'66TPueHHM4I:2-1 UM5PEjjO7-c:2-2 xUYaPeJy510:3 hvaleeHbxN0:4-1 YLr6Dr4raUQ:4-2 CtdsIoPqNa0:5-1 o06lnEXc870:6-1 Gx9m2VPFGNM:6-1 JN4q0FG-d4Y:6-2 D1JIIP3kLKA:7-1 62qwxuE1CF0:8-1 DxN-if1xoOo:9-1 PUxCRuSQXbs:10-1 F-7-08JGZiA:10-2 VWvk0WRjCwE:11',
 'm1-1-3':'fMq9bQkS5Go:1-1 dWlRd3tbc5Y:1-2 3N3zLf4ii2Q:1-3 cEBoeZXfAgA:1-4 Cu40Ytembv8:1-5 JF_cx-RmMGc:1-6 HVXyAsLUU4M:2-1 bFMLgG7lU8A:3-1 Ss1udZAVNak:4-1 ugkSzUo6d2Q:5-1',
 'm1-1-5':'AWvGeW7WK7c:1-2',
 'm2-1-1':'UU-nrieqYKE:1-1 7hhITzUsaPg:1-2 _U7UsOJyHJU:2-1 39WAmLWj8IQ:3-1 K7JOdG43OKE:4-1 7gMChO7C88I:5 82BWIuWyOVk:6 1f2pQcgVui8:10 43Gy8lCJRmg:7-1 gvX6XdE0Nz8:8 WNy1adJzt80:9',
 'm2-1-2':'uR6TgfMlquY:1-1 inaAcLRMrxo:2 CCaiIbU6LMc:3-1 Uy1-qg-e2k4:4-1 Ojc2SZ3Ypr8:7-1 5_okOp4W4Gk:7-2',
 'm3-1-1':'4uPb3DWQRio:1-1 wpJ3Ys--tMc:1-3 6G9gzzVycQ4:2-1 EAuMVToBvns:3-1 J281h1PWkvs:4-1 pho8OzkDqTo:5-1 H638zm9bVFQ:6-1 POSrA7892J0:6-3 jHYny8tPKq8:9 0Yiy_UMslKE:7-2 PeLBIPCnSfQ:7-2 72zECrqwPE0:8-1',
 'm3-1-2':'mdmBeC8YbOY:2-1 O0LZqaZQb8Q:3-1 pgxEakATUsk:4-1 rPa2me7gRs0:5-1 GEt-e3o-FPE:6-1 srMNCKKYNcE:7-1 ZfHF2351TrE:8-1'
};
// 교과서와 단원 순서가 달랐던 세 학기(초5-1, 초5-2, 초6-1)만 교과서 번호로 맞춘다. 저장된 자료는 고치지 않고 불러올 때 이름과 순서만 바꾼다. STEP 고유번호는 그대로라 진도 기록이 이어진다.
const TEXTBOOK_UNIT_NAMES={
 'Unit 5. 대응관계':'Unit 3. 대응관계','Unit 3. 약분과 통분':'Unit 4. 약분과 통분','Unit 4. 분수의 덧셈과 뺄셈 (통분)':'Unit 5. 분수의 덧셈과 뺄셈 (통분)',
 'Unit 4. 도형의 합동과 대칭':'Unit 3. 도형의 합동과 대칭','Unit 3. 소수의 곱셈':'Unit 4. 소수의 곱셈',
 'Unit 5. 각기둥과 각뿔':'Unit 2. 각기둥과 각뿔','Unit 2. 소수의 나눗셈':'Unit 3. 소수의 나눗셈','Unit 3. 비와 비율':'Unit 4. 비와 비율','Unit 4. 여러가지 그래프':'Unit 5. 여러가지 그래프',
};
function textbookUnitName(unit){ const u=String(unit||'').trim(); return TEXTBOOK_UNIT_NAMES[u]||unit; }
function textbookCourse(course){
  const steps=course?.steps||[], unitOf=n=>String(n||'').split('>')[0].trim();
  if(!steps.some(st=>TEXTBOOK_UNIT_NAMES[unitOf(st.name)])) return course;
  const no=st=>Number(/^Unit\s*(\d+)/.exec(st.name)?.[1]||VIDEO_LAST);
  const next=steps.map(st=>{ const u=unitOf(st.name); return TEXTBOOK_UNIT_NAMES[u]?{...st,name:st.name.replace(u,TEXTBOOK_UNIT_NAMES[u])}:st; });
  return {...course,steps:next.map((st,i)=>({st,i})).sort((a,b)=>no(a.st)-no(b.st)||a.i-b.i).map(x=>x.st),rawSteps:steps}; // rawSteps: 저장된 그대로 (STEP 추가·삭제와 예전 수업 계획의 범위 계산에 쓴다)
}
const VIDEO_LAST=9999;
const VIDEO_LEGACY=new Map(Object.entries(VIDEO_LEGACY_MAP).flatMap(([slug,list])=>list.split(' ').map((x,i)=>{ const [id,no]=x.split(':'); return [id,{slug,no,i}]; })));
function videoCourseRank(name){
  const at=COURSE_ORDER.indexOf(name==='[고등] 미적분'?'[고등] 미적분1':name); // 과정 이름이 '미적분'으로 등록되어 있어도 미적분1 자리
  return at<0?VIDEO_LAST:at;
}
const videoBareName=t=>String(t||'').replace(/^(?:Unit|STEP)?\s*\d+\s*\.?\s*/i,'').replace(/[\s·,()_-]+/g,'');
function videoUnitRank(courseId,unit){
  const name=String(textbookUnitName(unit)||'').trim();
  if(!name) return VIDEO_LAST;
  const units=courseUnitsList(courseId);
  let i=units.indexOf(name);
  if(i<0) i=units.findIndex(u=>videoBareName(u)===videoBareName(name));
  if(i>=0) return i;
  const no=/^(?:Unit\s*)?(\d+)(?:\.|\s|$)/i.exec(name); // 교육과정에 없는 단원명은 앞 번호 자리로
  return no?Number(no[1])-0.5:VIDEO_LAST-1;
}
// 모션 주소·옛 유튜브 주소 → {slug: 모션 단원, pos: 그 단원 안에서 몇 번째 개념}
function videoConcept(url){
  let u; try{ u=new URL(url||''); }catch(e){ return null; }
  const at=(slug,no)=>(VIDEO_MOTION_MAP[slug]?.[1]||'').split(/[ |]/).indexOf(no);
  const mo=/\/motion\/([\w-]+)\/$/.exec(u.pathname);
  if(mo){
    const slug=mo[1], c=u.searchParams.get('c')||'', bundles=VIDEO_MOTION_MAP[slug]?.[1].split('|');
    if(/^1\d\d$/.test(c)){ // 묶음: 첫 개념 바로 앞
      const n=Number(c)-101;
      return {slug,pos:bundles?.[n]?at(slug,bundles[n].split(' ')[0])-0.5:n+1000};
    }
    const i=at(slug,c), [a,b]=c.split('-').map(Number);
    return {slug,pos:i>=0?i:(a||0)+(b||0)/100};
  }
  const old=VIDEO_LEGACY.get(u.hostname==='youtu.be'?u.pathname.slice(1,12):u.searchParams.get('v')||'');
  return old?{slug:old.slug,pos:at(old.slug,old.no)+0.1+old.i/1000}:null;
}
// 과정 이름이 없는 오래된 숙제: 모션 단원 이름(m1-1-2 → 중1-1)으로 학년학기를 찾는다
function videoSlugCourse(slug){
  const m=/^([mh]?)(\d)-(\d)-\d+$/.exec(slug||''); if(!m) return '';
  return m[1]==='m'?`[중등] 중${m[2]}-${m[3]}학기`:m[1]==='h'?({'1-1':'[고등] 공수 1','1-2':'[고등] 공수 2','2-1':'[고등] 대수'}[`${m[2]}-${m[3]}`]||''):`[초등] 초${m[2]}-${m[3]}학기`;
}
// 모션이 아닌 개념 영상: 제목에 교육과정 STEP 이름이 들어 있으면 그 STEP 자리
function videoStepRank(courseId,title){
  const t=videoBareName(title); if(!t) return VIDEO_LAST;
  let best=VIDEO_LAST, len=1;
  (courseById(courseId)?.steps||[]).forEach((st,i)=>{
    const s=videoBareName((st.name||'').split('>').pop().trim());
    if(s.length>len && t.includes(s)){ best=i; len=s.length; }
  });
  return best;
}
// 교재 순서: 그 학년의 기존 교재 단계(1회독 → 2회독 → 심화)를 먼저, 없으면 다른 학년의 단계 순서
function videoBookRank(book,courseId){
  const own=courseGradeLevel(courseId), at=[own,...['초','중','고'].filter(g=>g!==own)].flatMap(g=>Object.values(BOOK_PRESETS[g]||{}).flat(2)).indexOf(book);
  return at<0?VIDEO_LAST:at;
}
// 제목 번호: "6."은 6-0, "6-1."은 6-1. 앞머리의 "중1-1", "[모션] 5-1" 같은 학년 표시는 번호로 보지 않는다.
function videoTitleNumber(title){
  const m=/(?:^|\s)(\d+)(?:-(\d+))?[.)강](?=\s|$)/.exec(String(title||''))||/(\d+)(?:-(\d+))?\s*[.)번강]?\s*$/.exec(String(title||''));
  return m?[Number(m[1]),Number(m[2]||0)]:[VIDEO_LAST,0];
}
function videoSortKey(v){
  const live=videoLibraryItem(v), type=(live.videoType||v.videoType)==='유형'?1:0, concept=type?null:videoConcept(live.url||v.url);
  const title=live.title||v.title||'', order=Number.isFinite(live.order)?live.order:Infinity, [no,sub]=videoTitleNumber(title);
  let course=videoCourseRank(courseById(live.courseId)?.name), unit=videoUnitRank(live.courseId,live.unit);
  if(course===VIDEO_LAST && concept) course=videoCourseRank(videoSlugCourse(concept.slug));
  if(unit===VIDEO_LAST && concept && VIDEO_MOTION_MAP[concept.slug]) unit=VIDEO_MOTION_MAP[concept.slug][0];
  if(type){
    const kind=/유형\s*0*(\d+)(?:-(\d+))?/.exec(title);
    return [course,1,videoBookRank(live.book,live.courseId),live.book||'',unit,kind?Number(kind[1]):VIDEO_LAST,kind?Number(kind[2]||0):0,order,no,sub,title];
  }
  return [course,0,unit,Number.isInteger(unit)&&unit<VIDEO_LAST-1?'':live.unit||'',order,concept?0:1,concept?.slug||'',concept?concept.pos:videoStepRank(live.courseId,title),no,sub,title];
}
function compareVideoKeys(a,b){
  for(let i=0;i<Math.max(a.length,b.length);i++){
    const x=a[i], y=b[i]; if(x===y) continue;
    const d=typeof x==='string'||typeof y==='string'?String(x).localeCompare(String(y),'ko',{numeric:true}):x-y;
    if(d) return d;
  }
  return 0;
}
function sortVideos(list,pick=v=>v){
  return list.map((item,i)=>({item,i,key:videoSortKey(pick(item))})).sort((a,b)=>compareVideoKeys(a.key,b.key)||a.i-b.i).map(x=>x.item);
}
function sortVideoUnits(courseId,units){
  return [...units].sort((a,b)=>videoUnitRank(courseId,a)-videoUnitRank(courseId,b)||a.localeCompare(b,'ko',{numeric:true}));
}
function sortVideoBooks(books,courseId){
  return [...books].sort((a,b)=>videoBookRank(a,courseId)-videoBookRank(b,courseId)||a.localeCompare(b,'ko',{numeric:true}));
}
// 이미 부여한 숙제에는 보관함의 '순서'가 없다. 보관함 원본을 찾아 쓰고, 지워진 영상은 숙제에 남은 정보로 정렬한다.
const videoMetaCache=new Map(); // 영상 id → 보관함 원본 (지워졌으면 null)
let videoMetaLoading=null;
function videoLibraryItem(v){
  return v.videoId?db.videos.find(x=>x.id===v.videoId)||videoMetaCache.get(v.videoId)||v:v;
}
function ensureVideoMeta(items){
  if(videoMetaLoading || !session) return;
  const have=new Set(db.videos.map(v=>v.id));
  const ids=[...new Set(items.map(v=>v.videoId).filter(id=>id && !have.has(id) && !videoMetaCache.has(id)))];
  if(!ids.length) return;
  const role=session;
  videoMetaLoading=Promise.all(ids.map(id=>fsdb.collection('videos').doc(id).get().then(doc=>[id,doc.exists?{id,...doc.data(),unit:textbookUnitName(doc.data().unit)}:null]).catch(()=>[id,null])))
    .then(rows=>{ if(session===role) rows.forEach(([id,video])=>videoMetaCache.set(id,video)); })
    .finally(()=>{ videoMetaLoading=null; if(session===role) scheduleRender(); });
}
function sortAssignedVideos(items){
  ensureVideoMeta(items.map(x=>x.v));
  // 같은 영상을 복습으로 다시 냈으면 먼저 낸 것이 앞
  return sortVideos([...items].sort((a,b)=>a.date.localeCompare(b.date)||a.idx-b.idx),x=>x.v);
}
