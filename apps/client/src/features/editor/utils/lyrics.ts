const CJK_KANA_HANGUL_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const LYRIC_PUNCT_RE = /[，。！？、；：“”‘’（）()《》【】[\].,!?;:~—…·]/g;

/**
 * 批量填词分词工具：将混合中/日/韩/英歌词拆分为逐音符词元：
 * - 中文 / 日文假名 / 韩文：每字对应 1 个音符
 * - 英文 / 拉丁语系：按空格分词并自动拆分连字符音节（如 "to-ge-ther"）
 */
export function tokenizeLyrics(raw: string, stripPunct = true): string[] {
  const cleaned = stripPunct ? raw.replace(LYRIC_PUNCT_RE, ' ') : raw;
  const tokens: string[] = [];
  let buf = '';

  const flushBuf = () => {
    if (!buf) return;
    const parts = buf.split('-').filter(Boolean);
    for (const p of parts) tokens.push(p);
    buf = '';
  };

  for (const ch of cleaned) {
    if (/\s/.test(ch)) {
      flushBuf();
    } else if (CJK_KANA_HANGUL_RE.test(ch)) {
      flushBuf();
      tokens.push(ch);
    } else {
      buf += ch;
    }
  }
  flushBuf();
  return tokens;
}
