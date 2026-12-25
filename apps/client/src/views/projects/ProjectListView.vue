<script setup lang="ts">
/**
 * 曲目库首页视图：提供曲目搜索、分页表格、120ms 悬停工作区预取、新建/编辑/删除及视图过渡跳转进入分析工作台。
 */
import { onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import type { TableColumnsType } from 'ant-design-vue';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Download,
  Gauge,
  Pencil,
  Plus,
  Trash2,
  Upload,
  User,
} from 'lucide-vue-next';
import { useProjectStore } from '@/stores/project';
import { IS_DEMO_MODE, resetDemoDatabase } from '@/demo/demoBackend';
import {
  downloadArchiveFile,
  exportProjectArchive,
  exportWorkspaceArchive,
  importArchive,
  parseArchiveFileText,
} from '@/utils/projectArchive';
import {
  applyProjectTemplate,
  type ProjectTemplateId,
} from '@/utils/projectTemplates';
import {
  prefetchProject,
  transitionProjectId,
} from '@/features/editor/stores/projectPrefetch';
import type { Project, ProjectPayload } from '@music-analysis/shared';
import ProjectFormDialog from './components/ProjectFormDialog.vue';
import AppHeader from '@/components/layout/AppHeader.vue';

const router = useRouter();
const projectStore = useProjectStore();
const ioMenuOpen = ref(false);
const archiveInputRef = ref<HTMLInputElement | null>(null);
const archiveBusy = ref(false);
const exportingProjectId = ref<string | null>(null);
const MAX_ARCHIVE_FILE_BYTES = 50 * 1024 * 1024;
let hoverPrefetchTimer: number | null = null;

/** 恢复内置的初始示例曲目 */
async function handleResetDemoData() {
  await resetDemoDatabase();
  await projectStore.fetchProjects();
  message.success('已恢复默认曲目');
}

function triggerImportArchive() {
  ioMenuOpen.value = false;
  archiveInputRef.value?.click();
}

async function handleArchiveFileSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size === 0) {
    message.error('选中的备份文件为空');
    return;
  }
  if (file.size > MAX_ARCHIVE_FILE_BYTES) {
    message.error('备份文件过大（超过 50MB），请确认文件是否正确');
    return;
  }
  archiveBusy.value = true;
  try {
    const text = await file.text();
    const archive = parseArchiveFileText(text);
    const created = await importArchive(archive);
    // 重置搜索与分页回到首页顶部，确保刚导入的曲目立即可见
    projectStore.keyword = '';
    projectStore.page = 1;
    await projectStore.fetchProjects();
    message.success(`已导入 ${created.length} 首曲目`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '导入曲目备份失败');
  } finally {
    archiveBusy.value = false;
  }
}

async function handleExportSingleProject(project: Project) {
  if (exportingProjectId.value === project.id) return;
  exportingProjectId.value = project.id;
  try {
    const archive = await exportProjectArchive(project.id);
    downloadArchiveFile(archive, project.name);
    message.success(`已导出「${project.name}」曲目备份`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '导出曲目备份失败');
  } finally {
    if (exportingProjectId.value === project.id) {
      exportingProjectId.value = null;
    }
  }
}

async function handleExportAllProjects() {
  ioMenuOpen.value = false;
  archiveBusy.value = true;
  try {
    const archive = await exportWorkspaceArchive();
    if (archive.items.length === 0) {
      message.info('当前曲库为空，没有可备份的曲目');
      return;
    }
    const dateTag = new Date().toISOString().slice(0, 10);
    downloadArchiveFile(archive, `melody-studio-backup-${dateTag}`);
    message.success(`已备份全部 ${archive.items.length} 首曲目`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '备份全部曲库失败');
  } finally {
    archiveBusy.value = false;
  }
}

function customRow(record: Project) {
  return {
    class: 'cursor-pointer',
    onClick: (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-row-action], button, a, .ant-btn, .ant-popover, .ant-popconfirm',
        )
      ) {
        return;
      }
      goToDetail(record);
    },
    onMouseenter: () => {
      if (hoverPrefetchTimer !== null) window.clearTimeout(hoverPrefetchTimer);
      hoverPrefetchTimer = window.setTimeout(() => {
        prefetchProject(record.id);
      }, 120);
    },
    onMouseleave: () => {
      if (hoverPrefetchTimer !== null) {
        window.clearTimeout(hoverPrefetchTimer);
        hoverPrefetchTimer = null;
      }
    },
  };
}

const formOpen = ref(false);
const editingProject = ref<Project | null>(null);
const truncatedMap = ref<Record<string, boolean>>({});

function checkTruncated(key: string, e: MouseEvent) {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  truncatedMap.value[key] = el.scrollWidth > el.clientWidth;
}

const columns: TableColumnsType<Project> = [
  { title: '曲目名称', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '拍速', dataIndex: 'bpm', key: 'bpm', width: 120 },
  { title: '拍号', dataIndex: 'time_signature', key: 'time_signature', width: 80 },
  { title: '调性', dataIndex: 'key_signature', key: 'key_signature', width: 80 },
  { title: '作者', dataIndex: 'author', key: 'author', width: 180, ellipsis: true },
  { title: '创建时间', dataIndex: 'create_time', key: 'create_time', width: 124 },
  { title: '更新时间', dataIndex: 'update_time', key: 'update_time', width: 124 },
  { title: '操作', key: 'action', align: 'right', width: 132 },
];

onMounted(() => {
  projectStore.fetchProjects();
});

onUnmounted(() => {
  if (hoverPrefetchTimer !== null) {
    window.clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = null;
  }
});

function openCreateDialog() {
  editingProject.value = null;
  formOpen.value = true;
}

function openEditDialog(project: Project) {
  editingProject.value = project;
  formOpen.value = true;
}

async function handleFormSubmit(
  payload: ProjectPayload,
  editingId?: string,
  templateId?: ProjectTemplateId,
) {
  try {
    if (editingId) {
      await projectStore.updateProject(editingId, payload);
      message.success(`已更新「${payload.name}」`);
      formOpen.value = false;
    } else {
      const created = await projectStore.createProject(payload);
      if (created?.id && templateId && templateId !== 'blank') {
        await applyProjectTemplate(created.id, templateId);
      }
      message.success(`已创建「${payload.name}」`);
      formOpen.value = false;
      if (created?.id) {
        goToDetail(created);
      }
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : '操作失败');
  }
}

async function handleDelete(project: Project) {
  try {
    await projectStore.deleteProject(project.id);
    message.success(`已删除「${project.name}」`);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '删除失败');
  }
}

function goToDetail(project: Pick<Project, 'id'>) {
  router.push({ name: 'detail', params: { id: project.id } });
}
</script>

<template>
  <div class="min-h-screen bg-background">
    <AppHeader />
    <main class="mx-auto max-w-6xl px-6 py-8">
    <!-- 顶部概览与操作区 -->
    <div class="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 class="m-0 text-xl font-semibold tracking-tight text-foreground">我的分析曲库</h1>
        <p class="mb-0 mt-1 text-sm text-muted-foreground">
          共 <span class="font-semibold text-primary">{{ projectStore.total }}</span> 首曲目
          <span v-if="projectStore.keyword" class="ml-1">
            （筛选词：“{{ projectStore.keyword }}”）
          </span>
        </p>
      </div>

      <div class="flex items-center gap-2.5">
        <input
          ref="archiveInputRef"
          type="file"
          accept=".json,application/json"
          class="hidden"
          @change="handleArchiveFileSelected"
        />

        <a-popover
          v-model:open="ioMenuOpen"
          trigger="click"
          placement="bottomRight"
          :overlay-inner-style="{ padding: '6px' }"
        >
          <template #content>
            <div class="w-48 space-y-0.5 text-xs">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent hover:text-primary"
                @click="triggerImportArchive"
              >
                <Upload class="h-3.5 w-3.5 shrink-0 text-primary" />
                <span>导入曲目备份</span>
              </button>
              <button
                type="button"
                :disabled="projectStore.total === 0"
                class="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-foreground transition-colors hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                @click="handleExportAllProjects"
              >
                <Download class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span>备份全部曲库</span>
              </button>
            </div>
          </template>
          <a-button data-onboarding="home-io-btn" :loading="archiveBusy">
            <template #icon>
              <ArrowLeftRight class="inline h-3.5 w-3.5" />
            </template>
            导入导出
          </a-button>
        </a-popover>

        <a-popconfirm
          v-if="IS_DEMO_MODE"
          title="恢复默认曲目"
          description="恢复内置的初始示例曲目？当前浏览器中的改动将被覆盖。"
          ok-text="恢复"
          cancel-text="取消"
          @confirm="handleResetDemoData"
        >
          <a-button>恢复默认</a-button>
        </a-popconfirm>
        <a-button type="primary" data-onboarding="create-project-btn" @click="openCreateDialog">
          <template #icon>
            <Plus class="inline h-4 w-4" />
          </template>
          新建曲目
        </a-button>
      </div>
    </div>

    <!-- 错误提示条 -->
    <a-alert
      v-if="projectStore.errorMessage"
      type="error"
      show-icon
      :message="projectStore.errorMessage"
      class="mb-6"
    >
      <template #action>
        <a-button size="small" danger @click="projectStore.fetchProjects()">重试</a-button>
      </template>
    </a-alert>

    <!-- 项目数据表格 -->
    <div data-onboarding="project-table">
    <a-table
      :columns="columns"
      :data-source="projectStore.projects"
      :loading="projectStore.loading"
      :custom-row="customRow"
      row-key="id"
      table-layout="fixed"
      :pagination="false"
      class="overflow-hidden rounded-xl border border-border"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'name'">
          <button
            type="button"
            class="group flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-medium text-foreground transition-colors hover:text-primary"
            @click="goToDetail(record)"
          >
            <a-tooltip :title="truncatedMap[`name-${record.id}`] ? record.name : ''" placement="topLeft">
              <span
                class="min-w-0 truncate"
                :style="
                  transitionProjectId === record.id
                    ? { viewTransitionName: 'hero-project-title' }
                    : undefined
                "
                @mouseenter="checkTruncated(`name-${record.id}`, $event)"
              >
                {{ record.name }}
              </span>
            </a-tooltip>
            <ArrowUpRight class="h-3.5 w-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        </template>

        <template v-else-if="column.key === 'bpm'">
          <a-tag
            color="green"
            class="inline-flex items-center gap-1 font-mono"
            :style="
              transitionProjectId === record.id
                ? { viewTransitionName: 'hero-project-bpm' }
                : undefined
            "
          >
            <Gauge class="h-3 w-3" />
            {{ record.bpm }} BPM
          </a-tag>
        </template>

        <template v-else-if="column.key === 'time_signature'">
          <a-tag
            class="font-mono"
            :style="
              transitionProjectId === record.id
                ? { viewTransitionName: 'hero-project-sig' }
                : undefined
            "
          >
            {{ record.time_signature }}
          </a-tag>
        </template>

        <template v-else-if="column.key === 'key_signature'">
          <a-tag class="font-mono">1={{ record.key_signature || 'C' }}</a-tag>
        </template>

        <template v-else-if="column.key === 'author'">
          <span class="flex max-w-full min-w-0 items-center gap-1.5 text-muted-foreground">
            <User class="h-3.5 w-3.5 shrink-0 opacity-70" />
            <a-tooltip :title="truncatedMap[`author-${record.id}`] ? record.author : ''" placement="topLeft">
              <span
                class="min-w-0 truncate"
                @mouseenter="checkTruncated(`author-${record.id}`, $event)"
              >
                {{ record.author }}
              </span>
            </a-tooltip>
          </span>
        </template>

        <template v-else-if="column.key === 'create_time'">
          <span class="whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground">{{ record.create_time }}</span>
        </template>

        <template v-else-if="column.key === 'update_time'">
          <span class="whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground">{{ record.update_time }}</span>
        </template>

        <template v-else-if="column.key === 'action'">
          <div data-row-action class="inline-flex items-center gap-1" @click.stop>
            <a-tooltip title="导出曲目备份">
              <a-button
                type="text"
                size="small"
                :loading="exportingProjectId === record.id"
                @click="handleExportSingleProject(record)"
              >
                <template #icon>
                  <Download class="inline h-3.5 w-3.5 text-muted-foreground" />
                </template>
              </a-button>
            </a-tooltip>

            <a-tooltip title="编辑曲目">
              <a-button type="text" size="small" @click="openEditDialog(record)">
                <template #icon>
                  <Pencil class="inline h-3.5 w-3.5 text-muted-foreground" />
                </template>
              </a-button>
            </a-tooltip>

            <a-tooltip title="删除曲目">
              <a-popconfirm
                title="确认删除"
                :description="`确定要删除「${record.name}」吗？删除后无法恢复。`"
                ok-text="删除"
                cancel-text="取消"
                ok-type="danger"
                @confirm="handleDelete(record)"
              >
                <a-button type="text" size="small" danger>
                  <template #icon>
                    <Trash2 class="h-3.5 w-3.5" />
                  </template>
                </a-button>
              </a-popconfirm>
            </a-tooltip>
          </div>
        </template>
      </template>
    </a-table>
    </div>

    <div v-if="projectStore.total > 0" class="mt-4 flex justify-end">
      <a-pagination
        :current="projectStore.page"
        :page-size="projectStore.size"
        :total="projectStore.total"
        show-quick-jumper
        :show-total="(t: number) => `共 ${t} 条`"
        @change="(p: number) => projectStore.setPage(p)"
      />
    </div>

    <ProjectFormDialog
      v-model:open="formOpen"
      :editing-project="editingProject"
      @submit="handleFormSubmit"
    />
    </main>
  </div>
</template>
