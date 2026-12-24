<script setup lang="ts">
/**
 * 全局快捷键速查浮层组件（按 ? 键随时开关），按“播放与模式 / 音符编辑 / 选择批量与保存”三组展示。
 */
import { Keyboard } from 'lucide-vue-next';

defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();
</script>

<template>
  <a-popover
    :open="open"
    placement="bottomLeft"
    trigger="click"
    @update:open="emit('update:open', $event)"
  >
    <template #content>
      <div class="w-[336px] space-y-3 py-0.5 text-xs">
        <div class="flex items-center justify-between">
          <span class="text-[12px] font-semibold text-foreground">快捷键速查</span>
          <span class="font-mono text-[10.5px] text-muted-foreground">按 ? 随时开关</span>
        </div>

        <!-- 分组 1：播放控制 -->
        <div class="space-y-1.5">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            播放与模式
          </div>
          <div class="divide-y divide-border/50 rounded-md border border-border/70 bg-background/50">
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">Space</kbd>
              <span class="text-right text-muted-foreground">播放 / 停止（有选中则从选中音起）</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">Shift + Space</kbd>
              <span class="text-right text-muted-foreground">无视选中，直接从头播放</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">E</kbd>
              <span class="text-right text-muted-foreground">浏览模式下快速进入编辑</span>
            </div>
          </div>
        </div>

        <!-- 分组 2：音符编辑 -->
        <div class="space-y-1.5">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            音符编辑（编辑模式）
          </div>
          <div class="divide-y divide-border/50 rounded-md border border-border/70 bg-background/50">
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">1 ~ 7 / 0</kbd>
              <span class="text-right text-muted-foreground">修改音高（鼓轨 1~5） / 设为休止</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">↑ / ↓</kbd>
              <span class="text-right text-muted-foreground">微调高度（Shift+↑/↓ 升降八度）</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">← / →</kbd>
              <span class="text-right text-muted-foreground">切前后音（Shift+←/→ 扩展多选）</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">Enter / Del</kbd>
              <span class="text-right text-muted-foreground">后插音符（Shift 前插） / 删除</span>
            </div>
          </div>
        </div>

        <!-- 分组 3：批处理与保存 -->
        <div class="space-y-1.5">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            选择、批量与保存
          </div>
          <div class="divide-y divide-border/50 rounded-md border border-border/70 bg-background/50">
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">⌘/Ctrl + A</kbd>
              <span class="text-right text-muted-foreground">全选当前动机全部音符</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">⌘/Ctrl + D</kbd>
              <span class="text-right text-muted-foreground">快速复制当前动机</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">⌘/Ctrl + Z / S</kbd>
              <span class="text-right text-muted-foreground">撤销（Shift 恢复） / 保存</span>
            </div>
            <div class="flex items-center justify-between gap-3 px-2.5 py-1.5">
              <kbd class="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">Esc</kbd>
              <span class="text-right text-muted-foreground">取消选中 / 退出全屏</span>
            </div>
          </div>
        </div>
      </div>
    </template>
    <a-tooltip title="快捷键速查 (?)" placement="bottom">
      <a-button size="small" type="text" class="text-muted-foreground">
        <template #icon><Keyboard class="h-3.5 w-3.5" /></template>
        快捷键
      </a-button>
    </a-tooltip>
  </a-popover>
</template>
