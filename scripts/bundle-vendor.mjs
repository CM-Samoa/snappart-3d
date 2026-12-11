import { build } from 'esbuild';
import { mkdirSync } from 'fs';

mkdirSync('public/vendor', { recursive: true });

await build({
  entryPoints: ['src/manifold-entry.js'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'public/vendor/manifold-bundle.js',
  loader: { '.wasm': 'binary' },
  alias: { module: './src/node-module-stub.js' },
  define: {
    'import.meta.url': '"https://tauri.localhost/vendor/manifold-bundle.js"',
  },
  logLevel: 'info',
});

await build({
  entryPoints: ['src/desktop-entry.js'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'public/vendor/snappart-desktop.js',
  logLevel: 'info',
});
