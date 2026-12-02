import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __ALCHEMY_PRISTINE_HTML__?: string;
  }
}

if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
  const rootEl = document.getElementById('root');
  if (rootEl && rootEl.childElementCount === 0) {
    window.__ALCHEMY_PRISTINE_HTML__ = `<!doctype html>\n${document.documentElement.outerHTML}`;
  }
}

createRoot(document.getElementById('root')!).render(<App />);
