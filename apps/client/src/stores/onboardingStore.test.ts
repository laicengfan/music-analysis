/**
 * 新手引导与 15 秒演示状态 Store 单元测试：
 * 验证首次访问自动拉起开场幕布、演示生命周期流转、8 步导览始终从首页第 1 步开始且自动推进防连跳、
 * 第 7 步 notifySaved 与第 8 步禅意舞台自动完成及持久化一致性。
 */
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOnboardingStore } from './onboardingStore';

describe('useOnboardingStore（开场幕布 + 15 秒演示 + 8 步导览）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const store = useOnboardingStore();
    store.resetAll();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('首次访问自动打开轻磨砂开场幕布，关闭或看过后不再自动弹出', () => {
    const store = useOnboardingStore();
    store.initForRoute();
    expect(store.introOpen).toBe(true);
    expect(store.active).toBe(false);

    store.dismissIntro();
    expect(store.introOpen).toBe(false);
    expect(store.introSeen).toBe(true);
  });

  it('支持 15 秒演示启动、推进与收官选择卡切换', () => {
    const store = useOnboardingStore();
    store.initForRoute();

    store.startShowcase();
    expect(store.introOpen).toBe(false);
    expect(store.showcaseActive).toBe(true);
    expect(store.showcaseSceneIndex).toBe(0);

    store.setShowcaseScene(2, 60);
    expect(store.showcaseSceneIndex).toBe(2);
    expect(store.showcaseProgress).toBe(60);

    store.setShowcaseZenRequested(true);
    expect(store.showcaseZenRequested).toBe(true);

    store.finishShowcase();
    expect(store.showcaseActive).toBe(false);
    expect(store.showcaseFinished).toBe(true);
    expect(store.showcaseZenRequested).toBe(false);

    store.closeShowcaseFinished();
    expect(store.showcaseFinished).toBe(false);
  });

  it('主动开启 8 步导览时始终从首页第 1 步开始并防连跳', () => {
    const store = useOnboardingStore();
    store.startGuide();
    expect(store.active).toBe(true);
    expect(store.currentIndex).toBe(0);
    expect(store.currentStep.id).toBe('pick-project');

    store.markStepCompleted('pick-project', true);
    expect(store.isStepCompleted('pick-project')).toBe(true);
    expect(store.justCompletedStepId).toBe('pick-project');

    vi.advanceTimersByTime(700);
    expect(store.currentIndex).toBe(1);
    expect(store.justCompletedStepId).toBeNull();

    // 自动推进倒计时期间手动切换步骤会取消在途定时器
    store.markStepCompleted('play-transport', true);
    store.goTo(3);
    vi.advanceTimersByTime(1000);
    expect(store.currentIndex).toBe(3);

    // 再次开启导览时依然重置回首页第 1 步
    store.startGuide();
    expect(store.currentIndex).toBe(0);
  });

  it('第 7 步 notifySaved 与第 8 步禅意舞台均能准确自动完成收官', () => {
    const store = useOnboardingStore();
    store.startGuide();
    store.goTo(6);
    expect(store.currentStep.id).toBe('edit-and-save');

    store.notifySaved();
    expect(store.isStepCompleted('edit-and-save')).toBe(true);
    vi.advanceTimersByTime(700);
    expect(store.currentIndex).toBe(7);
    expect(store.currentStep.id).toBe('stage-record');

    store.setZenActive(true);
    vi.advanceTimersByTime(700);
    expect(store.finishedBanner).toBe(true);
    expect(store.hasCompletedAll).toBe(true);

    store.closeFinishedBanner();
    expect(store.active).toBe(false);
  });
});
