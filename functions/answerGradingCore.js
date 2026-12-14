const VERIFIED_KEY = 'director-confirmed-v1';
const GRADING_SCHEMA = 'private-v1';

function normalizeAnswer(value) {
  return String(value ?? '').trim().replace(/\s+/g, '').replace(/[−–]/g, '-')
    .replace(/[ㄱ-ㅎ]/g, char => char.normalize('NFKC'))
    .replace(/[①-⑩]/g, char => String(char.charCodeAt(0) - 0x2460 + 1))
    .replace(/[０-９]/g, char => String(char.charCodeAt(0) - 0xff10));
}

function gradeVerifiedKey(problem, response, key) {
  if (problem.type === 'constructed' || key?.verification !== VERIFIED_KEY) {
    return { state: 'pending', earnedPoints: null };
  }
  const accepted = Array.isArray(key.acceptedAnswers) && key.acceptedAnswers.length ? key.acceptedAnswers : [key.answer];
  const candidates = accepted.filter(value => typeof value === 'string').map(normalizeAnswer).filter(Boolean);
  if (!candidates.length || !normalizeAnswer(response)) return { state: 'pending', earnedPoints: null };
  const correct = candidates.includes(normalizeAnswer(response));
  const points = Number(problem.points);
  return { state: correct ? 'correct' : 'wrong', earnedPoints: correct ? (Number.isFinite(points) && points > 0 ? points : 1) : 0 };
}

async function gradeInitialAnswerSubmission(db, submissionRef) {
  return db.runTransaction(async tx => {
    const sub = (await tx.get(submissionRef)).data();
    if (!sub || sub.gradingSchema !== GRADING_SCHEMA || sub.autoResults || sub.review ||
      typeof sub.assignmentId !== 'string' || !sub.assignmentId || sub.assignmentId.includes('/') ||
      typeof sub.studentId !== 'string' || submissionRef.id !== `${sub.assignmentId}_${sub.studentId}`) return false;
    const eventRef = submissionRef.collection('gradingEvents').doc('initial');
    const assignmentRef = db.collection('assignments').doc(sub.assignmentId);
    const [event, result] = await Promise.all([tx.get(eventRef), tx.get(assignmentRef)]);
    const assignment = result.data(), answers = sub.originalAnswers;
    if (event.exists || !assignment?.studentIds?.includes(sub.studentId) ||
      !['problem-repository', 'manual-private-v1'].includes(assignment.source) ||
      !Array.isArray(assignment.problems) || !Array.isArray(answers) || answers.length !== assignment.problems.length ||
      !assignment.problems.every(problem => problem && typeof problem === 'object' && !Array.isArray(problem)) ||
      answers.length > 200 || !answers.every(answer => typeof answer === 'string' && answer.length <= 200)) return false;

    const keys = await Promise.all(assignment.problems.map(async (problem, index) => {
      if (problem.type === 'constructed') return null;
      const id = problem.problemId;
      const ref = assignment.source === 'manual-private-v1'
        ? assignmentRef.collection('privateKeys').doc(String(index + 1))
        : typeof id === 'string' && id && !id.includes('/') ? db.collection('problemKeys').doc(id) : null;
      return ref ? (await tx.get(ref)).data() : null;
    }));
    const results = assignment.problems.map((problem, index) => gradeVerifiedKey(problem, answers[index], keys[index]));
    const gradedAt = new Date().toISOString();
    tx.set(eventRef, { kind: 'auto-initial', gradedAt, results });
    tx.update(submissionRef, { autoResults: results.map(({ state }) => ({ state })), gradedAt });
    return true;
  });
}

module.exports = { gradeInitialAnswerSubmission, gradeVerifiedKey };
