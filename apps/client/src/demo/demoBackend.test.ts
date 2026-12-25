/**
 * 纯前端静态演示模式虚拟后端单元测试：
 * 验证曲目增删改查、关键词筛选、工作区加载、乐句树级联清理、动机库聚合、图片资产与演示态重置。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  demoAudioApi,
  demoEditorApi,
  demoProjectsApi,
  flushDemoDatabase,
  resetDemoDatabase,
} from './demoBackend';

describe('demoBackend（静态演示模式虚拟后端）', () => {
  beforeEach(async () => {
    await resetDemoDatabase();
  });

  it('内置 4 首精选示例曲目（含《多声部对比示例》6 声部且无头像图片）并支持增删改查', async () => {
    const initial = await demoProjectsApi.list();
    expect(initial.total).toBe(4);
    expect(initial.list[0].id).toBe('demo-haruhikage');
    expect(initial.list[0].name).toBe('多声部对比示例');
    expect(initial.list[0].author).toBe('来蹭饭');
    expect(initial.list.map((p) => p.id)).toContain('demo-mc');
    expect(initial.list.map((p) => p.id)).toContain('demo-autumn');
    expect(initial.list.map((p) => p.id)).toContain('demo-etude');

    // 验证《多声部对比示例》6 声部完整且已彻底移除头像图片，统一渲染纯色音符球
    const haruLib = await demoEditorApi.getMotifLibrary('demo-haruhikage');
    expect(new Set(haruLib.map((i) => i.phraseId)).size).toBe(6);
    for (const item of haruLib) {
      expect(item.motif.group_image_url).toBeUndefined();
      for (const note of item.motif.notes) {
        expect(note.image_url).toBeUndefined();
      }
    }

    const filtered = await demoProjectsApi.list({ keyword: '秋日' });
    expect(filtered.total).toBe(1);
    expect(filtered.list[0].id).toBe('demo-autumn');

    const created = await demoProjectsApi.create({
      name: '临时演示曲',
      bpm: 112,
      time_signature: '4/4',
      author: '测试作者',
      key_signature: 'G',
    });
    expect((await demoProjectsApi.list()).total).toBe(5);

    const updated = await demoProjectsApi.update(created.id, {
      bpm: 128,
      canvas_bg: '#111827',
    });
    expect(updated.bpm).toBe(128);
    expect(updated.canvas_bg).toBe('#111827');

    await demoProjectsApi.remove(created.id);
    expect((await demoProjectsApi.list()).total).toBe(4);
  });

  it('支持工作区加载、动机保存、视图设置更新与乐句树移除级联清理', async () => {
    const ws = await demoEditorApi.getWorkspace('demo-mc');
    expect(ws.project.id).toBe('demo-mc');
    expect(ws.tree[0].title).toBe('A 段');
    expect(ws.tree[0].children[0].title).toBe('乐句 A1');
    expect(ws.firstLeafId).toBe('demo-mc-a1');
    expect(ws.firstMotifs).toHaveLength(4);
    expect(ws.firstMotifs.reduce((sum, m) => sum + m.notes.length, 0)).toBe(22);

    const library = await demoEditorApi.getMotifLibrary('demo-mc');
    expect(library).toHaveLength(4);

    const nextSettings = await demoEditorApi.updatePhraseSettings('demo-mc-a1', {
      play_effect: 'prismGlass',
    });
    expect(nextSettings.play_effect).toBe('prismGlass');

    // 从目录树移除铺底乐句后，对应分片动机与设置应同步清理
    await demoEditorApi.savePhraseTree('demo-autumn', [
      {
        id: 'cat-demo-autumn',
        title: '精简段落',
        is_category: true,
        children: [{ id: 'demo-autumn-lead', title: '主旋律', is_category: false, children: [] }],
      },
    ]);
    expect(await demoEditorApi.getMotifs('demo-autumn-pad')).toEqual([]);
    const refreshed = await demoEditorApi.getWorkspace('demo-autumn');
    expect(refreshed.phraseSettings?.['demo-autumn-pad']).toBeUndefined();
  });

  it('支持音符头像上传删除、音频环境检测降级及一键重置', async () => {
    const img = await demoEditorApi.uploadImage('demo-mc', 'data:image/png;base64,AAAA');
    expect(img.url).toBe('data:image/png;base64,AAAA');
    expect(await demoEditorApi.listImages('demo-mc')).toHaveLength(1);

    await demoEditorApi.deleteImage('demo-mc', img.filename);
    expect(await demoEditorApi.listImages('demo-mc')).toHaveLength(0);

    const env = await demoAudioApi.checkEnv();
    expect(env.ready).toBe(false);
    await expect(demoAudioApi.getJob('any')).rejects.toThrow('本地音频引擎');

    await demoProjectsApi.remove('demo-etude');
    expect((await demoProjectsApi.list()).total).toBe(3);
    await flushDemoDatabase();
    await resetDemoDatabase();
    expect((await demoProjectsApi.list()).total).toBe(4);
  });

  it('连续批量写入经微任务合并后可通过 flushDemoDatabase 一致落盘', async () => {
    const p1 = await demoProjectsApi.create({
      name: '批量 A',
      bpm: 100,
      time_signature: '4/4',
      author: '测试',
      key_signature: 'C',
    });
    const p2 = await demoProjectsApi.create({
      name: '批量 B',
      bpm: 120,
      time_signature: '3/4',
      author: '测试',
      key_signature: 'G',
    });
    await demoEditorApi.savePhraseTree(p1.id, [{ id: 'p1-l', title: '乐句', is_category: false, children: [] }]);
    await demoEditorApi.savePhraseTree(p2.id, [{ id: 'p2-l', title: '乐句', is_category: false, children: [] }]);
    await flushDemoDatabase();
    expect((await demoProjectsApi.list()).total).toBe(6);
    expect((await demoEditorApi.getWorkspace(p1.id)).tree).toHaveLength(1);
    expect((await demoEditorApi.getWorkspace(p2.id)).tree).toHaveLength(1);
  });

  it('修改曲目 BPM 时默认等比缩放全曲 MIDI 事实层秒数，并支持显式关闭', async () => {
    const created = await demoProjectsApi.create({
      name: 'BPM 缩放测试',
      bpm: 120,
      time_signature: '4/4',
      author: '测试',
      key_signature: 'C',
    });
    const phraseId = `${created.id}-p1`;
    await demoEditorApi.savePhraseTree(created.id, [
      { id: phraseId, title: '主旋律', is_category: false, children: [] },
    ]);
    await demoEditorApi.saveMotifs(phraseId, [
      {
        id: 'm-bpm',
        name: '主题',
        group_name: '',
        group_height: 0,
        group_color: '#3b82f6',
        notes: [
          {
            id: 'n1',
            melody: 1,
            duration: 4,
            octave: 'default',
            accidental: 'default',
            is_rest: false,
            is_dotted: false,
            is_triplet: false,
            is_sustain: false,
            height: 7,
            lyric: '',
            color: '',
            midi: 60,
            start_sec: 0,
            end_sec: 0.5,
          },
        ],
      },
    ]);

    await demoProjectsApi.update(created.id, { bpm: 60 });
    expect((await demoEditorApi.getMotifs(phraseId))[0].notes[0].end_sec).toBeCloseTo(1.0, 3);

    await demoProjectsApi.update(created.id, { bpm: 120 }, { scaleFactTimings: false });
    expect((await demoEditorApi.getMotifs(phraseId))[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
  });
});
