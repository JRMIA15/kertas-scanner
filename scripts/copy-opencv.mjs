import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcPath = path.join(rootDir, 'node_modules', '@techstark', 'opencv-js', 'dist', 'opencv.js');
const destDir = path.join(rootDir, 'public', 'opencv');
const destPath = path.join(destDir, 'opencv.js');

const strict = process.argv.includes('--strict');

if (!fs.existsSync(srcPath)) {
  if (strict) {
    console.error('[copy-opencv] ERROR: Source opencv.js not found:', srcPath);
    process.exit(1);
  }
  console.warn('[copy-opencv] Source opencv.js not found yet:', srcPath);
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });
const srcStat = fs.statSync(srcPath);
const needsCopy =
  !fs.existsSync(destPath) ||
  fs.statSync(destPath).size !== srcStat.size;

if (needsCopy) {
  fs.copyFileSync(srcPath, destPath);
  console.log(`[copy-opencv] Copied opencv.js (${(srcStat.size / (1024 * 1024)).toFixed(2)} MB) to public/opencv/opencv.js`);
} else {
  console.log('[copy-opencv] public/opencv/opencv.js already up to date');
}
