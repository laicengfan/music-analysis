<script setup lang="ts">
/**
 * 曲目新建与编辑表单弹窗：校验曲目名称、作者、BPM、拍号与默认调号并提交至服务端。
 */
import { computed, nextTick, reactive, ref, watch } from 'vue';
import type { FormInstance } from 'ant-design-vue';
import { MAJOR_KEY_OPTIONS, type Project, type ProjectPayload } from '@music-analysis/shared';

interface Props {
  open: boolean;
  editingProject: Project | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  submit: [payload: ProjectPayload, editingId?: string];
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
    :title="isEditing ? '编辑分析项目' : '新建分析项目'"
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
