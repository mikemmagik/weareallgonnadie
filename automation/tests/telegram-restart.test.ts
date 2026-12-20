import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixedRestartOperation, RESTART_TIMEOUT_MS } from '../telegram/restart.ts';
import { OpenClawTelegramBridge } from '../telegram/openclaw.ts';
import { registerTelegramIngressHooks } from '../openclaw/telegram-hooks.ts';
import { configuration } from '../config.ts';
import { mkdtemp, chmod, writeFile, rm, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFixtureExecutableRunner } from '../telegram/restart.ts';

const FIXED_EXECUTABLE_SUFFIX = '/.local/libexec/waagd-restart-scheduler';

test('restart opt-in config defaults off and rejects malformed activation', () => {
  const baseline = {
    WAAGD_STATE_DIR: '/tmp/waagd-test-state',
    WAAGD_API_ORIGIN: 'https://example.com',
    WAAGD_API_WRITE_TOKEN: 'fixture-placeholder',
  };
  assert.equal(configuration(baseline).telegramRestartEnabled, false);
  assert.equal(configuration({ ...baseline, WAAGD_TELEGRAM_RESTART_ENABLED: 'true' }).telegramRestartEnabled, true);
  assert.throws(() => configuration({ ...baseline, WAAGD_TELEGRAM_RESTART_ENABLED: 'yes' }), /must be true or false/);
});

test('fixed operation is disabled unless explicitly enabled and binds only the fixed executable', async () => {
  assert.equal(createFixedRestartOperation(false), undefined);
  const calls: string[] = [];
  const operation = createFixedRestartOperation(true, async (path) => {
    calls.push(path);
    return { code: 0 };
  });
  assert.ok(operation);
  await operation();
  assert.ok(calls[0]?.endsWith(FIXED_EXECUTABLE_SUFFIX));
  assert.equal(calls.length, 1);
});

test('fixed operation rejects nonzero and thrown outcomes without retry', async () => {
  let calls = 0;
  const operation = createFixedRestartOperation(true, async () => {
    calls++;
    return { code: 7 };
  });
  assert.ok(operation);
  await assert.rejects(operation());
  assert.equal(calls, 1);
});

test('restart timeout matches the provisional operation budget', () => {
  // Contract allows three sequential 15-second subprocess budgets plus startup/cleanup.
  assert.equal(RESTART_TIMEOUT_MS, 60_000);
});

test('fixture runner executes harmless executable and bounds failure outcomes', async () => {
  const dir = await mkdtemp(join(homedir(), '.waagd-restart-test-'));
  try {
    const fixture = join(dir, 'fixture');
    await writeFile(fixture, '#!/bin/sh\nprintf ok\n');
    await chmod(fixture, 0o700);
    assert.deepEqual(await createFixtureExecutableRunner(fixture)(fixture), { code: 0 });
    await writeFile(fixture, '#!/bin/sh\nprintf bad\nexit 7\n');
    await chmod(fixture, 0o700);
    assert.deepEqual(await createFixtureExecutableRunner(fixture)(fixture), { code: 7 });
    await writeFile(fixture, '#!/bin/sh\nsleep 1\n');
    await chmod(fixture, 0o700);
    await assert.rejects(createFixtureExecutableRunner(fixture, { timeoutMs: 30 })(fixture));
    await writeFile(fixture, '#!/bin/sh\nprintf 1234567890\n');
    await chmod(fixture, 0o700);
    await assert.rejects(createFixtureExecutableRunner(fixture, { maxOutputBytes: 8 })(fixture));
    await writeFile(fixture, '#!/bin/sh\nprintf ok\n');
    await chmod(fixture, 0o600);
    await assert.rejects(createFixtureExecutableRunner(fixture)(fixture));
    const link = join(homedir(), `.waagd-restart-link-${process.pid}`);
    await symlink(dir, link);
    await assert.rejects(createFixtureExecutableRunner(join(link, 'fixture'))());
    await rm(link);
    await chmod(dir, 0o777);
    await assert.rejects(createFixtureExecutableRunner(fixture)());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enabled production operation invokes the fixed path and fails closed when executable is absent', async () => {
  const operation = createFixedRestartOperation(true);
  assert.ok(operation);
  await assert.rejects(operation(), /ENOENT/);
});

test('registered plugin hook requires owner direct observed message and preserves URL submit path', async () => {
  const hooks = new Map<string, (...args: never[]) => unknown>();
  let restarted = 0;
  let submitted = 0;
  const bridge = new OpenClawTelegramBridge({
    allowedIds: new Set(['123']),
    restart: async () => { restarted++; },
    submit: async () => { submitted++; return { chatId: 123, text: 'URL preserved' }; },
  });
  registerTelegramIngressHooks({
    on(name, handler) { hooks.set(name, handler as (...args: never[]) => unknown); },
  }, bridge);
  const observed = hooks.get('message_received');
  const dispatch = hooks.get('before_dispatch');
  assert.ok(observed && dispatch);
  observed({ senderId: '123', messageId: '8' }, { channelId: 'telegram' });
  assert.deepEqual(await dispatch({ channel: 'telegram', isGroup: false, senderId: '999', messageId: '8', content: '/waagd_restart' }), {
    handled: true, text: 'Restart refused: authorized direct Telegram identity required.',
  });
  observed({ senderId: '123', messageId: '9' }, { channelId: 'telegram' });
  assert.deepEqual(await dispatch({ channel: 'telegram', isGroup: false, senderId: '123', messageId: '9', content: '/waagd_restart' }), {
    handled: true, text: 'Restart operation completed (application health not verified).',
  });
  observed({ senderId: '123', messageId: '10' }, { channelId: 'telegram' });
  assert.deepEqual(await dispatch({ channel: 'telegram', isGroup: false, senderId: '123', messageId: '10', content: 'https://example.com/item' }), {
    handled: true, text: 'URL preserved',
  });
  assert.equal(restarted, 1);
  assert.equal(submitted, 1);
});

test('registered hook fails closed for group, absent evidence, malformed command, and unavailable adapter', async () => {
  let calls = 0;
  const bridge = new OpenClawTelegramBridge({ allowedIds: new Set(['123']), submit: async () => null });
  const hooks = new Map<string, (...args: never[]) => unknown>();
  registerTelegramIngressHooks({ on(name, handler) { hooks.set(name, handler as (...args: never[]) => unknown); } }, bridge);
  const dispatch = hooks.get('before_dispatch');
  assert.ok(dispatch);
  for (const [id, group, content] of [['1', true, '/waagd_restart'], ['2', false, '/waagd_restart'], ['3', false, '/waagd_restart extra']] as const) {
    if (id !== '2') hooks.get('message_received')?.({ senderId: '123', messageId: id }, { channelId: 'telegram' });
    const result = await dispatch({ channel: 'telegram', isGroup: group, senderId: '123', messageId: id, content });
    assert.match(String((result as { text?: string } | undefined)?.text), /refused/);
  }
  assert.equal(calls, 0);
});
