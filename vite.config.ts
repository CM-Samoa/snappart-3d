import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { compileFrontend } from './scripts/compile-frontend.mjs';

function compileApp() {
  return {
    name: 'snappart-compile',
    async config() {
      await compileFrontend();
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (url !== '/app.js' && url !== '/app.css') return next();
        const file = path.join(server.config.root, 'public', url.slice(1));
        if (!fs.existsSync(file)) return next();
        res.setHeader('Content-Type', url.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(file).pipe(res);
      });
      const refresh = async (file) => {
        if (!/app\.jsx$|tailwind\.css$|tailwind\.config\.cjs$/.test(file)) return;
        await compileFrontend();
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.add('src/app.jsx');
      server.watcher.add('src/tailwind.css');
      server.watcher.on('change', (file) => {
        void refresh(file);
      });
    },
  };
}

export default defineConfig({
  plugins: [compileApp()],
  base: './',
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
  },
  preview: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2021',
  },
});
