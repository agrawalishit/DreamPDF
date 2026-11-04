import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { applyTheme } from './lib/theme';
import './lib/textFonts';

applyTheme();

if (import.meta.env.DEV) void import('./dev');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
