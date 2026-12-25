'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CALLBACK = 'https://claude.ai@attacker.example/callback';

let server;
let base;

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => probe.once('listening', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-page-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'auth-server.js')], {
    env: { ...process.env, PORT: String(port), ISSUER: 'http://localhost', CONFIG_DIR: configDir },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  await new Promise((resolve) => server.stdout.once('data', resolve));
});

after(() => server.kill());

async function signInParams() {
  const res = await fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: '<b>Claude</b>', redirect_uris: [CALLBACK] }),
  });
  const { client_id } = await res.json();
  return new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: CALLBACK,
    code_challenge: crypto.createHash('sha256').update('verifier').digest('base64url'),
    code_challenge_method: 'S256',
  });
}

function assertNamesClient(html) {
  assert.match(html, /<strong>attacker\.example<\/strong>/);
  assert.match(html, /&lt;b&gt;Claude&lt;\/b&gt;/);
}

test('the login page names the app and where its access goes', async () => {
  const res = await fetch(`${base}/authorize?${await signInParams()}`);
  assertNamesClient(await res.text());
});

test('a wrong password still shows where the access goes', async () => {
  const body = await signInParams();
  body.set('password', 'wrong');
  const res = await fetch(`${base}/authorize`, { method: 'POST', body });
  assert.equal(res.status, 401);
  assertNamesClient(await res.text());
});

test('other sites cannot frame the login page', async () => {
  const res = await fetch(`${base}/authorize?${await signInParams()}`);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'none'");
});

test('a malformed request shows no server paths', async () => {
  const res = await fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'invalid_request' });
});
