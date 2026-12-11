import { transformFileSync } from '@babel/core';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function compileFrontend() {
  mkdirSync(path.join(root, 'public'), { recursive: true });
  const transformed = transformFileSync(path.join(root, 'src/app.jsx'), {
    cwd: root,
    babelrc: false,
    configFile: false,
    compact: true,
    comments: false,
    presets: [['@babel/preset-react', { runtime: 'classic' }]],
  });
  if (!transformed || !transformed.code) {
    throw new Error('The JSX compile produced no code.');
  }
  writeFileSync(path.join(root, 'public/app.js'), transformed.code);
  const css = readFileSync(path.join(root, 'src/tailwind.css'), 'utf8');
  const processed = await postcss([
    tailwindcss({ config: path.join(root, 'tailwind.config.cjs') }),
    autoprefixer(),
  ]).process(css, { from: path.join(root, 'src/tailwind.css') });
  writeFileSync(path.join(root, 'public/app.css'), processed.css);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  await compileFrontend();
}
