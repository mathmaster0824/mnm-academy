(function (scope) {
  'use strict';
  const kinds = {midterm:'중간고사', final:'기말고사', other:'기타 시험'};
  const steps = ['기출 복원','빠른 정답표·상세 답지','기출문항·분류','정밀 분석·교재 비교','학부모 리포트','실전 변형시험지'];
  const states = {empty:'미등록', stored:'시험지 등록 완료', processing:'AI 분석 중', review:'원장 검수 필요', approved:'최종 분석 완료', error:'오류 또는 처리 실패'};
  const outcomes = {correct:'정답', wrong:'오답', blank:'미응답', partial:'부분점수', unclear:'확인 필요'};
  const parentClosing = '성적보다 성장을 바라보며, 아이들이 정확하게 학습하며 한발 한발 내딛을 수 있도록 지도하겠습니다. 감사합니다.';
  const validId = value => typeof value==='string' && /^[^/\u0000-\u001f]{1,150}$/.test(value) && value!=='.' && value!=='..';
  const fileHash = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
  const maxFile = 15*1024*1024;
  const maxPages = 80;
  const clean = (value,length=160) => String(value??'').trim().slice(0,length);
  function schoolKey(name) {
    return clean(name).normalize('NFKC').replace(/\s/g,'').replace(/중학교$/,'중').replace(/고등학교$/,'고');
  }
  function schoolLevel(name,grade='') {
    const key = schoolKey(name);
    if (/초/.test(String(grade).charAt(0))||key.endsWith('초등학교')) return '';
    if (key.endsWith('고')||/^고/.test(grade)) return '고등학교';
    if (key.endsWith('중')||/^중/.test(grade)) return '중학교';
    return '';
  }
  function schedule(entry,date) {
    const examName = clean(entry.examName), m = /^(\d{4})-(\d\d)-\d\d$/.exec(date);
    const month = Number(m?.[2]), year = Number(entry.academicYear)||(m?Number(m[1])-(month<3?1:0):0);
    const semester = Number(entry.semester)||Number(examName.match(/([12])\s*학기/)?.[1])||(m?(month>=3&&month<=8?1:2):0);
    const kind = Object.hasOwn(kinds,entry.examKind)?entry.examKind:
      /중간|1차/.test(examName)?'midterm':/기말|2차/.test(examName)?'final':'other';
    return {...entry, examName,date,year,semester,kind,grade:Number(entry.grade),
      school:clean(entry.school), schoolKey:schoolKey(entry.school), level:schoolLevel(entry.school)};
  }
  function activePeriod(schedules,today) {
    const local = schedules.filter(row=>row.date&&row.year&&row.semester).map(row=>{
      const epoch = date => Date.parse(date+'T00:00:00Z');
      const first = epoch(row.date), last = epoch(row.endDate||row.date);
      const now = epoch(today);
      return {row,days:now<first?(first-now)/86400000:now>last?(now-last)/86400000:0};
    }).filter(x=>Number.isFinite(x.days)&&x.days<=35).sort((a,b)=>a.days-b.days||b.row.date.localeCompare(a.row.date))[0]?.row;
    if (local) return {year:local.year,semester:local.semester,kind:local.kind};
    const now = schedule({},today);
    return {year:now.year,semester:now.semester,kind:''};
  }
  function visibleRoster(students,schedules,period) {
    const schools = new Map();
    for (const student of students) {
      const level = schoolLevel(student.school,student.grade);
      const grade = Number(String(student.grade||'').match(/[1-3]/)?.[0]);
      const key = schoolKey(student.school);
      if (student.status==='withdrawn'||!key||!level||!grade||!validId(student.id)) continue;
      if (!schools.has(key)) schools.set(key,{key,name:clean(student.school),level,grades:new Map()});
      const school = schools.get(key);
      if (!school.grades.has(grade)) {
        const exams = schedules.filter(r=>r.schoolKey===key&&r.grade===grade&&r.year===period.year&&r.semester===period.semester&&(!period.kind||r.kind===period.kind))
          .sort((a,b)=>b.date.localeCompare(a.date,'ko'));
        school.grades.set(grade,{grade,exams,students:[]});
      }
      school.grades.get(grade).students.push(student);
    }
    return [...schools.values()].sort((a,b)=>a.level.localeCompare(b.level,'ko')*-1||a.name.localeCompare(b.name,'ko')).map(school=>({
      ...school,grades:[...school.grades.values()].sort((a,b)=>b.grade-a.grade).map(row=>({...row,
        students:row.students.sort((a,b)=>clean(a.name).localeCompare(clean(b.name),'ko'))}))
    }));
  }
  function manifest(input) {
    if (!Array.isArray(input.pages)||!input.pages.length||input.pages.length>maxPages) throw Error('1~80쪽의 시험지를 등록하세요.');
    const expected = input.expected===''||input.expected==null?null:Number(input.expected);
    if (expected!==null&&(!Number.isInteger(expected)||expected<1||expected>maxPages)) throw Error('원본 페이지 수는 1~80쪽입니다.');
    const assets = {}, seen = new Set();
    const pages = input.pages.map(({hash,sourcePage,rotation})=>{
      const file = input.assets?.[hash];
      if (!fileHash(hash)||!file||!['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type)||
          !Number.isInteger(file.size)||file.size<1||file.size>maxFile||!Number.isInteger(file.count)||
          file.count<1||file.count>maxPages||!Number.isInteger(sourcePage)||sourcePage<1||sourcePage>file.count||
          ![0,90,180,270].includes(rotation)) throw Error('원본 파일 또는 페이지 정보가 올바르지 않습니다.');
      if (file.type!=='application/pdf'&&file.count!==1) throw Error('이미지 한 파일은 한 페이지입니다.');
      const key = hash+':'+sourcePage;
      if (seen.has(key)) throw Error('같은 원본 페이지가 중복되었습니다.');
      seen.add(key);
      assets[hash]={type:file.type,name:clean(file.name)||'시험지 원본',size:file.size,count:file.count,unreadable:file.unreadable===true};
      return {hash,sourcePage,rotation};
    });
    const paperId = clean(input.paperId);
    if (paperId&&!validId(paperId)) throw Error('공통 시험지 연결을 확인하세요.');
    const paperRevision=paperId?Number(input.paperRevision):null;
    if (paperId&&(!Number.isSafeInteger(paperRevision)||paperRevision<1)) throw Error('연결할 시험지 판본을 다시 확인하세요.');
    return {pages,assets,expected,paperId,paperRevision};
  }
  function evaluation(rows,questions,notes) {
    const byId = new Map(questions.map(q=>[q.id,q]));
    const itemResults = {};
    let min = 0, max = 0, unconfirmedPoints = false;
    if (!byId.size||byId.size!==questions.length) throw Error('시험지 문항을 확인해주세요.');
    for (const row of rows) {
      const item = byId.get(row.id), possible = item?.points;
      if (!item||(possible!==null&&(!Number.isFinite(possible)||possible<0))||Object.hasOwn(itemResults,row.id)||!Object.hasOwn(outcomes,row.state)) throw Error('문항과 배점을 확인해주세요.');
      const points = {correct:possible,wrong:0,blank:0,unclear:null,partial:null};
      if (row.state==='partial') {
        const earned = Number(row.earned);
        if (possible===null||row.earned===''||row.earned==null||!Number.isFinite(earned)||earned<=0||earned>=possible) throw Error('부분점수는 확인된 배점보다 작고 0점보다 커야 합니다.');
        points.partial = earned;
      }
      const earned = points[row.state];
      min += earned??0;
      if (earned===null&&possible===null) unconfirmedPoints=true;
      max += earned??possible??0;
      itemResults[row.id]={problemId:item.problemId,itemOrder:item.itemOrder,state:row.state,earned,points:possible,note:clean(row.note,800)};
    }
    if (Object.keys(itemResults).length!==byId.size) throw Error('전체 문항의 결과 또는 확인 필요 상태를 선택하세요.');
    const resolved=Object.values(itemResults).filter(result=>result.state!=='unclear').length;
    if (!resolved) throw Error('확인된 학생 답안 결과를 한 문항 이상 입력해주세요.');
    return {itemResults,scoreRange:[Number(min.toFixed(4)),unconfirmedPoints?null:Number(max.toFixed(4))],resolved,
      strengths:clean(notes.strengths,500), concerns:clean(notes.concerns,500), next:clean(notes.next,500)};
  }
  function filterArchive(rows,filters) {
    return rows.filter(row=>Object.entries(filters).every(([field,keys])=>!keys.length||keys.includes(String(row[field]??''))));
  }
  const api={kinds,steps,states,outcomes,parentClosing,clean,schoolKey,schoolLevel,schedule,activePeriod,visibleRoster,validId,fileHash,maxFile,maxPages,manifest,evaluation,filterArchive};
  if (typeof module==='object') module.exports=api;
  else scope.SchoolExamCore=api;
})(globalThis);
