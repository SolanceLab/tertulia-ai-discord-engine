// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/**
 * link-fetch.ts — the one way the link reader touches the network.
 * https only; the host is resolved here, every address is checked, and the connection is made to the
 * address that was checked (fetch with a dedicated dispatcher and a fixed lookup).
 * Redirects are followed by hand and rechecked. No cookies, no credentials: the only header that can
 * carry one is the optional GitHub token, to api.github.com, when the caller asks for it.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { type LookupFunction, BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { Agent, fetch as nodeFetch } from 'undici';

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

export interface ResolvedAddress { address: string; family: number }
export type Resolver = (host: string) => Promise<ResolvedAddress[]>;

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Readable;
}
/** One request, no redirect following. `address` is the checked address the connection must use. */
export type Transport = (url: URL, address: ResolvedAddress, headers: Record<string, string>, signal: AbortSignal, maxBytes: number) => Promise<RawResponse>;

/** A failure whose message is safe to show: it says why a link was not read. */
export class LinkError extends Error {}

/** How many requests are left for the message being answered. Every hop of every redirect takes one. */
export interface RequestBudget { left: number }

export interface FetchOptions {
  budget: RequestBudget;
  githubAccept?: string;
  /** Sent as a bearer token to api.github.com only. */
  githubToken?: string;
  /** Refuse redirects for commit-pinned API resources. */
  pinnedResource?: boolean;
  /** Called before each hop; may throw a LinkError to stop it. */
  onRequest?: (url: URL) => void;
  resolver?: Resolver;
  transport?: Transport;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface FetchResult { status: number; url: URL; contentType: string; text: string }

const blocked4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked4.addSubnet(net, bits, 'ipv4');

// IPv6 is allow-list first: only global unicast, which already excludes loopback, link-local, unique-local,
// multicast, IPv4-mapped and NAT64. The ranges below are the special blocks inside it.
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const blocked6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked6.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked4.check(address, 'ipv4');
  if (family === 6) return !address.includes('%') && global6.check(address, 'ipv6') && !blocked6.check(address, 'ipv6');
  return false;
}

const defaultResolver: Resolver = (host) => dnsLookup(host, { all: true, verbatim: true });

export const pinnedTransport: Transport = async (url, address, headers, signal, maxBytes) => {
  const lookup: LookupFunction = (_host, options, callback) => {
    if (options?.all) callback(null, [address]);
    else callback(null, address.address, address.family);
  };
  // A new dispatcher for every hop, with the URL's host retained for TLS.
  const dispatcher = new Agent({ connect: { lookup }, maxResponseSize: maxBytes });
  const close = () => { void dispatcher.destroy().catch(() => {}); };
  try {
    const response = await nodeFetch(url, { headers, signal, redirect: 'manual', dispatcher });
    const body = response.body ? Readable.fromWeb(response.body) : Readable.from([]);
    body.once('close', close);
    // A body dropped before it is read must not turn a stream error into a crash; readCapped still sees it.
    body.on('error', () => {});
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body,
    };
  } catch (error) {
    close();
    throw error;
  }
};

/** The checked address for one URL, or a LinkError. Every address the name resolves to must be public. */
export async function checkTarget(url: URL, resolver: Resolver): Promise<ResolvedAddress> {
  if (url.protocol !== 'https:') throw new LinkError('only https is read');
  if (url.username || url.password) throw new LinkError('address carries a login');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const literal = isIP(host);
  let addresses: ResolvedAddress[];
  try {
    addresses = literal ? [{ address: host, family: literal }] : await resolver(host);
  } catch {
    throw new LinkError('address not found');
  }
  if (!addresses.length) throw new LinkError('address not found');
  if (!addresses.every((a) => isIP(a.address) === a.family && isPublicAddress(a.address))) throw new LinkError('private or internal address, blocked');
  return addresses[0];
}

function header(res: RawResponse, name: string): string {
  const v = res.headers[name];
  return Array.isArray(v) ? v[0] ?? '' : v ?? '';
}

/** Fetch decodes compression after the dispatcher's wire byte cap. Cap the decoded stream too. */
async function readCapped(res: RawResponse, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const { body } = res;
  const stop = () => body.destroy();
  signal.addEventListener('abort', stop);
  try {
    if (signal.aborted) throw new LinkError('timed out');
    if (Number(header(res, 'content-length')) > maxBytes) throw new LinkError('too large');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of body) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes) throw new LinkError('too large');
      chunks.push(bytes);
    }
    return Buffer.concat(chunks, size);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

function decode(bytes: Buffer, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(bytes); }
  catch { return new TextDecoder().decode(bytes); }
}

/** GET with every rule applied. Resolves for any final status; throws a LinkError when nothing could be fetched. */
export async function safeFetch(start: string | URL, opts: FetchOptions): Promise<FetchResult> {
  const resolver = opts.resolver ?? defaultResolver;
  const transport = opts.transport ?? pinnedTransport;
  const maxBytes = opts.maxBytes ?? MAX_BYTES;
  // One deadline for the whole fetch, redirects and DNS included.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS);
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new LinkError('timed out')));
  });
  aborted.catch(() => {});
  const run = async (): Promise<FetchResult> => {
    let url = new URL(start);
    for (let hop = 0; ; hop += 1) {
      if (opts.budget.left <= 0) throw new LinkError('request limit for this message reached');
      const address = await checkTarget(url, resolver);
      if (controller.signal.aborted) throw new LinkError('timed out');
      opts.onRequest?.(url);
      opts.budget.left -= 1;
      const headers: Record<string, string> = {
        'user-agent': 'link-reader',
        accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5',
        'accept-encoding': 'gzip, br, deflate',
      };
      if (url.origin === 'https://api.github.com' && opts.githubAccept) {
        headers.accept = opts.githubAccept;
        headers['x-github-api-version'] = '2022-11-28';
      }
      if (url.origin === 'https://api.github.com' && opts.githubToken) headers.authorization = `Bearer ${opts.githubToken}`;
      const res = await transport(url, address, headers, controller.signal, maxBytes);
      if (controller.signal.aborted) {
        res.body.destroy();
        throw new LinkError('timed out');
      }
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        res.body.destroy();
        if (opts.pinnedResource) throw new LinkError('pinned GitHub resource redirected');
        const location = header(res, 'location');
        if (!location) throw new LinkError('redirect with no address');
        if (hop >= MAX_REDIRECTS) throw new LinkError('too many redirects');
        try { url = new URL(location, url); }
        catch { throw new LinkError('redirect to a bad address'); }
        if (opts.githubAccept && url.origin !== 'https://api.github.com') throw new LinkError('GitHub API redirected off site');
        continue;
      }
      const contentType = header(res, 'content-type');
      const bytes = await readCapped(res, maxBytes, controller.signal);
      return { status: res.status, url, contentType, text: decode(bytes, contentType) };
    }
  };
  try {
    return await Promise.race([run(), aborted]);
  } catch (err) {
    if (err instanceof LinkError) throw err;
    if (err instanceof Error && [err, err.cause].some((e) =>
      e && typeof e === 'object' && 'code' in e && e.code === 'UND_ERR_RES_EXCEEDED_MAX_SIZE')) throw new LinkError('too large');
    throw new LinkError(controller.signal.aborted ? 'timed out' : 'connection failed');
  } finally {
    clearTimeout(timer);
  }
}
