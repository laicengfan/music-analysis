/**
 * 编辑器全局键盘快捷键 Composable：
 * 自动忽略输入框与弹窗打开态，分发播放/从头播（Space/Shift+Space）、进入编辑（E）、
 * 音高/鼓件快改（1~7/0）、微调高度与八度（↑/↓）、邻音导航与扩展多选（←/→）、插删音符、撤销/保存与禅模式 Esc 退出。
 */
import { onMounted, onUnmounted, type Ref } from 'vue';
import { message } from 'ant-design-vue';
import { useEditorStore } from '../stores/editorStore';
import { useStemSplitStore } from '@/stores/stemSplitStore';

export interface EditorShortcutsOptions {
  zenActive: Readonly<Ref<boolean>>;
  zenExitConfirmOpen: Readonly<Ref<boolean>>;
  recordPromptOpen: Readonly<Ref<boolean>>;
  leavePromptOpen: Readonly<Ref<boolean>>;
  shortcutsOpen: Ref<boolean>;
  onZenRequestClose: () => void;
  onSave: () => Promise<void> | void;
}

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLAudioElement || target instanceof HTMLVideoElement) {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    // 忽略隐藏的 radio/checkbox 输入（如 AntD 分段器），确保方向键仍可控制音符高度
    if (target.type === 'radio' || target.type === 'checkbox') return false;
    return true;
  }
  const tag = target.tagName.toLowerCase();
  return tag === 'textarea' || target.isContentEditable;
}

export function useEditorShortcuts(opts: EditorShortcutsOptions) {
  const store = useEditorStore();
  const stemSplitStore = useStemSplitStore();

  function hasVisibleModal(): boolean {
    if (
      stemSplitStore.modalOpen ||
      opts.recordPromptOpen.value ||
      opts.leavePromptOpen.value ||
      opts.zenExitConfirmOpen.value
    ) {
      return true;
    }
    const wraps = document.querySelectorAll<HTMLElement>('.ant-modal-wrap');
    for (const el of wraps) {
      if (el.style.display !== 'none' && el.offsetParent !== null) {
        return true;
      }
    }
    return false;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (isInputFocused(e.target) || hasVisibleModal()) return;

    if (opts.zenActive.value) {
      if (e.key === 'Escape' && !opts.zenExitConfirmOpen.value) {
        e.preventDefault();
        opts.onZenRequestClose();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (e.shiftKey) {
          store.playFromBeginning();
        } else {
          void store.togglePlayback(Boolean(store.primaryNoteId));
        }
      }
      return;
    }

    if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      opts.shortcutsOpen.value = !opts.shortcutsOpen.value;
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (e.shiftKey) {
        store.playFromBeginning();
      } else {
        void store.togglePlayback(Boolean(store.primaryNoteId));
      }
      return;
    }

    if (!store.isEditing) {
      if (e.key === 'Escape' && opts.shortcutsOpen.value) {
        e.preventDefault();
        opts.shortcutsOpen.value = false;
        return;
      }
      if (e.key.toLowerCase() === 'e' && store.project) {
        e.preventDefault();
        store.enterEditMode();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && store.selectedContext) {
        e.preventDefault();
        store.selectAdjacentNote(e.key === 'ArrowLeft' ? -1 : 1);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (opts.shortcutsOpen.value) {
        e.preventDefault();
        opts.shortcutsOpen.value = false;
        return;
      }
      if (store.selectedNoteIds.length > 0 || store.selectedMotifId) {
        e.preventDefault();
        store.selectNote(null);
        store.selectedMotifId = null;
      }
      return;
    }

    const isMod = e.metaKey || e.ctrlKey;
    if (isMod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (store.canUndo) store.undo();
      return;
    }
    if ((isMod && e.key.toLowerCase() === 'z' && e.shiftKey) || (isMod && e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      if (store.canRedo) store.redo();
      return;
    }
    if (isMod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void opts.onSave();
      return;
    }
    if (isMod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      store.selectAllInActiveMotif();
      return;
    }
    if (isMod && e.key.toLowerCase() === 'd') {
      if (store.activeMotif) {
        e.preventDefault();
        store.duplicateMotif(store.activeMotif.id);
        message.success('已复制当前动机');
      }
      return;
    }

    if (!store.selectedContext) return;

    const isDrumNote =
      store.voiceRole === 'drums' || Boolean(store.selectedContext.note.drum_part);

    if (e.key >= '1' && e.key <= '7') {
      e.preventDefault();
      if (isDrumNote) {
        const drumKeys = ['kick', 'snare', 'hihat', 'crash', 'tom'] as const;
        const part = drumKeys[Number(e.key) - 1];
        if (part) {
          store.batchUpdateSelectedDrumPart(part);
        }
      } else {
        store.batchUpdateSelectedNotes({ melody: Number(e.key), is_rest: false }, true);
      }
    } else if (e.key === '0') {
      e.preventDefault();
      store.batchUpdateSelectedNotes({ melody: 0, is_rest: true });
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (e.shiftKey) store.extendNoteSelection(-1);
      else store.selectAdjacentNote(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.shiftKey) store.extendNoteSelection(1);
      else store.selectAdjacentNote(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (e.shiftKey && !isDrumNote) store.batchShiftSelectedNoteOctaves(1);
      else store.batchShiftSelectedNoteHeights(1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (e.shiftKey && !isDrumNote) store.batchShiftSelectedNoteOctaves(-1);
      else store.batchShiftSelectedNoteHeights(-1);
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      store.addNoteBeforeSelection();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      store.addNoteAfterSelection();
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      store.deleteSelectedNotes();
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown);
  });

  onUnmounted(() => {
    window.removeEventListener('keydown', onKeyDown);
  });
}
