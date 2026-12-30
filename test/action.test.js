'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { findAddresses, isIgnored } = require('../find.js');

const emails = (text) => findAddresses(text).map((found) => found.email);

test('finds addresses in prose, Markdown and JSON', () => {
  assert.deepEqual(emails('Write to a.b+c@mail.acme.io. Or <x_y@acme.co.uk>, (z@acme.io)'), ['a.b+c@mail.acme.io', 'x_y@acme.co.uk', 'z@acme.io']);
  assert.deepEqual(emails('[mail](mailto:sec@acme.io?subject=Hi) "author": "Al <al@acme.io>"'), ['sec@acme.io', 'al@acme.io']);
  assert.deepEqual(findAddresses('one\r\ntwo a@acme.io'), [{ email: 'a@acme.io', line: 2 }]);
});

test('leaves out what is not a real address', () => {
  for (const text of [
    'git@github.com:a/b.git', 'https://user@acme.io/x', 'https://user:pw@acme.io/x', 'logo@2x.png', 'img@home.icon.svg',
    'npm i left-pad@1.3.0', '@scope/pkg@2.0.0', 'uses: actions/checkout@v4', 'me@example.com', 'me@mail.example.org', 'me@host.test',
    '12+al@users.noreply.github.com', 'noreply@acme.io', 'no-reply@acme.io', 'a@b', '',
  ]) assert.deepEqual(emails(text), [], text);
});

test('ignore takes addresses and domains', () => {
  assert.ok(isIgnored('a@acme.io', ['a@acme.io']));
  assert.ok(isIgnored('a@acme.io', ['acme.io']));
  assert.ok(isIgnored('a@acme.io', ['@acme.io']));
  assert.ok(!isIgnored('a@acme.io', ['b@acme.io', 'cme.io']));
});

const STATES = { 'ok@acme.io': 'Deliverable', 'dead@acme.io': 'Not Deliverable', 'maybe@acme.io': 'Unknown', 'broken': 'INVALID EMAIL FORMAT' };

/** Runs the action against a server with the answers above. */
async function run(t, inputs, status = 200) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'action-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  fs.mkdirSync(path.join(folder, 'docs/deep'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'SECURITY.md'), '# Security\n\nWrite to dead@acme.io or OK@acme.io.\n');
  fs.writeFileSync(path.join(folder, 'docs/deep/a.md'), 'ok@acme.io maybe@acme.io\n');
  const asked = [];
  const server = http.createServer((req, res) => {
    const email = new URL(req.url, 'http://x').searchParams.get('email');
    asked.push(email);
    if (status !== 200) return res.writeHead(status).end('Invalid Api Token');
    if (email === 'down@acme.io') return res.writeHead(500).end('oops');
    res.end(JSON.stringify({ State: STATES[email], RetryAfterSeconds: null }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const env = { PATH: process.env.PATH, VALIDEMAIL_BASE_URL: `http://127.0.0.1:${server.address().port}`, 'INPUT_API-KEY': 'secret-key', GITHUB_OUTPUT: path.join(folder, 'out'), GITHUB_STEP_SUMMARY: path.join(folder, 'summary') };
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  const child = spawn(process.execPath, [path.join(__dirname, '../index.js')], { cwd: folder, env });
  let log = '';
  child.stdout.on('data', (data) => (log += data));
  child.stderr.on('data', (data) => (log += data));
  const [code] = await once(child, 'close');
  const read = (name) => (fs.existsSync(path.join(folder, name)) ? fs.readFileSync(path.join(folder, name), 'utf8') : '');
  return { code, log, asked, out: read('out'), summary: read('summary') };
}

test('reports a dead address at its place and fails', async (t) => {
  const { code, log, asked, out, summary } = await run(t, { files: 'SECURITY.md\ndocs/**/*.md' });
  assert.equal(code, 1);
  assert.deepEqual(asked, ['dead@acme.io', 'ok@acme.io', 'maybe@acme.io']);
  assert.match(log, /::error file=SECURITY\.md,line=3::dead@acme\.io cannot receive mail/);
  assert.match(log, /::notice .*maybe@acme\.io/);
  assert.equal(out, 'dead=dead@acme.io\nunsure=maybe@acme.io\nchecked=3\n');
  assert.match(summary, /\| `dead@acme\.io` \| Dead \| SECURITY\.md:3 \|/);
});

test('can only warn', async (t) => {
  const { code, log } = await run(t, { files: 'SECURITY.md', 'fail-on-dead': 'false' });
  assert.equal(code, 0);
  assert.match(log, /::warning file=SECURITY\.md,line=3::dead@/);
});

test('an unclear answer or a failed check is not a dead address', async (t) => {
  const { code, log, out } = await run(t, { emails: 'ok@acme.io, maybe@acme.io\ndown@acme.io' });
  assert.equal(code, 0);
  assert.match(log, /::warning::down@acme\.io was not checked/);
  assert.match(out, /^dead=\n/);
});

test('fails when nothing could be checked', async (t) => {
  assert.equal((await run(t, { emails: 'down@acme.io' })).code, 1);
});

test('text that is not an address is dead when given by hand', async (t) => {
  assert.match((await run(t, { emails: 'broken' })).out, /^dead=broken\n/);
});

test('max-checks stops the run before any check', async (t) => {
  const { code, log, asked } = await run(t, { files: 'SECURITY.md', 'max-checks': '1' });
  assert.equal(code, 1);
  assert.deepEqual(asked, []);
  assert.match(log, /no credit was used/);
});

test('ignore, no match and no addresses', async (t) => {
  const { code, log, asked, out } = await run(t, { files: 'SECURITY.md\nmissing.md', ignore: 'acme.io' });
  assert.equal(code, 0);
  assert.deepEqual(asked, []);
  assert.match(log, /::warning::No file matches missing\.md/);
  assert.match(out, /checked=0/);
});

test('a wrong key stops at the first answer and is never printed', async (t) => {
  const { code, log, asked } = await run(t, { files: 'SECURITY.md' }, 401);
  assert.equal(code, 1);
  assert.equal(asked.length, 1);
  assert.match(log, /::error::The ValidEmail API key is not valid/);
  assert.ok(!log.replace('::add-mask::secret-key', '').includes('secret-key'));
});

test('missing or bad inputs', async (t) => {
  assert.match((await run(t, { 'api-key': '', files: 'SECURITY.md' })).log, /api-key input is empty/);
  assert.match((await run(t, {})).log, /Set files, emails, or both/);
  assert.match((await run(t, { files: 'SECURITY.md', 'max-checks': 'x' })).log, /max-checks must be/);
});
