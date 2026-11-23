import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import SocketFlow from './components/SocketFlow.jsx';
import './theme.css';

const Page = window.location.pathname.replace(/\/+$/, '') === '/socket' ? SocketFlow : App;

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>
);
