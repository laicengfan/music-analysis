<script setup lang="ts">
/**
 * 乐句新建弹出菜单组件：
 * 提供「空白乐句」与按当前曲目拍号自适应的 3 套声部示例（主旋律 / 低音伴奏 / 架子鼓），
 * 内置重名去重、未保存改动确认弹窗与动机库同步刷新。
 */
import { ref } from 'vue';
import { message } from 'ant-design-vue';
import { AudioWaveform, Drum, FilePlus2, Music2, Plus } from 'lucide-vue-next';
import type { PhraseNode } from '@music-analysis/shared';
import {
  PHRASE_VOICE_TEMPLATE_OPTIONS,
  buildVoicePhraseTemplateSeed,
  type PhraseVoiceTemplateId,
} from '@/utils/projectTemplates';
import { useEditorStore } from '../stores/editorStore';
import { editorApi } from '../api/editorApi';

const emit = defineEmits<{
  createBlank: [];
  selectCreated: [phraseId: string, parentCategoryId?: string];
}>();

const store = useEditorStore();
const createMenuOpen = ref(false);
const creatingPhrase = ref(false);
const pendingTemplateId = ref<Exclude<PhraseVoiceTemplateId, 'blank'> | null>(null);

const PHRASE_TEMPLATE_ICON_MAP = {
  melody: Music2,
  bass: AudioWaveform,
  drums: Drum,
} as const;

function cloneTree(tree: PhraseNode[]): PhraseNode[] {
  return JSON.parse(JSON.stringify(tree)) as PhraseNode[];
}

function collectAllTitles(nodes: PhraseNode[]): Set<string> {
  const titles = new Set<string>();
  for (const n of nodes) {
    titles.add(n.title);
    if (n.children?.length) {
      for (const t of collectAllTitles(n.children)) titles.add(t);
    }
  }
  return titles;
}

async function executeCreatePhraseFromTemplate(
  templateId: Exclude<PhraseVoiceTemplateId, 'blank'>,
) {
  if (!store.project || creatingPhrase.value) return;
  const seed = buildVoicePhraseTemplateSeed(templateId, {
    timeSignature: store.project.time_signature,
    keySignature: store.project.key_signature || 'C',
  });
  if (!seed) {
    emit('createBlank');
    return;
  }
  creatingPhrase.value = true;
  try {
    const existingTitles = collectAllTitles(store.phraseTree);
    let title = seed.title;
    let idx = 2;
    while (existingTitles.has(title)) {
      title = `${seed.title} ${idx++}`;
    }

    const newNode: PhraseNode = {
      id: `phr-${Math.random().toString(36).slice(2, 8)}`,
      title,
      is_category: false,
      children: [],
    };
    const next = cloneTree(store.phraseTree);
    let parentCategoryId: string | undefined;
    if (next.length > 0 && next[0].is_category) {
      next[0].children.push(newNode);
      parentCategoryId = next[0].id;
    } else {
      next.push(newNode);
    }

    await editorApi.saveMotifs(newNode.id, seed.motifs);
    await store.savePhraseSettings(newNode.id, seed.settings);
    await store.savePhraseTree(next, { skipMotifLibraryRefresh: true });
    void store.refreshMotifLibraryIfLoaded();
    emit('selectCreated', newNode.id, parentCategoryId);
    message.success(`已新建「${title}」乐句`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '新建模板乐句失败');
  } finally {
    creatingPhrase.value = false;
  }
}

async function createPhraseFromTemplate(templateId: PhraseVoiceTemplateId) {
  createMenuOpen.value = false;
  if (templateId === 'blank') {
    emit('createBlank');
    return;
  }
  if (!store.project || creatingPhrase.value) return;
  if (store.isEditing && store.dirty) {
    pendingTemplateId.value = templateId;
    return;
  }
  await executeCreatePhraseFromTemplate(templateId);
}

async function handleSaveAndCreateTemplate() {
  const tplId = pendingTemplateId.value;
  if (!tplId) return;
  try {
    await store.saveCurrentMotifs({ exitEditMode: false });
    message.success('已保存当前修改');
    pendingTemplateId.value = null;
    await executeCreatePhraseFromTemplate(tplId);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '保存失败');
  }
}

async function handleDiscardAndCreateTemplate() {
  const tplId = pendingTemplateId.value;
  if (!tplId) return;
  store.cancelEditMode();
  store.enterEditMode();
  pendingTemplateId.value = null;
  await executeCreatePhraseFromTemplate(tplId);
}
</script>

<template>
  <a-popover
    v-model:open="createMenuOpen"
    trigger="click"
    placement="bottomRight"
    :overlay-inner-style="{ padding: '6px' }"
  >
    <template #content>
      <div class="w-56 space-y-0.5 text-xs">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent"
          @click="createPhraseFromTemplate('blank')"
        >
          <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
            <FilePlus2 class="h-3.5 w-3.5" />
          </span>
          <span class="min-w-0">
            <span class="block font-medium text-foreground">空白乐句</span>
            <span class="block text-[11px] text-muted-foreground">从空白开始手写音符</span>
          </span>
        </button>

        <div class="my-1 border-t border-border/70" />
        <div class="px-2.5 pb-1 pt-0.5 text-[10.5px] font-medium text-muted-foreground">
          按当前 {{ store.project?.time_signature || '4/4' }} 拍新建示例
        </div>

        <button
          v-for="tpl in PHRASE_VOICE_TEMPLATE_OPTIONS"
          :key="tpl.id"
          type="button"
          class="flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent"
          @click="createPhraseFromTemplate(tpl.id)"
        >
          <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <component :is="PHRASE_TEMPLATE_ICON_MAP[tpl.id]" class="h-3.5 w-3.5" />
          </span>
          <span class="min-w-0">
            <span class="block font-medium text-foreground">{{ tpl.name }}</span>
            <span class="block truncate text-[11px] text-muted-foreground">{{ tpl.desc }}</span>
          </span>
        </button>
      </div>
    </template>
    <a-tooltip :title="createMenuOpen ? '' : '新建乐句'">
      <a-button
        type="text"
        size="small"
        class="!text-muted-foreground hover:!text-foreground"
        :loading="creatingPhrase"
      >
        <template #icon><Plus class="inline h-3.5 w-3.5" /></template>
      </a-button>
    </a-tooltip>
  </a-popover>

  <a-modal
    :open="pendingTemplateId !== null"
    title="当前乐句有未保存的修改"
    :width="420"
    @cancel="pendingTemplateId = null"
  >
    <p class="py-1 text-sm text-muted-foreground">
      从模板新建会立即创建并切换到新乐句，请先保存或放弃当前画布上未保存的修改再继续。
    </p>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <a-button @click="pendingTemplateId = null">取消</a-button>
        <a-button danger @click="handleDiscardAndCreateTemplate">放弃改动并新建</a-button>
        <a-button type="primary" :loading="store.saving" @click="handleSaveAndCreateTemplate">
          保存并新建
        </a-button>
      </div>
    </template>
  </a-modal>
</template>
