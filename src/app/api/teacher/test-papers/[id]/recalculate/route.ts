import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken } from '@/lib/jwt';
import { getTestPaperById, recalculateSubmissionsForTestPaper } from '@/lib/db';

/**
 * 依目前試卷最新正解與配分，手動觸發全班已繳交考卷之選擇題與總分/量尺/PR 重新計算
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const token = req.cookies.get('pirls_token')?.value;
  if (!token) {
    return NextResponse.json({ error: '未登入' }, { status: 401 });
  }
  const session = await verifySessionToken(token);
  if (!session || (session.role !== 'teacher' && session.role !== 'admin')) {
    return NextResponse.json({ error: '無存取權限' }, { status: 403 });
  }

  const testPaper = await getTestPaperById(params.id);
  if (!testPaper) {
    return NextResponse.json({ error: '找不到該試卷' }, { status: 404 });
  }

  if (testPaper.creatorId !== session.userId && session.role !== 'admin') {
    return NextResponse.json(
      { error: '僅試卷建立者或管理員可執行成績校正' },
      { status: 403 }
    );
  }

  const result = await recalculateSubmissionsForTestPaper(testPaper);
  return NextResponse.json({
    success: true,
    updatedCount: result.updatedCount,
  });
}
