import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const PROJECT='math-master-6a888';
const REGION='asia-northeast3';
const DATABASE='(default)';
const FIRESTORE='https://firestore.googleapis.com/v1';
const RULES='https://firebaserules.googleapis.com/v1';
const FUNCTIONS='https://cloudfunctions.googleapis.com/v2';
const FIREBASE='https://firebase.googleapis.com/v1beta1';
const digest=files=>createHash('sha256').update(files.map(({name,content})=>
  `${name}\n${content.replace(/\r\n/g,'\n').trimEnd()}\n`).join('\n')).digest('hex');

export async function inspectProduction({fetchImpl=fetch,token,repoRules}) {
  if (!token) throw Error('운영 Firebase OIDC 액세스 토큰이 없습니다.');
  async function get(url,label) {
    const response=await fetchImpl(url,{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error(`${label} 조회 HTTP ${response.status}`);
    return response.json();
  }
  async function list(url,label,field) {
    const found=[];
    const seen=new Set();
    const unreachable=new Set();
    let next='';
    do {
      if (seen.has(next)) throw Error(`${label} 페이지가 반복됩니다.`);
      seen.add(next);
      const target=new URL(url);
      if (next)target.searchParams.set('pageToken',next);
      const response=await get(target.href,label);
      if (response[field])found.push(...response[field]);
      for(const location of response.unreachable||[])unreachable.add(location);
      next=response.nextPageToken||'';
    } while(next);
    return {found,unreachable:[...unreachable]};
  }
  const project=await get(`${FIREBASE}/projects/${PROJECT}`,'Firebase 프로젝트');
  if(project.projectId!==PROJECT||!/^\d+$/.test(project.projectNumber||''))throw Error('운영 Firebase 프로젝트 식별자가 다릅니다.');
  const dbPath=`projects/${PROJECT}/databases/${DATABASE}`;
  const [database,release,indexes,functions]=await Promise.all([
    get(`${FIRESTORE}/${dbPath}`,'Firestore 데이터베이스 정보'),
    get(`${RULES}/projects/${PROJECT}/releases/cloud.firestore`,'게시된 Firestore 규칙'),
    list(`${FIRESTORE}/${dbPath}/collectionGroups/-/indexes`,'Firestore 인덱스','indexes'),
    list(`${FUNCTIONS}/projects/${PROJECT}/locations/-/functions`,'Cloud Functions','functions'),
  ]);
  const rulesPath=release.rulesetName||'';
  const segments=rulesPath.split('/');
  if (segments.length!==4 || segments[0]!=='projects'||![PROJECT,project.projectNumber].includes(segments[1])||
      segments[2]!=='rulesets'||!/^[A-Za-z0-9_-]+$/.test(segments[3])) {
    throw Error('Firestore 규칙 세트의 프로젝트가 예상과 다릅니다.');
  }
  const ruleset=await get(`${RULES}/${rulesPath}`,'활성 Firestore 규칙 원본');
  const files=ruleset.source?.files;
  if(!Array.isArray(files)||!files.length||files.some(file=>typeof file.name!=='string'||typeof file.content!=='string')) {
    throw Error('활성 Firestore 규칙의 원본을 확인하지 못했습니다.');
  }
  const reported=functions.found.map(row=>{
    const path=row.name?.split('/')||[];
    return {name:path.at(-1),region:path[3],state:row.state||'',updatedAt:row.updateTime||'',runtime:row.buildConfig?.runtime||''};
  });
  const sameRules=files.length===1&&digest([{name:'firestore.rules',content:files[0].content}])===digest([{name:'firestore.rules',content:repoRules}]);
  const relevantIndexes=indexes.found.filter(index=>index.name?.includes('/collectionGroups/assignments/'));
  const gradeQueryReady=relevantIndexes.some(index=>index.state==='READY'&&index.queryScope==='COLLECTION'&&
    index.fields?.filter(field=>field.fieldPath!=='__name__').length===2&&
    index.fields?.some(field=>field.fieldPath==='source'&&field.order==='ASCENDING')&&
    index.fields?.some(field=>field.fieldPath==='studentIds'&&field.arrayConfig==='CONTAINS'));
  return {project:PROJECT,database:DATABASE,location:database.locationId,functionsRegion:REGION,
    activeRuleUpdatedAt:release.updateTime,activeRulesDigest:digest(files),rulesMatchRepository:sameRules,
    indexCount:indexes.found.length,gradeQueryReady,functions:reported,unreachableFunctionRegions:functions.unreachable};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const report=await inspectProduction({token:process.env.MNM_FIREBASE_PREFLIGHT_TOKEN,repoRules:await readFile('firestore.rules','utf8')});
    console.log(JSON.stringify(report,null,2));
    if(!report.rulesMatchRepository)console.log('활성 규칙과 저장소에 차이가 있습니다. 배포 전에 차이를 확인해야 합니다.');
  }catch(error){console.error(error.message);process.exitCode=1;}
}
