import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import SocketFlow from './components/SocketFlow.jsx';
import './theme.css';

// 簡報模式：網址帶 ?present 才載入，平常使用不受影響。
const presenting = new URLSearchParams(window.location.search).has('present');
const Present = presenting ? lazy(() => import('./present/Present.jsx')) : null;

const Page = window.location.pathname.replace(/\/+$/, '') === '/socket' ? SocketFlow : App;

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Page />
    {Present && (
      <Suspense fallback={null}>
        <Present />
      </Suspense>
    )}
  </React.StrictMode>
);
