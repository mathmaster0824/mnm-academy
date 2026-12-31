// 원장 최종확인: 확인중 문항을 비워 두면 저장하지 않는다. 정답·풀이는 원장이 눌렀을 때만 읽는다. 실제 앱 함수 사용
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const fn=n=>{const i=html.search(new RegExp('^(async )?function '+n+'\\(','m'));assert(i>=0,n);return html.slice(i,html.indexOf('\n}',i)+2)};
(async()=>{
  const b=await chromium.launch({args:['--no-sandbox']}),p=await b.newPage(),alerts=[];p.on('dialog',d=>{alerts.push(d.message());d.accept()});
  await p.setContent('<div id="v"></div>');
  await p.addScriptTag({content:`const ANSWER_UNKNOWN='모름';var saved=[],reads=[],escapeHtml=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),photoSrc=x=>x,render=()=>{},fsUpdate=async(c,i,d)=>{saved.push([c,i,d]);return true};
    var fsdb={collection:c=>({doc:i=>({get:async()=>{reads.push(c+'/'+i);return {exists:true,data:()=>i==='P2'?{answer:'x≤3 또는 x≥7/2',explanationPhotos:['data:image/gif;base64,R0lGODlhAQABAAAAACw=']}:{answer:''}}}})})};
    var db={assignments:{a:{id:'a',problems:[{no:1,points:1,problemId:'P1'},{no:2,points:2,problemId:'P2'},{no:3,points:1,type:'constructed',problemId:'P3'},{no:4,points:1,problemId:'P4'}]}},answerSubmissions:{a_s:{originalAnswers:['3','x>=3.5','증명함','모름'],autoResults:[{state:'correct',earnedPoints:1},{state:'pending',earnedPoints:null},{state:'pending',earnedPoints:null},{state:'unknown',earnedPoints:0}]}}};
    ${html.match(/^function isUnknownAnswer.*$/m)[0]}\n${html.match(/^function answerResultLabel.*$/m)[0]}\n${html.match(/^function answerSubmissionId.*$/m)[0]}\n${['renderDirectorAnswerReview','showReviewAnswerKey','finalizeAnswerReview'].map(fn).join('\n')}
    document.getElementById('v').innerHTML=renderDirectorAnswerReview(db.assignments.a,'s');`});
  assert.equal(await p.getByRole('button',{name:'○'}).count(),2,'확인중 두 문항에만 ○×');assert.deepEqual(await p.evaluate(()=>reads),[],'누르기 전에는 정답을 읽지 않는다');
  await p.getByText('최종 채점 저장').click();assert.match(alerts[0],/2번, 3번[\s\S]*저장하지 않았습니다/);assert.equal(await p.evaluate(()=>saved.length),0);
  await p.getByText('정답 보기').nth(1).click();await p.getByText('x≤3 또는 x≥7/2').waitFor();assert.equal(await p.locator('[data-review-key] img').count(),1);
  await p.getByText('정답 보기').nth(2).click();await p.getByText('정답 글자 없음').waitFor();
  await p.getByRole('button',{name:'○'}).first().click();await p.getByRole('button',{name:'×'}).last().click();await p.getByText('최종 채점 저장').click();
  const r=await p.evaluate(()=>saved[0][2].review);assert.deepEqual(r.finalResults.map(x=>[x.state,x.earnedPoints]),[['correct',1],['correct',2],['wrong',0],['unknown',0]]);assert.deepEqual([r.earnedPoints,r.maxPoints],[3,5]);
  await b.close();console.log('PASS 확인중 문항 저장 방지 · 정답 보기 · 모름 유지');
})().catch(e=>{console.error(e);process.exit(1)});
