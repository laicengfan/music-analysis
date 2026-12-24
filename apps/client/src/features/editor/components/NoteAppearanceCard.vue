<script setup lang="ts">
/**
 * 单音与动机共享的外观设置卡片组件：提供预设色板、自定义取色器以及圆形音符头像上传/复用/清除/删除管理。
 */
import { CloseCircleFilled } from '@ant-design/icons-vue';
import { Palette, RotateCcw, Upload } from 'lucide-vue-next';
import type { ProjectImageAsset } from '../api/editorApi';

export interface ColorPreset {
  label: string;
  color: string;
}

defineProps<{
  presets: ColorPreset[];
  color: string;
  fallbackColor: string;
  imageUrl: string;
  images: ProjectImageAsset[];
  uploading: boolean;
  keyPrefix: string;
  colorPickerTitle: string;
  colorResetTitle?: string;
  showColorReset?: boolean;
  imageResetTitle: string;
  deleteDescription: string;
  emptyHint: string;
}>();

const emit = defineEmits<{
  'update:color': [value: string];
  'clear-color': [];
  'upload-click': [];
  'select-image': [url: string];
  'clear-image': [];
  'delete-image': [asset: ProjectImageAsset];
}>();
</script>

<template>
  <section class="space-y-3 rounded-lg border border-border/80 bg-background/70 p-3 shadow-sm">
    <label class="flex items-center gap-2 text-sm font-semibold text-foreground">
      <span class="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
        <Palette class="h-3.5 w-3.5" />
      </span>
      <span>音符外观</span>
    </label>

    <!-- 颜色子区块 -->
    <div class="space-y-2">
      <div class="flex h-6 items-center justify-between">
        <span class="text-[13px] font-medium text-foreground/85">颜色</span>
        <a-tooltip
          v-if="showColorReset"
          :title="colorResetTitle"
          placement="topRight"
          arrow-point-at-center
        >
          <span class="inline-flex">
            <a-button
              type="text"
              size="small"
              class="!h-6 !w-6 !p-0"
              :disabled="!color"
              @click="emit('clear-color')"
            >
              <template #icon><RotateCcw class="h-3 w-3" /></template>
            </a-button>
          </span>
        </a-tooltip>
      </div>
      <div class="flex items-center justify-between gap-1.5">
        <button
          v-for="preset in presets"
          :key="`${keyPrefix}-${preset.color}`"
          type="button"
          :aria-label="preset.color"
          :class="[
            'h-6 w-6 cursor-pointer rounded-full border-0 transition-transform hover:scale-110',
            color === preset.color ? 'ring-2 ring-foreground ring-offset-2 ring-offset-card' : '',
          ]"
          :style="{ backgroundColor: preset.color }"
          @click="emit('update:color', preset.color)"
        />
        <a-tooltip :title="colorPickerTitle">
          <input
            type="color"
            :value="color || fallbackColor || '#3b82f6'"
            class="h-6 w-6 cursor-pointer rounded-full border border-border bg-transparent p-0"
            @input="emit('update:color', ($event.target as HTMLInputElement).value)"
          />
        </a-tooltip>
      </div>
      <slot name="color-footer" />
    </div>

    <!-- 图片子区块（视觉上覆盖纯色） -->
    <div class="space-y-2 border-t border-border/60 pt-2.5">
      <div class="flex h-6 items-center justify-between">
        <span class="text-[13px] font-medium text-foreground/85">图片</span>
        <div class="flex items-center gap-0.5">
          <a-tooltip title="上传图片" placement="topRight" arrow-point-at-center>
            <a-button
              type="text"
              size="small"
              class="!h-6 !w-6 !p-0"
              :loading="uploading"
              @click="emit('upload-click')"
            >
              <template #icon><Upload class="h-3.5 w-3.5" /></template>
            </a-button>
          </a-tooltip>
          <a-tooltip :title="imageResetTitle" placement="topRight" arrow-point-at-center>
            <span class="inline-flex">
              <a-button
                type="text"
                size="small"
                class="!h-6 !w-6 !p-0"
                :disabled="!imageUrl"
                @click="emit('clear-image')"
              >
                <template #icon><RotateCcw class="h-3 w-3" /></template>
              </a-button>
            </span>
          </a-tooltip>
        </div>
      </div>

      <div v-if="images.length > 0" class="flex flex-wrap items-center gap-2.5 pt-0.5">
        <div
          v-for="asset in images"
          :key="`${keyPrefix}-img-${asset.id}`"
          class="group/av relative shrink-0"
        >
          <button
            type="button"
            :class="[
              'relative block h-10 w-10 cursor-pointer overflow-hidden rounded-full border-0 p-0 shadow-sm transition-all duration-150',
              imageUrl === asset.url
                ? 'ring-2 ring-primary ring-offset-2 ring-offset-background'
                : 'ring-1 ring-border/80 hover:ring-primary/60',
            ]"
            style="background-color: rgba(148, 163, 184, 0.12)"
            @click="emit('select-image', asset.url)"
          >
            <img
              :src="asset.url"
              alt=""
              class="block h-full w-full rounded-full object-cover"
              decoding="async"
            />
          </button>
          <a-popconfirm
            title="确认删除此图片？"
            :description="deleteDescription"
            ok-text="删除"
            cancel-text="取消"
            ok-type="danger"
            @confirm="emit('delete-image', asset)"
          >
            <button
              type="button"
              aria-label="删除图片"
              class="absolute -right-0.5 -top-0.5 z-10 flex cursor-pointer items-center justify-center rounded-full border-0 bg-background p-0 text-[15px] leading-none text-rose-500 opacity-0 shadow-sm transition-all hover:scale-110 hover:text-rose-600 group-hover/av:opacity-100"
              @click.stop
            >
              <CloseCircleFilled />
            </button>
          </a-popconfirm>
        </div>
      </div>
      <p v-else class="m-0 text-[11px] text-muted-foreground">
        {{ emptyHint }}
      </p>
    </div>
  </section>
</template>
