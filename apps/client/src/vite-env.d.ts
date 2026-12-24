/// <reference types="vite/client" />

/** Vite 环境变量类型声明（支持静态演示模式开关与自定义 API 地址） */
interface ImportMetaEnv {
  readonly VITE_DEMO_MODE?: string;
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
