import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseSatireIntent } from '../discovery/satire.ts';

const url = 'https://theonion.com/example-story/';
const intent = {
  kind: 'satire.v1',
  publisher: 'The Onion',
  url,
  title: 'Example headline',
  image_url: 'https://theonion.com/image.jpg',
  summary: 'A brief source-derived summary.',
  published_at: '2026-12-18T00:00:00Z',
  intent_id: createHash('sha256')
    .update(url.replace(/\/+$/, ''), 'utf8')
    .digest('hex'),
};
const now = new Date('2026-12-18T01:00:00Z');
test('retired outlet cannot enter the auto importer even with a valid digest', () => {
  const retired = 'https://www.thebeaverton.com/story';
  assert.throws(() =>
    parseSatireIntent(
      {
        ...intent,
        url: retired,
        publisher: 'The Beaverton',
        image_url: retired + '.jpg',
        intent_id: createHash('sha256').update(retired).digest('hex'),
      },
      now,
    ),
  );
});
test('only the Mash can use its publisher CDN', () => {
  const article = 'https://www.thedailymash.co.uk/news/ai';
  const image_url = 'https://cdn.thedailymash.co.uk/2026/robot_1.jpg';
  const mash = {
    ...intent,
    publisher: 'The Daily Mash',
    url: article,
    image_url,
    intent_id: createHash('sha256').update(article).digest('hex'),
  };
  assert.equal(parseSatireIntent(mash, now).preview?.image_url, image_url);
  assert.throws(() => parseSatireIntent({ ...intent, image_url }, now));
  assert.throws(() =>
    parseSatireIntent({ ...mash, image_url: image_url + '?' }, now),
  );
});
test('converts an exact fresh intent into the ordinary auto news post', () => {
  assert.deepEqual(
    parseSatireIntent(
      { ...intent, image_url: 'https://www.theonion.com/image.jpg' },
      now,
    ).preview?.image_url,
    'https://www.theonion.com/image.jpg',
  );
  assert.deepEqual(parseSatireIntent(intent, now), {
    type: 'news',
    origin: 'auto',
    url: 'https://theonion.com/example-story',
    canonical_url: 'https://theonion.com/example-story',
    source_item_id: `satire:${intent.intent_id}`,
    title: intent.title,
    source: 'The Onion',
    preview: { image_url: intent.image_url, alt_text: null },
    embed: null,
    body: intent.summary,
    references: [],
  });
});
test('rejects unknown fields and traversal before URL normalization', () => {
  assert.throws(() => parseSatireIntent({ ...intent, surprise: true }, now));
  for (const unsafe of [
    'https://theonion.com/a/../b',
    'https://theonion.com/a/%2e%2e/b',
    'https://theonion.com:443/a',
    'https://theonion.com@evil.example/a',
  ])
    assert.throws(() => parseSatireIntent({ ...intent, url: unsafe }, now));
});
test('rejects bad marker, stale/future time, markup, and nonpublisher image', () => {
  assert.throws(() =>
    parseSatireIntent({ ...intent, intent_id: '0'.repeat(64) }, now),
  );
  assert.throws(() =>
    parseSatireIntent({ ...intent, published_at: '2026-12-14T00:59:59Z' }, now),
  );
  assert.throws(() =>
    parseSatireIntent({ ...intent, published_at: '2026-12-18T01:00:01Z' }, now),
  );
  assert.throws(() =>
    parseSatireIntent({ ...intent, summary: '<b>fake</b>' }, now),
  );
  assert.throws(() =>
    parseSatireIntent(
      { ...intent, image_url: 'https://evil.example/image.jpg' },
      now,
    ),
  );
});
