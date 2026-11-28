'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY before building.');
}
if (!SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_')) {
  throw new Error('SUPABASE_PUBLISHABLE_KEY must be a publishable key.');
}

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const directory of ['assets', 'tools', 'components']) {
  fs.cpSync(path.join(root, directory), path.join(output, directory), {
    recursive: true,
    filter: source => path.basename(source) !== 'config.js'
  });
}
for (const file of fs.readdirSync(root)) {
  if (file.endsWith('.html')) fs.copyFileSync(path.join(root, file), path.join(output, file));
}

const config = { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY };
const configPath = path.join(output, 'assets', 'JavaScript', 'config.js');
fs.mkdirSync(path.dirname(configPath), { recursive: true });
fs.writeFileSync(configPath, `window.APP_CONFIG = Object.freeze(${JSON.stringify(config)});\n`);
console.log('Website build completed successfully.');
