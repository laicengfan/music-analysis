<script setup lang="ts">
/**
 * 编辑态右侧属性检查器容器组件：
 * 托管「单音 / 动机」双 Tab，并协调音符圆形头像图片选取、裁剪弹窗（异步懒加载）与上传删除流程。
 */
import { computed, defineAsyncComponent, onUnmounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import { useEditorStore } from '../stores/editorStore';
import type { ProjectImageAsset } from '../api/editorApi';
import { prepareNoteImageSource, type PreparedNoteImage } from '../utils/noteImage';
import NoteInspectorTab from './inspector/NoteInspectorTab.vue';
import MotifInspectorTab from './inspector/MotifInspectorTab.vue';
import type { LyricFillScope } from './inspector/BatchLyricModal.vue';

const NoteImageCropModal = defineAsyncComponent(() => import('./NoteImageCropModal.vue'));
const BatchLyricModal = defineAsyncComponent(() => import('./inspector/BatchLyricModal.vue'));

const store = useEditorStore();

const COLOR_PRESETS = [
  { label: '旋律上行', color: '#3b82f6' },
  { label: '旋律下行', color: '#ef4444' },
  { label: '平行模进', color: '#10b981' },
  { label: '上/下抖动', color: '#06b6d4' },
  { label: '高潮强调', color: '#8b5cf6' },
  { label: '过渡装饰', color: '#f59e0b' },
];

const tabOptions = computed(() => [
  {
    label: store.selectedNoteIds.length > 1 ? `单音 (${store.selectedNoteIds.length})` : '单音',
    value: 'note',
  },
  {
    label: '动机',
    value: 'motif',
  },
]);

function blurActiveElement() {
  (document.activeElement as HTMLElement | null)?.blur?.();
}

const cropModalOpen = ref(false);
const cropPrepared = ref<PreparedNoteImage | null>(null);
const cropTarget = ref<'note' | 'motif'>('motif');

function closeCropModal() {
  cropModalOpen.value = false;
  cropPrepared.value?.bitmap.close();
  cropPrepared.value = null;
}

onUnmounted(() => {
  cropPrepared.value?.bitmap.close();
  cropPrepared.value = null;
});

async function handleImageFileSelected(e: Event, target: 'note' | 'motif') {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const prepared = await prepareNoteImageSource(file);
    cropPrepared.value?.bitmap.close();
    cropPrepared.value = prepared;
    cropTarget.value = target;
    cropModalOpen.value = true;
  } catch (err) {
    message.error(err instanceof Error ? err.message : '读取图片失败');
  }
}

async function handleImageCropConfirm(dataUrl: string) {
  try {
    const asset = await store.uploadProjectImageDataUrl(dataUrl);
    if (cropTarget.value === 'note') {
      store.batchUpdateSelectedNotes({ image_url: asset.url });
      message.success('已上传并应用单音图片');
    } else if (store.activeMotif) {
      store.setMotifGroupImage(store.activeMotif.id, asset.url);
      message.success('已上传并应用动机图片');
    }
    closeCropModal();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '图片上传失败');
  }
}

async function handleDeleteImage(asset: ProjectImageAsset) {
  try {
    await store.deleteProjectImage(asset);
    message.success('已删除图片');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '删除图片失败');
  }
}

const batchLyricOpen = ref(false);
const batchLyricScope = ref<LyricFillScope>('fromSelection');

function openBatchLyricModal(scope: LyricFillScope) {
  batchLyricScope.value = scope;
  batchLyricOpen.value = true;
}
</script>

<template>
  <aside class="flex h-full w-[312px] shrink-0 flex-col border-l border-border bg-card/50">
    <!-- 顶部 AntD 分段切换标签 -->
    <div class="border-b border-border p-2.5">
      <a-segmented
        v-model:value="store.inspectorTab"
        :options="tabOptions"
        block
        @change="blurActiveElement"
      />
    </div>

    <!-- 标签页内容区 -->
    <div class="flex-1 overflow-y-auto p-3.5">
      <NoteInspectorTab
        v-if="store.inspectorTab === 'note'"
        :color-presets="COLOR_PRESETS"
        @open-batch-lyric="openBatchLyricModal('fromSelection')"
        @image-file-selected="handleImageFileSelected($event, 'note')"
        @delete-image="handleDeleteImage"
      />
      <MotifInspectorTab
        v-else
        :color-presets="COLOR_PRESETS"
        @open-batch-lyric="openBatchLyricModal('activeMotif')"
        @image-file-selected="handleImageFileSelected($event, 'motif')"
        @delete-image="handleDeleteImage"
      />
    </div>

    <NoteImageCropModal
      :open="cropModalOpen"
      :prepared="cropPrepared"
      :uploading="store.imageUploading"
      @cancel="closeCropModal"
      @confirm="handleImageCropConfirm"
    />

    <BatchLyricModal
      v-model:open="batchLyricOpen"
      :initial-scope="batchLyricScope"
    />
  </aside>
</template>
