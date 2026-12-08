import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { applySavedStyle, applySavedTheme } from './lib/theme';
import { startUpdateCheck } from './lib/updates';

applySavedTheme();
applySavedStyle();

// Load the web fonts in the background. The app never waits for them: on a slow or offline connection it shows
// at once in the system font and switches when (if) the fonts arrive.
try {
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans+Condensed:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap';
  document.head.appendChild(l);
} catch { /* no fonts; system fonts are used */ }

startUpdateCheck();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
