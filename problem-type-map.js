'use strict';
/* 문항 ID → 공통 유형 연결표(원장 확정분만, 정답 없음). 최상위라이트 중2-2 713문항 = 유형 연결 702 + 별도 관리 11.
 * 이미 등록된 문항에는 비어 있는 유형 칸만 채운다. 원장이 정한 유형이 있으면 건드리지 않는다. */
(function(root){
  const Y=(typeof require!=='undefined'&&typeof module!=='undefined')?require('./problem-types.js'):root.MnmProblemTypes;
  const LINKS={
    'M2-2-U01-T01':'01-S:1-17,19-36 01-T:1-5 02-T:17',
    'M2-2-U01-T02':'01-S:37-53 01-T:6-7 04-F:52',
    'M2-2-U01-T03':'01-S:54-68 01-T:8-10 02-A:16',
    'M2-2-U01-T04':'01-S:69-88,95-96 01-T:11-14',
    'M2-2-U02-T01':'02-A:1-15 02-T:1,3-5',
    'M2-2-U02-T02':'02-A:17-29 02-T:2,13 03-D:61',
    'M2-2-U02-T03':'02-B:1-6,10-13,15-18,20-25 02-T:9-12',
    'M2-2-U02-T04':'02-B:26-52 02-T:7-8,14-16',
    'M2-2-U02-T05':'01-S:97-104 01-T:17-18 02-A:30-50 02-B:7-9,14,19 02-T:6,18 03-T:9-10 04-F:83',
    'M2-2-U03-T01':'03-C:1-3,6-8 03-E:10',
    'M2-2-U03-T02':'03-C:4-5,25 03-T:6',
    'M2-2-U03-T03':'03-C:9-24,26-36,40-44 03-E:21-27 03-T:1,5,23 04-F:50,59-60,62-63,74-75,94-95 04-T:12',
    'M2-2-U03-T04':'03-C:37-39 03-D:1-10,28-42 03-T:2-4,16,18',
    'M2-2-U03-T05':'03-D:43-60,62-64 03-T:11,13-15,17',
    'M2-2-U03-T06':'03-D:11-27 03-T:7-8 04-F:51',
    'M2-2-U03-T07':'03-D:65-87 03-T:20 04-F:49',
    'M2-2-U03-T08':'03-E:1-9,11-20,28 03-T:12,19,22,24-30',
    'M2-2-U04-T01':'04-F:1-2,6-7,13-25 04-T:1-2',
    'M2-2-U04-T02':'04-F:8-12,64-69,87-89 04-T:10-11',
    'M2-2-U04-T03':'04-F:3-5,26-48,53-58,61,70-73,76-82,84-86,90-93,97-107 04-T:3-9,13-15',
    'M2-2-U05-T01':'05-G:17,19-20,22-23,26,28,31,74-75 05-T:1-2,11',
    'M2-2-U05-T02':'05-G:1-8,10-15,18,21,27,29-30,49-51 05-T:12',
    'M2-2-U05-T03':'05-G:9,16,25,32-48,57-60,67 05-T:3,5-10',
    'M2-2-U05-T04':'05-G:24,52-56,61-66,68-73 05-T:4',
    'M2-2-U05-T05':'05-H:1-9,13,53-61 05-T:14,17-20',
    'M2-2-U05-T06':'05-H:30-44 05-T:16',
    'M2-2-U05-T07':'05-H:10-12',
    'M2-2-U05-T08':'05-H:14-29,45-52,62-65 05-T:13,15'};
  const A34={status:'composite',reason:'복합 유형(대표 유형 보류)',related:['M2-2-U01-T03','M2-2-U01-T04']};
  const HELD={'TW22-01-S018':{status:'prerequisite',reason:'중1 삼각형의 합동(선행)',related:['M2-2-U01-T01']},
    'TW22-01-S089':A34,'TW22-01-S090':A34,'TW22-01-S091':A34,'TW22-01-S092':A34,'TW22-01-S093':A34,'TW22-01-S094':A34,'TW22-01-T015':A34,'TW22-01-T016':A34,
    'TW22-03-T021':{status:'held',reason:'대표 유형 보류(후보: 닮은 도형의 기본 관계)',related:['M2-2-U03-T01','M2-2-U03-T08']},
    'TW22-04-F096':{status:'error-review',reason:'문항 오류 검토 중, 출제 제외',related:['M2-2-U04-T03'],exclude:true}};
  const byType=new Map(Y.TYPES.map(t=>[t.id,t])),byId=new Map();
  for(const id in LINKS)for(const part of LINKS[id].split(' ')){const [head,list]=part.split(':');for(const r of list.split(',')){const [a,b]=r.split('-').map(Number);for(let n=a;n<=(b||a);n++)byId.set('TW22-'+head+String(n).padStart(3,'0'),byType.get(id))}}
  // 저장할 유형 칸. 연결표에 없는 문항은 null
  function typeFields(pid){
    const t=byId.get(pid),h=HELD[pid];
    if(t)return {primaryUnitId:t.id.slice(0,8),primaryTypeId:t.id,primaryTypeName:t.name,problemTypeName:t.name,classificationPending:false,classificationSource:'director-approved'};
    if(h)return {classificationPending:true,classificationSource:'director-held',classificationHold:h.status,classificationNote:h.reason,relatedTypeIds:h.related.slice(),...(h.exclude?{excludeFromExam:true}:{})};
    return null;
  }
  const filled=v=>String(v??'').trim()!=='';
  // 이미 등록된 문항에 채울 칸만 돌려준다. 유형이 이미 있거나 다 채워졌으면 null
  function missingType(pid,doc){
    const f=typeFields(pid);if(!f||!doc||doc.occurrenceId&&doc.occurrenceId!==pid)return null;
    if(['primaryTypeId','primaryTypeName','problemTypeName'].some(k=>filled(doc[k])))return null;
    if(f.classificationHold&&filled(doc.classificationHold))return null;
    if(filled(doc.primaryUnitId))delete f.primaryUnitId;
    return f;
  }
  const api={typeFields,missingType,linked:[...byId.keys()],held:Object.keys(HELD)};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MnmProblemTypeMap=api;
})(typeof self!=='undefined'?self:this);
