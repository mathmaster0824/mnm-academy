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
    ${html.match(/^function isUnknownAnswer.*$/m)[0]}\n${html.match(/^function answerResultLabel.*$/m)[0]}\n${html.match(/^function answerSubmissionId.*$/m)[0]}\n${['silentZeroReview','renderDirectorAnswerReview','showReviewAnswerKey','finalizeAnswerReview'].map(fn).join('\n')}
    document.getElementById('v').innerHTML=renderDirectorAnswerReview(db.assignments.a,'s');`});
  assert.equal(await p.getByRole('button',{name:'○'}).count(),2,'확인중 두 문항에만 ○×');assert.deepEqual(await p.evaluate(()=>reads),[],'누르기 전에는 정답을 읽지 않는다');
  await p.getByText('최종 채점 저장').click();assert.match(alerts[0],/2번, 3번[\s\S]*저장하지 않았습니다/);assert.equal(await p.evaluate(()=>saved.length),0);
  await p.getByText('정답 보기').nth(1).click();await p.getByText('x≤3 또는 x≥7/2').waitFor();assert.equal(await p.locator('[data-review-key] img').count(),1);
  await p.getByText('정답 보기').nth(2).click();await p.getByText('정답 글자 없음').waitFor();
  await p.getByRole('button',{name:'○'}).first().click();await p.getByRole('button',{name:'×'}).last().click();await p.getByText('최종 채점 저장').click();
  const r=await p.evaluate(()=>saved[0][2].review);assert.deepEqual(r.finalResults.map(x=>[x.state,x.earnedPoints]),[['correct',1],['correct',2],['wrong',0],['unknown',0]]);assert.deepEqual([r.earnedPoints,r.maxPoints],[3,5]);
  assert.ok(r.finalResults.every(x=>x.decided===true));
  // 예전 방식으로 저장된 기록: 화면에 표시하고, 정하기 전에는 다시 저장하지 않는다
  const old=await p.evaluate(()=>{const s=db.answerSubmissions.a_s;s.review={finalizedAt:'x',finalResults:[{state:'correct',earnedPoints:1},{state:'wrong',earnedPoints:0},{state:'wrong',earnedPoints:0},{state:'unknown',earnedPoints:0}]};s.autoResults[1].note='unit';saved=[];const keep=JSON.stringify(s);document.getElementById('v').innerHTML=renderDirectorAnswerReview(db.assignments.a,'s');return {t:document.getElementById('v').innerText,same:JSON.stringify(s)===keep,v:document.getElementById('reviewPts_a_s_1').value}});
  assert.equal(old.t.split('0점으로 저장된 기록').length-1,2);assert.equal(old.v,'');assert.ok(old.same);
  await p.getByText('최종 채점 저장').click();assert.match(alerts.at(-1),/2번, 3번/);assert.equal(await p.evaluate(()=>saved.length),0);
  await b.close();
  const {reviewAuditReport,reviewAuditText}=require('../problem-audit.js'),silent=eval('('+fn('silentZeroReview')+')'),P={state:'pending',earnedPoints:null},W={state:'wrong',earnedPoints:0};
  const subs=[{assignmentId:'a',studentId:'김비밀',autoResults:[P,W,P,{state:'pending',keyMissing:true}],review:{finalizedAt:'1',finalResults:[W,W,{state:'correct',earnedPoints:1},W]}},{assignmentId:'a',studentId:'s2',autoResults:[P],review:{finalizedAt:'2',finalResults:[{...W,decided:true}]}},{assignmentId:'a',studentId:'s3',autoResults:[P,P],review:null}],B=JSON.stringify(subs);
  const q=reviewAuditReport(subs,[{id:'a',title:'세트',problems:[{no:11,type:'constructed'},{no:12},{no:13},{no:14}]}],silent),text=reviewAuditText(q);
  assert.deepEqual([q.total,q.finalized,q.waiting,q.waitingItems,q.suspects.length,q.suspects[0].nos.join()],[3,2,1,2,1,'11,14']);assert.ok(!text.includes('김비밀'));assert.equal(JSON.stringify(subs),B);
  console.log('PASS 확인중 문항 저장 방지 · 정답 보기 · 모름 유지');
})().catch(e=>{console.error(e);process.exit(1)});
