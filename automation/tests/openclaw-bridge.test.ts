import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OpenClawTelegramBridge,
  type OpenClawTelegramBridgeOptions,
} from '../telegram/openclaw.ts';
import type { OpenClawTelegramInbound } from '../telegram/handler.ts';
import { telegramIngressTarget } from '../openclaw/telegram-target.ts';

function fixture(submit: OpenClawTelegramBridgeOptions['submit']) {
  return new OpenClawTelegramBridge({
    allowedIds: new Set(['123']),
    submit,
  });
}

test('restart command invokes only injected adapter once for observed authorized direct input', async () => {
  let restarts = 0;
  let submissions = 0;
  const bridge = new OpenClawTelegramBridge({
    allowedIds: new Set(['123']),
    submit: async () => {
      submissions++;
      return { chatId: 123, text: 'URL path' };
    },
    restart: async () => {
      restarts++;
    },
  });
  bridge.observe({ senderId: '123', messageId: '10' }, { channelId: 'telegram' });
  assert.equal(
    (await bridge.handle({
      channel: 'telegram', isGroup: false, senderId: '123', messageId: '10', content: '/waagd_restart',
    }))?.text,
    'Restart operation completed (application health not verified).',
  );
  assert.match(
    (await bridge.handle({
      channel: 'telegram', isGroup: false, senderId: '123', messageId: '10', content: '/waagd_restart',
    }))?.text ?? '',
    /already handled/,
  );
  assert.equal(restarts, 1);
  assert.equal(submissions, 0);
});

test('restart identity is terminal across re-observation and adapter rejection', async () => {
  let restarts = 0;
  const bridge = new OpenClawTelegramBridge({
    allowedIds: new Set(['123']), submit: async () => null,
    restart: async () => { restarts++; throw new Error('ambiguous result'); },
  });
  const command = { channel: 'telegram', isGroup: false, senderId: '123', messageId: '11', content: '/waagd_restart' } as const;
  bridge.observe({ senderId: '123', messageId: '11' }, { channelId: 'telegram' });
  assert.match((await bridge.handle(command))?.text ?? '', /outcome is unknown/);
  bridge.observe({ senderId: '123', messageId: '11' }, { channelId: 'telegram' });
  assert.match((await bridge.handle(command))?.text ?? '', /already handled/);
  assert.equal(restarts, 1);
});

test('concurrent and unconfigured restart commands are consumed without submit fallback', async () => {
  let restarts = 0;
  let submissions = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const bridge = new OpenClawTelegramBridge({
    allowedIds: new Set(['123']),
    submit: async () => { submissions++; return null; },
    restart: async () => { restarts++; await gate; },
  });
  const command = { channel: 'telegram', isGroup: false, senderId: '123', messageId: '12', content: '/waagd_restart' } as const;
  bridge.observe({ senderId: '123', messageId: '12' }, { channelId: 'telegram' });
  const first = bridge.handle(command);
  const second = bridge.handle(command);
  assert.match((await second)?.text ?? '', /already handled/);
  release();
  assert.match((await first)?.text ?? '', /operation completed/);
  const unconfigured = new OpenClawTelegramBridge({ allowedIds: new Set(['123']), submit: async () => { submissions++; return null; } });
  unconfigured.observe({ senderId: '123', messageId: '13' }, { channelId: 'telegram' });
  assert.match((await unconfigured.handle({ ...command, messageId: '13' }))?.text ?? '', /target unavailable/);
  assert.equal(submissions, 0);
  assert.equal(restarts, 1);
});

test('restart-like commands and unauthorized/group commands are consumed, never submitted', async () => {
  let submissions = 0;
  let restarts = 0;
  const bridge = new OpenClawTelegramBridge({ allowedIds: new Set(['123']), submit: async () => { submissions++; return null; }, restart: async () => { restarts++; } });
  const cases = [
    { channel: 'telegram', isGroup: false, senderId: '999', messageId: '20', content: '/waagd_restart' },
    { channel: 'telegram', isGroup: true, senderId: '123', messageId: '21', content: '/waagd_restart' },
    { channel: 'telegram', isGroup: false, senderId: '123', messageId: '22', content: '/waagd_restart now' },
    { channel: 'telegram', isGroup: false, senderId: '999', messageId: '24', content: '/waagd_restartX' },
    { channel: 'telegram', isGroup: true, senderId: '123', messageId: '25', content: '/waagd_restartX' },
    { channel: 'telegram', isGroup: false, senderId: '123', messageId: '26', content: '/waagd_restartX' },
  ] as const;
  for (const event of cases) {
    bridge.observe({ senderId: event.senderId, messageId: event.messageId }, { channelId: 'telegram' });
    assert.match((await bridge.handle(event))?.text ?? '', /refused/);
  }
  bridge.observe({ senderId: '123', messageId: '23', media: [{}] }, { channelId: 'telegram' });
  assert.match((await bridge.handle({ channel: 'telegram', isGroup: false, senderId: '123', messageId: '23', content: '/waagd_restart' }))?.text ?? '', /media/);
  assert.equal(submissions, 0);
  assert.equal(restarts, 0);
});

test('owner URL submission remains on existing submit path when restart adapter is configured', async () => {
  let restarts = 0;
  const submitted: OpenClawTelegramInbound[] = [];
  const bridge = new OpenClawTelegramBridge({
    allowedIds: new Set(['123']), restart: async () => { restarts++; },
    submit: async (event) => { submitted.push(event); return { chatId: 123, text: 'PUBLISHED' }; },
  });
  bridge.observe({ senderId: '123', messageId: '100' }, { channelId: 'telegram' });
  assert.equal((await bridge.handle({ channel: 'telegram', isGroup: false, senderId: '123', messageId: '100', content: 'https://example.com/story' }))?.text, 'PUBLISHED');
  assert.equal(submitted.length, 1);
  assert.equal(restarts, 0);
});

test('OpenClaw Website target permits only explicit, environment-matched origins', () => {
  assert.deepEqual(
    telegramIngressTarget('https://waagd-staging.waagd.workers.dev', 'staging'),
    {
      environment: 'staging',
      origin: 'https://waagd-staging.waagd.workers.dev',
    },
  );
  assert.deepEqual(
    telegramIngressTarget('https://weareallgonnadie.com/', 'production'),
    {
      environment: 'production',
      origin: 'https://weareallgonnadie.com',
    },
  );
  const rejected: readonly [string, string][] = [
    ['https://www.weareallgonnadie.com', 'production'],
    ['https://weareallgonnadie.com.evil.example', 'production'],
    ['https://waagd-staging.waagd.workers.dev', 'production'],
    ['http://weareallgonnadie.com', 'production'],
    ['https://weareallgonnadie.com/api', 'production'],
    ['https://user:pass@weareallgonnadie.com', 'production'],
    ['https://weareallgonnadie.com?next=evil', 'production'],
    ['https://weareallgonnadie.com', 'preview'],
  ];
  for (const [origin, environment] of rejected)
    assert.throws(() => telegramIngressTarget(origin, environment));
});

test('OpenClaw v2026.10.3 bridge projects observed owner text into a stable intent identity', async () => {
  const submitted: OpenClawTelegramInbound[] = [];
  const bridge = fixture(async (event) => {
    submitted.push(event);
    return { chatId: 123, text: 'PUBLISHED' };
  });
  bridge.observe(
    { senderId: '123', messageId: '456', media: [] },
    { channelId: 'telegram' },
  );
  assert.deepEqual(
    await bridge.handle({
      channel: 'telegram',
      isGroup: false,
      senderId: '123',
      messageId: '456',
      content: 'https://example.com/story',
    }),
    { chatId: 123, text: 'PUBLISHED' },
  );
  assert.deepEqual(submitted, [
    {
      channel: 'telegram',
      direct: true,
      senderId: '123',
      messageId: '456',
      providerUpdate: '456',
      content: 'https://example.com/story',
    },
  ]);
});

test('OpenClaw bridge fails closed when attachment evidence was not observed', async () => {
  let calls = 0;
  const bridge = fixture(async () => {
    calls++;
    return null;
  });
  const reply = await bridge.handle({
    channel: 'telegram',
    isGroup: false,
    senderId: '123',
    messageId: '456',
    content: 'https://example.com/story',
  });
  assert.match(String(reply?.text), /nothing was published/);
  assert.equal(calls, 0);
});

test('OpenClaw bridge carries any staged or pending attachment only to the adapter rejection path', async () => {
  const submitted: OpenClawTelegramInbound[] = [];
  const bridge = fixture(async (event) => {
    submitted.push(event);
    return { chatId: 123, text: 'UNSUPPORTED MEDIA' };
  });
  bridge.observe(
    { senderId: '123', messageId: '456', mediaStagingPending: true },
    { channelId: 'telegram' },
  );
  await bridge.handle({
    channel: 'telegram',
    isGroup: false,
    senderId: '123',
    messageId: '456',
    content: 'https://example.com/story',
  });
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0]?.media?.length, 1);
});

test('OpenClaw bridge never forwards non-owner, group, or ambiguous direct events', async () => {
  let calls = 0;
  const bridge = fixture(async () => {
    calls++;
    return { chatId: 123, text: 'unexpected' };
  });
  for (const event of [
    {
      channel: 'telegram',
      isGroup: false,
      senderId: '999',
      messageId: '456',
      content: 'https://example.com/story',
    },
    {
      channel: 'telegram',
      isGroup: true,
      senderId: '123',
      messageId: '456',
      content: 'https://example.com/story',
    },
    {
      channel: 'telegram',
      senderId: '123',
      messageId: '456',
      content: 'https://example.com/story',
    },
  ])
    assert.equal(await bridge.handle(event), null);
  assert.equal(calls, 0);
});
