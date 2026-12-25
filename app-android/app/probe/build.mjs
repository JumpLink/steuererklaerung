import { createRequire } from 'node:module';
const { build } = await import(process.cwd() + '/node_modules/vite/dist/node/index.js');
const strip = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');
try { await build({ configFile: 'vite.probe.config.ts', mode: 'development', logLevel: 'silent' }); console.log('BUILD OK'); }
catch (e) { const flat = (x) => (x.errors?.length ? x.errors.flatMap(flat) : [x]); const es = flat(e); console.log('ERRORS', es.length);
  const m = new Map(); for (const x of es) { const t = strip(x.message).split('\n').filter((l) => l.trim())[0].slice(0, 260); m.set(t, (m.get(t) ?? 0) + 1); }
  for (const [t, n] of [...m].sort((a, b) => b[1] - a[1])) console.log(n, t); }
