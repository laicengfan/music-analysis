/** 前后端共享领域入口：统一导出 Zod 校验 Schema、乐理/鼓组计算引擎与 MIDI 编解码工具 */
export * from './constants.js';
export * from './schemas/project.js';
export * from './schemas/music.js';
export * from './music/drums.js';
export * from './music/theory.js';
export * from './music/midi.js';
