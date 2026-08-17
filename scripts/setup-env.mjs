// Creates .env from .env.example on first run, so `npm install && npm run dev`
// works from a bare clone (SPEC.md §6). Never overwrites an existing .env.
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, '.env');

if (existsSync(target)) {
  console.log('.env already exists, leaving it alone');
} else {
  copyFileSync(join(root, '.env.example'), target);
  console.log('created .env from .env.example');
}
