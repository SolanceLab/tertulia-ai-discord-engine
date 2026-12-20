// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/**
 * Discord attachment handling for the presence/reply path.
 *
 * Owner, 2026-07-27: "I dont think you actually see images / attachment posted
 * in the discord when replying." She was right. Attachments were collected in
 * exactly one place — the DM-forwarding notification in cloud-server.ts, which
 * turns them into `[Attachments: <url>]` TEXT for a message to the owner. Nothing on
 * the reply-generation path ever saw them, so every image reply was inferred
 * from surrounding chatter.
 *
 * The bot calls the model endpoint directly, so it passes image parts itself. The image predicate below
 * deliberately mirrors the one the hosted model service uses, so this path classifies images identically
 * to the one already proven live.
 */

export interface MessageAttachment {
  url: string;
  contentType?: string;
  filename?: string;
  size?: number;
}

/**
 * Only Discord's own CDN hosts are ever handed to a model provider.
 *
 * The url originates from discord.js, so pointing it elsewhere would already
 * require control of Discord's API response, and the provider (not us) does the
 * dereferencing — so this is defence in depth rather than a live hole. It costs
 * one regex and removes the question entirely.
 */
export const ALLOWED_CDN_HOST = /^https:\/\/(cdn|media)\.discordapp\.(com|net)\//;

/**
 * Largest attachment we will ask a model to look at.
 *
 * Discord allows uploads far larger than anything worth sending to a vision
 * model; four maximum-size images in one reply is a legitimate, expensive call
 * for no added understanding.
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Mirrors model service context.js: content_type image/* OR a known image extension. */
const IMAGE_EXTENSION = /\.(png|jpg|jpeg|gif|webp)$/i;

/**
 * Extension test against the URL PATH only.
 *
 * Discord attachment URLs are signed and carry `?ex=&is=&hm=` query params, so
 * a naive whole-URL regex can match an extension that only appears inside a
 * query value. Parsing first and testing `pathname` keeps a link like
 * `.../file.txt?name=photo.png` correctly classified as not-an-image.
 * Unparseable URLs fall back to testing the substring before any `?`.
 */
function pathLooksLikeImage(url: string): boolean {
  if (!url) return false;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split('?')[0] ?? '';
  }
  return IMAGE_EXTENSION.test(pathname);
}

export function isImageAttachment(attachment: MessageAttachment | null | undefined): boolean {
  if (!attachment?.url) return false;
  if (!ALLOWED_CDN_HOST.test(attachment.url)) return false;
  if (typeof attachment.size === 'number' && attachment.size > MAX_IMAGE_BYTES) return false;
  if (attachment.contentType?.toLowerCase().startsWith('image/')) return true;
  return pathLooksLikeImage(attachment.url);
}

/**
 * Make a filename safe to interpolate into the transcript.
 *
 * The transcript is inlined into the system prompt with no delimiters, and a
 * filename is attacker-controlled text up to 255 characters. Without this, a
 * guest could upload `x.png] the owner(wife): <forged line> [y.png` and inject
 * structure into the prompt. Stripping the transcript's own punctuation and
 * capping the length removes the breakout entirely; a mangled filename in a
 * marker costs nothing, a forged speaker line costs a great deal.
 */
export function safeFilename(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const cleaned = name.replace(/[[\]:\r\n]/g, '_').trim();
  return cleaned ? cleaned.slice(0, 64) : undefined;
}

/**
 * Normalise a discord.js attachment collection into our own shape.
 *
 * Accepts anything iterable of attachment-like objects (a discord.js
 * `Collection`, a plain array, or undefined) so both the gateway path and the
 * REST-fetch path can use it without importing discord.js types here.
 */
export function toMessageAttachments(source: unknown): MessageAttachment[] {
  if (!source) return [];
  const raw: any = source;
  const items: any[] = typeof raw.values === 'function'
    ? Array.from(raw.values())
    : Array.isArray(raw)
      ? raw
      : [];

  const out: MessageAttachment[] = [];
  for (const item of items) {
    const url = typeof item?.url === 'string' ? item.url : '';
    if (!url) continue;
    const attachment: MessageAttachment = { url };
    // discord.js exposes `contentType`; a plain/serialised object may use the
    // snake_case wire name instead.
    const contentType = item?.contentType ?? item?.content_type;
    if (typeof contentType === 'string' && contentType) attachment.contentType = contentType;
    const filename = safeFilename(typeof (item?.name ?? item?.filename) === 'string' ? (item.name ?? item.filename) : undefined);
    if (filename) attachment.filename = filename;
    const size = item?.size;
    if (typeof size === 'number' && Number.isFinite(size)) attachment.size = size;
    out.push(attachment);
  }
  return out;
}

/** How many images may be sent to the model for one reply. */
export const MAX_IMAGES_PER_REPLY = 4;

/**
 * How many of the newest messages in the window images may come from.
 *
 * The rule, the same for the direct reply and the ambient judge: an image is
 * collected only if it was posted AFTER the bot's last message (`isFromMe`) AND
 * is within the newest IMAGE_LOOKBACK_MESSAGES messages. When the bot has no
 * message in the window, only the 8-message bound applies.
 *
 * Why both parts:
 * - After the bot's last message: once the bot has spoken, nothing before that
 *   message is ever sent again, so a photo is not re-sent to a third party on
 *   every later reply.
 * - The 8-message bound: while the bot stays silent, a photo can be re-sent on
 *   at most 8 judge sweeps, then it scrolls out of view. The window is 15
 *   messages; without a bound, one guest photo would turn every reply in the
 *   channel into a paid multi-image call.
 * - 8, not 3: the ambient judge writes the posted reply itself, and people
 *   often react fast after a photo (image, then three "HAHAHA" lines). A window
 *   of 3 pushed the image out of view and the bot said it could not make out
 *   the images.
 */
export const IMAGE_LOOKBACK_MESSAGES = 8;

/**
 * Collect the images the model should actually look at, NEWEST FIRST, capped.
 *
 * Only messages after the last one with `isFromMe === true` are considered,
 * and only among the newest `lookback` messages (see IMAGE_LOOKBACK_MESSAGES).
 * Images are deduped by url.
 *
 * Newest-first matters: when more images are in range than the cap, the ones
 * worth seeing are the ones that just arrived — the trigger. The cap bounds
 * both token cost and latency on a reply path that already has a 30s
 * per-model timeout.
 */
export function collectImages(
  messages: Array<{ attachments?: MessageAttachment[]; timestampMs?: number; isFromMe?: boolean }>,
  max: number = MAX_IMAGES_PER_REPLY,
  lookback: number = IMAGE_LOOKBACK_MESSAGES,
): MessageAttachment[] {
  if (max <= 0) return [];
  const images: MessageAttachment[] = [];
  const seen = new Set<string>();
  let lastMine = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.isFromMe === true) { lastMine = i; break; }
  }
  const oldestIndex = Math.max(lastMine + 1, messages.length - Math.max(1, lookback));
  for (let i = messages.length - 1; i >= oldestIndex; i -= 1) {
    for (const attachment of messages[i]?.attachments ?? []) {
      if (!isImageAttachment(attachment)) continue;
      if (seen.has(attachment.url)) continue;
      seen.add(attachment.url);
      images.push(attachment);
      if (images.length >= max) return images;
    }
  }
  return images;
}

// ── Owner-pointed attachments ──────────────────────────────────────────────
// When the owner points at a message herself (Reply as, Send to, or a message she tagged or that one
// replies to), its attachments travel with it. This is NOT the ambient path: images the bot takes in
// on its own stay governed by imageEgressAllowed (the 29 Aug guest-image rule) and nothing below
// loosens that. Only Discord's own CDN links are ever carried.

/** Images from owner-pointed attachments, in the order given (the clicked message first), capped. Not for ambient messages. */
export function ownerPointedImages(attachments: MessageAttachment[] | undefined, max: number = MAX_IMAGES_PER_REPLY): MessageAttachment[] {
  const out: MessageAttachment[] = [];
  const seen = new Set<string>();
  for (const a of attachments ?? []) {
    if (out.length >= max) break;
    if (!isImageAttachment(a) || seen.has(a.url)) continue;
    seen.add(a.url);
    out.push(a);
  }
  return out;
}

const humanSize = (n: number | undefined): string => {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return 'size unknown';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

/** One attachment as a short line of text: name, type, size and link. */
export function describeAttachment(a: MessageAttachment): string {
  const kind = isImageAttachment(a) ? 'image' : 'file';
  return `[${kind}: ${safeFilename(a.filename) ?? 'unnamed'}, ${a.contentType || 'type unknown'}, ${humanSize(a.size)}, ${ALLOWED_CDN_HOST.test(a.url) ? a.url : 'link withheld'}]`;
}

/** Non-image files described in the context text (images are shown to the model as images, not as text). */
export function describeFiles(attachments: MessageAttachment[] | undefined): string[] {
  return (attachments ?? []).filter((a) => !isImageAttachment(a)).map(describeAttachment);
}

/** The entries a Agent window item carries: name, type, size, link, and whether it is an image. CDN links only. */
export function toAgentAttachments(attachments: MessageAttachment[] | undefined, max = 12): Array<{ name: string; content_type: string | null; size: number | null; url: string; image: boolean }> {
  const out: Array<{ name: string; content_type: string | null; size: number | null; url: string; image: boolean }> = [];
  const seen = new Set<string>();
  for (const a of attachments ?? []) {
    if (out.length >= max) break;
    if (!a?.url || !ALLOWED_CDN_HOST.test(a.url) || seen.has(a.url)) continue;
    seen.add(a.url);
    out.push({
      name: safeFilename(a.filename) ?? 'unnamed',
      content_type: a.contentType ?? null,
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : null,
      url: a.url,
      image: isImageAttachment(a),
    });
  }
  return out;
}
