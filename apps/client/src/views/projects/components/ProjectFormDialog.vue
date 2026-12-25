<script setup lang="ts">
/**
 * 曲目新建与编辑表单弹窗：校验曲目名称、作者、BPM、拍号与默认调号并提交至服务端。
 */
import { computed, nextTick, reactive, ref, watch } from 'vue';
import type { FormInstance } from 'ant-design-vue';
import { AudioWaveform, Drum, FilePlus2, Music2 } from 'lucide-vue-next';
import { MAJOR_KEY_OPTIONS, type Project, type ProjectPayload } from '@music-analysis/shared';
import {
  PROJECT_TEMPLATE_OPTIONS,
  type ProjectTemplateId,
} from '@/utils/projectTemplates';

interface Props {
  open: boolean;
  editingProject: Project | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  submit: [payload: ProjectPayload, editingId?: string, templateId?: ProjectTemplateId];
}>();

const TIME_SIG_PRESETS = [
  { label: '4/4', numerator: 4, denominator: 4 },
  { label: '3/4', numerator: 3, denominator: 4 },
  { label: '6/8', numerator: 6, denominator: 8 },
  { label: '12/8', numerator: 12, denominator: 8 },
];

const KEY_OPTIONS = MAJOR_KEY_OPTIONS.map((k) => ({
  label: `${k.label}（${k.value} 大调）`,
  value: k.value,
}));

const formRef = ref<FormInstance>();
const nameInputRef = ref<{ focus?: () => void } | null>(null);
const submitting = ref(false);

const form = reactive({
  name: '',
  bpm: 120,
  numerator: 4,
  denominator: 4,
  keySignature: 'C',
  author: '',
});
const selectedTemplate = ref<ProjectTemplateId>('blank');

const TEMPLATE_ICON_MAP = {
  blank: FilePlus2,
  pop_44: Music2,
  ballad_68: AudioWaveform,
  drums_groove: Drum,
} as const;

function selectTemplate(tplId: ProjectTemplateId) {
  selectedTemplate.value = tplId;
  const tpl = PROJECT_TEMPLATE_OPTIONS.find((item) => item.id === tplId);
  if (!tpl) return;
  form.bpm = tpl.bpm;
  form.numerator = tpl.numerator;
  form.denominator = tpl.denominator;
  form.keySignature = tpl.keySignature;
}

const isEditing = computed(() => Boolean(props.editingProject));

watch(
  () => [props.open, props.editingProject] as const,
  ([isOpen, project]) => {
    if (!isOpen) return;
    formRef.value?.clearValidate();
    if (project) {
      const [num = '4', den = '4'] = project.time_signature.split('/');
      form.name = project.name;
      form.bpm = project.bpm;
      form.numerator = Number(num) || 4;
      form.denominator = Number(den) || 4;
      form.keySignature = project.key_signature || 'C';
      form.author = project.author;
    } else {
      form.name = '';
      form.bpm = 120;
      form.numerator = 4;
      form.denominator = 4;
      form.keySignature = 'C';
      form.author = '';
      selectedTemplate.value = 'blank';
    }
    void nextTick(() => {
      window.setTimeout(() => nameInputRef.value?.focus?.(), 60);
    });
  },
);

function handleFormEnter(event: KeyboardEvent) {
  if (event.isComposing) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.ant-select-open')) return;
  event.preventDefault();
  void handleOk();
}

function applyPreset(numerator: number, denominator: number) {
  form.numerator = numerator;
  form.denominator = denominator;
}

async function handleOk() {
  if (!formRef.value) return;
  try {
    await formRef.value.validate();
    submitting.value = true;
    emit(
      'submit',
      {
        name: form.name.trim(),
        bpm: Number(form.bpm),
        time_signature: `${Number(form.numerator)}/${Number(form.denominator)}`,
        key_signature: form.keySignature || 'C',
        author: form.author.trim(),
      },
      props.editingProject?.id,
      isEditing.value ? undefined : selectedTemplate.value,
    );
  } catch {
    // AntD 表单会自动在字段下方展示校验提示
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <a-modal
    :open="props.open"
    :title="isEditing ? '编辑曲目' : '新建曲目'"
    :confirm-loading="submitting"
    :ok-text="isEditing ? '保存' : '创建并进入'"
    cancel-text="取消"
    centered
    destroy-on-close
    @ok="handleOk"
    @cancel="emit('update:open', false)"
  >
    <a-form
      ref="formRef"
      :model="form"
      layout="vertical"
      class="mt-4"
      @keydown.enter="handleFormEnter"
    >
      <a-form-item v-if="!isEditing" label="初始乐谱">
        <div class="grid grid-cols-2 gap-2.5">
          <button
            v-for="tpl in PROJECT_TEMPLATE_OPTIONS"
            :key="tpl.id"
            type="button"
            :aria-pressed="selectedTemplate === tpl.id"
            :class="['template-card', selectedTemplate === tpl.id ? 'is-selected' : '']"
            @click="selectTemplate(tpl.id)"
          >
            <span class="template-card-icon">
              <component :is="TEMPLATE_ICON_MAP[tpl.id]" class="h-4 w-4" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-baseline justify-between gap-2">
                <span class="template-card-title truncate">{{ tpl.name }}</span>
                <span class="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground/75">
                  {{ tpl.numerator }}/{{ tpl.denominator }}
                </span>
              </span>
              <span class="mt-0.5 block truncate text-[11.5px] leading-snug text-muted-foreground">
                {{ tpl.desc }}
              </span>
            </span>
          </button>
        </div>
      </a-form-item>

      <a-form-item
        label="曲目名称"
        name="name"
        :rules="[{ required: true, whitespace: true, message: '请输入曲目名称' }]"
      >
        <a-input
          ref="nameInputRef"
          v-model:value="form.name"
          placeholder="例如：Merry Christmas Mr. Lawrence"
        />
      </a-form-item>

      <div class="grid grid-cols-3 gap-3">
        <a-form-item
          label="拍速 (BPM)"
          name="bpm"
          :rules="[{ required: true, type: 'number', min: 1, max: 1000, message: '拍速范围 1~1000' }]"
        >
          <a-input-number v-model:value="form.bpm" :min="1" :max="1000" class="w-full" />
        </a-form-item>

        <a-form-item label="拍号" required class="mb-2">
          <div class="flex items-center gap-1.5">
            <a-form-item
              name="numerator"
              no-style
              :rules="[{ required: true, type: 'number', min: 1, max: 32, message: '请输入分子' }]"
            >
              <a-input-number v-model:value="form.numerator" :min="1" :max="32" class="w-full" />
            </a-form-item>
            <span class="font-semibold text-muted-foreground">/</span>
            <a-form-item
              name="denominator"
              no-style
              :rules="[{ required: true, type: 'number', min: 1, max: 32, message: '请输入分母' }]"
            >
              <a-input-number v-model:value="form.denominator" :min="1" :max="32" class="w-full" />
            </a-form-item>
          </div>
        </a-form-item>

        <a-form-item label="主调（默认首调）" name="keySignature" class="mb-2">
          <a-select v-model:value="form.keySignature" :options="KEY_OPTIONS" />
        </a-form-item>
      </div>

      <div class="mb-4 flex items-center gap-1.5">
        <span class="text-xs text-muted-foreground">常用拍号：</span>
        <a-tag
          v-for="preset in TIME_SIG_PRESETS"
          :key="preset.label"
          class="cursor-pointer select-none"
          :color="form.numerator === preset.numerator && form.denominator === preset.denominator ? 'blue' : undefined"
          @click="applyPreset(preset.numerator, preset.denominator)"
        >
          {{ preset.label }}
        </a-tag>
      </div>

      <a-form-item
        label="作者 / 编曲"
        name="author"
        :rules="[{ required: true, whitespace: true, message: '请输入作者名称' }]"
      >
        <a-input v-model:value="form.author" placeholder="请输入作者名称" />
      </a-form-item>
    </a-form>
  </a-modal>
</template>

<style scoped>
/* 对齐同弹窗 Ant Design Vue 输入框样式，显式覆盖原生 button 默认的 3D 凸起边框 */
.template-card {
  appearance: none;
  display: flex;
  width: 100%;
  cursor: pointer;
  align-items: center;
  gap: 10px;
  border-radius: 6px;
  border: 1px solid #d9d9d9;
  background-color: #ffffff;
  padding: 10px 12px;
  text-align: left;
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.template-card:hover {
  border-color: #3b82f6;
}

.template-card.is-selected {
  border-color: #3b82f6;
  background-color: #eff6ff;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.12);
}

.template-card-icon {
  display: flex;
  height: 32px;
  width: 32px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background-color: #f1f5f9;
  color: #64748b;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.template-card.is-selected .template-card-icon {
  background-color: #3b82f6;
  color: #ffffff;
}

.template-card-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: hsl(var(--foreground));
}

.template-card.is-selected .template-card-title {
  font-weight: 600;
  color: #2563eb;
}

:global(.dark) .template-card {
  border-color: #424242;
  background-color: #141414;
}

:global(.dark) .template-card:hover {
  border-color: #3b82f6;
}

:global(.dark) .template-card.is-selected {
  border-color: #3b82f6;
  background-color: rgba(59, 130, 246, 0.14);
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.18);
}

:global(.dark) .template-card-icon {
  background-color: rgba(255, 255, 255, 0.06);
  color: #94a3b8;
}

:global(.dark) .template-card.is-selected .template-card-icon {
  background-color: #3b82f6;
  color: #ffffff;
}

:global(.dark) .template-card.is-selected .template-card-title {
  color: #60a5fa;
}
</style>
