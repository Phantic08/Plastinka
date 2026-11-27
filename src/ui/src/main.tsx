import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { SettingsWindowApp } from './SettingsWindowApp';
import './styles/global.css';

const params = new URLSearchParams(window.location.search);
const isSettingsWindow = params.get('mode') === 'settings';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isSettingsWindow ? <SettingsWindowApp /> : <App />}
  </React.StrictMode>
);
