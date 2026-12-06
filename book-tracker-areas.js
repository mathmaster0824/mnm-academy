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

  return {courseKey,courseKeyForRecord,readApproved,rowsFor};
})();
