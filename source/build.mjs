import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
await build({
  entryPoints: ['src/app.js'], bundle: true, minify: true, outfile: 'dist/app.js',
  format: 'iife', target: ['es2020'], loader: { '.png': 'dataurl' }, legalComments: 'none', logLevel: 'info'
});
cpSync('public', 'dist', { recursive: true });
