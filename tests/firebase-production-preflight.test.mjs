import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inspectProduction} from '../scripts/firebase-production-preflight.mjs';

const PROJECT='math-master-6a888';
function setup({rules='rules_version = "2";',foreign=false,deny=false,drift=false,functionsError,firestoreError}={}) {
  const visits=[];
  const fetchImpl=async (uri,options)=>{
    const url=new URL(uri);
    visits.push(uri);
    assert.equal(options.headers.Authorization,'Bearer synthetic');
    assert.equal(options.redirect,'error');
    assert.equal(options.method,undefined);
    const reply=(input,status=200)=>new Response(JSON.stringify(input),{status});
    if(url.hostname==='firebase.googleapis.com')return reply({projectId:foreign?'test-project':PROJECT,projectNumber:'1234'});
    if(url.pathname.endsWith('/releases/cloud.firestore'))return reply({rulesetName:`projects/${drift?'other':'1234'}/rulesets/verified`,updateTime:'2026-12-13'});
    if(url.pathname.endsWith('/rulesets/verified'))return reply({source:{files:[{name:'firestore.rules',content:rules}]}});
    if(url.pathname.endsWith('/databases/(default)'))return firestoreError?reply(firestoreError,403):reply({locationId:'asia-northeast3'});
    if(url.pathname.endsWith('/indexes'))return url.searchParams.has('pageToken')?reply({indexes:[{name:'projects/a/collectionGroups/assignments/indexes/i',state:'READY',queryScope:'COLLECTION',fields:[
      {fieldPath:'source',order:'ASCENDING'},{fieldPath:'studentIds',arrayConfig:'CONTAINS'},
    ]}]}):reply({indexes:[{name:'other-index'}],nextPageToken:'page-two'});
    if(url.pathname.endsWith('/functions'))return functionsError?reply(functionsError,403):deny?reply({},403):reply({functions:[{name:'projects/a/locations/b/functions/gradeAnswerSubmission',state:'ACTIVE',buildConfig:{runtime:'nodejs22'}}]});
    throw Error('unknown endpoint');
  };
  return {fetchImpl,visits};
}

test('performs only metadata reads, follows index pages and does not return rule bodies',async()=>{
  const {fetchImpl,visits}=setup({rules:'rules_version = "2";\r\n'});
  const result=await inspectProduction({fetchImpl,token:'synthetic',repoRules:'rules_version = "2";\n'});
  assert.equal(result.indexCount,2);
  assert.equal(result.gradeQueryReady,true);
  assert.equal(result.rulesMatchRepository,true);
  assert.equal(result.functions[0].runtime,'nodejs22');
  assert.equal(visits.length,7);
  assert.doesNotMatch(JSON.stringify(result),/synthetic|rules_version/);
});

test('reports different rules for review and refuses a ruleset from a different project',async()=>{
  const diff=setup({rules:'different rules'});
  assert.equal((await inspectProduction({...diff,token:'synthetic',repoRules:'local rules'})).rulesMatchRepository,false);
  const foreign=setup({drift:true});
  await assert.rejects(inspectProduction({...foreign,token:'synthetic',repoRules:'local'}),/규칙 세트의 프로젝트/);
});

test('fails closed without credentials, for wrong projects and for denied metadata reads',async()=>{
  const wrong=setup({foreign:true});
  await assert.rejects(inspectProduction({...wrong,repoRules:''}),/토큰/);
  assert.equal(wrong.visits.length,0);
  await assert.rejects(inspectProduction({...wrong,token:'synthetic',repoRules:''}),/식별자가 다릅니다/);
  assert.equal(wrong.visits.length,1);
  await assert.rejects(inspectProduction({...setup({deny:true}),token:'synthetic',repoRules:''}),/Cloud Functions 조회 HTTP 403/);
});

const errorReply=(reason,metadata={},message='')=>({error:{status:'PERMISSION_DENIED',message,details:[
  {'@type':'type.googleapis.com/google.rpc.ErrorInfo',reason,metadata},
]}});

test('distinguishes a disabled Functions API from an IAM denial and inadequate token scope',async()=>{
  for(const [reason,metadata] of [
    ['SERVICE_DISABLED',{service:'cloudfunctions.googleapis.com'}],
    ['IAM_PERMISSION_DENIED',{permission:'cloudfunctions.functions.list'}],
    ['ACCESS_TOKEN_SCOPE_INSUFFICIENT',{}],
  ]){
    const {fetchImpl}=setup({functionsError:errorReply(reason,metadata,'full message must stay private')});
    await assert.rejects(inspectProduction({fetchImpl,token:'synthetic',repoRules:''}),error=>{
      assert.ok(error.message.includes('reason='+reason));
      for(const [key,value] of Object.entries(metadata))assert.ok(error.message.includes(`${key}=${value}`));
      assert.doesNotMatch(error.message,/full message|synthetic/);
      return true;
    });
  }
});

test('reports all denied reads and completes the active rules read without logging raw responses',async()=>{
  const {fetchImpl,visits}=setup({
    functionsError:{error:{status:'PERMISSION_DENIED',message:"Permission 'cloudfunctions.functions.list' denied on private resource"}},
    firestoreError:errorReply('unsafe\nresponse',{service:'https://private.example',token:'secret'}),
  });
  const labels=[];
  await assert.rejects(inspectProduction({fetchImpl,token:'synthetic',repoRules:'',onCheck:label=>labels.push(label)}),error=>{
    assert.match(error.message,/Firestore 데이터베이스 정보 조회 HTTP 403/);
    assert.match(error.message,/Cloud Functions 조회 HTTP 403.*permission=cloudfunctions\.functions\.list/);
    assert.doesNotMatch(error.message,/private|unsafe|secret|synthetic/);
    return true;
  });
  assert.deepEqual([...labels].sort(),['Firebase 프로젝트','Firestore 인덱스','활성 Firestore 규칙'].sort());
  assert.ok(visits.some(url=>url.endsWith('/rulesets/verified')));
});
