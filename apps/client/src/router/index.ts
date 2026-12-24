/** 前端路由配置：按路由懒加载主页与编辑器，并在列表 <-> 详情切换时启用 View Transitions API 过渡 */
import { nextTick } from 'vue';
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router';
import { transitionProjectId } from '@/features/editor/stores/projectPrefetch';

const ProjectListView = () => import('@/views/projects/ProjectListView.vue');
const MusicEditorView = () => import('@/features/editor/views/MusicEditorView.vue');

const router = createRouter({
  history:
    import.meta.env.VITE_DEMO_MODE === 'true'
      ? createWebHashHistory(import.meta.env.BASE_URL)
      : createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'projects',
      component: ProjectListView,
    },
    {
      path: '/detail/:id',
      name: 'detail',
      component: MusicEditorView,
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
});

let finishViewTransition: (() => void) | null = null;

/** 路由解析前钩子：进入详情页前按需加载 editorStore 并预载工作区，随后衔接原生视图过渡 */
router.beforeResolve(async (to, from) => {
  const isCrossLevel =
    (from.name === 'projects' && to.name === 'detail') ||
    (from.name === 'detail' && to.name === 'projects');
  if (!isCrossLevel) return;

  const targetId = String(to.params.id || from.params.id || '');
  transitionProjectId.value = targetId || null;

  if (to.name === 'detail' && targetId) {
    const { useEditorStore } = await import('@/features/editor/stores/editorStore');
    const editorStore = useEditorStore();
    await editorStore.loadProject(targetId);
  }

  const startVT = (
    document as Document & {
      startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void> };
    }
  ).startViewTransition;

  if (
    typeof startVT === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    await nextTick();
    await new Promise<void>((resolve) => {
      const vt = startVT.call(document, () => {
        resolve();
        return new Promise<void>((done) => {
          finishViewTransition = done;
        });
      });
      vt.finished.finally(() => {
        if (transitionProjectId.value === targetId) {
          transitionProjectId.value = null;
        }
      });
    });
  }
});

router.afterEach(() => {
  if (finishViewTransition) {
    const done = finishViewTransition;
    finishViewTransition = null;
    void nextTick(done);
  }
});

export default router;
