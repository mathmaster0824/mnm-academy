/* The approved-only JSON exported by mnm-preview is independent of the TYPE/SKILL catalog. */
const bookTrackerAreas = (() => {
  const high = {
    '공수1':'bm-h-common1','공통수학1':'bm-h-common1','공수2':'bm-h-common2','공통수학2':'bm-h-common2',
    '대수':'bm-h-algebra','미적분1':'bm-h-calculus1','확통':'bm-h-probability','확률과통계':'bm-h-probability'
  };
  const idPattern = /^[a-zA-Z0-9_:-]{1,100}$/;
  const validId = id => typeof id==='string' && idPattern.test(id);
  const validName = name => typeof name==='string' && name.trim()===name && name.length>0 && name.length<=120 && !/[\r\n]/.test(name);
  const compact = value => String(value||'').replace(/[ⅠⅡ]/g,c=>c==='Ⅰ'?'1':'2').normalize('NFKC')
    .replace(/^\[(?:초등|중등|고등)\]\s*/, '').replace(/\s/g,'').replace(/[–—−]/g,'-');

  function courseKey(name, grade='', semester='') {
    const course = compact(name);
    const academic = course.match(/^([초중])(?:등학교|학교|등)?([1-6])(?:학년)?[-·]?([12])(?:학기)?$/);
    if (academic) return 'bm-'+(academic[1]==='초'?'e':'m')+academic[2]+'-'+academic[3];
    if (Object.hasOwn(high,course)) return high[course];
    const level = compact(grade).match(/^([초중])(?:등학교|학교|등)?([1-6])(?:학년)?$/);
    const term = compact(semester).match(/^([12])(?:학기)?$/);
    return level&&term ? 'bm-'+(level[1]==='초'?'e':'m')+level[2]+'-'+term[1] : '';
  }

  function courseKeyForRecord(course) {
    const key = courseKey(course?.name);
    if (key || compact(course?.name)!=='미적분') return key;

    // The legacy name is shared by courses with different scopes.
    const units = new Set((course.steps||[]).map(step =>
      compact(String(step?.name||step||'').split('>')[0]).replace(/^unit\d+\./i,'')));
    const calculusOneUnits = ['함수의극한과연속','미분','적분'];
    return units.size===calculusOneUnits.length && calculusOneUnits.every(unit=>units.has(unit))
      ? high['미적분1'] : '';
  }

  function readApproved(input) {
    if (input?.schemaVersion!==1 || input.dataset!=='mnm-bookmark-areas-approved' ||
        !validId(input.seedRevision) || !Array.isArray(input.courses) || !input.courses.length || input.courses.length>30) {
      throw new Error('책갈피 검수 페이지의 승인 영역 JSON을 선택해주세요.');
    }
    const ids = new Set();
    function claim(id,parent) {
      if (!validId(id) || ids.has(id) || (parent && !id.startsWith(parent+'-'))) throw new Error('학습 영역 또는 단원 ID를 확인해주세요.');
      ids.add(id);
    }
    const courses = input.courses.map(course => {
      if (!validName(course?.name) || courseKey(course.name)!==course.id || !Array.isArray(course.units) || !course.units.length ||
          typeof course.curriculumVerified!=='boolean' || typeof course.textbookVerified!=='boolean') {
        throw new Error('학년·학기 또는 과정 구성이 올바르지 않습니다.');
      }
      claim(course.id);
      const unitOrders = new Set();
      const units = course.units.map(unit => {
        claim(unit?.id,course.id);
        if (!validName(unit.name) || !Number.isInteger(unit.order) || unit.order<1 || unitOrders.has(unit.order) ||
            !Array.isArray(unit.areas) || !unit.areas.length) throw new Error('대단원 이름과 순서를 확인해주세요.');
        unitOrders.add(unit.order);
        const areaOrders = new Set();
        const areas = unit.areas.map(area => {
          claim(area?.id,unit.id);
          if (area.status!=='approved' || !validName(area.name) || !Number.isInteger(area.order) || area.order<1 ||
              areaOrders.has(area.order) || !Array.isArray(area.typeIds) || !area.typeIds.every(validId) ||
              new Set(area.typeIds).size!==area.typeIds.length) throw new Error('승인된 학습 영역과 순서만 포함해야 합니다.');
          areaOrders.add(area.order);
          return {id:area.id,name:area.name,order:area.order,status:'approved',typeIds:[...area.typeIds]};
        }).sort((a,b)=>a.order-b.order);
        return {id:unit.id,name:unit.name,order:unit.order,areas};
      }).sort((a,b)=>a.order-b.order);
      return {id:course.id,name:course.name,curriculumVerified:course.curriculumVerified,textbookVerified:course.textbookVerified,units};
    });
    return {schemaVersion:1,dataset:input.dataset,seedRevision:input.seedRevision,courses};
  }

  function rowsFor(snapshot, id) {
    const course = snapshot?.courses?.find(item=>item.id===id);
    return course?.units.flatMap(unit=>unit.areas.filter(area=>area.status==='approved').map(area=>({
      unit:unit.name,name:area.name,label:area.name,range:'',unitId:unit.id,areaId:area.id,typeIds:[...area.typeIds],
    }))) || [];
  }

  // Published revisions remain available so previously issued cards can be reprinted.
  const grade3Approved = readApproved({
    schemaVersion:1, dataset:'mnm-bookmark-areas-approved', seedRevision:'e3-20261209',
    courses:[
      {id:"bm-e3-1", name:"초3-1", curriculumVerified:false, textbookVerified:false, units:[
        {id:"bm-e3-1-u01", name:"덧셈과 뺄셈", order:1, areas:[
          {id:"bm-e3-1-u01-a01", name:"받아올림 없는 덧셈", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u01-a02", name:"받아올림 있는 덧셈", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u01-a03", name:"받아내림 없는 뺄셈", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u01-a04", name:"받아내림 있는 뺄셈", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u01-a05", name:"활용", order:5, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-1-u02", name:"평면도형", order:2, areas:[
          {id:"bm-e3-1-u02-a01", name:"선분·직선·반직선", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u02-a02", name:"각과 직각", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u02-a03", name:"직각삼각형", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u02-a04", name:"직사각형", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u02-a05", name:"정사각형", order:5, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-1-u03", name:"나눗셈", order:3, areas:[
          {id:"bm-e3-1-u03-a01", name:"나눗셈의 뜻", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u03-a02", name:"곱셈과 나눗셈의 관계", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u03-a03", name:"나눗셈 계산", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u03-a04", name:"활용", order:4, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-1-u04", name:"곱셈", order:4, areas:[
          {id:"bm-e3-1-u04-a01", name:"올림 없음", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u04-a02", name:"올림 한 번", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u04-a03", name:"올림 두 번", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u04-a04", name:"활용", order:4, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-1-u05", name:"길이와 시간", order:5, areas:[
          {id:"bm-e3-1-u05-a01", name:"mm와 cm", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u05-a02", name:"m와 km", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u05-a03", name:"길이 어림", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u05-a04", name:"초와 분", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u05-a05", name:"시간 계산", order:5, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-1-u06", name:"분수와 소수", order:6, areas:[
          {id:"bm-e3-1-u06-a01", name:"분수의 뜻", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u06-a02", name:"단위분수", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u06-a03", name:"분수의 크기 비교", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u06-a04", name:"소수의 뜻", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-1-u06-a05", name:"소수의 크기 비교", order:5, status:"approved", typeIds:[]},
        ]},
      ]},
      {id:"bm-e3-2", name:"초3-2", curriculumVerified:false, textbookVerified:false, units:[
        {id:"bm-e3-2-u01", name:"곱셈", order:1, areas:[
          {id:"bm-e3-2-u01-a01", name:"세 자리×한 자리", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u01-a02", name:"한 자리×두 자리", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u01-a03", name:"두 자리×두 자리", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u01-a04", name:"어림셈", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u01-a05", name:"활용", order:5, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-2-u02", name:"나눗셈", order:2, areas:[
          {id:"bm-e3-2-u02-a01", name:"두 자리÷한 자리", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u02-a02", name:"세 자리÷한 자리", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u02-a03", name:"몫과 나머지", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u02-a04", name:"검산", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u02-a05", name:"활용", order:5, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-2-u03", name:"원", order:3, areas:[
          {id:"bm-e3-2-u03-a01", name:"중심·반지름·지름", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u03-a02", name:"원의 성질", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u03-a03", name:"컴퍼스", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u03-a04", name:"원의 활용", order:4, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-2-u04", name:"분수", order:4, areas:[
          {id:"bm-e3-2-u04-a01", name:"분수로 나타내기", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u04-a02", name:"진분수·가분수·대분수", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u04-a03", name:"분수의 변환", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u04-a04", name:"크기 비교", order:4, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-2-u05", name:"들이와 무게", order:5, areas:[
          {id:"bm-e3-2-u05-a01", name:"L와 mL", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u05-a02", name:"들이 계산", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u05-a03", name:"kg·g·t", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u05-a04", name:"무게 계산", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u05-a05", name:"어림과 측정", order:5, status:"approved", typeIds:[]},
        ]},
        {id:"bm-e3-2-u06", name:"그림그래프", order:6, areas:[
          {id:"bm-e3-2-u06-a01", name:"자료 수집", order:1, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u06-a02", name:"자료 정리", order:2, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u06-a03", name:"그래프 읽기", order:3, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u06-a04", name:"그래프 그리기", order:4, status:"approved", typeIds:[]},
          {id:"bm-e3-2-u06-a05", name:"자료 해석", order:5, status:"approved", typeIds:[]},
        ]},
      ]},
    ],
  });

  return {courseKey,courseKeyForRecord,readApproved,rowsFor,grade3Approved};
})();
