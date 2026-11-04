// Set the app's version everywhere it's written: node scripts/bump-version.mjs 0.3.1
import { readFileSync, writeFileSync } from 'node:fs';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('Usage: node scripts/bump-version.mjs 0.3.1');
  process.exit(1);
}

const change = (path, pattern) => {
  const url = new URL(`../${path}`, import.meta.url);
  const text = readFileSync(url, 'utf8');
  if (!pattern.test(text)) throw new Error(`No version found in ${path}`);
  writeFileSync(url, text.replace(pattern, `$1${version}$2`));
};

change('apps/desktop/src-tauri/tauri.conf.json', /("version": ")[^"]+(")/);
change('apps/desktop/package.json', /("version": ")[^"]+(")/);
change('apps/desktop/src-tauri/Cargo.toml', /^(version = ")[^"]+(")/m);
console.log(`Version set to ${version}`);
