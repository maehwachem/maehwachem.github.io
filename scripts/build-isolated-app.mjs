// From the repository root: node scripts/build-isolated-app.mjs omr|kongsae|attend
// Publish only _isolated/<app> as the root of its own HTTPS site.
import {existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {findings} from './check-public-credentials.mjs';

const apps = new Map([
  ['omr', ['index.html']],
  ['kongsae', ['index.html']],
  ['attend', [
    'index.html', 'admin.html', 'qr.html', 'admin.js', 'qr.js', 'registration.js',
    'config.js', 'class-access.js', 'sessions.js', 'vendor/qrcode-2.0.4.js',
    'vendor/LICENSE-qrcode.txt', 'sheets/Code.gs', 'sheets/appsscript.json', 'sheets/README.md'
  ]]
]);
const app = process.argv[2];
if (!apps.has(app) || process.argv.length !== 3) throw new Error('Choose exactly one of omr, kongsae, attend');
const files = apps.get(app);
const out = resolve('_isolated', app);
if (existsSync('_isolated') && (lstatSync('_isolated').isSymbolicLink() || !lstatSync('_isolated').isDirectory())) {
  throw new Error('Unsafe output directory');
}
if (existsSync(out)) throw new Error('Use a clean build directory to avoid publishing stale files');
const bundle = files.map(name => {
  const src = resolve(app, name);
  if (src !== realpathSync(src) || !lstatSync(src).isFile()) throw new Error('Expected a regular source file ' + name);
  let body = readFileSync(src, 'utf8');
  if (findings(body).length || /\bsb_secret_/.test(body)) throw new Error('Review credentials in ' + name);
  // Browser clients may carry only public Supabase client keys.
  for (const [jwt] of body.matchAll(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g)) {
    let role;
    try { role = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).role; } catch {}
    if (role !== 'anon') throw new Error('Review unexpected token in ' + name);
  }
  if (app === 'kongsae' && name === 'index.html') {
    const link = 'href="/privacy/#kongsae-photos"';
    if (body.split(link).length !== 2) throw new Error('Review the privacy link');
    body = body.replace(link, 'href="https://kjelab.kr/privacy/#kongsae-photos"');
  }
  return [name, body];
});
for (const [name, body] of bundle) {
  const dest = resolve(out, name);
  mkdirSync(dirname(dest), {recursive:true});
  writeFileSync(dest, body, {flag:'wx'});
}
writeFileSync(resolve(out,'robots.txt'), 'User-agent: *\nDisallow: /\n', {flag:'wx'});
console.log('Prepared ' + app + ' with ' + files.length + ' approved files and robots.txt');
