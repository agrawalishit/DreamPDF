import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { applyTheme } from './lib/theme';
import './lib/textFonts';

applyTheme();

if (import.meta.env.DEV) void import('./dev');

const root = createRoot(document.getElementById('root')!);
// Dev only: `?icons` shows every icon at its three sizes, in a light and a dark theme.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('icons')) {
  void import('./components/IconSheet').then(({ IconSheet }) => root.render(<IconSheet />));
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
