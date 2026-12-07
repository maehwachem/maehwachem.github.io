import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {firebaseConfigFromEnvironment} from './runtime-config.mjs';

const project = 'sample-farm-rebuild';
const appId = '1:1234567890:web:0123456789abcdef01234567';
const apiKey = ['AI', 'za', 'A'.repeat(35)].join('');
const settings = {FARM_FIREBASE_PROJECT_ID:project, FARM_FIREBASE_APP_ID:appId, FARM_FIREBASE_WEB_API_KEY:apiKey};
assert.equal(firebaseConfigFromEnvironment({}), null);
assert.equal(firebaseConfigFromEnvironment(settings).projectId, project);
assert.equal(firebaseConfigFromEnvironment(settings).appId, appId);
assert.equal(firebaseConfigFromEnvironment(settings).authDomain, project + '.firebaseapp.com');
for (const name of Object.keys(settings)) {
  const incomplete = {...settings}; delete incomplete[name];
  assert.throws(() => firebaseConfigFromEnvironment(incomplete), /Set FARM_FIREBASE/);
}
assert.throws(() => firebaseConfigFromEnvironment({...settings, FARM_FIREBASE_PROJECT_ID:'invalid/project'}));
assert.throws(() => firebaseConfigFromEnvironment({...settings, FARM_FIREBASE_APP_ID:'invalid-app'}));

async function port() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const number = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return number;
}

async function verifyServer(env, expected) {
  const number = await port();
  const child = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], {
    env:{PORT:String(number), ...env}, stdio:['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', value => { stderr += value; });
  const finished = once(child, 'exit');
  try {
    let ready = false;
    for (let attempt=0; attempt<80; attempt++) {
      if (child.exitCode !== null) throw new Error('Fixture server exited before becoming ready.');
      try {
        const response = await fetch(`http://127.0.0.1:${number}/healthz`);
        if (response.ok) { ready=true; break; }
      } catch {}
      await delay(30);
    }
    assert.ok(ready, 'The fixture server must start.');
    for (const route of ['/', '/admin']) {
      const response = await fetch(`http://127.0.0.1:${number}${route}`);
      assert.equal(response.status, 200);
      const body = await response.text();
      const serialized = body.match(route === '/'
        ? /const FIREBASE_CONFIG\s*=\s*(\{[^\n]*?\});/
        : /const config\s*=\s*(\{[^\n]*?\});/);
      assert.ok(serialized, 'The runtime configuration marker must be replaced.');
      assert.deepEqual(JSON.parse(serialized[1]), expected);
      assert.ok(!body.includes('private_key'), 'Server credentials must not reach the page.');
      assert.ok(!body.includes('FARM_SERVICE_ACCOUNT'), 'Server configuration must not reach the page.');
    }
  } finally {
    child.kill(); await finished;
  }
  assert.equal(stderr, '', 'The fixture must not produce warnings or log credentials.');
}

await verifyServer({}, {});
const {privateKey} = generateKeyPairSync('rsa', {modulusLength:2048});
const account = {type:'service_account', project_id:project,
  client_email:'farm-save@' + project + '.iam.gserviceaccount.com',
  private_key:privateKey.export({type:'pkcs8', format:'pem'})};
await verifyServer({...settings, FARM_SERVICE_ACCOUNT:JSON.stringify(account),
  FARM_BRIDGE_URL:'https://script.google.com/macros/s/sample/exec', FARM_BRIDGE_KEY:'01'.repeat(32),
  RENDER_EXTERNAL_URL:'https://sample-farm-rebuild.onrender.com'}, firebaseConfigFromEnvironment(settings));

const canary = 'fixture-private-value-must-stay-out-of-logs';
const invalid = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], {
  env:{...settings, FARM_SERVICE_ACCOUNT:canary,
    FARM_BRIDGE_URL:'https://script.google.com/macros/s/sample/exec', FARM_BRIDGE_KEY:'01'.repeat(32)},
  stdio:['ignore', 'ignore', 'pipe']
});
let failureLog = '';
invalid.stderr.on('data', value => { failureLog += value; });
const [exitCode] = await once(invalid, 'exit');
assert.notEqual(exitCode, 0, 'An invalid service account must prevent startup.');
assert.ok(failureLog.includes('Check the new farm-save service-account configuration.'));
assert.ok(!failureLog.includes(canary), 'Invalid credential input must not appear in startup logs.');
console.log('PASS: selected-project configuration, local play and runtime-only injection.');
