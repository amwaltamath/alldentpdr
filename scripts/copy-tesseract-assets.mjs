import { createRequire } from 'node:module';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'tesseract');
const coreOut = path.join(out, 'core');
const langOut = path.join(out, 'lang');

const coreFiles = [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-lstm.wasm',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm',
];

rmSync(out, { recursive: true, force: true });
mkdirSync(coreOut, { recursive: true });
mkdirSync(langOut, { recursive: true });

const tesseractDir = path.dirname(require.resolve('tesseract.js/package.json'));
cpSync(path.join(tesseractDir, 'dist', 'worker.min.js'), path.join(out, 'worker.min.js'));

const coreDir = path.dirname(require.resolve('tesseract.js-core/package.json'));
for (const file of coreFiles) {
  cpSync(path.join(coreDir, file), path.join(coreOut, file));
}

const langDir = path.dirname(require.resolve('@tesseract.js-data/eng/package.json'));
cpSync(
  path.join(langDir, '4.0.0_best_int', 'eng.traineddata.gz'),
  path.join(langOut, 'eng.traineddata.gz'),
);

console.log('Copied self-hosted Tesseract assets to public/tesseract');
