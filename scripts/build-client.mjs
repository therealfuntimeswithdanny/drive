import { build } from 'esbuild';

await build({
  entryPoints: ['src/client/main.ts'],
  bundle: true,
  outfile: 'public/assets/app.js',
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  sourcemap: false,
  minify: true,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});
