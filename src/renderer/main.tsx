import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
// 照搬 LINEJS renderer 的載入順序（main.tsx：styles → theme → line-media）。
import './styles/styles.css';
import './styles/theme.css';
import './styles/line-media.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
