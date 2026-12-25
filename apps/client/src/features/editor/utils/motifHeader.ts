/**
 * 动机标题胶囊排版辅助工具：
 * 在短乐句（仅 2~3 个音符）窄宽度场景下，优先保证动机主标题完整展示，
 * 仅在剩余空间充足时才展示副标题（`· 分组名`），并提供完整悬浮提示文案。
 */

/** 按宽字符（中文等）与窄字符（ASCII）估算标题渲染像素宽度 */
function estimateHeaderTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0xff ? fontSize * 1.02 : fontSize * 0.58;
  }
  return width;
}

/** 估算动机主标题在扣除内边距、色点及可选变换徽标后是否会溢出省略 */
export function isMotifTitleOverflowing(
  headerWidth: number,
  motifName: string,
  hasGhostBadge = false,
): boolean {
  const displayName = motifName || '未命名动机';
  const reserved = 20 + 16 + (hasGhostBadge ? 52 : 0);
  const titleWidth = estimateHeaderTextWidth(displayName, 12.5);
  return titleWidth > headerWidth - reserved;
}

/**
 * 判断标题栏在完整保留主标题后，是否仍有足够空间展示副标题。
 * 固定开销：左右内边距 20px + 色点及间距 16px + 可选变换徽标 52px + 副标题最小可读宽度 42px。
 */
export function canFitMotifGroupName(
  headerWidth: number,
  motifName: string,
  hasGhostBadge = false,
): boolean {
  const displayName = motifName || '未命名动机';
  const reserved = 20 + 16 + (hasGhostBadge ? 52 : 0);
  const titleWidth = estimateHeaderTextWidth(displayName, 12.5);
  const minGroupWidth = 42;
  return headerWidth - reserved - titleWidth >= minGroupWidth;
}

/** 生成动机标题栏悬浮提示文案（仅保留纯净主副标题，供 Tooltip 气泡展示） */
export function formatMotifHeaderTooltip(motifName: string, groupName = ''): string {
  const main = motifName || '未命名动机';
  return groupName ? `${main} · ${groupName}` : main;
}
