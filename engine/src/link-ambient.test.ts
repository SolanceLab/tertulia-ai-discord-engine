// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/**
 * Link reading in the ambient judge: when a window is read, what the judge's request may hold, and how the
 * reply is sent. No network: the resolver, the transport and the model are fakes.
 *
 * Run: npx tsx src/link-ambient.test.ts
 */
import './test-env.js';
import { Readable } from 'node:stream';
import { MessageFlags, ChannelType } from 'discord.js';
import type { Transport, RawResponse, Resolver } from './link-fetch.js';
import { LINK_CONTENT_RULE, LinkReader } from './link-reader.js';
import { PresenceEngine } from './presence-engine.js';
import type { WindowMessage } from './presence-engine.js';
import { DEFAULTS } from './presence-config.js';
import { DiscordClient } from './discord-client.js';

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}`); }
}

const CHANNEL = '800000000000000002';
const IGNORED = '800000000000000009';
const GUILD = '800000000000000001';
const NOW = Date.parse('2026-01-01T10:00:00Z');
const LINK = 'https://one.example/page';
const publicDns: Resolver = async () => [{ address: '93.184.216.34', family: 4 }];
const page = (): RawResponse => ({
  status: 200, headers: { 'content-type': 'text/html' },
  body: Readable.from([Buffer.from(`<html><head><title>A page</title></head><body><article><h1>A page</h1><p>FETCHED-WORDS</p><p>${'More words about it, plainly written. '.repeat(20)}</p></article></body></html>`)]),
});
const speak = (message: string, extra: Record<string, unknown> = {}) => JSON.stringify({ speak: true, reason: 'opening', message, ...extra });

const msg = (id: string, content: string, extra: Partial<WindowMessage> = {}): WindowMessage =>
  ({ id, authorId: '5', authorName: 'Guest', content, isFromOwner: false, isFromMe: false, timestampMs: NOW - 60_000 + Number(id), ...extra });

const MEMORY = { carryingForward: 'PRIVATE-NOTE', recentJournal: 'PRIVATE-JOURNAL', peopleNotes: 'PRIVATE-PEOPLE' };
const STICKERS = [{ id: '800000000000000050', name: 'STICKER-wave' }];

interface Setup { server?: Record<string, unknown>; config?: Record<string, unknown>; text?: string }
function setup({ server = { step: 'balanced', link_reading: true }, config = {}, text = speak('It is a page.') }: Setup = {}) {
  const fetched: string[] = [];
  const transport: Transport = async (url) => { fetched.push(url.href); return page(); };
  const cfg = { ...DEFAULTS, extra_instructions: 'EXTRA-GUIDANCE', servers: { [GUILD]: server }, ...config };
  const seen = { system: '', user: '', recall: undefined as unknown, identity: undefined as unknown, images: undefined as unknown, prepared: 0, calls: 0, persona: 0 };
  const reply = { text };
  const engine = new PresenceEngine('http://model-service.test', 'dummy', () => { seen.persona++; return 'PERSONA'; }, () => NOW,
    undefined, undefined, undefined, { get: async () => cfg, getCached: () => cfg } as any);
  engine.setLinkReader(new LinkReader({ resolver: publicDns, transport, now: () => NOW }));
  engine.setModelProvider({
    prepare: async (system: string) => { seen.prepared++; return { systemPrompt: system, memoryNodes: [] }; },
    complete: async (_t: unknown, system: string, user: string, _m: number, recall?: unknown, identity?: boolean, images?: unknown) => {
      Object.assign(seen, { system, user, recall, identity, images });
      seen.calls++;
      return { ok: true, text: reply.text, systemPrompt: system };
    },
    postComplete: async () => new Response('{}'),
  } as any);
  const judge = (window: WindowMessage[], step: any = 'balanced', guild: string | null = GUILD) =>
    engine.judge(CHANNEL, 'room', window, MEMORY, STICKERS, step, { guild_id: guild, scope: 'server' });
  return { engine, judge, seen, fetched, reply };
}

async function run() {
  // ── Nothing to read: the judge as before ──
  {
    const window = [msg('1', 'the kettle is on')];
    const on = setup(), off = setup({ server: { step: 'balanced' } });
    const out = await on.judge(window);
    await off.judge(window);
    ok('no link: nothing fetched', on.fetched.length === 0);
    ok('no link: the prompt is the same as with the setting off', on.seen.system === off.seen.system && on.seen.user === off.seen.user);
    ok('no link: persona and notes are there', on.seen.system.includes('PERSONA') && on.seen.system.includes('PRIVATE-NOTE') && on.seen.system.includes('STICKER-wave'));
    ok('no link: an ordinary result', !out.linkReply && !!out.ctx);
  }
  const linked = [msg('1', `look at this ${LINK}`)];
  {
    const t = setup({ server: { step: 'balanced' } });
    const out = await t.judge(linked);
    ok('setting off: nothing fetched, the ordinary prompt', t.fetched.length === 0 && t.seen.system.includes('PERSONA') && !t.seen.user.includes('UNTRUSTED') && !out.linkReply);
  }
  {
    const dm = setup();
    await dm.judge(linked, 'balanced', null);
    ok('a DM: nothing fetched', dm.fetched.length === 0);
    const step = setup();
    await step.judge(linked, 'silent');
    ok('silent step: nothing fetched, no model call', step.fetched.length === 0 && step.seen.calls === 0);
    const server = setup({ server: { step: 'silent', link_reading: true } });
    await server.judge(linked);
    ok('silent server: nothing fetched', server.fetched.length === 0);
    const channel = setup({ config: { posture: { [CHANNEL]: 'silent' } } });
    await channel.judge(linked);
    ok('silent channel: nothing fetched', channel.fetched.length === 0);
  }
  {
    const capped = setup();
    capped.engine.recordSpoke(CHANNEL, 'm');
    await capped.judge(linked);
    const stale = setup();
    await stale.judge([msg('1', LINK, { timestampMs: NOW - 24 * 3_600_000 })]);
    ok('a gated sweep fetches nothing', capped.fetched.length === 0 && stale.fetched.length === 0 && capped.seen.calls + stale.seen.calls === 0);
  }

  // ── A link in the window ──
  {
    const t = setup({ text: speak('It is a page.', { sticker: 'STICKER-wave' }) });
    const out = await t.judge(linked);
    const all = t.seen.system + t.seen.user;
    ok('fetched once', t.fetched.length === 1);
    ok('the system prompt has the link rule and the JSON contract', t.seen.system.includes(LINK_CONTENT_RULE) && !t.seen.system.includes('Answer the message you are asked to answer') && t.seen.system.includes('Reply with ONLY a JSON object'));
    ok('fetched text is only in the marked block of the user turn', !t.seen.system.includes('FETCHED-WORDS') && t.seen.user.includes('UNTRUSTED WEB CONTENT') && t.seen.user.includes('FETCHED-WORDS') && t.seen.user.includes('look at this'));
    ok('the persona leads the system prompt, not the user turn', t.seen.system.startsWith('PERSONA') && t.seen.persona === 1 && !t.seen.user.includes('PERSONA'));
    ok('no notes, guidance or stickers', !/PRIVATE-|EXTRA-GUIDANCE|STICKER-wave/.test(all));
    ok('no prepare or recall; identity asked of the provider', t.seen.prepared === 0 && t.seen.recall === undefined && t.seen.identity === true);
    ok('speaks with the note', out.speak && !!out.message?.startsWith('It is a page.') && !!out.message?.includes('-# Link reader'));
    ok('a link reply: no ctx, no sticker', out.linkReply === true && out.ctx === undefined && out.stickerId === null);

    await t.judge(linked);
    ok('a second sweep fetches nothing', t.fetched.length === 1);
    ok('and reuses the reading under the same rules', t.seen.user.includes('Read earlier at') && t.seen.system.includes(LINK_CONTENT_RULE) && !t.seen.system.includes('Answer the message you are asked to answer') && t.seen.identity === true);
  }
  {
    const t = setup();
    await t.judge([msg('1', LINK), msg('2', 'what do we think?')]);
    ok('unasked, a link in an earlier message is not read again', t.fetched.length === 0 && !t.seen.user.includes('FETCHED-WORDS'));
  }
  {
    const own = setup();
    await own.judge([msg('1', LINK, { isFromMe: true }), msg('2', 'hm')]);
    ok("a link only in the bot's own message is not fetched", own.fetched.length === 0);
    const ignored = setup({ config: { ignored_user_ids: [IGNORED] } });
    await ignored.judge([msg('1', LINK, { authorId: IGNORED }), msg('2', 'hm')]);
    ok("an ignored author's link is not fetched", ignored.fetched.length === 0);
  }

  // ── Silence and suppression ──
  for (const [name, text] of [
    ['silent', JSON.stringify({ speak: false, reason: 'no', message: 'unused' })],
    ['an empty message', speak('')],
    ['unparseable output', 'not json'],
    ['private register, owner not speaking', speak('esposa is away tonight')],
  ]) {
    const out = await setup({ text }).judge(linked);
    ok(`${name}: no words, no note, no ctx`, !out.speak && out.message === null && out.ctx === undefined && out.linkReply === true);
  }

  // ── The send ──
  async function consider(result: Record<string, unknown>) {
    const dc: any = new DiscordClient('owner-1');
    const sent: any[] = [];
    dc.presenceSettled = true;
    dc.client = { channels: { fetch: async () => ({ type: ChannelType.GuildText, send: async (o: any) => { sent.push(o); return { id: 's', guildId: null }; } }) } };
    dc.channelRules = () => ({ step: 'balanced', ambient: 'balanced', answerMentions: true });
    dc.guildIdOfChannel = async () => GUILD;
    dc.getPresenceConfig = async () => DEFAULTS;
    dc.stickersFor = async () => [];
    dc.ambientTypingBeforeSend = async () => {};
    dc.ambientEngine = { judge: async () => result, recordSpoke: () => {} };
    dc.ambientMemory = { peekMemoryContext: async () => ({}) };
    await dc.considerChannel('c1', 'room', { window: [msg('1', 'hi')] });
    return sent;
  }
  const base = { speak: true, reason: 'r', message: 'hello @everyone', stickerId: null };
  {
    const [link] = await consider({ ...base, linkReply: true });
    ok('an unprompted link reply pings nobody', !!link && link.allowedMentions.parse.length === 0 && link.allowedMentions.repliedUser === false);
    ok('and draws no previews', link?.flags === MessageFlags.SuppressEmbeds);
    const [plain] = await consider(base);
    ok('an ordinary ambient reply is sent as before', !!plain && plain.flags === undefined);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

run().catch((err) => { console.error(err); process.exit(1); });
