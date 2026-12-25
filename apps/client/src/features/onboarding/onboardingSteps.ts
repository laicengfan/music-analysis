/**
 * 全链路互动新手引导步骤配置：
 * 共 8 步覆盖「选曲建曲 → 播放试听 → 显示设置与动效 → 声部叠加 → 进入编辑 →
 * 新建乐句 → 编排保存 → 全屏录制与 AI 拆分」完整流程。
 * 所有文案保持通俗直白、与界面按钮名称一一对应，并重点说明悬停才显示的实用按钮。
 */

export type OnboardingStepId =
  | 'pick-project'
  | 'play-transport'
  | 'display-settings'
  | 'voice-overlay'
  | 'enter-edit'
  | 'create-phrase'
  | 'edit-and-save'
  | 'stage-record';

interface OnboardingTip {
  /** 功能小标题 */
  label: string;
  /** 通俗说明文字 */
  text: string;
}

export interface OnboardingStep {
  id: OnboardingStepId;
  stepNumber: number;
  route: 'projects' | 'detail';
  stageTag: string;
  title: string;
  description: string;
  /** 默认主聚光灯 CSS 选择器（运行时可按页面状态动态切换） */
  targetSelector: string;
  /** 关联实用入口的虚线次高亮选择器 */
  secondarySelectors?: string[];
  /** 实用功能与隐藏按钮说明 */
  tips: OnboardingTip[];
  /** 当前步待完成的操作提示 */
  actionHint: string;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'pick-project',
    stepNumber: 1,
    route: 'projects',
    stageTag: '进入分析',
    title: '选一首歌，进入分析界面',
    description:
      '点列表里任意一首歌就能打开乐谱（推荐先看第一首多声部示例）；想自己写谱，点右上角「新建曲目」。',
    targetSelector: '[data-onboarding="project-table"]',
    secondarySelectors: [
      '[data-onboarding="create-project-btn"]',
      '[data-onboarding="home-io-btn"]',
    ],
    tips: [
      {
        label: '搜歌与深浅模式',
        text: '顶部搜索框按歌名或作者就能找到曲子，最右侧太阳 / 月亮图标可切换白天和黑夜模式。',
      },
      {
        label: '把曲库带到另一台电脑',
        text: '点右上角「导入导出」可把全部曲库存成备份，换电脑再导入回来；每行右侧下载图标能单独备份一首歌。',
      },
    ],
    actionHint: '点击列表里任意一首歌，进入分析界面',
  },
  {
    id: 'play-transport',
    stepNumber: 2,
    route: 'detail',
    stageTag: '播放试听',
    title: '播放听听旋律怎么走',
    description:
      '点顶栏中间的播放键（或按空格键），就能边听边看音符跟着节奏往前走。',
    targetSelector: '[data-onboarding="transport-capsule"]',
    secondarySelectors: [
      '[data-onboarding="header-switcher"]',
      '[data-onboarding="header-meta"]',
    ],
    tips: [
      {
        label: '点进度条直接跳转',
        text: '进度条上的小竖线是每个乐段的开头，点一下就能跳过去听；先点选某个音符再按空格，会从那个音开始播。',
      },
      {
        label: '节拍器、倍速和乐器音色',
        text: '播放器右侧三个图标分别是节拍器、播放速度和 12 种乐器音色，放歌时随时切，立刻就能听到变化。',
      },
      {
        label: '顶栏左上角快捷入口',
        text: '点「曲库」旁的小箭头不用回首页就能换歌；点歌名旁的「BPM · 拍号 · 1=调」可以直接改速度和调号。',
      },
    ],
    actionHint: '点击播放键，或按一下空格键试听',
  },
  {
    id: 'display-settings',
    stepNumber: 3,
    route: 'detail',
    stageTag: '显示设置',
    title: '换个动效，调出顺眼的谱面',
    description:
      '点工具栏里的「显示设置」，可以换播放动效，也能按需要开关连线、音程和歌词提示，播放时切换立刻见效。',
    targetSelector: '[data-onboarding="settings-btn"]',
    tips: [
      {
        label: '4 个谱面开关',
        text: '可单独开关旋律连线、音程跨度（标出音高差并标亮大跳）、讲解文字，以及极简模式（只留音符球，画面更清爽）。',
      },
      {
        label: '12 款播放动效',
        text: '分成简约、轨迹、光影三组，换上深色背景再试试「液玻」系列，视觉效果最好。',
      },
      {
        label: '放大缩小与唱名切换',
        text: '可以缩放谱面大小，也能在「首调 / 固定调」之间切换；调乱了点底部「恢复默认设置」就能还原。',
      },
    ],
    actionHint: '点开「显示设置」，随便换个动效或开关试试',
  },
  {
    id: 'voice-overlay',
    stepNumber: 4,
    route: 'detail',
    stageTag: '声部叠加',
    title: '多声部一起看、一起听',
    description:
      '点「声部叠加」打开下方声部条，再点右侧「+」勾选低音或鼓组，就能几个声部合在一起听、同屏对照。',
    targetSelector: '[data-onboarding="overlay-btn"]',
    tips: [
      {
        label: '叠在一起看，还是分开看',
        text: '点声部条最右侧的小齿轮，可以在「叠在一起」和「上下分轨」之间切换，也能选择按节拍或按音符逐个对齐。',
      },
      {
        label: '鼠标移到声部名上',
        text: '会出现隐藏小按钮：突出当前声部、独奏（S）、静音、单独换这个声部的乐器，或取消叠加。',
      },
      {
        label: '一键全选与清空',
        text: '点「+」菜单顶部可勾选「全选」一次叠上全部声部，最右侧垃圾桶图标可以一键清空。',
      },
    ],
    actionHint: '点开「声部叠加」，再点「+」至少选 1 个声部',
  },
  {
    id: 'enter-edit',
    stepNumber: 5,
    route: 'detail',
    stageTag: '进入编辑',
    title: '打开编辑，开始自己改谱',
    description:
      '平时看谱怕手滑改乱，所以默认锁定；点右上角「编辑」（或按键盘 E）就能解锁全部改谱功能。',
    targetSelector: '[data-onboarding="edit-btn"]',
    tips: [
      {
        label: '改错了随时撤回',
        text: '进入编辑后顶栏会出现撤销和重做按钮，实在不满意点「取消」，就能完全恢复到修改前的样子。',
      },
      {
        label: '左右工具区自动出现',
        text: '左侧会亮起新建乐句和常用动机库，右侧会滑出当前音符的音高、时值、歌词等设置区。',
      },
    ],
    actionHint: '点右上角「编辑」，或按一下键盘 E',
  },
  {
    id: 'create-phrase',
    stepNumber: 6,
    route: 'detail',
    stageTag: '新建乐句',
    title: '给整首歌分段落、加声部',
    description:
      '进入编辑后，左侧「乐段」右上角会出现「+」新建乐句和新建分组两个小图标，用来添新声部或整理段落。',
    targetSelector: '[data-onboarding="phrase-create-btns"]',
    secondarySelectors: ['[data-onboarding="io-btn"]'],
    tips: [
      {
        label: '鼠标移到乐句名称上',
        text: '会出现「重命名」「复制到其他分组」和「删除」三个快捷图标。',
      },
      {
        label: '按住就能拖动排序',
        text: '直接上下拖动乐句就能调顺序，也能拖进分组文件夹里归类。',
      },
      {
        label: '直接导入 MIDI 乐谱',
        text: '不想一个个手输音符，点工具栏「导入导出 → 导入 MIDI」就能把现成的 MIDI 自动转成乐句。',
      },
    ],
    actionHint: '点左侧「+」新建一个乐句或分组（也可点下一步跳过）',
  },
  {
    id: 'edit-and-save',
    stepNumber: 7,
    route: 'detail',
    stageTag: '改谱保存',
    title: '动手改个音符并保存',
    description:
      '点工具栏「添加动机」或「添加音符」就能开始写谱，改完点右上角「保存」（或按 ⌘S / Ctrl+S）存下来。',
    targetSelector: '[data-onboarding="edit-add-btns"]',
    secondarySelectors: ['[data-onboarding="shortcuts-btn"]'],
    tips: [
      {
        label: '在谱面上直接拖',
        text: '上下拖音符球改音高、左右拖换顺序、拖动机标题整段挪动；在空白处按住拖框能一次选中多个音符。',
      },
      {
        label: '右侧面板更多玩法',
        text: '可以给音符换头像、批量填歌词，还能对整段动机一键移调、倒影或逆行（原旋律会留虚线对照）。',
      },
      {
        label: '未保存提醒与底部缩略条',
        text: '有改动没保存时，「保存」按钮会亮起小黄点；乐句很长时，底部会出现缩略条方便拖动定位。',
      },
    ],
    actionHint: '添加或修改音符后，点右上角「保存」',
  },
  {
    id: 'stage-record',
    stepNumber: 8,
    route: 'detail',
    stageTag: '全屏录制',
    title: '纯净全屏，一键录屏分享',
    description:
      '点右上角「录制」进入纯净全屏界面，无关按钮都会收起来，很适合课堂演示或直接录视频分享。',
    targetSelector: '[data-onboarding="record-btn"]',
    secondarySelectors: [
      '[data-onboarding="stem-split-btn"]',
      '[data-onboarding="shortcuts-btn"]',
    ],
    tips: [
      {
        label: '全屏顶部简洁控制条',
        text: '进入后顶部只留播放、录制和退出几个按钮，长乐谱底部依然会自动跟着滚动。',
      },
      {
        label: 'AI 音轨拆分（电脑本地版）',
        text: '在电脑本地版中，点工具栏「音轨拆分」可把一首歌自动拆出人声、钢琴、鼓等 6 条音轨，还支持架子鼓自动记谱。',
      },
      {
        label: '随时重新看引导',
        text: '以后想再看一遍，随时回到首页点搜索框旁的小书本图标就能打开。',
      },
    ],
    actionHint: '点「录制」看看全屏效果，或直接点「完成引导」',
  },
];

export const ONBOARDING_SHORTCUTS_SUMMARY = [
  { key: 'Space', label: '播放 / 停止' },
  { key: 'E', label: '进入编辑' },
  { key: '⌘Z / Ctrl+Z', label: '撤销' },
  { key: '⌘S / Ctrl+S', label: '保存' },
];
