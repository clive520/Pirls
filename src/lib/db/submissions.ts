import { ExamSubmission, StudentAnswer, TestPaper } from '../types';
import {
  calculatePIRLSScaleScore,
  getBenchmarkInfo,
  calculatePercentileRank,
  estimateTheoreticalPR,
} from '../pirls-norm';
import {
  ensureLocalDB,
  saveLocalDB,
  syncCloudOnBoot,
  syncToBlob,
  syncSubmissionToFirestore,
} from './core';

export async function createSubmission(
  data: Omit<ExamSubmission, 'id' | 'submittedAt'>
): Promise<ExamSubmission> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  const id = 'sub_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
  const now = new Date().toISOString();
  const newSubmission: ExamSubmission = {
    ...data,
    id,
    submittedAt: now,
  };
  state.submissions[id] = newSubmission;
  saveLocalDB(state);
  await syncSubmissionToFirestore(newSubmission);
  await syncToBlob(state);
  return newSubmission;
}

export async function getSubmissionById(id: string): Promise<ExamSubmission | null> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  return state.submissions[id] || null;
}

export async function getStudentSubmissions(studentId: string): Promise<ExamSubmission[]> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  return Object.values(state.submissions)
    .filter((s) => s.studentId === studentId)
    .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
}

export async function getStudentTestSubmission(
  studentId: string,
  testPaperId: string
): Promise<ExamSubmission | null> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  for (const sub of Object.values(state.submissions)) {
    if (sub.studentId === studentId && sub.testPaperId === testPaperId) {
      return sub;
    }
  }
  return null;
}

export async function getTestPaperSubmissions(testPaperId: string): Promise<ExamSubmission[]> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  return Object.values(state.submissions)
    .filter((s) => s.testPaperId === testPaperId)
    .sort((a, b) => (a.seatNumber || 0) - (b.seatNumber || 0));
}

export async function getGradeSubmissions(targetGrade: number): Promise<ExamSubmission[]> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  return Object.values(state.submissions).filter((s) => s.targetGrade === targetGrade);
}

/**
 * 教師閱卷改分與複核更新：
 * 重新計算總分、百分比、四維度得分率、PIRLS 國際量尺標準分、能力基準與全班同儕 PR
 */
export async function updateSubmissionReview(
  submissionId: string,
  reviewerName: string,
  answersUpdates: Array<{
    questionId: string;
    newScore: number;
    teacherComment?: string;
  }>,
  teacherGeneralNote?: string,
  aiPedagogicalAdvice?: {
    levelAnalysis: string;
    improvementSuggestions: string[];
    actionPlan?: string;
    generatedAt?: string;
  }
): Promise<ExamSubmission | null> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  const sub = state.submissions[submissionId];
  if (!sub) return null;

  const updateMap = new Map(answersUpdates.map((u) => [u.questionId, u]));

  const processEarned = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const processTotal = { 1: 0, 2: 0, 3: 0, 4: 0 };

  const updatedAnswers: StudentAnswer[] = sub.answers.map((ans) => {
    const pLevel = ans.processLevelNumber as 1 | 2 | 3 | 4;
    processTotal[pLevel] += ans.points;

    const update = updateMap.get(ans.questionId);
    if (update !== undefined) {
      const origScore = ans.originalScore !== undefined ? ans.originalScore : ans.score;
      const validScore = Math.max(0, Math.min(ans.points, Number(update.newScore)));
      processEarned[pLevel] += validScore;
      return {
        ...ans,
        originalScore: origScore,
        score: validScore,
        isTeacherReviewed: true,
        teacherScore: validScore,
        teacherComment: update.teacherComment !== undefined ? update.teacherComment : ans.teacherComment,
      };
    } else {
      processEarned[pLevel] += ans.score;
      return ans;
    }
  });

  const totalScore = Object.values(processEarned).reduce((a, b) => a + b, 0);
  const maxScore = sub.maxScore;
  const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

  // 重新計算量尺與常模
  const scaleScore = calculatePIRLSScaleScore(totalScore, maxScore);
  const benchmark = getBenchmarkInfo(scaleScore);
  const normPR = estimateTheoreticalPR(scaleScore);

  sub.answers = updatedAnswers;
  sub.totalScore = totalScore;
  sub.percentage = percentage;
  sub.scaleScore = scaleScore;
  sub.benchmarkKey = benchmark.key;
  sub.benchmarkName = benchmark.name;
  sub.benchmarkDescription = benchmark.description;
  sub.normPR = normPR;
  sub.processScores = {
    level1: {
      earned: processEarned[1],
      total: processTotal[1],
      percentage: processTotal[1] > 0 ? Math.round((processEarned[1] / processTotal[1]) * 100) : 0,
    },
    level2: {
      earned: processEarned[2],
      total: processTotal[2],
      percentage: processTotal[2] > 0 ? Math.round((processEarned[2] / processTotal[2]) * 100) : 0,
    },
    level3: {
      earned: processEarned[3],
      total: processTotal[3],
      percentage: processTotal[3] > 0 ? Math.round((processEarned[3] / processTotal[3]) * 100) : 0,
    },
    level4: {
      earned: processEarned[4],
      total: processTotal[4],
      percentage: processTotal[4] > 0 ? Math.round((processEarned[4] / processTotal[4]) * 100) : 0,
    },
  };
  sub.isTeacherReviewed = true;
  sub.reviewStatus = 'teacher_reviewed';
  sub.reviewedByRole = 'teacher';
  sub.reviewedAt = new Date().toISOString();
  sub.reviewedBy = reviewerName;
  if (teacherGeneralNote !== undefined) {
    sub.teacherGeneralNote = teacherGeneralNote;
  }
  if (aiPedagogicalAdvice !== undefined) {
    sub.aiPedagogicalAdvice = aiPedagogicalAdvice;
  }

  // 重新計算同試卷所有學生的班級同儕 PR
  const testSubs = Object.values(state.submissions).filter((s) => s.testPaperId === sub.testPaperId);
  const allScores = testSubs.map((s) => s.totalScore);
  for (const s of testSubs) {
    s.classPR = calculatePercentileRank(s.totalScore, allScores);
  }

  saveLocalDB(state);

  // 平行進行單筆 Firestore 寫入與 Blob 持久化備援，大幅縮減 90% 儲存等待時間
  await Promise.allSettled([
    syncSubmissionToFirestore(sub),
    ...testSubs.filter((s) => s.id !== sub.id).map((s) => syncSubmissionToFirestore(s)),
    syncToBlob(state),
  ]);

  return sub;
}

export interface TestPaperClassStats {
  submittedCount: number;
  avgScore: number;
  maxScore: number;
}

export interface TestPaperAssignmentStats {
  totalSubmitted: number;
  classes: Record<string, TestPaperClassStats>; // className -> stats
}

/**
 * 統計全站各試卷在各班級中的實際作答與繳卷概況（指派明細表專用）
 */
export async function getAssignmentStatsSummary(): Promise<Record<string, TestPaperAssignmentStats>> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  const summary: Record<string, TestPaperAssignmentStats> = {};

  const allSubs = Object.values(state.submissions || {});

  for (const sub of allSubs) {
    const paperId = sub.testPaperId;
    if (!summary[paperId]) {
      summary[paperId] = { totalSubmitted: 0, classes: {} };
    }
    summary[paperId].totalSubmitted++;

    const cName = sub.className || '自主練習/無班級';
    if (!summary[paperId].classes[cName]) {
      summary[paperId].classes[cName] = { submittedCount: 0, avgScore: 0, maxScore: 0 };
    }
    const clsStats = summary[paperId].classes[cName];
    clsStats.submittedCount++;
    clsStats.maxScore = Math.max(clsStats.maxScore, sub.totalScore);
  }

  // 計算各班平均分
  for (const [paperId, stats] of Object.entries(summary)) {
    for (const [cName, cStats] of Object.entries(stats.classes)) {
      const matchingSubs = allSubs.filter(
        (s) => s.testPaperId === paperId && (s.className || '自主練習/無班級') === cName
      );
      if (matchingSubs.length > 0) {
        const sum = matchingSubs.reduce((acc, s) => acc + s.totalScore, 0);
        cStats.avgScore = Math.round((sum / matchingSubs.length) * 10) / 10;
      }
    }
  }

  return summary;
}

/**
 * 直接更新與儲存受測紀錄 (支援平行 Firestore 與 Blob 快速持久化)
 */
export async function saveSubmissionDirectly(submission: ExamSubmission): Promise<ExamSubmission> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  state.submissions[submission.id] = submission;
  saveLocalDB(state);

  await Promise.allSettled([
    syncSubmissionToFirestore(submission),
    syncToBlob(state),
  ]);

  return submission;
}

function resolveCorrectOptionForQuestion(q: TestPaper['questions'][number]) {
  const correctOpt =
    q.options?.find((o) => o.isCorrect) ||
    q.options?.find(
      (o) => o.label.toUpperCase() === (q.correctAnswerLabel || '').trim().toUpperCase()
    );
  const correctLabel = (correctOpt?.label || q.correctAnswerLabel || '').trim();
  return { correctOpt, correctLabel };
}

/**
 * 檢查是否已有繳交考卷之選擇題對錯、得分或題目配分與目前試卷設定不一致
 * （例如在自動重算功能上線前就已修正過試卷正解的歷史遺留資料）
 */
export async function hasOutOfSyncSubmissions(testPaper: TestPaper): Promise<boolean> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();
  const matchingSubs = Object.values(state.submissions || {}).filter(
    (s) => s.testPaperId === testPaper.id
  );
  if (matchingSubs.length === 0) return false;

  const questionById = new Map(testPaper.questions.map((q) => [q.id, q]));
  const questionByNumber = new Map(testPaper.questions.map((q) => [q.questionNumber, q]));

  for (const sub of matchingSubs) {
    for (const ans of sub.answers || []) {
      const q = questionById.get(ans.questionId) || questionByNumber.get(ans.questionNumber);
      if (!q) continue;

      if (q.points !== ans.points || q.processLevelNumber !== ans.processLevelNumber) {
        return true;
      }

      if (q.type === 'multiple_choice') {
        const studentAns = (ans.studentAnswer || '').trim().toUpperCase();
        const { correctLabel } = resolveCorrectOptionForQuestion(q);
        const expectedCorrect = studentAns === correctLabel.toUpperCase();
        const expectedScore = expectedCorrect ? q.points : 0;
        if (
          ans.isCorrect !== expectedCorrect ||
          ans.score !== expectedScore ||
          (ans.teacherScore !== undefined && ans.teacherScore !== expectedScore)
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * 當教師修改試卷（如更正選擇題正解、調整配分或認知層次）並儲存時，
 * 自動從資料庫撈取所有已繳交該試卷的學生考卷，重算選擇題對錯、四層次得分、PIRLS 量尺與 PR。
 * （保留教師已手動複閱給分的簡答題成績，不予覆蓋）
 */
export async function recalculateSubmissionsForTestPaper(
  testPaper: TestPaper
): Promise<{ updatedCount: number }> {
  await syncCloudOnBoot();
  const state = ensureLocalDB();

  const matchingSubs = Object.values(state.submissions || {}).filter(
    (s) => s.testPaperId === testPaper.id
  );

  if (matchingSubs.length === 0) {
    return { updatedCount: 0 };
  }

  const questionById = new Map(testPaper.questions.map((q) => [q.id, q]));
  const questionByNumber = new Map(testPaper.questions.map((q) => [q.questionNumber, q]));

  for (const sub of matchingSubs) {
    sub.testPaperTitle = testPaper.title;

    const processEarned = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const processTotal = { 1: 0, 2: 0, 3: 0, 4: 0 };

    sub.answers = (sub.answers || []).map((ans) => {
      const q = questionById.get(ans.questionId) || questionByNumber.get(ans.questionNumber);
      if (!q) {
        const pLevel = (ans.processLevelNumber || 1) as 1 | 2 | 3 | 4;
        processTotal[pLevel] += ans.points || 0;
        processEarned[pLevel] += ans.score || 0;
        return ans;
      }

      const pLevel = (q.processLevelNumber || 1) as 1 | 2 | 3 | 4;
      processTotal[pLevel] += q.points;

      if (q.type === 'multiple_choice') {
        const studentAns = (ans.studentAnswer || '').trim();
        const { correctOpt, correctLabel } = resolveCorrectOptionForQuestion(q);
        const isCorrect = studentAns.toUpperCase() === correctLabel.toUpperCase();
        const newScore = isCorrect ? q.points : 0;
        const opt = q.options?.find((o) => o.label.toUpperCase() === studentAns.toUpperCase());

        processEarned[pLevel] += newScore;

        return {
          ...ans,
          questionNumber: q.questionNumber,
          processLevel: q.processLevel,
          processLevelNumber: q.processLevelNumber,
          points: q.points,
          maxScore: q.points,
          originalScore: newScore,
          score: newScore,
          ...(ans.teacherScore !== undefined ? { teacherScore: newScore } : {}),
          isCorrect,
          code: isCorrect ? '10' : '79',
          aiFeedback: {
            strength: isCorrect
              ? '答對了！你準確找出了正確選項！'
              : '這次選錯了，不用氣餒！',
            weakness: isCorrect
              ? opt?.explanation || '分析完全正確。'
              : `你選擇了 ${studentAns || '未作答'}。正確答案為 ${correctLabel}。${correctOpt?.explanation || ''}`,
            scaffoldingTip: isCorrect
              ? '繼續保持這樣敏銳的觀察力！'
              : '建議重新回到相關段落，核對文字描寫的細節差異。',
            evidenceFound: isCorrect,
            evidenceDetails: isCorrect ? ['成功選出對應選項'] : [],
          },
        };
      }

      // 簡答題：保留既有分數與教師手動批閱結果（若題目滿分被調降則不超過新滿分）
      const preservedScore = Math.max(0, Math.min(q.points, ans.score));
      processEarned[pLevel] += preservedScore;

      return {
        ...ans,
        questionNumber: q.questionNumber,
        processLevel: q.processLevel,
        processLevelNumber: q.processLevelNumber,
        points: q.points,
        maxScore: q.points,
        score: preservedScore,
      };
    });

    const totalScore = Object.values(processEarned).reduce((a, b) => a + b, 0);
    const maxScore = Object.values(processTotal).reduce((a, b) => a + b, 0);
    const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

    const scaleScore = calculatePIRLSScaleScore(totalScore, maxScore);
    const benchmark = getBenchmarkInfo(scaleScore);
    const normPR = estimateTheoreticalPR(scaleScore);

    sub.totalScore = totalScore;
    sub.maxScore = maxScore;
    sub.percentage = percentage;
    sub.scaleScore = scaleScore;
    sub.benchmarkKey = benchmark.key;
    sub.benchmarkName = benchmark.name;
    sub.benchmarkDescription = benchmark.description;
    sub.normPR = normPR;
    sub.processScores = {
      level1: {
        earned: processEarned[1],
        total: processTotal[1],
        percentage: processTotal[1] > 0 ? Math.round((processEarned[1] / processTotal[1]) * 100) : 0,
      },
      level2: {
        earned: processEarned[2],
        total: processTotal[2],
        percentage: processTotal[2] > 0 ? Math.round((processEarned[2] / processTotal[2]) * 100) : 0,
      },
      level3: {
        earned: processEarned[3],
        total: processTotal[3],
        percentage: processTotal[3] > 0 ? Math.round((processEarned[3] / processTotal[3]) * 100) : 0,
      },
      level4: {
        earned: processEarned[4],
        total: processTotal[4],
        percentage: processTotal[4] > 0 ? Math.round((processEarned[4] / processTotal[4]) * 100) : 0,
      },
    };
  }

  // 重新計算該試卷所有學生的同儕 PR
  const allScores = matchingSubs.map((s) => s.totalScore);
  for (const s of matchingSubs) {
    s.classPR = calculatePercentileRank(s.totalScore, allScores);
  }

  saveLocalDB(state);

  await Promise.allSettled([
    ...matchingSubs.map((s) => syncSubmissionToFirestore(s)),
    syncToBlob(state),
  ]);

  return { updatedCount: matchingSubs.length };
}
