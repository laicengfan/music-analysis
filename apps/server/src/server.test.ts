import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Motif } from '@music-analysis/shared';
import { ShardedMotifRepository } from './repositories/shardedMotifRepo.js';
import { app } from './app.js';

function makeMotif(id: string, name: string): Motif {
  return {
    id,
    name,
    group_name: 'Test',
    group_height: 0,
    group_color: '#3b82f6',
    notes: [
      {
        id: `${id}-n1`,
        melody: 1,
        duration: 4,
        octave: 'default',
        accidental: 'default',
        is_rest: false,
        is_dotted: false,
        is_triplet: false,
        is_sustain: false,
        height: 8,
        lyric: '',
        color: '',
      },
    ],
  };
}

describe('ShardedMotifRepository', () => {
  it('migrates legacy monolithic motifs.json into per-phrase shards and preserves backup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sharded-motif-test-'));
    try {
      const legacyFile = join(dir, 'motifs.json');
      const shardsDir = join(dir, 'motifs');
      await writeFile(
        legacyFile,
        JSON.stringify({
          'phr-alpha': [makeMotif('m1', 'Alpha')],
          'phr-beta': [makeMotif('m2', 'Beta')],
        }),
        'utf-8',
      );

      const repo = new ShardedMotifRepository(shardsDir, legacyFile, () => ({}));
      const alpha = await repo.get('phr-alpha');
      expect(alpha).toHaveLength(1);
      expect(alpha[0].name).toBe('Alpha');

      // 旧版单文件已备份且分片文件已写入
      expect(existsSync(legacyFile)).toBe(false);
      expect(existsSync(join(dir, 'motifs.legacy.json.bak'))).toBe(true);
      expect(existsSync(join(shardsDir, 'phr-alpha.json'))).toBe(true);
      expect(existsSync(join(shardsDir, 'phr-beta.json'))).toBe(true);

      // 同一乐句的并发写入可安全串行化
      await Promise.all([
        repo.save('phr-alpha', [makeMotif('m1', 'Write-1')]),
        repo.save('phr-alpha', [makeMotif('m1', 'Write-2')]),
        repo.save('phr-alpha', [makeMotif('m1', 'Write-3')]),
      ]);
      const finalAlpha = await repo.get('phr-alpha');
      expect(finalAlpha[0].name).toBe('Write-3');
      const diskRaw = JSON.parse(await readFile(join(shardsDir, 'phr-alpha.json'), 'utf-8')) as Motif[];
      expect(diskRaw[0].name).toBe('Write-3');

      // 删除操作会同步移除对应分片文件
      await repo.deleteMany(['phr-beta']);
      expect(existsSync(join(shardsDir, 'phr-beta.json'))).toBe(false);
      expect(await repo.get('phr-beta')).toEqual([]);

      // 含路径穿越字符的乐句 ID 会被拦截拒绝
      await expect(repo.get('../../etc/passwd')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Hono API integration', () => {
  it('returns healthy status from /api/health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { code: number; data: { status: string } };
    expect(body.code).toBe(200);
    expect(body.data.status).toBe('healthy');
  });

  it('rejects path traversal on image uploads endpoint', async () => {
    const res = await app.request('/api/uploads/..%2F..%2Fetc/passwd');
    expect(res.status).toBe(404);
  });

  it('returns HTTP 400 (not 500) on invalid phraseId or projectId parameters', async () => {
    const badPhraseRes = await app.request('/api/phrases/..%2Fetc/motifs');
    expect(badPhraseRes.status).toBe(400);

    const badProjectRes = await app.request('/api/projects/..%2Fetc/workspace');
    expect(badProjectRes.status).toBe(400);
  });

  it('rejects CLI flag injection and path traversal in audio deharmonize model parameter', async () => {
    const flagRes = await app.request('/api/audio/jobs/sep-test123/deharmonize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: '--evil-flag' }),
    });
    expect(flagRes.status).toBe(400);
    const flagBody = (await flagRes.json()) as { code: number; message: string };
    expect(flagBody.message).toBe('无效的模型名称');

    const traversalRes = await app.request('/api/audio/jobs/sep-test123/deharmonize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: '../secret.ckpt' }),
    });
    expect(traversalRes.status).toBe(400);
  });

  it('completes full project + phrase + motif workspace lifecycle with cache invalidation', async () => {
    let createdProjectId: string | null = null;
    try {
      // 1. 创建临时测试项目
      const createRes = await app.request('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '__vitest_temp_project__',
          author: 'Vitest',
          bpm: 132,
          time_signature: '4/4',
          key_signature: 'G',
        }),
      });
      const created = (await createRes.json()) as { data?: { id: string } };
      createdProjectId = created.data?.id ?? null;
      expect(createRes.status).toBe(201);
      expect(createdProjectId).toBeTruthy();

      const testPhraseId = `phr-vt-${createdProjectId}`;
      // 2. 保存乐句目录树
      const treeRes = await app.request(`/api/projects/${createdProjectId}/phrases`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tree: [{ id: testPhraseId, title: '主旋律', is_category: false, children: [] }],
        }),
      });
      expect(treeRes.status).toBe(200);

      // 3. 预热工作区聚合缓存
      const ws1Res = await app.request(`/api/projects/${createdProjectId}/workspace`);
      expect(ws1Res.status).toBe(200);
      const ws1 = (await ws1Res.json()) as { data: { firstMotifs: Motif[] } };
      expect(ws1.data.firstMotifs).toEqual([]);

      // 4. 保存动机并验证工作区缓存被立即失效
      const saveMotifRes = await app.request(`/api/phrases/${testPhraseId}/motifs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motifs: [makeMotif('vt-m1', '缓存验证动机')] }),
      });
      expect(saveMotifRes.status).toBe(200);

      const ws2Res = await app.request(`/api/projects/${createdProjectId}/workspace`);
      expect(ws2Res.status).toBe(200);
      const ws2 = (await ws2Res.json()) as { data: { firstMotifs: Motif[]; motifLibrary?: unknown } };
      expect(ws2.data.firstMotifs).toHaveLength(1);
      expect(ws2.data.firstMotifs[0].name).toBe('缓存验证动机');
      // 工作区载荷省略体积较大的动机库（进入编辑模式时按需懒加载）
      expect(ws2.data.motifLibrary).toBeUndefined();

      // 动机库专用接口按需返回项目全量动机
      const libRes = await app.request(`/api/projects/${createdProjectId}/motif-library`);
      expect(libRes.status).toBe(200);
      const lib = (await libRes.json()) as { data: { items: Array<{ motif: Motif }> } };
      expect(lib.data.items).toHaveLength(1);

      // 基于分片元信息的 O(1) ETag 在重复读取时返回 304
      const m1Res = await app.request(`/api/phrases/${testPhraseId}/motifs`);
      const mEtag = m1Res.headers.get('etag');
      expect(mEtag).toBeTruthy();
      const m304Res = await app.request(`/api/phrases/${testPhraseId}/motifs`, {
        headers: { 'If-None-Match': mEtag! },
      });
      expect(m304Res.status).toBe(304);

      // 5. 保存乐句配置后从目录树移除该乐句，验证孤立动机分片与配置会被级联清理
      const settingsRes = await app.request(`/api/phrases/${testPhraseId}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ play_effect: 'orb' }),
      });
      expect(settingsRes.status).toBe(200);

      const pruneTreeRes = await app.request(`/api/projects/${createdProjectId}/phrases`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tree: [] }),
      });
      expect(pruneTreeRes.status).toBe(200);

      const afterMotifsRes = await app.request(`/api/phrases/${testPhraseId}/motifs`);
      expect(afterMotifsRes.status).toBe(200);
      const afterMotifs = (await afterMotifsRes.json()) as { data: { motifs: Motif[] } };
      expect(afterMotifs.data.motifs).toEqual([]);

      const afterSettingsRes = await app.request(`/api/phrases/${testPhraseId}/settings`);
      expect(afterSettingsRes.status).toBe(200);
      const afterSettings = (await afterSettingsRes.json()) as { data: { settings: Record<string, unknown> } };
      expect(afterSettings.data.settings).toEqual({});
    } finally {
      if (createdProjectId) {
        await app.request(`/api/projects/${createdProjectId}`, { method: 'DELETE' });
      }
    }
  });

  it('scales fact-layer timestamps when project BPM changes and skips when scaleFactTimings=0', async () => {
    let createdProjectId: string | null = null;
    try {
      const createRes = await app.request('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '__vitest_bpm_scale__',
          author: 'Vitest',
          bpm: 120,
          time_signature: '4/4',
          key_signature: 'C',
        }),
      });
      createdProjectId = ((await createRes.json()) as { data: { id: string } }).data.id;
      const phraseId = `phr-vt-bpm-${createdProjectId}`;
      await app.request(`/api/projects/${createdProjectId}/phrases`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tree: [{ id: phraseId, title: '主旋律', is_category: false, children: [] }],
        }),
      });
      const baseMotif = makeMotif('vt-bpm-m1', 'BPM 联动');
      baseMotif.notes[0] = {
        ...baseMotif.notes[0],
        midi: 60,
        start_sec: 0,
        end_sec: 0.5,
      };
      await app.request(`/api/phrases/${phraseId}/motifs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motifs: [baseMotif] }),
      });

      // BPM 120 -> 60：默认应按 2x 缩放事实层时间戳
      const updateRes = await app.request(`/api/projects/${createdProjectId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bpm: 60 }),
      });
      expect(updateRes.status).toBe(200);
      const afterScaled = (await (await app.request(`/api/phrases/${phraseId}/motifs`)).json()) as {
        data: { motifs: Motif[] };
      };
      expect(afterScaled.data.motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);

      // scaleFactTimings=0：仅改曲目 BPM 元信息，不缩放时间戳
      const skipRes = await app.request(`/api/projects/${createdProjectId}?scaleFactTimings=0`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bpm: 120 }),
      });
      expect(skipRes.status).toBe(200);
      const afterSkip = (await (await app.request(`/api/phrases/${phraseId}/motifs`)).json()) as {
        data: { motifs: Motif[] };
      };
      expect(afterSkip.data.motifs[0].notes[0].end_sec).toBeCloseTo(1.0, 3);
    } finally {
      if (createdProjectId) {
        await app.request(`/api/projects/${createdProjectId}`, { method: 'DELETE' });
      }
    }
  });
});
