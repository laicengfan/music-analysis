/**
 * 曲目备份导入导出与初始乐谱模板单元测试：
 * 验证 JSON 协议校验、3 种初始乐谱模板结构，以及在静态模式下《多声部对比示例》6 声部完整导出并合并导入后 ID 全部重映射且不覆盖原曲。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportMotifsToMidi, midiTrackToMotifs } from '@music-analysis/shared';
import {
  demoEditorApi,
  demoProjectsApi,
  flushDemoDatabase,
  resetDemoDatabase,
} from '@/demo/demoBackend';

vi.mock('@/api/projects', () => ({
  projectsApi: demoProjectsApi,
}));

vi.mock('@/features/editor/api/editorApi', () => ({
  editorApi: demoEditorApi,
}));

import {
  exportProjectArchive,
  exportWorkspaceArchive,
  importArchive,
  parseArchiveFileText,
} from './projectArchive';
import { buildTemplateSeed, buildVoicePhraseTemplateSeed } from './projectTemplates';

describe('projectArchive & projectTemplates', () => {
  beforeEach(async () => {
    await resetDemoDatabase();
  });

  it('严格校验曲目备份文件格式并拒绝非法、畸形或非本应用备份', () => {
    expect(() => parseArchiveFileText('{bad json')).toThrow('无法读取');
    expect(() => parseArchiveFileText('null')).toThrow('格式不正确');
    expect(() => parseArchiveFileText(JSON.stringify({ format: 'other', items: [] }))).toThrow('无法识别');
    expect(() =>
      parseArchiveFileText(JSON.stringify({ format: 'music-analysis-archive', version: 1, items: [] })),
    ).toThrow('没有包含任何曲目');
    expect(() =>
      parseArchiveFileText(
        JSON.stringify({
          format: 'music-analysis-archive',
          version: 1,
          items: [{ project: { name: '坏数据' }, tree: [], motifs: [] }],
        }),
      ),
    ).toThrow('不完整或已损坏');
    expect(() =>
      parseArchiveFileText(
        JSON.stringify({
          format: 'music-analysis-archive',
          version: 1,
          items: [{ project: { name: 123 }, tree: [], motifs: {} }],
        }),
      ),
    ).toThrow('不完整或已损坏');
  });

  it('生成 3 种独立初始乐谱模板且空白模板返回 null', () => {
    expect(buildTemplateSeed('blank')).toBeNull();

    const pop = buildTemplateSeed('pop_44')!;
    expect(pop.tree).toHaveLength(1);
    const popId = pop.tree[0].id;
    expect(pop.motifs[popId]).toHaveLength(2);
    expect(pop.settings[popId].voice_role).toBe('melody');
    expect(pop.settings[popId].instrument).toBe('grand_piano');

    const ballad = buildTemplateSeed('ballad_68')!;
    expect(ballad.tree).toHaveLength(1);
    const balladId = ballad.tree[0].id;
    expect(ballad.settings[balladId].key_signature).toBe('G');
    expect(ballad.settings[balladId].instrument).toBe('grand_piano');

    const drums = buildTemplateSeed('drums_groove')!;
    const drumId = drums.tree[0].id;
    expect(drums.settings[drumId].voice_role).toBe('drums');
    expect(drums.settings[drumId].instrument).toBe('drum_kit');
    expect(drums.motifs[drumId].flatMap((m) => m.notes).every((n) => Boolean(n.drum_part))).toBe(true);

    const quarterBeats = (notes: { duration: number; is_dotted: boolean }[]) =>
      notes.reduce((sum, n) => sum + (4 / n.duration) * (n.is_dotted ? 1.5 : 1), 0);

    // 校验一级 pop_44 模板每组动机严格为 4 拍（防止应句 5 拍跨小节线回归）
    expect(pop.motifs[popId].every((m) => quarterBeats(m.notes) === 4)).toBe(true);

    expect(buildVoicePhraseTemplateSeed('blank', { timeSignature: '4/4', keySignature: 'F' })).toBeNull();

    // 4/4、3/4、6/8、5/4 下均严格对齐小节总拍数并继承曲目主调
    const melody44 = buildVoicePhraseTemplateSeed('melody', { timeSignature: '4/4', keySignature: 'D' })!;
    expect(melody44.settings.key_signature).toBe('D');
    expect(melody44.settings.instrument).toBe('grand_piano');
    expect(melody44.motifs.every((m) => quarterBeats(m.notes) === 4)).toBe(true);

    const bass34 = buildVoicePhraseTemplateSeed('bass', { timeSignature: '3/4', keySignature: 'G' })!;
    expect(bass34.settings.key_signature).toBe('G');
    expect(bass34.settings.instrument).toBe('electric_bass_finger');
    expect(bass34.motifs.every((m) => quarterBeats(m.notes) === 3)).toBe(true);

    const drum68 = buildVoicePhraseTemplateSeed('drums', { timeSignature: '6/8', keySignature: 'F' })!;
    expect(drum68.settings.key_signature).toBe('F');
    expect(drum68.settings.voice_role).toBe('drums');
    expect(drum68.settings.instrument).toBe('drum_kit');
    expect(drum68.motifs.every((m) => quarterBeats(m.notes) === 3)).toBe(true);

    const melody54 = buildVoicePhraseTemplateSeed('melody', { timeSignature: '5/4', keySignature: 'A' })!;
    expect(melody54.settings.key_signature).toBe('A');
    expect(melody54.motifs.every((m) => quarterBeats(m.notes) === 5)).toBe(true);
  });

  it('支持将春日影前奏 6 声部导出为工程文件并安全合并导入（新 ID 不覆盖原曲）', async () => {
    const archive = await exportProjectArchive('demo-haruhikage');
    expect(archive.scope).toBe('single');
    expect(archive.items).toHaveLength(1);

    const parsed = parseArchiveFileText(JSON.stringify(archive));
    const imported = await importArchive(parsed);
    expect(imported).toHaveLength(1);
    expect(imported[0].id).not.toBe('demo-haruhikage');

    const all = await demoProjectsApi.list();
    expect(all.total).toBe(5);

    // 原曲与导入曲均完整保留 6 条前奏声部
    const importedLib = await demoEditorApi.getMotifLibrary(imported[0].id);
    const origLib = await demoEditorApi.getMotifLibrary('demo-haruhikage');
    expect(new Set(importedLib.map((x) => x.phraseId)).size).toBe(6);
    expect(importedLib.length).toBe(origLib.length);
  });

  it('支持单曲 DataURL 头像、画布背景色与动效设置无损导出导入，且重复导入互不覆盖', async () => {
    const sampleAvatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    await demoProjectsApi.update('demo-mc', { canvas_bg: '#0f172a' });
    await demoEditorApi.uploadImage('demo-mc', sampleAvatar);
    await demoEditorApi.updatePhraseSettings('demo-mc-a1', { play_effect: 'prismGlass' });

    const leadMotifs = await demoEditorApi.getMotifs('demo-mc-a1');
    leadMotifs[0].group_image_url = sampleAvatar;
    leadMotifs[0].notes[0].image_url = sampleAvatar;
    await demoEditorApi.saveMotifs('demo-mc-a1', leadMotifs);

    const archive = await exportProjectArchive('demo-mc');
    const parsed = parseArchiveFileText(JSON.stringify(archive));

    // 连续导入 2 次验证合并策略安全
    const imported1 = await importArchive(parsed);
    const imported2 = await importArchive(parsed);
    await flushDemoDatabase();
    expect(imported1[0].id).not.toBe('demo-mc');
    expect(imported2[0].id).not.toBe(imported1[0].id);

    const ws1 = await demoEditorApi.getWorkspace(imported1[0].id);
    expect(ws1.project.canvas_bg).toBe('#0f172a');
    expect(ws1.images?.some((i) => i.url === sampleAvatar)).toBe(true);
    expect(ws1.phraseSettings?.[ws1.firstLeafId!]?.play_effect).toBe('prismGlass');
    expect(ws1.firstMotifs[0].group_image_url).toBe(sampleAvatar);
    expect(ws1.firstMotifs[0].notes[0].image_url).toBe(sampleAvatar);
  });

  it('支持整库导出 → 清空模拟换电脑 → 整库无损还原并保持原曲库顺序', async () => {
    const beforeList = await demoProjectsApi.list({ page: 1, size: 100 });
    const origSummary = await Promise.all(
      beforeList.list.map(async (p) => {
        const lib = await demoEditorApi.getMotifLibrary(p.id);
        return {
          name: p.name,
          phraseCount: new Set(lib.map((x) => x.phraseId)).size,
          motifCount: lib.length,
          noteCount: lib.reduce((sum, x) => sum + x.motif.notes.length, 0),
        };
      }),
    );

    const wsArchive = await exportWorkspaceArchive();
    expect(wsArchive.scope).toBe('workspace');
    expect(wsArchive.items).toHaveLength(4);

    // 模拟换到全新电脑（清空全部已有曲目）
    for (const p of beforeList.list) {
      await demoProjectsApi.remove(p.id);
    }
    expect((await demoProjectsApi.list()).total).toBe(0);

    const imported = await importArchive(parseArchiveFileText(JSON.stringify(wsArchive)));
    expect(imported).toHaveLength(4);
    expect(imported.map((p) => p.name)).toEqual(origSummary.map((s) => s.name));

    for (let i = 0; i < imported.length; i++) {
      const lib = await demoEditorApi.getMotifLibrary(imported[i].id);
      expect(new Set(lib.map((x) => x.phraseId)).size).toBe(origSummary[i].phraseCount);
      expect(lib.length).toBe(origSummary[i].motifCount);
      expect(lib.reduce((sum, x) => sum + x.motif.notes.length, 0)).toBe(origSummary[i].noteCount);
    }
  });

  it('支持极端字段容错与单曲导入失败时的原子回滚（不残留半成品空曲目）', async () => {
    const quirkyArchive = parseArchiveFileText(
      JSON.stringify({
        format: 'music-analysis-archive',
        version: 1,
        exportedAt: new Date().toISOString(),
        scope: 'single',
        items: [
          {
            project: {
              name: '容错测试曲',
              bpm: 99999,
              time_signature: 'invalid',
              author: '',
              key_signature: '',
            },
            tree: [{ id: 'p1', title: '', is_category: false, children: [] }],
            motifs: {
              p1: [{ id: 'm1', name: '无音符动机', group_height: 1, group_color: '' }],
            },
            phraseSettings: {},
          },
        ],
      }),
    );
    const created = await importArchive(quirkyArchive);
    expect(created[0].bpm).toBe(1000);
    expect(created[0].time_signature).toBe('4/4');
    expect(created[0].author).toBe('未署名');
    expect(created[0].key_signature).toBe('C');

    // 模拟 saveMotifs 中途失败：应回滚删除刚创建的曲目记录
    const countBeforeFail = (await demoProjectsApi.list()).total;
    const spy = vi.spyOn(demoEditorApi, 'saveMotifs').mockRejectedValueOnce(new Error('模拟磁盘失败'));
    const normalArchive = await exportProjectArchive('demo-etude');
    await expect(importArchive(normalArchive)).rejects.toThrow('模拟磁盘失败');
    spy.mockRestore();
    expect((await demoProjectsApi.list()).total).toBe(countBeforeFail);
  });

  it('导出非 data URL 图片路径（如本地服务端上传地址）时自动内嵌为 DataURL 并同步替换引用', async () => {
    const remotePath = '/api/uploads/demo-mc/avatar-local.png';
    const expectedDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const baseWs = await demoEditorApi.getWorkspace('demo-mc');
    const mockMotifs = JSON.parse(JSON.stringify(baseWs.firstMotifs)) as typeof baseWs.firstMotifs;
    mockMotifs[0].group_image_url = remotePath;
    mockMotifs[0].notes[0].image_url = remotePath;

    const wsSpy = vi.spyOn(demoEditorApi, 'getWorkspace').mockResolvedValueOnce({
      ...baseWs,
      images: [{ id: 'img-local', filename: 'avatar-local.png', url: remotePath }],
      firstMotifs: mockMotifs,
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
    } as Response);

    const origFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = expectedDataUrl;
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    try {
      const archive = await exportProjectArchive('demo-mc');
      expect(archive.items[0].images?.[0].url).toBe(expectedDataUrl);
      expect(archive.items[0].motifs['demo-mc-a1'][0].group_image_url).toBe(expectedDataUrl);
      expect(archive.items[0].motifs['demo-mc-a1'][0].notes[0].image_url).toBe(expectedDataUrl);
      expect(fetchSpy).toHaveBeenCalledWith(remotePath);
    } finally {
      wsSpy.mockRestore();
      fetchSpy.mockRestore();
      vi.stubGlobal('FileReader', origFileReader);
    }
  });

  it('支持旋律与架子鼓声部的 MIDI 导出 → 再导入往返校验', async () => {
    const melodyMotifs = await demoEditorApi.getMotifs('demo-mc-a1');
    const melodyMidi = exportMotifsToMidi(melodyMotifs, {
      name: '主旋律往返',
      bpm: 80,
      timeSignature: '4/4',
    });
    expect(melodyMidi.byteLength).toBeGreaterThan(0);
    const importedMelody = midiTrackToMotifs(melodyMidi, 0, {
      phraseName: '导入旋律',
      voiceRole: 'melody',
    });
    expect(importedMelody.noteCount).toBeGreaterThan(0);
    expect(importedMelody.motifs.length).toBeGreaterThan(0);

    const drumMotifs = await demoEditorApi.getMotifs('demo-haru-drums');
    const drumMidi = exportMotifsToMidi(drumMotifs, {
      name: '架子鼓往返',
      bpm: 98,
      timeSignature: '6/8',
    });
    expect(drumMidi.byteLength).toBeGreaterThan(0);
    const importedDrums = midiTrackToMotifs(drumMidi, 0, {
      phraseName: '导入鼓组',
      voiceRole: 'drums',
    });
    expect(importedDrums.noteCount).toBeGreaterThan(0);
    expect(importedDrums.motifs.flatMap((m) => m.notes).some((n) => Boolean(n.drum_part))).toBe(true);
  });
});
