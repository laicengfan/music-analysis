/** 前端应用主入口：挂载 Vue 3、Pinia、路由与按需注册的 Ant Design Vue 组件 */
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import {
  Alert,
  Button,
  Checkbox,
  ConfigProvider,
  Form,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Popconfirm,
  Popover,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
} from 'ant-design-vue';
import 'ant-design-vue/dist/reset.css';
import router from './router';
import App from './App.vue';
import './assets/main.css';
import './assets/play-effects.css';

const app = createApp(App);
app.use(createPinia());
app.use(router);

for (const comp of [
  Alert,
  Button,
  Checkbox,
  ConfigProvider,
  Form,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Popconfirm,
  Popover,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
]) {
  app.use(comp);
}

app.mount('#app');
