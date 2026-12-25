/**
 * 零外部依赖的前后端共享基础常量：
 * 独立于 zod Schema 与 @tonejs/midi 编解码模块，确保曲目库首页按需 tree-shake 时不带入重型依赖。
 */

/** 拍号格式正则（例如 4/4、3/4、6/8、12/8） */
export const TIME_SIGNATURE_REGEX = /^\d{1,2}\/\d{1,2}$/;

/** 12 个常用大调主音下拉选项及其相对 C 的半音偏移（pc: 0..11） */
export const MAJOR_KEY_OPTIONS: ReadonlyArray<{ value: string; label: string; pc: number }> = [
  { value: 'C', label: '1=C', pc: 0 },
  { value: 'Db', label: '1=Db', pc: 1 },
  { value: 'D', label: '1=D', pc: 2 },
  { value: 'Eb', label: '1=Eb', pc: 3 },
  { value: 'E', label: '1=E', pc: 4 },
  { value: 'F', label: '1=F', pc: 5 },
  { value: 'F#', label: '1=F#', pc: 6 },
  { value: 'G', label: '1=G', pc: 7 },
  { value: 'Ab', label: '1=Ab', pc: 8 },
  { value: 'A', label: '1=A', pc: 9 },
  { value: 'Bb', label: '1=Bb', pc: 10 },
  { value: 'B', label: '1=B', pc: 11 },
];
