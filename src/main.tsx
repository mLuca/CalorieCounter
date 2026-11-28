import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './index.css';
import App from './App';
import { initServiceWorkerForCurrentRuntime } from './services/pwaServiceWorker';

initServiceWorkerForCurrentRuntime();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
