/**
 * 纯前端静态演示模式虚拟后端单元测试：
 * 验证曲目增删改查、关键词筛选、工作区加载、乐句树级联清理、动机库聚合、图片资产与演示态重置。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  demoAudioApi,
  demoEditorApi,
  demoProjectsApi,
  resetDemoDatabase,
} from './demoBackend';

describe('demoBackend（静态演示模式虚拟后端）', () => {
  beforeEach(() => {
    resetDemoDatabase();
  });

  it('内置 3 首精选教学示例曲目并支持关键词筛选与完整增删改查', async () => {
    const initial = await demoProjectsApi.list();
    expect(initial.total).toBe(3);
    expect(initial.list.map((p) => p.id)).toContain('demo-mc');
    expect(initial.list.map((p) => p.id)).toContain('demo-autumn');
    expect(initial.list.map((p) => p.id)).toContain('demo-etude');

    const filtered = await demoProjectsApi.list({ keyword: '液态玻璃' });
    expect(filtered.total).toBe(1);
    expect(filtered.list[0].id).toBe('demo-autumn');

    const created = await demoProjectsApi.create({
      name: '临时演示曲',
      bpm: 112,
      time_signature: '4/4',
      author: '测试作者',
      key_signature: 'G',
    });
    expect((await demoProjectsApi.list()).total).toBe(4);

    const updated = await demoProjectsApi.update(created.id, {
      bpm: 128,
      canvas_bg: '#111827',
    });
    expect(updated.bpm).toBe(128);
    expect(updated.canvas_bg).toBe('#111827');

    await demoProjectsApi.remove(created.id);
    expect((await demoProjectsApi.list()).total).toBe(3);
  });

  it('支持工作区加载、动机保存、视图设置更新与乐句树移除级联清理', async () => {
    const ws = await demoEditorApi.getWorkspace('demo-mc');
    expect(ws.project.id).toBe('demo-mc');
    expect(ws.firstLeafId).toBe('demo-mc-lead');
    expect(ws.firstMotifs.length).toBeGreaterThan(0);

    const library = await demoEditorApi.getMotifLibrary('demo-mc');
    expect(library.length).toBeGreaterThanOrEqual(7);

    const nextSettings = await demoEditorApi.updatePhraseSettings('demo-mc-lead', {
      play_effect: 'prismGlass',
    });
    expect(nextSettings.play_effect).toBe('prismGlass');

    // 从目录树移除鼓组乐句后，对应分片动机与设置应同步清理
    await demoEditorApi.savePhraseTree('demo-mc', [
      {
        id: 'cat-demo-mc',
        title: '精简段落',
        is_category: true,
        children: [{ id: 'demo-mc-lead', title: '主旋律', is_category: false, children: [] }],
      },
    ]);
    expect(await demoEditorApi.getMotifs('demo-mc-drums')).toEqual([]);
    const refreshed = await demoEditorApi.getWorkspace('demo-mc');
    expect(refreshed.phraseSettings?.['demo-mc-drums']).toBeUndefined();
  });

  it('支持音符头像上传删除、音频环境检测降级及一键重置', async () => {
    const img = await demoEditorApi.uploadImage('demo-mc', 'data:image/png;base64,AAAA');
    expect(img.url).toBe('data:image/png;base64,AAAA');
    expect(await demoEditorApi.listImages('demo-mc')).toHaveLength(1);

    await demoEditorApi.deleteImage('demo-mc', img.filename);
    expect(await demoEditorApi.listImages('demo-mc')).toHaveLength(0);

    const env = await demoAudioApi.checkEnv();
    expect(env.ready).toBe(false);
    await expect(demoAudioApi.getJob('any')).rejects.toThrow('静态演示版');

    await demoProjectsApi.remove('demo-etude');
    expect((await demoProjectsApi.list()).total).toBe(2);
    resetDemoDatabase();
    expect((await demoProjectsApi.list()).total).toBe(3);
  });
});
