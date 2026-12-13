import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { parse } from 'yaml';

// Use only the shared category names. Never load the server, private config, exports or .env files.
const { taxonomy } = parse(readFileSync('config/categories.example.yaml', 'utf8'));
// The sample contains no unitemized bills or top-ups.
delete taxonomy.unitemized;
const result = await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  plugins: [react()],
  mode: 'demo',
  define: { DEMO_TAXONOMY: JSON.stringify(taxonomy), 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    target: 'es2019',
    lib: { entry: 'src/demo/main.tsx', formats: ['iife'], name: 'HouseholdDemo' },
  },
});

// One offline file works from a local disk or any Pages subdirectory.
const bundle = Array.isArray(result) ? result[0] : result;
if (!('output' in bundle)) throw new Error('Missing demo bundle');
const js = bundle.output.find((entry) => entry.type === 'chunk');
const css = bundle.output.find((entry) => entry.type === 'asset' && entry.fileName.endsWith('.css'));
if (!js || css?.type !== 'asset') throw new Error('Expected demo script and styles');
if (/\/api\/(data|overrides|import)\b/.test(js.code)) throw new Error('Local dashboard API in demo build');
// Keep the standalone example useful even when an in-app viewer blocks JavaScript.
const preview = readFileSync('docs/household-flow.svg').toString('base64');
const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Easy come, easy go · Fictional household demo</title>
<style>${css.source}
#root:not(:empty) + .demo-preview { display: none }
.demo-preview img { width: 100%; background: white }
</style></head>
<body><div id="root"></div>
<main class="app onboarding demo-preview">
  <strong>Easy come, easy go · Fictional Swiss household</strong>
  <span>For interactive charts, open this page in your browser with JavaScript enabled.</span>
  <img class="card" src="data:image/svg+xml;base64,${preview}" alt="In 2024 the household earned CHF 88,404, spent CHF 69,468, invested CHF 15,600 and kept CHF 3,336 in the account.">
</main>
<script>${js.code.replaceAll('</script', '<\\/script')}</script></body></html>`;
mkdirSync('dist-demo', { recursive: true });
writeFileSync('dist-demo/index.html', html);
