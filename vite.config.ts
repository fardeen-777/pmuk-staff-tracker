import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Every build gets an id. The site writes it to version.json; an open tab compares its own id with that file and
// reloads itself when a newer version has been deployed (a one-page app otherwise keeps running the old code).
const BUILD_ID = new Date().toISOString();
const versionFile = (): Plugin => ({
  name: 'version-file',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) }); },
});

// `npm run build`        -> normal multi-file build in dist/ (GitHub Pages, Netlify, any static host)
// `npm run build:single` -> one self-contained dist-single/index.html
export default defineConfig(({ mode }) => ({
  base: './',
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react(), versionFile()],
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist', chunkSizeWarningLimit: 2000 },
}));
