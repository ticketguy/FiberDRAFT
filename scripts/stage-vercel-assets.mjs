import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const output = resolve('dist');
const publicDir = resolve('public');

if (!existsSync(join(output, 'index.html'))) {
  throw new Error('Vite output is missing dist/index.html.');
}

mkdirSync(publicDir, { recursive: true });
for (const entry of readdirSync(output)) {
  cpSync(join(output, entry), join(publicDir, entry), {
    recursive: true,
    force: true,
  });
}

console.log('Staged FiberDraft web assets in public/ for Vercel CDN delivery.');
