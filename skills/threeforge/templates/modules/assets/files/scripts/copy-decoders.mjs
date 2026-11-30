// Copies the Basis Universal transcoder used by KTX2Loader into public/basis (run on npm install).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const from = join('node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
const to = join('public', 'basis');

if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}
