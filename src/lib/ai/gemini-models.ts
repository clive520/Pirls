/**
 * Google Gemini 官方活躍文字生成模型單一資料來源 (2026-12)
 * - 已移除 2026-10 棄用之 gemini-3.7-flash 與停用/自動轉址之 1.5 / 2.0 / 2.5-flash / 2.5-pro
 * - 自動探測與靜態備援以高性價比、免費額度充裕之 3.8-flash / 3.5-flash-lite 為首選，並納管 Gemini 4 系列
 */
export const ACTIVE_FLASH_PRIORITY = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-4-argon',
] as const;

export interface GeminiModelOption {
  id: string;
  label: string;
  shortLabel: string;
  desc: string;
}

export const GEMINI_MODEL_OPTIONS: GeminiModelOption[] = [
  {
    id: 'auto',
    label: '🤖 智慧自動選擇',
    shortLabel: '🤖 智慧自動選擇 (推薦：官方最新活躍模型)',
    desc: '自動匹配 Google 官方最新活躍的 Flash 模型',
  },
  {
    id: 'gemini-3.8-flash',
    label: '⚡ Gemini 3.8 Flash (推薦首選)',
    shortLabel: '⚡ Gemini 3.8 Flash (新一代主力・複雜任務推薦)',
    desc: '新一代主力模型・適合複雜任務與四層次設題',
  },
  {
    id: 'gemini-4-hydrogen',
    label: '🧪 Gemini 4 Hydrogen (旗艦推理)',
    shortLabel: '🧪 Gemini 4 Hydrogen (旗艦深度推理・1M Context)',
    desc: 'Gemini 4 旗艦級深度推理模型・適合高難度長文與嚴謹評分',
  },
  {
    id: 'gemini-4-carbon',
    label: '💎 Gemini 4 Carbon (高階邏輯)',
    shortLabel: '💎 Gemini 4 Carbon (高階邏輯推理・結構化任務)',
    desc: '高階推理與精準 JSON 結構化輸出',
  },
  {
    id: 'gemini-4-neon',
    label: '✨ Gemini 4 Neon (高速新世代)',
    shortLabel: '✨ Gemini 4 Neon (新世代高速多模態)',
    desc: '兼具新世代理解力與迅速回應表現',
  },
  {
    id: 'gemini-3.6-flash',
    label: '🌐 Gemini 3.6 Flash',
    shortLabel: '🌐 Gemini 3.6 Flash (一般對話・多模態理解)',
    desc: '一般對話・多模態理解・文意流暢',
  },
  {
    id: 'gemini-3.5-flash',
    label: '🚀 Gemini 3.5 Flash',
    shortLabel: '🚀 Gemini 3.5 Flash (一般對話・大量請求)',
    desc: '一般對話・大量請求・穩定性佳',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: '💰 Gemini 3.5 Flash-Lite',
    shortLabel: '💰 Gemini 3.5 Flash-Lite (低成本・高頻率請求)',
    desc: '低成本・高頻率請求・回應迅速',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: '🍃 Gemini 3.1 Flash-Lite',
    shortLabel: '🍃 Gemini 3.1 Flash-Lite (輕量化・高效率任務)',
    desc: '輕量化・高效率任務・低延遲',
  },
];

/**
 * 嚴格過濾非文字生成模型或已明確棄用之舊版模型
 */
export function isExcludedGeminiModel(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes('tts') ||
    lower.includes('audio') ||
    lower.includes('image') ||
    lower.includes('imagen') ||
    lower.includes('veo') ||
    lower.includes('embed') ||
    lower.includes('realtime') ||
    lower.includes('live') ||
    lower.includes('search') ||
    lower.includes('aqa') ||
    lower.includes('1.5') ||
    lower.includes('2.0') ||
    lower.includes('3.7')
  );
}

/**
 * 將瀏覽器舊版設定中可能殘留之已棄用模型 ID 平滑映射至最新官方對應模型
 */
export function normalizePreferredGeminiModel(preferredModel?: string): string {
  const preferred = (preferredModel || '').trim();
  if (!preferred || preferred === 'auto') return 'auto';
  if (preferred === 'gemini-3.7-flash' || preferred === 'gemini-2.5-pro') return 'gemini-3.8-flash';
  if (preferred === 'gemini-2.5-flash') return 'gemini-3.5-flash-lite';
  if (isExcludedGeminiModel(preferred)) return 'auto';
  return preferred;
}
