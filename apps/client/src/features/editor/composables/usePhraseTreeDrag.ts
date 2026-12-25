/**
 * 左侧乐句目录树拖拽重排 Composable：
 * 维护拖拽源与落点位置状态，处理跨分类拖入、同层前后排序与目标高亮样式计算。
 */
import { ref, type Ref } from 'vue';
import type { PhraseNode } from '@music-analysis/shared';

interface UsePhraseTreeDragOptions {
  isEditing: () => boolean;
  isRenamingNode: (nodeId: string) => boolean;
  getPhraseTree: () => PhraseNode[];
  expandedIds: Ref<Set<string>>;
  onSaveTree: (nextTree: PhraseNode[]) => Promise<void> | void;
}

function cloneTree(tree: PhraseNode[]): PhraseNode[] {
  return JSON.parse(JSON.stringify(tree)) as PhraseNode[];
}

export function usePhraseTreeDrag(opts: UsePhraseTreeDragOptions) {
  const dragNode = ref<{ id: string; isCategory: boolean } | null>(null);
  const dropTarget = ref<{ id: string; position: 'before' | 'inside' | 'after' } | null>(null);

  function onNodeDragStart(event: DragEvent, node: PhraseNode) {
    if (!opts.isEditing() || opts.isRenamingNode(node.id)) {
      event.preventDefault();
      return;
    }
    dragNode.value = { id: node.id, isCategory: node.is_category };
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', node.id);
    }
  }

  function onNodeDragEnd() {
    dragNode.value = null;
    dropTarget.value = null;
  }

  function onNodeDragOver(event: DragEvent, target: PhraseNode, isTopLevel: boolean) {
    if (!dragNode.value || !opts.isEditing()) return;
    if (dragNode.value.id === target.id) {
      dropTarget.value = null;
      return;
    }
    // 段落分类节点仅允许在顶层调整顺序
    if (dragNode.value.isCategory && !isTopLevel) {
      dropTarget.value = null;
      return;
    }

    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }

    const el = event.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relY = event.clientY - rect.top;
    const ratio = rect.height > 0 ? relY / rect.height : 0.5;

    let position: 'before' | 'inside' | 'after';
    if (target.is_category && !dragNode.value.isCategory) {
      if (ratio < 0.25) position = 'before';
      else if (ratio > 0.75) position = 'after';
      else position = 'inside';
    } else {
      position = ratio < 0.5 ? 'before' : 'after';
    }

    dropTarget.value = { id: target.id, position };
  }

  function onNodeDrop(event: DragEvent, target: PhraseNode) {
    event.preventDefault();
    const dragged = dragNode.value;
    const drop = dropTarget.value;
    dragNode.value = null;
    dropTarget.value = null;
    if (!dragged || !drop || dragged.id === target.id) return;

    const next = cloneTree(opts.getPhraseTree());
    let extracted: PhraseNode | null = null;

    const removeFromList = (list: PhraseNode[]): PhraseNode[] => {
      const out: PhraseNode[] = [];
      for (const item of list) {
        if (item.id === dragged.id) {
          extracted = item;
          continue;
        }
        if (item.children?.length) {
          item.children = removeFromList(item.children);
        }
        out.push(item);
      }
      return out;
    };

    const withoutDragged = removeFromList(next);
    if (!extracted) return;

    const insertIntoList = (list: PhraseNode[]): boolean => {
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item.id === target.id) {
          if (drop.position === 'inside' && item.is_category && !extracted!.is_category) {
            item.children = item.children || [];
            item.children.push(extracted!);
            opts.expandedIds.value = new Set(opts.expandedIds.value).add(item.id);
            return true;
          }
          const insertIdx = drop.position === 'after' ? i + 1 : i;
          list.splice(insertIdx, 0, extracted!);
          return true;
        }
        if (item.children?.length && insertIntoList(item.children)) {
          return true;
        }
      }
      return false;
    };

    if (insertIntoList(withoutDragged)) {
      void opts.onSaveTree(withoutDragged);
    }
  }

  function getDropClass(nodeId: string): string {
    if (!dropTarget.value || dropTarget.value.id !== nodeId) return '';
    if (dropTarget.value.position === 'before') return 'border-t-2 border-primary';
    if (dropTarget.value.position === 'after') return 'border-b-2 border-primary';
    return 'ring-2 ring-primary bg-primary/15';
  }

  return {
    dragNode,
    onNodeDragStart,
    onNodeDragEnd,
    onNodeDragOver,
    onNodeDrop,
    getDropClass,
  };
}
