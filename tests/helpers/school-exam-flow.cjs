const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {dirname,join}=require('node:path');
const {execFileSync}=require('node:child_process');
const {assertFails}=require('@firebase/rules-unit-testing');
const {createMockUserToken}=require('@firebase/util');

module.exports=async function ({tab,db,kid,anon,worker,origin,pdf,studentId,pass,output}) {
  const original=await readFile(pdf);
  const hash=createHash('sha256').update(original).digest('hex');
  const folder=dirname(pdf);
  const actual=JSON.parse(await readFile(join(folder,'restore-manifest.private.json'),'utf8'));
  const extracted=JSON.parse(await readFile(join(folder,'existing-extraction.json'),'utf8')).documents[0].after;
  const reviewNotes=(await readFile(join(folder,'teacher-analysis.md'),'utf8')).split('## 검수용 변형 문항')[0]
    .split('\n').filter(line=>/^\| \d+ \|/.test(line)).map(line=>line.split('|').map(value=>value.trim()));
  const id='jangwon-2024-final', year=2024, grade=2, school='장원중학교', dedicated='verified-jangwon-2024';
  const keyByNo=new Map(extracted.answers.map(([n,key])=>[Number(n),key.answer]));
  const actualSet={id:dedicated,updatedAt:'2026-12-06T00:00:00.000Z',title:'장원중 2024 기말 복원',grade:'중2',
    itemCount:25,restoration:{status:'complete',expected:25,sourceId:'actual-school-qa'}};
  const students=[{id:studentId,name:'합성 학생'},{id:'synthetic-second-student',name:'두 번째 합성 학생'}];
  await Promise.all([
    ...students.map(student=>db.doc('students/'+student.id).update({school,grade:'중2'})),
    db.doc('students/third-grade-fixture').set({name:'3학년 합성',school,grade:'중3',status:'active'}),
    db.doc('students/high-school-fixture').set({name:'고등 합성',school:'합성고등학교',grade:'고1',status:'active'}),
    db.doc('schoolExams/'+id).set({school,grade,examName:'1학기 기말고사',date:'2024-07-03',range:'연립방정식~일차함수'}),
    db.doc('schoolScores/'+id+'_'+studentId).set({studentId,examId:id,score:78}),
    db.doc('exams/'+dedicated).set(actualSet),
    db.doc('problemSources/actual-school-qa').set({grade:'중2',school,examYear:year,materialKind:'exam',fileHash:hash})
  ]);
  const answers=['x=2, y=1','1200·800·600, y=2400/x, f(5)=480 mL','x=2, y=1','y=−10x+50, y=−5x+40, 2분 후'];
  for (const row of actual.items) {
    const index=Number(row.originalNumber), item=dedicated+'_'+String(index).padStart(3,'0');
    const img=await readFile(join(folder,row.problem.imageUrl));
    const problemId='fixture-'+row.problemId;
    const pts=[1,3,11,14].includes(index)?3:index===23||index===25?6:index===8?null:4;
    const key=keyByNo.get(index)||answers[index-22];
    await Promise.all([
      db.doc('exam_items/'+item).set({examId:dedicated,problemId,itemOrder:index,points:pts,problemSnapshot:{
        imageUrl:'data:image/png;base64,'+img.toString('base64'),
        type:index<=21?'mc':'constructed',majorUnit:index<=9||index===22?'연립방정식':'함수와 그래프',
        examOrigin:{sourceId:'actual-school-qa',sourcePage:row.sourcePage,originalNumber:row.originalNumber,region:row.region}
      }}),
      db.doc('problemKeys/'+problemId).set({verification:'director-confirmed-v1',answer:key,verifiedAt:'isolated-qa-fixture'})
    ]);
  }
  const nav=label=>tab.locator('#navItems .nav-item').filter({hasText:label}).click();
  const dialog=tab.getByRole('dialog');
  const modalStatus=text=>dialog.getByRole('status').filter({hasText:text}).waitFor();
  const close=()=>dialog.getByRole('button',{name:'닫기',exact:true}).click();
  const student=name=>tab.getByRole('button',{name,exact:true});
  const last=students[1];
  await nav('내신분석소');
  await tab.getByLabel('학년도',{exact:true}).selectOption('2024');
  await tab.getByLabel('학기',{exact:true}).selectOption('1');
  await tab.getByLabel('시험 구분',{exact:true}).selectOption('final');
  const schools=tab.locator('.se-school');
  assert.equal(await schools.count(),2);
  assert.deepEqual((await schools.filter({hasText:school}).getByRole('heading',{level:3}).allTextContents()).map(text=>text.trim()),['3학년','2학년']);
  assert.ok(await student('합성 학생').isVisible());
  await tab.screenshot({path:join(dirname(output),'school-analysis-roster.png'),fullPage:true});
  await tab.setViewportSize({width:800,height:1100});
  assert.equal(await schools.count(),2);
  assert.equal(await tab.locator('.se-school-strip').evaluate(strip=>getComputedStyle(strip).gridAutoFlow),'column');
  await tab.setViewportSize({width:1200,height:860});
  pass('기존 반·학년·학교 ID로 실제 기출 일정 선택, 학교 열과 3→2학년 정렬');

  const pickSource=name=>tab.getByRole('button',{name:new RegExp('^'+name+' 시험지 등록')}).click();
  const upload=()=>dialog.getByRole('button',{name:'원본 및 페이지 저장',exact:true}).click();
  const fileInput=dialog.getByLabel('사진·PDF 추가');
  let rejectOnce=true;
  await tab.route('**/pdf-imports/exam-files/*',route=>{
    if (!rejectOnce||route.request().method()!=='POST') return route.fallback();
    rejectOnce=false;
    return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false,"error":"격리 테스트 전송 중단"}'});
  });
  await pickSource(students[0].name);
  await fileInput.setInputFiles(pdf);
  await dialog.getByText('등록 목록 6쪽',{exact:false}).waitFor();
  await dialog.getByRole('button',{name:'회전',exact:true}).first().click();
  await dialog.getByRole('button',{name:'아래로',exact:true}).first().click();
  await dialog.getByLabel('원본 페이지 수').fill('6');
  await dialog.getByLabel('원본 페이지 수').press('Tab');
  await upload();
  await dialog.getByRole('alert').filter({hasText:'격리 테스트 전송 중단'}).waitFor();
  assert.equal((await db.doc('schoolExams/'+id+'/analysisStudents/'+studentId).get()).exists,false);
  await dialog.getByRole('button',{name:'미완료 작업 다시 시도',exact:true}).click();
  await modalStatus('원본 보관 완료');
  let record=(await db.doc('schoolExams/'+id+'/analysisStudents/'+studentId).get()).data();
  assert.equal(record.revision,1);
  assert.deepEqual(record.pages.slice(0,2).map(row=>[row.sourcePage,row.rotation]),[[2,0],[1,90]]);
  assert.equal(record.studentAtExam.school,school);
  assert.equal(record.paperId,'');
  await close();
  const directorToken=createMockUserToken({sub:'synthetic-preview-director',iat:Math.floor(Date.now()/1000)},'demo-mnm-type-learning');
  const studentToken=createMockUserToken({sub:'synthetic-student-auth',iat:Math.floor(Date.now()/1000)},'demo-mnm-type-learning');
  const route=origin+'/pdf-imports/exam-files/'+hash;
  const privateFetch=(token,method='GET',body)=>worker.dispatchFetch(route,{method,body,headers:token?{Authorization:'Bearer '+token}:{}});
  assert.equal((await privateFetch(null)).status,401);
  assert.equal((await privateFetch(studentToken)).status,403);
  assert.equal((await privateFetch(studentToken,'POST',Buffer.from('%PDF-denied'))).status,403);
  const returned=await privateFetch(directorToken);
  assert.equal(returned.status,200);
  assert.equal(returned.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(Buffer.from(await returned.arrayBuffer()),original);
  assert.equal((await privateFetch(directorToken,'POST',original)).status,200);
  assert.equal((await privateFetch(directorToken,'POST',Buffer.from('%PDF-different'))).status,422);
  for (const client of [kid,anon]) {
    await assertFails(client.doc('schoolExams/'+id+'/analysisStudents/'+studentId).get());
    await assertFails(client.collectionGroup('schoolExamPapers').get());
  }
  assert.equal((await kid.doc('schoolExams/'+id).get()).data().school,school);
  pass('실제 기출 PDF 6쪽 업로드·재다운로드 바이트 일치, 동일 파일 중복 방지, 원장·학생·비로그인 ACL');

  await tab.getByRole('button',{name:'공통 시험 자료',exact:true}).click();
  await dialog.getByLabel('시험지 만들기의 저장된 복원본').selectOption(dedicated);
  await dialog.getByLabel('판본 구분',{exact:true}).fill('공개 재편집본');
  await dialog.getByRole('checkbox',{name:/학교·학년·범위/}).check();
  await dialog.getByRole('button',{name:'공통 시험지 연결',exact:true}).click();
  await modalStatus('기존 복원 시험지와 공통 판본을 연결했습니다.');
  await dialog.getByText('정답 25/25 · 상세 답지 0/25', {exact:true}).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'상세 답지',exact:true}).isDisabled());
  const downloadPrint=async(title,path,selector)=>{
    const [win]=await Promise.all([tab.waitForEvent('popup'),dialog.getByRole('button',{name:title,exact:true}).click()]);
    await win.locator(selector).first().waitFor();
    await win.pdf({path,preferCSSPageSize:true,printBackground:true});
    await win.close();
    assert.match(execFileSync('pdfinfo',[path],{encoding:'utf8'}),/Page size:.*\(A4\)/);
    return execFileSync('pdftotext',[path,'-'],{encoding:'utf8'});
  };
  const printed=await downloadPrint('학생용 시험지 A4 미리보기',join(dirname(output),'school-analysis-student-paper.pdf'),'.student-question');
  assert.match(printed,/25문항/);
  assert.match(printed,/총점 확인 필요/);
  assert.doesNotMatch(printed,/정답표|상세해설/);
  const keyPrint=await downloadPrint('빠른 정답표',join(dirname(output),'school-analysis-quick-key.pdf'),'table');
  assert.match(keyPrint,/빠른정답표|빠른 정답표/);
  await dialog.getByText('문항별 상세 답지 작성',{exact:true}).click();
  await dialog.locator('[name=solutionItem]').selectOption(dedicated+'_001');
  const solution=dialog.locator('form[data-form=solution]');
  for (const [field,value] of [['quickMethod','x가 1부터 4까지 가능한지 판단한다.'],['explanation',reviewNotes[0][3]],['commonMistakes','0을 자연수 조건에 포함해 센다.']]) {
    await solution.locator('[name='+field+']').fill(value);
  }
  await solution.locator('[name=reviewed]').check();
  await solution.getByRole('button',{name:'상세 답지 검수 저장'}).click();
  await modalStatus('기존 정답 기록에 상세 답지를 저장했습니다.');
  const reviewed=(await db.doc('problemKeys/fixture-'+actual.items[0].problemId).get()).data();
  assert.equal(reviewed.answer,'④');
  assert.match(reviewed.commonMistakes,/자연수/);
  const mistakes=['x와 y를 바꾸어 대입','두 식을 뺄 때 항의 부호를 잘못 처리','대입 후 x의 계수 2를 빼먹음',
    '분모를 없앨 때 식의 우변에는 곱하지 않음','공통해의 y 부호를 반대로 대입','연쇄 등식을 하나의 식으로만 사용',
    '총 의자 수와 총 정원을 같은 조건으로 처리','가격의 합을 구해야 하는데 한 품목 가격만 답함','하나의 입력에 여러 값이 나오는 경우를 함수로 판단',
    'f(−2)의 부호를 놓침','수직 이동을 x 대신 y에 적용해야 함','x절편을 y절편으로 읽음','평행 조건의 기울기와 절편을 바꾸어 사용',
    '그래프의 x절편과 y절편을 서로 바꿈','수직선의 y계수를 0이 아닌 값으로 둠','교점의 x값을 양수로 대입',
    '일반형 상수항을 맞추지 않고 계수의 합을 구함','새 식의 절편 −a를 a로 읽음','가로줄과 세로줄의 접점을 중복 계산',
    '두 극값 중 하나만 구하거나 꼭짓점 접촉을 제외','두 식 중 하나에만 해를 대입해 확인',
    'x명이 나누는데 2400에 x를 곱함','x축 평행선에 x가 일정하다고 씀','두 물통의 처음 양만 비교하거나 해가 정의역 안인지 확인하지 않음'];
  await Promise.all(actual.items.slice(1).map((row,i)=>{
    const [, , ,explanation]=reviewNotes[i+1];
    const quickMethod=explanation.split(/\.(?=\s|$)/)[0]+'.';
    return db.doc('problemKeys/fixture-'+row.problemId).update({explanation,quickMethod,commonMistakes:mistakes[i]});
  }));
  await dialog.locator('[name=viewPaper]').selectOption('');
  await dialog.locator('[name=viewPaper]').selectOption(dedicated);
  await dialog.getByText('정답 25/25 · 상세 답지 25/25',{exact:true}).waitFor();
  const detailPrint=await downloadPrint('상세 답지',join(dirname(output),'school-analysis-detailed-solutions.pdf'),'.question');
  assert.match(detailPrint,/흔한 실수/);
  await dialog.locator('summary').getByText('실전 변형시험지',{exact:true}).click();
  await dialog.getByRole('button',{name:'연결된 승인 변형 확인'}).click();
  await dialog.getByText('검증 문항 0/25 · 부족 25문항',{exact:true}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'변형시험지 A4 미리보기'}).count(),0);
  pass('기존 검증 정답 보존과 상세 답지 저장·출력, 실제 시험에 승인 변형 부족할 때 전체 세트 보류');
  await dialog.getByText('학교 공통 분석 및 학부모 리포트',{exact:true}).click();
  for (const [label,text] of [['시험 난이도','연립방정식과 그래프 해석 중심'],['시험 총평','25문항의 원본 구성을 검토했습니다.'],
    ['향후 학습 방향','그래프와 조건을 식으로 표현합니다.'],['M&m 지도 계획','연립방정식 오답과 기본 그래프를 다시 확인합니다.']]) await dialog.getByLabel(label,{exact:true}).fill(text);
  await dialog.getByRole('button',{name:'공통 평가 승인'}).click();
  await modalStatus('공통 평가를 승인했습니다.');
  await downloadPrint('공통 리포트 A4 미리보기',join(dirname(output),'school-analysis-common-report.pdf'),'.donut');
  await close();

  const connect=async(name,hasOriginal)=>{
    await pickSource(name);
    if (!hasOriginal) {
      await fileInput.setInputFiles(pdf);
      await dialog.getByText('등록 목록 6쪽',{exact:false}).waitFor();
    }
    await dialog.getByLabel('같은 범위·문항 구성·판본으로 확인한 공통 시험지').selectOption(dedicated);
    await upload();
    await modalStatus('원본 보관 완료');
    await close();
  };
  await connect(students[0].name,true);
  await connect(last.name,false);
  const docs=await db.collection('schoolExams/'+id+'/analysisStudents').get();
  assert.equal(docs.size,2);
  assert.equal((await db.collection('schoolExams/'+id+'/schoolExamPapers').get()).size,1);
  assert.equal((await db.collection('schoolExams/'+id+'/analysisStudents/'+studentId+'/revisions').get()).size,2);
  pass('실제 복원본 25문항·기존 시험 ID 연결, 두 합성 학생의 독립 원본 기록과 공통 판본 하나, A4 문제·정답표·공통 리포트');

  await student(students[0].name).click();
  await dialog.getByRole('button',{name:'학생평가',exact:true}).click();
  await dialog.getByLabel('1번 답안 결과',{exact:true}).selectOption('wrong');
  await dialog.getByLabel('25번 답안 결과',{exact:true}).selectOption('partial');
  await dialog.getByLabel('25번 부분점수',{exact:true}).fill('4.5');
  for(const [name,value] of [['잘한 부분','확인한 계산 과정 유지'],['아쉬웠던 부분','최초 오답의 근거를 확인했습니다.'],['후속 학습 방향','수식 작성과 독립 풀이 재확인']]) await dialog.getByLabel(name,{exact:true}).fill(value);
  await dialog.getByRole('button',{name:'학생 평가 승인'}).click();
  await modalStatus('학생 평가를 승인했습니다.');
  record=(await db.doc('schoolExams/'+id+'/analysisStudents/'+studentId).get()).data();
  assert.equal(record.evaluation.resolved,2);
  assert.equal(record.evaluation.scoreRange[0],4.5);
  assert.equal(record.evaluation.scoreRange[1],null);
  assert.equal((await db.doc('schoolScores/'+id+'_'+studentId).get()).data().score,78);
  assert.equal((await db.doc('schoolExams/'+id+'/analysisStudents/'+last.id).get()).data().evaluation,undefined);
  await dialog.getByRole('button',{name:'학부모 리포트',exact:true}).click();
  const report=await downloadPrint('학생 리포트 A4 미리보기',join(dirname(output),'school-analysis-personal-report.pdf'),'.metric');
  assert.match(report,/78/);
  await close();
  await tab.getByRole('tab',{name:'기출 자료실',exact:true}).click();
  await tab.locator('.se-archive').getByText(/장원중학교.*2024학년도/).waitFor();
  await tab.locator('.se-filter').filter({hasText:'학년도'}).locator('summary').click();
  await tab.locator('[data-filter=year][value="2024"]').check();
  await tab.locator('.se-archive').getByRole('checkbox',{name:'선택'}).check();
  const [batch]=await Promise.all([tab.waitForEvent('popup'),tab.getByRole('button',{name:'선택 시험지 인쇄'}).click()]);
  await batch.locator('.student-question').first().waitFor();
  assert.equal(await batch.locator('.student-question').count(),25);
  await batch.close();
  pass('과거 자료 복합 검색·인쇄, 개인 평가 분리, 확인된 부분점수와 기존 확정 점수 보존');
  await db.doc('students/'+studentId).update({grade:'중3'});
  await nav('학생별 관리');
  await tab.locator('tr').filter({hasText:students[0].name}).getByRole('button',{name:'상세보기'}).last().click();
  await tab.getByRole('button',{name:'시험 평가',exact:true}).click();
  await dialog.getByText(/2024학년도 · 2학년 · 1학기/).waitFor();
  await close();
  pass('학생 진급 뒤 기존 성적표에서 시험 당시 학년과 평가 기록 열기');
};
