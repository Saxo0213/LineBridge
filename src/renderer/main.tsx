import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
// 照搬 LINEJS main.tsx：捲動時才顯示捲軸滑塊（styles.css 的 .is-scrolling）。
import { install as installScrollbarVisibility } from './scrollbar-visibility.js';
// 照搬 LINEJS renderer 的載入順序（main.tsx：styles → theme → line-media）。
import './styles/styles.css';
import './styles/theme.css';
import './styles/line-media.css';
// LineBridge 新寫的儀表板樣式（T4.2）。
import './styles/dashboard.css';
// LineBridge 新寫的檢視器樣式（T7.3：聊天室內搜尋、提示列、圖片放大檢視）。
import './styles/viewer.css';

installScrollbarVisibility();

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
