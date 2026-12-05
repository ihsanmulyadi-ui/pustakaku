import { build } from 'esbuild';
import { copyFileSync } from 'node:fs';
const common = { bundle: true, minify: true, target: 'chrome90' };
await build({ ...common, entryPoints: ['src/app.js'], outfile: 'www/app.js', format: 'iife' });
await build({ ...common, entryPoints: ['node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'], outfile: 'www/pdf.worker.js', format: 'iife' });
copyFileSync('src/index.html', 'www/index.html');
copyFileSync('src/style.css', 'www/style.css');
