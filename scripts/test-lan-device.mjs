// Explicit development harness; transfers only synthetic accounts into LanDeviceTest's isolated repository.
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const adb = process.env.GOOZ_ADB;
const serial = process.env.GOOZ_DEVICE;
if (!adb || !serial) throw new Error('Set GOOZ_ADB and GOOZ_DEVICE for the opt-in Android test harness.');
await mkdir('.wxt/lan-test', { recursive: true });
const output = resolve('.wxt/lan-test/client.mjs');
await build({ entryPoints: ['src/lib/lan-transfer.ts'], bundle: true, platform: 'node', format: 'esm', outfile: output });
const { PhoneConnection, discoverPhones, normalizePhoneAddress } = await import(pathToFileURL(output).href);
const device = (...args) => execFileSync(adb, ['-s', serial, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function info(phase) {
  for (let i = 0; i < 120; i++) {
    try { const value = JSON.parse(device('shell', 'run-as', 'app.gooz.android', 'cat', 'cache/lan-test-info.json')); if (value.phase === phase) return value; } catch {}
    await sleep(500);
  }
  throw new Error('Android harness did not publish the receiver.');
}
const make = (id, platform, bio) => ({ key: `${platform}:id:${id}`, platform, platformUserId: id, handle: platform === 'x' ? `lan_test_${id}` : null, profileUrl: platform === 'x' ? `https://x.com/lan_test_${id}` : `https://www.pixiv.net/users/${id}`, displayName: `局域网测试 ${id}`, bio, firstSeenAt: '2026-01-01T00:00:00Z', lastSeenAt: '2026-11-04T00:00:00Z', sources: ['api'] });
const store = { schemaVersion: 1, coverage: 'partial', accounts: [make('1', 'x', 'C105 2日目 東A-01a 参加'), make('2', 'pixiv', 'FF46 A01 出展'), make('3', 'x', '插画师 🎨')] };
const signal = new AbortController().signal;
const first = await info(1);
const discovered = await discoverPhones('', signal);
assert.ok(discovered.some(phone => phone.address === normalizePhoneAddress(first.address)), 'Find the real receiver without supplying its IP');
console.log('PASS: automatic LAN discovery found the phone without an address hint.');
assert.equal((await PhoneConnection.inspect(first.address, null, signal)).needsCode, true);
await assert.rejects(PhoneConnection.connect(first.address, null, first.code === '00000000' ? '11111111' : '00000000', signal));
const connection = await PhoneConnection.connect(first.address, null, first.code, signal);
await assert.rejects(connection.send({ ...store, schemaVersion: 2 }, crypto.randomUUID()), /版本|version|バージョン/i);
async function transfer(client, data, expected, added) {
  const id = crypto.randomUUID(); let receipt = await client.send(data, id);
  assert.ok(['pending', expected].includes(receipt.status)); assert.equal(receipt.added, added);
  for (let i = 0; receipt.status === 'pending' && i < 80; i++) { await sleep(500); receipt = await client.status(id); }
  assert.equal(receipt.status, expected);
  return receipt;
}
assert.equal((await transfer(connection, store, 'saved', 3)).total, 3);
assert.equal((await transfer(connection, store, 'saved', 0)).updated, 0);
const changed = { ...store, accounts: store.accounts.map((account, i) => i ? account : { ...account, bio: 'C106 参加', lastSeenAt: '2026-11-05T00:00:00Z' }) };
await transfer(connection, changed, 'cancelled', 0);
device('shell', 'run-as', 'app.gooz.android', 'touch', 'cache/lan-test-phase1');
const second = await info(2);
const stale = { ...connection.pair, clientId: crypto.randomUUID() };
assert.equal((await PhoneConnection.inspect(second.address, stale, signal)).needsCode, true);
assert.equal((await PhoneConnection.inspect(second.address, connection.pair, signal)).needsCode, false);
const remembered = await PhoneConnection.connect(second.address, connection.pair, '', signal);
await transfer(remembered, store, 'saved', 0);
device('shell', 'run-as', 'app.gooz.android', 'touch', 'cache/lan-test-done');
console.log('PASS: actual LAN, wrong code, invalid schema, encrypted import, save receipt, deduplication, cancel, remembered pairing after restart.');
