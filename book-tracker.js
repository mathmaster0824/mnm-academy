
(function(){
const palette={'빨강':'#E65B59','주황':'#F29B48','노랑':'#B58A16','초록':'#65AE70','파랑':'#5796D5','남색':'#465A9E','보라':'#A477C5'};
const colors={'초':{'개념책':'남색','유형책':'파랑','연산책':'보라','쎈':'초록','최상위':'노랑','에이급':'빨강'},'중':{'개념책':'남색','익힘책':'파랑','연산책':'보라','최상위라이트':'초록','일품':'노랑','고쟁이':'빨강'},'고':{'CODI':'보라','라쎈':'남색','마플시너지':'초록','고쟁이':'주황','올림포스(고난도)':'빨강'}};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=x=>String(x||'').replace(/^복습책(?=\s|$)/,'유형책').replace(/^올림포스고난도$/,'올림포스(고난도)');
const state={course:'',book:'',student:'',draft:null,selected:new Set(),printClass:'',printStudent:'',busy:false};
const approvedAreaCache=new Map(), areaLoads=new Map();
const data=()=>db.settings?.bookTrackerV1||{templates:{},cards:{}};
const key=(c,b)=>encodeURIComponent(c)+'|'+encodeURIComponent(norm(b));
const opt=(v,n,s)=>'<option value="'+esc(v)+'" '+(v===s?'selected':'')+'>'+esc(n)+'</option>';
const btn=(label,action,disabled=false)=>'<button class="btn sm outline"'+(disabled?' disabled':'')+' onclick="'+esc(action)+'">'+esc(label)+'</button>';
function safeCatalog(c){try{return courseBookCatalog(c)||[];}catch(e){console.warn('tracker catalog',e);return [];}}
function books(c){const lv=courseGradeLevel(c);return [...new Set([...Object.values(BOOK_PRESETS[lv]||{}).flat(2),...safeCatalog(c)].map(norm))];}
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
  const source=bookTrackerAreas.readApproved(snapshot.data());
  approvedAreaCache.set(version,source);
  return source;
}
function approvedTemplate(tracker,c,b){
  const course = courseById(c);
  const courseKey = bookTrackerAreas.courseKeyForRecord(course);
  const snapshot = currentAreas(tracker);
  const rows = bookTrackerAreas.rowsFor(snapshot,courseKey);
  if(!rows.length){
    const extra = [{"id":"bm-e3-1","name":"초3-1","curriculumVerified":false,"textbookVerified":false,"units":[{"id":"bm-e3-1-u01","name":"덧셈과 뺄셈","order":1,"areas":[{"id":"bm-e3-1-u01-a01","name":"받아올림 없는 덧셈","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u01-a02","name":"받아올림 있는 덧셈","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u01-a03","name":"받아내림 없는 뺄셈","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u01-a04","name":"받아내림 있는 뺄셈","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u01-a05","name":"활용","order":5,"status":"approved","typeIds":[]}]},{"id":"bm-e3-1-u02","name":"평면도형","order":2,"areas":[{"id":"bm-e3-1-u02-a01","name":"선분·직선·반직선","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u02-a02","name":"각과 직각","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u02-a03","name":"직각삼각형","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u02-a04","name":"직사각형","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u02-a05","name":"정사각형","order":5,"status":"approved","typeIds":[]}]},{"id":"bm-e3-1-u03","name":"나눗셈","order":3,"areas":[{"id":"bm-e3-1-u03-a01","name":"나눗셈의 뜻","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u03-a02","name":"곱셈과 나눗셈의 관계","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u03-a03","name":"나눗셈 계산","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u03-a04","name":"활용","order":4,"status":"approved","typeIds":[]}]},{"id":"bm-e3-1-u04","name":"곱셈","order":4,"areas":[{"id":"bm-e3-1-u04-a01","name":"올림 없음","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u04-a02","name":"올림 한 번","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u04-a03","name":"올림 두 번","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u04-a04","name":"활용","order":4,"status":"approved","typeIds":[]}]},{"id":"bm-e3-1-u05","name":"길이와 시간","order":5,"areas":[{"id":"bm-e3-1-u05-a01","name":"mm와 cm","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u05-a02","name":"m와 km","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u05-a03","name":"길이 어림","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u05-a04","name":"초와 분","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u05-a05","name":"시간 계산","order":5,"status":"approved","typeIds":[]}]},{"id":"bm-e3-1-u06","name":"분수와 소수","order":6,"areas":[{"id":"bm-e3-1-u06-a01","name":"분수의 뜻","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u06-a02","name":"단위분수","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u06-a03","name":"분수의 크기 비교","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u06-a04","name":"소수의 뜻","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-1-u06-a05","name":"소수의 크기 비교","order":5,"status":"approved","typeIds":[]}]}]},{"id":"bm-e3-2","name":"초3-2","curriculumVerified":false,"textbookVerified":false,"units":[{"id":"bm-e3-2-u01","name":"곱셈","order":1,"areas":[{"id":"bm-e3-2-u01-a01","name":"세 자리×한 자리","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u01-a02","name":"한 자리×두 자리","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u01-a03","name":"두 자리×두 자리","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u01-a04","name":"어림셈","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u01-a05","name":"활용","order":5,"status":"approved","typeIds":[]}]},{"id":"bm-e3-2-u02","name":"나눗셈","order":2,"areas":[{"id":"bm-e3-2-u02-a01","name":"두 자리÷한 자리","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u02-a02","name":"세 자리÷한 자리","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u02-a03","name":"몫과 나머지","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u02-a04","name":"검산","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u02-a05","name":"활용","order":5,"status":"approved","typeIds":[]}]},{"id":"bm-e3-2-u03","name":"원","order":3,"areas":[{"id":"bm-e3-2-u03-a01","name":"중심·반지름·지름","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u03-a02","name":"원의 성질","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u03-a03","name":"컴퍼스","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u03-a04","name":"원의 활용","order":4,"status":"approved","typeIds":[]}]},{"id":"bm-e3-2-u04","name":"분수","order":4,"areas":[{"id":"bm-e3-2-u04-a01","name":"분수로 나타내기","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u04-a02","name":"진분수·가분수·대분수","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u04-a03","name":"분수의 변환","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u04-a04","name":"크기 비교","order":4,"status":"approved","typeIds":[]}]},{"id":"bm-e3-2-u05","name":"들이와 무게","order":5,"areas":[{"id":"bm-e3-2-u05-a01","name":"L와 mL","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u05-a02","name":"들이 계산","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u05-a03","name":"kg·g·t","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u05-a04","name":"무게 계산","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u05-a05","name":"어림과 측정","order":5,"status":"approved","typeIds":[]}]},{"id":"bm-e3-2-u06","name":"그림그래프","order":6,"areas":[{"id":"bm-e3-2-u06-a01","name":"자료 수집","order":1,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u06-a02","name":"자료 정리","order":2,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u06-a03","name":"그래프 읽기","order":3,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u06-a04","name":"그래프 그리기","order":4,"status":"approved","typeIds":[]},{"id":"bm-e3-2-u06-a05","name":"자료 해석","order":5,"status":"approved","typeIds":[]}]}]}].find(item=>item.id===courseKey);
    if(!extra)return null;
    const base=seed(c,norm(b)), saved=tracker.templates?.[key(c,b)];
    return {...base,book:b,courseName:course?.name||extra.name,color:saved?.color||base.color,size:saved?.size||base.size,condition:saved?.condition||base.condition,verified:true,rows:bookTrackerAreas.rowsFor({courses:[extra]},courseKey),source:'원장 승인 초3 공통 소분',bookmarkCourseId:extra.id,bookmarkRevision:'e3-20261209'};
  }
  const source = snapshot.courses.find(item=>item.id===courseKey);
  const base = seed(c,norm(b)), saved=tracker.templates?.[key(c,b)];
  const level=courseKey.startsWith('bm-e')?'초':courseKey.startsWith('bm-m')?'중':'고';
  const preset=colors[level]?.[norm(b).replace(/ 2회독$/,'')];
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
      next[id]=value;
      return {changes:{[field]:next},result:true};
    });
  }catch(error){alert('저장 실패: '+error.message);return false;}
  finally{state.busy=false;}
}

function savedTrackLookup(cards){
  const legacy=new Map();
  const assignment=(student,course,book)=>JSON.stringify([student,course,norm(book)]);
  for(const [id,card] of Object.entries(cards)){
    if(!id.startsWith('track_')&&card.studentId&&card.course&&card.book){
      legacy.set(assignment(card.studentId,card.course,card.book),id);
    }
  }
  return ({student,track})=>{
    const id='track_'+track.id;
    return Object.hasOwn(cards,id)?id:legacy.get(assignment(student.id,track.courseId,track.book));
  };
}
function generateTrackCards(targets){
  return commitTracker(async (tracker,tx)=>{
    const cards={...tracker.cards},pending=[],selected=[];
    const findExisting=savedTrackLookup(cards);
    let created=0;
    for(const {student,track} of targets){
      if(!track.id||track.done)continue;
      const existing=findExisting({student,track});
      if(existing){selected.push(existing);continue;}
      await loadAreaVersion(tracker.approvedAreaVersion,tx);
      const id='track_'+track.id;
      const template=approvedTemplate(tracker,track.courseId,track.book);
      if(!template){pending.push(track);continue;}
      cards[id]={...storeTemplateSnapshot(template),courseName:courseById(track.courseId)?.name||template.courseName||'',
        student:student.name,studentId:student.id,createdAt:new Date().toISOString()};
      created++;
      selected.push(id);
    }
    const records=[...new Set(selected)].map(id=>[id,cards[id]]);
    return {changes:created?{cards}:null,result:{created,pending,selected,records}};
  });
}
function currentTrackTargets(){
  return Object.keys(db.practiceProgress||{}).flatMap(id=>{
    const student=studentById(id);
    return student?studentTrackTargets(student):[];
  });
}
function preparedExistingTargets(){
  const tracker=data();
  const findExisting=savedTrackLookup(tracker.cards||{});
  return currentTrackTargets().filter(target=>!findExisting(target)&&approvedTemplate(tracker,target.track.courseId,target.track.book));
}
// Older cards are visible by default. Only print-list membership is changed here.
function outputVersion(tracker,id){return tracker.outputArchive?.[id]??'';}
function outputEntries(tracker=data()){
  return Object.entries(tracker.cards||{}).filter(([id])=>outputVersion(tracker,id)!==false);
}
function printQueueEntries({byStudent=true,entries=outputEntries()}={}){
  return entries.filter(([,card])=>
    (!state.printClass||(card.studentId&&classesForStudent(card.studentId).some(cls=>cls.id===state.printClass)))&&
    (!byStudent||!state.printStudent||card.studentId===state.printStudent));
}
function outputSnapshot(records){
  const tracker=data();
  return records.map(([id,card])=>({id,version:outputVersion(tracker,id),label:queueLabel(card)}));
}
async function updateOutputArchive(entries,hide,key){
  const current=data().outputArchive;
  if(!key||key!==queueKey())throw new Error('원장 계정으로 다시 로그인해 주세요.');
  const {count,outputArchive}=await commitTracker(tracker=>{
    if(key!==queueKey())throw new Error('원장 계정으로 다시 로그인해 주세요.');
    const outputArchive={...tracker.outputArchive};
    let count=0;
    for(const {id,version} of entries){
      if(!Object.hasOwn(tracker.cards||{},id))continue;
      const saved=outputVersion(tracker,id);
      if(hide?(saved===false||saved!==version):saved!==false)continue;
      outputArchive[id]=hide?false:crypto.randomUUID();
      count++;
    }
    return {changes:count?{outputArchive}:null,result:{count,outputArchive}};
  });
  if(key===queueKey()&&count&&data().outputArchive===current&&db.settings?.bookTrackerV1){
    db.settings.bookTrackerV1.outputArchive=outputArchive;
  }
  return count;
}
function refreshOutputArchive(message,error=false){
  state.outputNotice=message;
  const archive=document.getElementById('btOutputArchive');
  if(archive)archive.outerHTML=renderPrintQueue();
  if(error)showActionToast(message,{error:true});
}
async function hideOutputEntries(entries,key){
  const count=await updateOutputArchive(entries,true,key);
  if(key===queueKey()){
    for(const {id} of entries)state.selected.delete(id);
    refreshOutputArchive('출력 보관함에서 '+count+'건을 제거했습니다.');
  }
  return count;
}
function confirmOutputRemoval(records,title){
  if(!records.length)return refreshOutputArchive('삭제할 책갈피를 선택하세요.',true);
  const key=queueKey(), entries=outputSnapshot(records);
  openConfirm(title,'출력 보관함에서 '+entries.length+'건을 제거할까요?',async()=>{
    try{await hideOutputEntries(entries,key);}
    catch(error){refreshOutputArchive('출력 보관함을 갱신하지 못했습니다. '+error.message,true);}
  });
}
function renderPrintQueue(){
  const entries=outputEntries();
  const students=new Map(printQueueEntries({byStudent:false,entries}).flatMap(([,card])=>
    card.studentId?[[card.studentId,studentById(card.studentId)?.name||card.student||card.studentId]]:[]));
  const rows=printQueueEntries({entries});
  const anySelected=rows.some(([id])=>state.selected.has(id));
  const controls='<div class="row" style="gap:8px;flex-wrap:wrap">'+
    '<label>인쇄할 반 <select onchange="BT.filterPrint(\'printClass\',this.value)">'+opt('','전체 반',state.printClass)+
    sortedClasses().map(cls=>opt(cls.id,cls.name,state.printClass)).join('')+'</select></label>'+
    '<label>인쇄할 학생 <select onchange="BT.filterPrint(\'printStudent\',this.value)">'+opt('','전체 학생',state.printStudent)+
    [...students].map(([id,name])=>opt(id,name,state.printStudent)).join('')+'</select></label>'+
    '<label><input id="btSelectVisible" type="checkbox" '+(rows.length?'':'disabled ')+
    (rows.length&&rows.every(([id])=>state.selected.has(id))?'checked ':'')+
    'onchange="BT.selectVisible(this.checked)"> 표시된 책갈피 전체 선택</label></div>';
  const list=rows.map(([id,card])=>'<p><label><input type="checkbox" data-output-id="'+esc(id)+'" '+
    (state.selected.has(id)?'checked ':'')+'onchange="BT.select('+esc(JSON.stringify(id))+',this.checked)"> '+
    esc([studentById(card.studentId)?.name||card.student||'교재용',card.courseName,card.book].filter(Boolean).join(' · '))+
    '</label> '+btn('삭제','BT.remove('+JSON.stringify(id)+')')+'</p>').join('');
  return '<section id="btOutputArchive" class="card" style="padding:12px"><h3>출력 보관함 <span class="badge gray">'+entries.length+'건</span></h3>'+
    '<p role="status">'+esc(state.outputNotice||'')+'</p>'+controls+
    (list||'<p>표시할 책갈피가 없습니다.</p>')+
    '<div class="row">'+btn('선택 카드 인쇄 미리보기','BT.printAdaptive()')+
    btn('선택 삭제','BT.removeOutput(false)',!anySelected)+
    btn('전체 비우기','BT.removeOutput(true)',!entries.length)+'</div></section>';
}
function printDetails(id,record,progress){
  const tracks=progress?.tracks||[];
  const trackId=id.startsWith('track_')?id.slice('track_'.length):'';
  const matches=trackId?tracks.filter(track=>track.id===trackId):
    tracks.filter(track=>track.courseId===record.course&&norm(track.book)===norm(record.book));
  const track=matches.length===1?matches[0]:null;
  const name=courseById(track?.courseId||record.course)?.name||record.courseName||'';
  const term=bookTrackerAreas.courseKey(name).match(/^bm-([em])(\d)-(\d)$/);
  const dates=track||record;
  return {...record,ink:palette[record.color],book:track?.book||record.book,
    courseName:term?(term[1]==='e'?'초':'중')+term[2]+'-'+term[3]:name.replace(/^\[(?:초등|중등|고등)\]\s*/,''),
    student:record.textbookId&&!record.studentId?'':studentById(record.studentId)?.name||record.student||'',
    startDate:dates.startDate||'',targetDate:dates.targetDate||''};
}
function openPrintWindow(){
  const popup=window.open('','_blank');
  if(!popup){alert('팝업을 허용하세요.');return null;}
  popup.document.write('<!doctype html><html lang="ko"><meta charset="utf-8"><title>책갈피 인쇄 미리보기</title><body></body></html>');
  popup.document.close();
  popup.document.body.textContent='책갈피를 준비하고 있습니다.';
  return popup;
}
function printError(popup,message){
  if(popup&&!popup.closed)popup.document.body.textContent=message;
}
async function renderPrintWindow(popup,records,warning='',confirmation){
  try{
    const ids=new Set(records.map(([,record])=>record.studentId).filter(Boolean));
    const [progress,resolved]=await Promise.all([
      Promise.all([...ids].map(async id=>[id,(await fsdb.collection('practiceProgress').doc(id).get()).data()])),
      Promise.all(records.map(async ([id,record])=>[id,await getCardRows(record)])),
    ]);
    const byStudent=new Map(progress);
    const printable=resolved.map(([id,record])=>printDetails(id,record,byStudent.get(record.studentId)));
    if(popup.closed)return;
    await bookTrackerPrint.render(popup.document,printable,{onPrint:()=>{
      if(confirmation)confirmation.hidden=false;
      popup.print();
    },warning});
    if(confirmation)popup.document.querySelector('.bt-print-controls').append(confirmation);
  }catch(error){printError(popup,error.message||'책갈피를 불러오지 못했습니다.');}
}
function openPrint(records,completion){
  if(!records.length)return alert('출력할 카드 또는 학습 영역을 선택하세요.');
  const popup=openPrintWindow();
  if(popup)return renderPrintWindow(popup,records,'',completion?.(popup.document));
}
async function printTrackTargets(targets,popup,queue=false){
  const key=queue?queueKey():'';
  const report=message=>queue?refreshQueueBar(message,true):printError(popup,message);
  if(!targets.length){report('인쇄할 교재가 없습니다.');return;}
  try{
    const {records,pending}=await generateTrackCards(targets);
    const warning=pending.length?'승인 소분이 없어 인쇄를 보류한 교재 '+pending.length+'건: '+
      [...new Set(pending.map(track=>track.book))].join(', '):'';
    if(!records.length){report(warning||'인쇄할 교재가 없습니다.');return;}
    if(queue){
      const added=await changeQueue(entries=>{
        const ids=new Set(entries.map(entry=>entry.id));
        const fresh=records.filter(([id])=>!ids.has(id));
        return {entries:[...entries,...fresh.map(([id])=>({id,token:crypto.randomUUID()}))],count:fresh.length};
      },key);
      refreshQueueBar('인쇄 대기함에 담았습니다. '+added+'건 추가.'+
        (records.length>added?' 이미 담긴 항목 '+(records.length-added)+'건.':'')+(warning?' '+warning:''));
      if(added)showActionToast('인쇄 대기함에 담았습니다');
      return;
    }
    await renderPrintWindow(popup,records,warning);
  }catch(error){report('책갈피를 준비하지 못했습니다. '+error.message);}
}
const queuePrefix='mnm_bookmark_print_queue_v1:';
const queueState={key:'',open:false,selected:new Set(),message:'',error:false};
function queueKey(){
  const user=fauth.currentUser;
  return session?.mode==='director'&&user?queuePrefix+user.uid:'';
}
function readQueue(key){
  if(!key)throw new Error('원장 계정으로 다시 로그인해 주세요.');
  const entries=JSON.parse(localStorage.getItem(key)||'[]');
  if(!Array.isArray(entries)||entries.some(entry=>typeof entry?.id!=='string'||typeof entry.token!=='string'))
    throw new Error('대기함 데이터를 읽을 수 없습니다.');
  // Keep the latest print token if older storage contains the same card twice.
  return [...new Map(entries.map(entry=>[entry.id,entry])).values()];
}
async function changeQueue(update,key=queueKey()){
  const write=()=>{
    if(!key||key!==queueKey())throw new Error('원장 계정으로 다시 로그인해 주세요.');
    const {entries,count}=update(readQueue(key));
    if(count){
      try{localStorage.setItem(key,JSON.stringify(entries));}
      catch{throw new Error('인쇄 대기함에 저장하지 못했습니다. 브라우저 저장 공간 또는 권한을 확인해 주세요.');}
    }
    return count;
  };
  return navigator.locks?navigator.locks.request(key,write):write();
}
function removeQueueEntries(entries,key){
  const tokens=new Map(entries.map(({id,token})=>[id,token]));
  return changeQueue(current=>{
    const kept=current.filter(({id,token})=>tokens.get(id)!==token);
    return {entries:kept,count:current.length-kept.length};
  },key);
}
async function clearQueuedEntries(entries,key,printed=false){
  const count=await removeQueueEntries(entries,key);
  if(key===queueKey()){
    for(const {token} of entries)queueState.selected.delete(token);
    refreshQueueBar(printed?'인쇄 완료 '+count+'건을 대기함에서 정리했습니다.':'인쇄 대기함에서 '+count+'건을 제거했습니다.');
  }
  return count;
}
function confirmQueueRemoval(title,select){
  const key=queueKey();
  try{
    const entries=readQueue(key).filter(select);
    if(!entries.length)return refreshQueueBar('삭제할 책갈피를 선택하세요.',true);
    openConfirm(title,'인쇄 대기함에서 '+entries.length+'건을 제거할까요?',async()=>{
      try{await clearQueuedEntries(entries,key);}
      catch(error){refreshQueueBar(error.message,true);}
    });
  }catch(error){refreshQueueBar(error.message,true);}
}
function queueLabel(card){
  if(!card)return '저장된 책갈피를 찾을 수 없음';
  return [studentById(card.studentId)?.name||card.student,courseById(card.course)?.name||card.courseName,card.book]
    .filter(Boolean).join(' · ');
}
function refreshQueueBar(message,error=false){
  if(message!==undefined){queueState.message=message;queueState.error=error;}
  const bar=document.getElementById('btPrintQueue');
  if(bar)bar.outerHTML=window.renderBookmarkQueueBar();
  syncQueueButtons();
  if(error&&message)showActionToast(message,{error:true});
}
window.renderBookmarkQueueBar=function(){
  const key=queueKey();
  if(!key)return '';
  if(queueState.key!==key)Object.assign(queueState,{key,open:false,selected:new Set(),message:'',error:false});
  let entries;
  try{entries=readQueue(key);}
  catch(error){return '<section id="btPrintQueue" role="status">인쇄 대기함을 열 수 없습니다. '+esc(error.message)+'</section>';}
  const activeTokens=new Set(entries.map(({token})=>token));
  for(const token of queueState.selected)if(!activeTokens.has(token))queueState.selected.delete(token);
  const cards=data().cards||{};
  const anySelected=entries.some(({token})=>queueState.selected.has(token));
  const rows=queueState.open?entries.map(({id,token})=>
    '<div class="row" style="justify-content:space-between;gap:8px"><label><input type="checkbox" data-queue-token="'+esc(token)+'" '+
      (queueState.selected.has(token)?'checked ':'')+'onchange="BT.selectQueued(this)"> '+
      esc(queueLabel(cards[id]))+'</label>'+btn('대기함에서 삭제','BT.removeQueued('+JSON.stringify(token)+')')+'</div>').join(''):'';
  return '<section id="btPrintQueue" class="card" style="padding:10px 12px;margin-bottom:12px">'+
    '<button class="btn sm outline" aria-expanded="'+queueState.open+'" onclick="BT.toggleQueue()">인쇄 대기함 '+entries.length+'건</button>'+
    '<span role="status" style="margin-left:8px;'+(queueState.error?'color:#9c2828':'')+'">'+esc(queueState.message)+'</span>'+
    (queueState.open?'<div style="margin-top:8px">'+(rows?
      '<div style="display:grid;gap:4px;max-height:270px;overflow:auto">'+rows+'</div>':
      '<p>인쇄 대기 중인 책갈피가 없습니다.</p>')+'<div class="row" style="margin-top:8px;gap:8px">'+
      btn('선택 인쇄','BT.printQueued(false)',!anySelected)+btn('전체 인쇄','BT.printQueued(true)',!entries.length)+
      btn('선택 삭제','BT.removeQueuedList(false)',!anySelected)+btn('전체 비우기','BT.removeQueuedList(true)',!entries.length)+
      '</div></div>':'')+'</section>';
};
window.addEventListener('storage',event=>{if(event.key===null||event.key===queueKey())refreshQueueBar();});
window.addEventListener('pageshow',event=>{if(event.persisted)refreshQueueBar();});

function queueButton(label,action,options){
  return '<button class="btn sm outline" type="button" data-bookmark-queue="'+esc(JSON.stringify(options))+
    '" data-queue-label="'+esc(label)+'" aria-pressed="false" onclick="'+esc('BT.useQueueButton(this,()=>'+action+')')+'">'+
    esc(label)+'</button>';
}
function studentTrackTargets(student){
  return (db.practiceProgress[student.id]?.tracks||[]).filter(track=>track.id&&!track.done).map(track=>({student,track}));
}
function tracksInBundle(targets,courseId,books){
  const titles=new Set(books.map(norm));
  return targets.filter(({track})=>track.courseId===courseId&&titles.has(norm(track.book)));
}
function selectedClassTracks(form,clsId){
  const ids=new Set(new FormData(form).getAll('track'));
  return classTrackTargets(classById(clsId)).filter(target=>ids.has(targetKey(target)));
}
function queueButtonTargets(button){
  const {kind,stuId,trackId,clsId,bundleIndex}=JSON.parse(button.dataset.bookmarkQueue);
  if(kind==='selection')return {targets:selectedClassTracks(button.form,clsId)};
  if(kind==='bundle'){
    const {courseId,bundle}=selectedBulkTrackBundle(clsId);
    return {targets:bundle?tracksInBundle(classTrackTargets(classById(clsId)),courseId,bundle):[]};
  }
  if(kind==='track'){
    const student=studentById(stuId);
    return {targets:student?studentTrackTargets(student).filter(({track})=>track.id===trackId):[]};
  }
  const single=kind==='registerStudent';
  const {courseId,bundle}=single?selectedStudentTrackBundle(stuId,bundleIndex):selectedBulkTrackBundle(clsId);
  if(!courseId||!bundle)return {targets:[]};
  const students=(single?[stuId]:classById(clsId)?.studentIds||[]).map(studentById).filter(Boolean);
  const missing=students.some(({id})=>bundle.some(book=>
    !(db.practiceProgress[id]?.tracks||[]).some(track=>track.courseId===courseId&&track.book===book)));
  return {targets:tracksInBundle(students.flatMap(studentTrackTargets),courseId,bundle),missing};
}
function queueButtonStatus(button,findExisting,entries){
  const {targets,missing}=queueButtonTargets(button);
  const ids=new Set(targets.map(target=>findExisting(target)||'track_'+target.track.id));
  const queued=[...ids].flatMap(id=>entries.has(id)?[entries.get(id)]:[]);
  return {queued,complete:queued.length>0&&queued.length===ids.size&&!missing};
}
function syncQueueButtons(){
  const buttons=document.querySelectorAll('[data-bookmark-queue]');
  if(!buttons.length)return;
  let entries=new Map();
  try{entries=new Map(readQueue(queueKey()).map(entry=>[entry.id,entry]));}
  catch{/* Queue toolbar reports storage read errors. */}
  const findExisting=savedTrackLookup(data().cards||{});
  for(const button of buttons){
    const {queued,complete}=queueButtonStatus(button,findExisting,entries);
    button.setAttribute('aria-pressed',complete?'true':queued.length?'mixed':'false');
    button.title=complete?'대기함에서 빼려면 다시 누르세요.':'';
    button.textContent=complete?'✓ 담기 완료':button.dataset.queueLabel+(queued.length?' ('+queued.length+'건 담김)':'');
  }
}

function addPrintConfirmation(doc,entries,listName,onComplete){
  const panel=doc.createElement('section');
  panel.hidden=true;
  panel.style.marginTop='12px';
  const heading=doc.createElement('p');
  heading.textContent='실제로 인쇄된 항목만 선택해 주세요. 인쇄를 취소했거나 실패한 항목은 '+listName+'에 남겨 두세요.';
  const selectAll=doc.createElement('button');
  selectAll.textContent='모든 항목 선택';
  const done=doc.createElement('button');
  done.textContent='인쇄 완료 처리';
  const status=doc.createElement('p');
  status.setAttribute('role','status');
  const fields=entries.map(entry=>{
    const row=doc.createElement('div'), label=doc.createElement('label'), input=doc.createElement('input');
    input.type='checkbox';
    label.append(input,' '+entry.label);
    row.append(label);
    return {entry,input,row};
  });
  selectAll.onclick=()=>{for(const {input} of fields)if(!input.disabled)input.checked=true;};
  done.onclick=async()=>{
    const confirmed=fields.filter(({input})=>input.checked&&!input.disabled);
    if(!confirmed.length){status.textContent='인쇄를 마친 책갈피를 선택해 주세요.';return;}
    if(!doc.defaultView.confirm('인쇄가 끝난 '+confirmed.length+'건을 '+listName+'에서 제거할까요?'))return;
    done.disabled=true;
    try{
      const count=await onComplete(confirmed.map(({entry})=>entry));
      for(const {input} of confirmed){input.disabled=true;input.checked=false;}
      status.textContent=count+'건의 인쇄 완료를 확인했습니다.';
    }catch(error){status.textContent=listName+' 목록을 갱신하지 못했습니다. '+error.message;}
    finally{done.disabled=false;}
  };
  panel.append(heading,...fields.map(({row})=>row),selectAll,done,status);
  return panel;
}
function classTrackTargets(cls){
  const students=new Set(cls?.studentIds||[]);
  return currentTrackTargets().filter(({student})=>students.has(student.id));
}
function printSelection(){
  return currentSubState.bookmarkPrintSelection ||= new Set();
}
function targetKey({student,track}){
  return JSON.stringify([student.id,track.id]);
}
const BT=window.BT={
openPrintWindow,
printError,
printAssignedTracks:printTrackTargets,
queueButton,
syncQueueButtons,
async useQueueButton(button,add){
  if(button.disabled)return;
  const key=queueKey();
  const askedToRemove=button.getAttribute('aria-pressed')==='true';
  button.disabled=true;
  button.setAttribute('aria-busy','true');
  try{
    const entries=new Map(readQueue(key).map(entry=>[entry.id,entry]));
    const {queued,complete}=queueButtonStatus(button,savedTrackLookup(data().cards||{}),entries);
    if(complete&&askedToRemove){
      await clearQueuedEntries(queued,key);
    }else if(complete){
      refreshQueueBar('이미 대기함에 담긴 책갈피입니다.');
    }else await add();
  }catch(error){refreshQueueBar(error.message,true);}
  finally{
    button.disabled=false;
    button.removeAttribute('aria-busy');
    syncQueueButtons();
  }
},
queueError(message){refreshQueueBar(message,true);},
toggleQueue(){queueState.open=!queueState.open;refreshQueueBar();},
selectQueued(input){
  const token=input.dataset.queueToken;
  if(input.checked)queueState.selected.add(token);else queueState.selected.delete(token);
  const bar=document.getElementById('btPrintQueue');
  const print=bar?.querySelector('button[onclick="BT.printQueued(false)"]');
  const remove=bar?.querySelector('button[onclick="BT.removeQueuedList(false)"]');
  const anySelected=Boolean(bar?.querySelector('[data-queue-token]:checked'));
  if(print)print.disabled=!anySelected;
  if(remove)remove.disabled=!anySelected;
},
removeQueued(token){
  confirmQueueRemoval('인쇄 대기함 삭제',entry=>entry.token===token);
},
removeQueuedList(all){
  confirmQueueRemoval(all?'인쇄 대기함 전체 비우기':'인쇄 대기함 선택 삭제',entry=>all||queueState.selected.has(entry.token));
},
async printQueued(all){
  const key=queueKey();
  let entries;
  try{entries=readQueue(key).filter(entry=>all||queueState.selected.has(entry.token));}
  catch(error){refreshQueueBar(error.message,true);return;}
  if(!entries.length){refreshQueueBar('인쇄할 책갈피를 선택하세요.',true);return;}
  const popup=openPrintWindow();
  if(!popup)return;
  try{
    const snapshot=await fsdb.collection('meta').doc('settings').get({source:'server'});
    if(popup.closed)return;
    if(key!==queueKey())throw new Error('원장 계정으로 다시 로그인해 주세요.');
    const cards=snapshot.data()?.bookTrackerV1?.cards||{};
    const available=entries.filter(({id})=>Object.hasOwn(cards,id));
    const missing=entries.length-available.length;
    if(!available.length)throw new Error('저장된 책갈피를 찾을 수 없습니다. 대기함에 항목이 남아 있습니다.');
    const panel=addPrintConfirmation(popup.document,available.map(entry=>({...entry,label:queueLabel(cards[entry.id])})),
      '인쇄 대기함',confirmed=>clearQueuedEntries(confirmed,key,true));
    await renderPrintWindow(popup,available.map(({id})=>[id,cards[id]]),missing?
      '저장된 책갈피를 찾을 수 없는 '+missing+'건은 대기함에 남겨 두었습니다.':'',panel);
  }catch(error){printError(popup,error.message||'책갈피를 불러오지 못했습니다.');}
},
printStudentTracks(stuId,tracks,popup,queue=false){
  const student=studentById(stuId);
  return printTrackTargets(student?tracks.map(track=>({student,track})):[],popup,queue);
},
printTrack(stuId,trackId,queue=false){
  const target=currentTrackTargets().find(({student,track})=>student.id===stuId&&track.id===trackId);
  if(!target)return alert('이 교재 배정을 찾을 수 없습니다.');
  if(queue)return printTrackTargets([target],null,true);
  const popup=openPrintWindow();
  if(popup)return printTrackTargets([target],popup);
},
printClassBundle(clsId,courseId,books,queue=false){
  const targets=tracksInBundle(classTrackTargets(classById(clsId)),courseId,books);
  if(!targets.length)return alert('이 묶음으로 배정된 교재가 없습니다.');
  if(queue)return printTrackTargets(targets,null,true);
  const popup=openPrintWindow();
  if(popup)return printTrackTargets(targets,popup);
},
selectClassTrack(input){
  const selection=printSelection();
  if(input.checked)selection.add(input.value);else selection.delete(input.value);
},
selectTrackGroup(input,scope){
  for(const item of input.closest(scope).querySelectorAll('input[name="track"]')){
    item.checked=input.checked;
    BT.selectClassTrack(item);
  }
},
printClassSelection(form,clsId,queue=false){
  const targets=selectedClassTracks(form,clsId);
  if(!targets.length)return alert('인쇄할 학생과 교재를 선택하세요.');
  if(queue)return printTrackTargets(targets,null,true);
  const popup=openPrintWindow();
  if(popup)return printTrackTargets(targets,popup);
},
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
  const template=approvedTemplate(data(),state.course,state.book);
  if(!template)return alert('이 과정의 승인 영역을 먼저 불러오세요.');
  return openPrint([['',{...template,studentId:state.student}]]);
},
printAdaptive(){
  const records=printQueueEntries().filter(([id])=>state.selected.has(id));
  const entries=outputSnapshot(records), key=queueKey();
  return openPrint(records,doc=>addPrintConfirmation(doc,entries,'출력 보관함',confirmed=>hideOutputEntries(confirmed,key)));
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
async queue(){
  const target=currentTrackTargets().find(({student,track})=>
    student.id===state.student&&track.courseId===state.course&&norm(track.book)===norm(state.book));
  if(!target)return alert('이 교재가 배정된 학생을 선택하세요.');
  const key=queueKey();
  try{
    const {selected,pending}=await generateTrackCards([target]);
    if(pending.length)return alert('이 과정의 승인 영역을 먼저 불러오세요.');
    await updateOutputArchive(selected.map(id=>({id})),false,key);
    state.printClass='';
    state.printStudent=state.student;
    state.selected=new Set(selected);
    state.outputNotice='';
    state.approvedNotice='학생 책갈피를 출력 보관함에서 선택했습니다.';
  }catch(error){state.approvedNotice='책갈피 생성 실패 · '+error.message;}
  render();
},
filterPrint(field,value){
  state[field]=value;
  if(field==='printClass')state.printStudent='';
  state.selected.clear();
  render();
},
selectVisible(checked){
  for(const [id] of printQueueEntries())checked?state.selected.add(id):state.selected.delete(id);
  render();
},
select(id,v){
  v?state.selected.add(id):state.selected.delete(id);
  const all=document.getElementById('btSelectVisible');
  const rows=printQueueEntries();
  if(all){
    all.checked=rows.length>0&&rows.every(([key])=>state.selected.has(key));
    all.indeterminate=!all.checked&&rows.some(([key])=>state.selected.has(key));
  }
  const remove=document.querySelector('#btOutputArchive button[onclick="BT.removeOutput(false)"]');
  if(remove)remove.disabled=!rows.some(([key])=>state.selected.has(key));
},
remove(id){
  confirmOutputRemoval(outputEntries().filter(([key])=>key===id),'출력 보관함 삭제');
},
removeOutput(all){
  confirmOutputRemoval(all?outputEntries():printQueueEntries().filter(([id])=>state.selected.has(id)),
    all?'출력 보관함 전체 비우기':'출력 보관함 선택 삭제');
},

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
    ? '선택 과정 승인 영역 '+bookTrackerAreas.rowsFor(snapshot,bookTrackerAreas.courseKeyForRecord(courseById(state.course))).length+'개'
    : '저장된 승인 영역 '+(snapshot?.courses.reduce((total,course)=>total+bookTrackerAreas.rowsFor(snapshot,course.id).length,0)??0)+'개';
  const approvalPanel='<h2>완북공작소</h2><section class="card" style="padding:12px"><h3>학년·학기 공통 책갈피 소분</h3>'+
    '<label>승인 영역 JSON 불러오기 <input type="file" accept=".json,application/json" onchange="BT.importApprovedAreas(this)"></label>'+
    '<p role="status">'+esc(state.approvedNotice||'')+'</p><p>'+summary+'</p></section>';
  const printQueue=renderPrintQueue();
  if(!courses.length)return approvalPanel+
    '<p>학생별 책갈피를 생성하려면 커리큘럼 설정에 과정을 등록해 주세요.</p>'+printQueue;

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
    '</select></p>'+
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
window.renderClassBookmarkPrint=function(cls){
  const groups=new Map();
  const selection=printSelection();
  for(const target of classTrackTargets(cls)){
    const {student,track}=target;
    if(!groups.has(student.id))groups.set(student.id,{student,tracks:[]});
    const value=targetKey(target);
    groups.get(student.id).tracks.push('<label style="display:block"><input type="checkbox" name="track" value="'+esc(value)+
      '" onchange="BT.selectClassTrack(this)" '+(selection.has(value)?'checked':'')+'> '+
      esc(track.book)+' · '+esc(courseById(track.courseId)?.name||'과정 미상')+'</label>');
  }
  return '<details style="margin-top:12px" '+(currentSubState.bookmarkPrintOpen?'open':'')+
    ' ontoggle="if(this.isConnected)currentSubState.bookmarkPrintOpen=this.open"><summary>학생·교재 선택 인쇄</summary>'+
    (!groups.size?'<p>배정된 진행 교재가 없습니다.</p>':
      '<form onchange="BT.syncQueueButtons()" onsubmit="event.preventDefault();'+esc('BT.printClassSelection(this,'+JSON.stringify(cls.id)+')')+'">'+
      '<p><label><input type="checkbox" onchange="BT.selectTrackGroup(this,\'form\')"> 반 전체 교재 선택</label></p>'+
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px;max-height:310px;overflow:auto">'+
      [...groups.values()].map(({student,tracks})=>
        '<fieldset style="min-width:0;border:1px solid var(--line);border-radius:6px"><legend><label>'+
        '<input type="checkbox" onchange="BT.selectTrackGroup(this,\'fieldset\')"> '+esc(student.name)+' 전체 교재</label></legend>'+
        tracks.join('')+'</fieldset>').join('')+
      '</div><div class="row" style="gap:8px;margin-top:8px"><button class="btn sm gold" type="submit" aria-label="선택한 교재 책갈피 인쇄">선택한 교재 바로 인쇄</button>'+
      queueButton('선택한 교재 대기함에 담기','BT.printClassSelection(this.form,'+JSON.stringify(cls.id)+',true)',
        {kind:'selection',clsId:cls.id})+'</div></form>')+'</details>';
};
BT.reset=function(){state.course='';state.book='';state.draft=null;render();};
window.BTcourse=()=>state.course;
BT.pending=function(){
  const tracker=data();
  const findExisting=savedTrackLookup(tracker.cards||{});
  return currentTrackTargets().filter(target=>!findExisting(target)&&!approvedTemplate(tracker,target.track.courseId,target.track.book))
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
