import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/jwt';
import { getSubmissionById, getTestPaperById, saveSubmissionDirectly } from '@/lib/db';
import { regradeQuestionWithAI, regradeSubmissionBatchWithAI } from '@/lib/gemini-regrader';

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const token = req.cookies.get('pirls_token')?.value;
    if (!token) {
      return NextResponse.json({ error: '請先登入' }, { status: 401 });
    }

    const session = await verifySessionToken(token);
    if (!session || (session.role !== 'teacher' && session.role !== 'admin')) {
      return NextResponse.json({ error: '無教師閱卷權限' }, { status: 403 });
    }

    const submissionId = params.id;
    const submission = await getSubmissionById(submissionId);
    if (!submission) {
      return NextResponse.json({ error: '找不到該受測紀錄' }, { status: 404 });
    }

    const testPaper = await getTestPaperById(submission.testPaperId);
    if (!testPaper) {
      return NextResponse.json({ error: '找不到對應試卷' }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const { questionId } = body;
    const apiKey = (body.apiKey || '').trim() || process.env.GEMINI_API_KEY?.trim();
    const preferredModel = (body.preferredModel || '').trim() || undefined;

    // 篩選欲重新評閱之題目 (若指定 questionId 則只針對該題，否則針對全卷開放簡答題)
    const targetAnswers = questionId
      ? submission.answers.filter((a) => a.questionId === questionId)
      : submission.answers.filter((a) => a.type === 'constructed_response');

    if (targetAnswers.length === 0) {
      return NextResponse.json({ error: '找不到欲再閱之開放簡答題' }, { status: 400 });
    }

    const regradeResults = [];
    const targetItems = targetAnswers
      .map((ans) => {
        const q = testPaper.questions.find((item) => item.id === ans.questionId);
        if (!q) return null;
        return { ans, question: q, studentAnswer: ans.studentAnswer };
      })
      .filter((x): x is { ans: (typeof targetAnswers)[number]; question: NonNullable<(typeof testPaper.questions)[number]>; studentAnswer: string } => x !== null);

    const batchResults =
      targetItems.length > 1
        ? await regradeSubmissionBatchWithAI({
            testPaper,
            items: targetItems.map(({ question, studentAnswer }) => ({ question, studentAnswer })),
            apiKey,
            preferredModel,
          })
        : null;

    for (const { ans, question: q } of targetItems) {
      const result = batchResults
        ? batchResults.get(q.id)!
        : await regradeQuestionWithAI({
            testPaper,
            question: q,
            studentAnswer: ans.studentAnswer,
            apiKey,
            preferredModel,
          });

      // 同步更新 ans 裡的 aiFeedback 與 aiRegradeSuggestion
      ans.aiRegraded = true;
      ans.aiRegradeSuggestion = {
        suggestedScore: result.suggestedScore,
        reason: result.reason,
        evidenceFound: result.keyEvidenceFound,
        improvedFeedback: result.improvedFeedback,
      };
      ans.aiFeedback = {
        strength: result.strength,
        weakness: result.weakness,
        scaffoldingTip: result.scaffoldingTip || '試著對照文章關鍵字再思考看看',
        evidenceFound: result.keyEvidenceFound.length > 0,
        evidenceDetails: result.keyEvidenceFound,
      };

      regradeResults.push({
        ...result,
        questionNumber: q.questionNumber,
        originalScore: ans.score,
        strength: result.strength,
        weakness: result.weakness,
        scaffoldingTip: result.scaffoldingTip,
      });
    }

    // 持久化儲存最新 AI 審閱結果至資料庫
    await saveSubmissionDirectly(submission);

    return NextResponse.json({
      success: true,
      message: `已成功完成 ${regradeResults.length} 題之 AI 深度再閱卷！`,
      results: regradeResults,
    });
  } catch (error: any) {
    console.error('[AI Regrade API Error]:', error);
    return NextResponse.json({ error: error.message || 'AI 再閱卷異常' }, { status: 500 });
  }
}
