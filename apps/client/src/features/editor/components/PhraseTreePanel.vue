<script setup lang="ts">
/**
 * 左侧乐段与乐句树管理面板：
 * 支持创建分类段落与乐句、拖拽重排顺序、切换乐句未保存保护确认、跨段落复制以及触发懒加载 MIDI 导入弹窗。
 */
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { FolderPlus } from 'lucide-vue-next';
import type { PhraseNode } from '@music-analysis/shared';
import { useEditorStore } from '../stores/editorStore';
import { editorApi } from '../api/editorApi';
import { usePhraseTreeDrag } from '../composables/usePhraseTreeDrag';
import PhraseCreatePopover from './PhraseCreatePopover.vue';
import PhraseTreeRow from './PhraseTreeRow.vue';
import type { ImportedMelodyPayload } from './MidiImportModal.vue';

const MidiImportModal = defineAsyncComponent(() => import('./MidiImportModal.vue'));

const store = useEditorStore();
const midiImportOpen = ref(false);
const importDirtyConfirmOpen = ref(false);

function handleOpenMidiImport() {
  if (!store.project) return;
  if (store.isEditing && store.dirty) {
    importDirtyConfirmOpen.value = true;
    return;
  }
  midiImportOpen.value = true;
}

defineExpose({
  openMidiImport: handleOpenMidiImport,
  createNewPhrase: () => addNode(false),
});

async function handleSaveAndOpenMidiImport() {
  try {
    await store.saveCurrentMotifs({ exitEditMode: false });
    message.success('已保存当前修改');
    importDirtyConfirmOpen.value = false;
    midiImportOpen.value = true;
  } catch (err) {
    message.error(err instanceof Error ? err.message : '保存失败');
  }
}

function handleDiscardAndOpenMidiImport() {
  store.cancelEditMode();
  importDirtyConfirmOpen.value = false;
  midiImportOpen.value = true;
}

async function handleMidiImported(payload: ImportedMelodyPayload) {
  if (!store.project) return;
  const newNode: PhraseNode = {
    id: `phr-${Math.random().toString(36).slice(2, 8)}`,
    title: payload.phraseName,
    is_category: false,
    children: [],
  };
  const next = cloneTree(store.phraseTree);
  if (next.length > 0 && next[0].is_category) {
    next[0].children.push(newNode);
    expandedIds.value = new Set(expandedIds.value).add(next[0].id);
  } else {
    next.push(newNode);
  }
  await editorApi.saveMotifs(newNode.id, payload.motifs);
  const metaPatch: { bpm?: number; time_signature?: string; key_signature?: string } = {};
  if (payload.syncProjectKey && payload.keySignature) {
    metaPatch.key_signature = payload.keySignature;
  }
  if (payload.syncProjectTempo && payload.bpm) {
    metaPatch.bpm = Math.round(payload.bpm);
    if (payload.timeSignature) metaPatch.time_signature = payload.timeSignature;
  }
  if (Object.keys(metaPatch).length > 0) {
    // 导入 MIDI 时仅同步元信息对齐新导入轨道，不误拉伸已有乐句的事实层秒数
    await store.updateProjectMeta(metaPatch, { scaleFactTimings: false });
  }
  if (payload.notationMode && payload.keySignature) {
    await store.savePhraseNotationSettings(
      newNode.id,
      payload.notationMode,
      payload.keySignature,
      payload.voiceRole,
    );
  }
  await store.savePhraseTree(next);
  midiImportOpen.value = false;
  await store.selectPhrase(newNode.id);
  // MIDI 导入落盘后自动进入干净编辑态，并将撤销基准锚定到新导入的乐句
  store.enterEditMode();
  message.success(`已导入「${payload.phraseName}」（${payload.noteCount} 音符），可直接编辑微调`);
}

const expandedIds = ref<Set<string>>(new Set());

watch(
  [() => store.project?.id, () => store.phraseTree],
  ([projId, tree], [prevProjId]) => {
    if (!tree.length) {
      expandedIds.value = new Set();
      return;
    }
    if (projId !== prevProjId || expandedIds.value.size === 0) {
      const firstCategory = tree.find((n) => n.is_category);
      expandedIds.value = firstCategory ? new Set([firstCategory.id]) : new Set();
    }
  },
  { immediate: true },
);
const editingId = ref<string | null>(null);
const pendingPhraseId = ref<string | null>(null);
const copyMenuNodeId = ref<string | null>(null);

const categoryNodes = computed(() => store.phraseTree.filter((n) => n.is_category));

function getOtherCategories(currentCategoryId?: string): PhraseNode[] {
  return categoryNodes.value.filter((c) => c.id !== currentCategoryId);
}

async function handleSelectPhrase(phraseId: string) {
  if (phraseId === store.activePhraseId) return;
  if (store.isEditing && store.motifsDirty && store.activePhraseId) {
    pendingPhraseId.value = phraseId;
    return;
  }
  await store.selectPhrase(phraseId);
}

async function handleSaveAndSwitch() {
  const targetId = pendingPhraseId.value;
  if (!targetId) return;
  try {
    await store.saveCurrentMotifs({ exitEditMode: false });
    message.success('已保存当前乐句分析');
    pendingPhraseId.value = null;
    await store.selectPhrase(targetId);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '保存失败');
  }
}

async function handleDiscardAndSwitch() {
  const targetId = pendingPhraseId.value;
  if (!targetId) return;
  pendingPhraseId.value = null;
  await store.discardAndSelectPhrase(targetId);
}

function cloneTree(tree: PhraseNode[]): PhraseNode[] {
  return JSON.parse(JSON.stringify(tree)) as PhraseNode[];
}

function toggleExpand(id: string) {
  const next = new Set(expandedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedIds.value = next;
}

function handleSelectCreatedPhrase(phraseId: string, parentCategoryId?: string) {
  if (parentCategoryId) {
    expandedIds.value = new Set(expandedIds.value).add(parentCategoryId);
  }
  void handleSelectPhrase(phraseId);
}

async function addNode(isCategory: boolean) {
  const next = cloneTree(store.phraseTree);
  const newNode: PhraseNode = {
    id: `${isCategory ? 'cat' : 'phr'}-${Math.random().toString(36).slice(2, 8)}`,
    title: isCategory ? '新段落分类' : '新乐句',
    is_category: isCategory,
    children: [],
  };

  if (!isCategory && next.length > 0 && next[0].is_category) {
    next[0].children.push(newNode);
    expandedIds.value = new Set(expandedIds.value).add(next[0].id);
  } else {
    next.push(newNode);
  }

  try {
    await store.savePhraseTree(next);
    if (!isCategory) {
      void handleSelectPhrase(newNode.id);
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : '新建失败');
  }
}

function startRename(nodeId: string) {
  editingId.value = nodeId;
}

async function commitRename(nodeId: string, rawTitle: string) {
  const trimmed = rawTitle.trim();
  editingId.value = null;
  if (!trimmed) return;

  const next = cloneTree(store.phraseTree);
  const renameIn = (nodes: PhraseNode[]) => {
    for (const n of nodes) {
      if (n.id === nodeId) n.title = trimmed;
      if (n.children.length) renameIn(n.children);
    }
  };
  renameIn(next);
  try {
    await store.savePhraseTree(next);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '重命名失败');
  }
}

function collectLeafIds(nodes: PhraseNode[]): string[] {
  const ids: string[] = [];
  for (const n of nodes) {
    if (!n.is_category) ids.push(n.id);
    if (n.children?.length) ids.push(...collectLeafIds(n.children));
  }
  return ids;
}

function findNodeById(nodes: PhraseNode[], id: string): PhraseNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children?.length) {
      const found = findNodeById(n.children, id);
      if (found) return found;
    }
  }
  return null;
}

async function deleteNode(nodeId: string) {
  if (editingId.value === nodeId) {
    editingId.value = null;
  }
  const target = findNodeById(store.phraseTree, nodeId);
  const deletedIsCategory = Boolean(target?.is_category);
  const prevLeafIds = collectLeafIds(store.phraseTree);
  const prevActiveId = store.activePhraseId;
  const prevActiveIdx = prevActiveId ? prevLeafIds.indexOf(prevActiveId) : -1;

  const next = cloneTree(store.phraseTree);
  const filterOut = (nodes: PhraseNode[]): PhraseNode[] =>
    nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => ({ ...n, children: filterOut(n.children) }));
  const updated = filterOut(next);
  const remainingLeafIds = collectLeafIds(updated);
  const activeWasRemoved = Boolean(prevActiveId && !remainingLeafIds.includes(prevActiveId));

  try {
    await store.savePhraseTree(updated);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '删除失败');
    return;
  }

  if (activeWasRemoved) {
    const remainingSet = new Set(remainingLeafIds);
    let fallbackId: string | null = null;
    if (prevActiveIdx >= 0) {
      for (let i = prevActiveIdx + 1; i < prevLeafIds.length; i++) {
        if (remainingSet.has(prevLeafIds[i])) {
          fallbackId = prevLeafIds[i];
          break;
        }
      }
      if (!fallbackId) {
        for (let i = prevActiveIdx - 1; i >= 0; i--) {
          if (remainingSet.has(prevLeafIds[i])) {
            fallbackId = prevLeafIds[i];
            break;
          }
        }
      }
    }
    fallbackId = fallbackId ?? remainingLeafIds[0] ?? null;

    if (fallbackId) {
      await store.selectPhrase(fallbackId);
    } else {
      store.clearActivePhrase();
    }
  }
  message.success(deletedIsCategory ? '已删除段落分类' : '已删除乐句');
}

async function handleDuplicatePhrase(phraseId: string, targetCategoryId?: string) {
  copyMenuNodeId.value = null;
  try {
    const created = await store.duplicatePhrase(
      phraseId,
      targetCategoryId ? { targetId: targetCategoryId, position: 'inside' } : undefined,
    );
    if (!created) return;
    if (targetCategoryId) {
      expandedIds.value = new Set(expandedIds.value).add(targetCategoryId);
    }
    message.success(`已复制乐句「${created.title}」`);
    await handleSelectPhrase(created.id);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '复制乐句失败');
  }
}

const {
  dragNode,
  onNodeDragStart,
  onNodeDragEnd,
  onNodeDragOver,
  onNodeDrop,
  getDropClass,
} = usePhraseTreeDrag({
  isRenamingNode: (nodeId) => editingId.value === nodeId,
  getPhraseTree: () => store.phraseTree,
  expandedIds,
  onSaveTree: (nextTree) => {
    void store.savePhraseTree(nextTree).catch((err) => {
      message.error(err instanceof Error ? err.message : '调整顺序失败');
    });
  },
});
</script>

<template>
  <div class="flex flex-col">
    <div class="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
      <span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        乐段
      </span>
      <div
        data-onboarding="phrase-create-btns"
        class="flex items-center gap-0.5 text-muted-foreground"
      >
        <PhraseCreatePopover
          @create-blank="addNode(false)"
          @select-created="handleSelectCreatedPhrase"
        />
        <a-tooltip title="新建段落分类">
          <a-button type="text" size="small" class="!text-muted-foreground hover:!text-foreground" @click="addNode(true)">
            <template #icon><FolderPlus class="inline h-3.5 w-3.5" /></template>
          </a-button>
        </a-tooltip>
      </div>
    </div>

    <div class="space-y-1 p-2 text-sm">
      <div v-if="store.phraseTree.length === 0" class="space-y-1 px-2 py-5 text-center text-xs text-muted-foreground">
        <p class="m-0 font-medium text-foreground/80">暂无乐句</p>
        <p class="m-0 leading-relaxed">
          点击上方「+」新建乐句，或从「导入导出」导入 MIDI
        </p>
      </div>

      <template v-for="node in store.phraseTree" :key="node.id">
        <PhraseTreeRow
          :node="node"
          :is-top-level="true"
          :is-active="store.activePhraseId === node.id"
          :is-expanded="expandedIds.has(node.id)"
          :is-renaming="editingId === node.id"
          :is-dragging="dragNode?.id === node.id"
          :drop-class="getDropClass(node.id)"
          :copy-menu-open="copyMenuNodeId === node.id"
          :other-categories="categoryNodes"
          @select="handleSelectPhrase(node.id)"
          @toggle-expand="toggleExpand(node.id)"
          @start-rename="startRename(node.id)"
          @commit-rename="(title) => commitRename(node.id, title)"
          @cancel-rename="editingId = null"
          @delete="deleteNode(node.id)"
          @duplicate="(targetCatId) => handleDuplicatePhrase(node.id, targetCatId)"
          @update:copy-menu-open="(val) => (copyMenuNodeId = val ? node.id : null)"
          @dragstart="onNodeDragStart($event, node)"
          @dragend="onNodeDragEnd"
          @dragover="onNodeDragOver($event, node, true)"
          @drop="onNodeDrop($event, node)"
        />

        <!-- 分类子项（基于 CSS Grid 的平滑手风琴展开/收起） -->
        <div
          v-if="node.is_category"
          :class="[
            'grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
            expandedIds.has(node.id)
              ? 'grid-rows-[1fr] opacity-100'
              : 'pointer-events-none grid-rows-[0fr] opacity-0',
          ]"
        >
          <div class="overflow-hidden">
            <div
              :class="[
                'ml-4 space-y-0.5 border-l border-border/70 pl-2 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                expandedIds.has(node.id) ? 'translate-y-0 pt-0.5' : '-translate-y-1',
              ]"
            >
              <PhraseTreeRow
                v-for="child in node.children"
                :key="child.id"
                :node="child"
                :is-top-level="false"
                :parent-category-title="node.title"
                :is-active="store.activePhraseId === child.id"
                :is-expanded="false"
                :is-renaming="editingId === child.id"
                :is-dragging="dragNode?.id === child.id"
                :drop-class="getDropClass(child.id)"
                :copy-menu-open="copyMenuNodeId === child.id"
                :other-categories="getOtherCategories(node.id)"
                @select="handleSelectPhrase(child.id)"
                @start-rename="startRename(child.id)"
                @commit-rename="(title) => commitRename(child.id, title)"
                @cancel-rename="editingId = null"
                @delete="deleteNode(child.id)"
                @duplicate="(targetCatId) => handleDuplicatePhrase(child.id, targetCatId)"
                @update:copy-menu-open="(val) => (copyMenuNodeId = val ? child.id : null)"
                @dragstart="onNodeDragStart($event, child)"
                @dragend="onNodeDragEnd"
                @dragover="onNodeDragOver($event, child, false)"
                @drop="onNodeDrop($event, child)"
              />
            </div>
          </div>
        </div>
      </template>
    </div>

    <a-modal
      :open="importDirtyConfirmOpen"
      title="当前乐句有未保存的修改"
      :width="420"
      @cancel="importDirtyConfirmOpen = false"
    >
      <p class="py-1 text-sm text-muted-foreground">
        导入 MIDI 会创建并切换到新乐句，请先保存或放弃当前画布上未保存的修改再继续。
      </p>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <a-button @click="importDirtyConfirmOpen = false">取消</a-button>
          <a-button danger @click="handleDiscardAndOpenMidiImport">放弃改动并导入</a-button>
          <a-button type="primary" :loading="store.saving" @click="handleSaveAndOpenMidiImport">
            保存并导入
          </a-button>
        </div>
      </template>
    </a-modal>

    <a-modal
      :open="pendingPhraseId !== null"
      title="当前乐句有未保存的修改"
      :width="420"
      @cancel="pendingPhraseId = null"
    >
      <p class="py-1 text-sm text-muted-foreground">
        是否保存当前乐句的修改后再切换？切换后将继续保持编辑模式。
      </p>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <a-button @click="pendingPhraseId = null">取消</a-button>
          <a-button danger @click="handleDiscardAndSwitch">放弃改动并切换</a-button>
          <a-button type="primary" :loading="store.saving" @click="handleSaveAndSwitch">
            保存并切换
          </a-button>
        </div>
      </template>
    </a-modal>
    <MidiImportModal
      v-if="midiImportOpen"
      :open="midiImportOpen"
      :project-key="store.project?.key_signature || 'C'"
      :project-bpm="store.project?.bpm"
      :project-time-signature="store.project?.time_signature"
      @cancel="midiImportOpen = false"
      @imported="handleMidiImported"
    />
  </div>
</template>
