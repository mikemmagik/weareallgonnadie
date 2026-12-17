import { createHash } from 'node:crypto';
import type { CreatePostInput } from '../../shared/contracts.ts';

const outlets = {
  'The Onion': 'theonion.com',
  'The Beaverton': 'www.thebeaverton.com',
  'The Daily Mash': 'www.thedailymash.co.uk',
} as const;
type Outlet = keyof typeof outlets;
const exactKeys = [
  'kind',
  'publisher',
  'url',
  'title',
  'image_url',
  'summary',
  'published_at',
  'intent_id',
];
const reject = (): never => {
  throw new Error('Invalid satire intent.');
};
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
function safeUrl(
  value: unknown,
  hosts: readonly string[],
  image = false,
): value is string {
  if (!text(value) || !/^https:\/\/[\x21-\x7e]+$/.test(value)) return false;
  // Validate raw URL structure before URL() can normalize traversal segments.
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/.exec(
    value,
  );
  if (
    !match ||
    !hosts.includes(match[1]!) ||
    value.includes('?') ||
    value.length > 2048 ||
    value.includes('#') ||
    value.includes('@') ||
    value.includes('\\')
  )
    return false;
  const rawPath = match[2] ?? '/';
  if (
    /%2e|%2f|%5c/i.test(rawPath) ||
    rawPath.split('/').some((part) => part === '.' || part === '..')
  )
    return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      hosts.includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      (image
        ? /^\/(?:[\w-]+\/)*[\w-]+\.(?:jpe?g|png|webp)$/i.test(rawPath)
        : /^\/(?!category\b|tag\b|author\b|feed\b)[a-z0-9-]+(?:\/[a-z0-9-]+)*\/?$/i.test(
            rawPath,
          ))
    );
  } catch {
    return false;
  }
}
function iso(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().replace('.000Z', 'Z') === value
  );
}
export function parseSatireIntent(
  value: unknown,
  now = new Date(),
): CreatePostInput {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return reject();
  const item = value as Record<string, unknown>;
  if (
    Object.keys(item).length !== exactKeys.length ||
    Object.keys(item).some((k) => !exactKeys.includes(k))
  )
    return reject();
  if (
    item.kind !== 'satire.v1' ||
    typeof item.publisher !== 'string' ||
    !Object.hasOwn(outlets, item.publisher)
  )
    return reject();
  const publisher = item.publisher as Outlet;
  const host = outlets[publisher];
  if (
    !safeUrl(item.url, [host]) ||
    !safeUrl(
      item.image_url,
      [
        host,
        host.startsWith('www.') ? host.slice(4) : `www.${host}`,
        ...(publisher === 'The Daily Mash' ? ['cdn.thedailymash.co.uk'] : []),
      ],
      true,
    ) ||
    !text(item.title) ||
    item.title.length > 300 ||
    /[<>\u0000-\u001f\u007f]/.test(item.title) ||
    !text(item.summary) ||
    item.summary.length > 160 ||
    /[<>\u0000-\u001f\u007f]/.test(item.summary) ||
    !iso(item.published_at)
  )
    return reject();
  const url = new URL(item.url);
  url.pathname = url.pathname.replace(/\/$/, '') || '/';
  const intentId = createHash('sha256')
    .update((item.url as string).replace(/\/+$/, ''), 'utf8')
    .digest('hex');
  if (item.intent_id !== intentId) return reject();
  const time = Date.parse(item.published_at);
  if (time > now.getTime() || now.getTime() - time > 72 * 60 * 60 * 1000)
    return reject();
  return {
    type: 'news',
    origin: 'auto',
    url: url.toString(),
    canonical_url: url.toString(),
    source_item_id: `satire:${intentId}`,
    title: item.title,
    source: publisher,
    preview: { image_url: item.image_url as string, alt_text: null },
    embed: null,
    body: item.summary,
    references: [],
  };
}
