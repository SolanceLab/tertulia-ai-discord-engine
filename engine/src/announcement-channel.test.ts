// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
// Announcement channels: the owner tools must send to and read from a server's announcement channel
// (#notification). Before this, sendMessage/getRecentMessages/searchMessages/fetchAttachment allowed text, DM and
// thread types only, so a send to #notification returned null ("Failed to send message") and a read came back empty.
// The bot by itself (presence replies, soft presence, owner-mention context) is NOT widened: sends need ownerDirected,
// context reads need ownerTool, which only the owner's read route and discord_read_messages pass.
import './test-env.js';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Collection, ChannelType } from 'discord.js';
import { DiscordClient } from './discord-client.js';
import { handleDirectToolCall } from './mcp/direct.js';

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); }
}

await (async () => {
  const sent: any[] = [];
  let fetched = 0;
  const msg = { id: 'a1', channelId: 'c1', createdTimestamp: 1, author: { id: 'u1' }, content: 'news' };
  const dc: any = new DiscordClient('owen-1');
  dc.client = { channels: { fetch: async () => ({
    type: ChannelType.GuildAnnouncement,
    name: 'notification',
    guildId: null,
    send: async (opts: any) => { sent.push(opts); return { id: 'm1', channelId: 'c1', createdTimestamp: 0, guildId: null }; },
    messages: { fetch: async () => { fetched++; return new Map([['a1', msg]]); } },
  }) } };

  // The owner's tools reach announcement channels.
  const r = await dc.sendMessage('c1', 'hello', undefined, undefined, undefined, { ownerDirected: true });
  ok('owner send to an announcement channel goes out', !!r && r.id === 'm1' && sent.length === 1 && sent[0].content === 'hello');
  const read = await dc.getRecentMessages('c1', 5, { keepBlocked: true, ownerTool: true });
  ok('owner read of an announcement channel returns its messages', fetched === 1 && read.length === 1 && read[0].id === 'a1');

  // The bot by itself (presence replies, soft presence, owner-mention context) never reaches them.
  const ambient = await dc.sendMessage('c1', 'unasked');
  ok('a send that is not owner-directed never reaches an announcement channel', ambient === null && sent.length === 1);
  const ctx = await dc.getRecentMessages('c1', 15, { keepBlocked: true });
  ok('the bot\'s own context read skips announcement channels', Array.isArray(ctx) && ctx.length === 0 && fetched === 1);
})();


// Owner uploads, search and attachment fetch reach announcement channels too.
await (async () => {
  const sent: any[] = [];
  const att = { name: 'a.txt', url: 'https://cdn.example/a.txt', contentType: 'text/plain', width: null, height: null, size: 3 };
  const msg: any = { id: 'a1', channelId: 'c1', createdTimestamp: Date.now(), createdAt: new Date(), author: { id: 'u1', username: 'u', bot: false }, member: null, content: 'news today', attachments: new Collection() };
  const withAtt: any = { ...msg, id: 'a2', attachments: new Collection([['x', att]]) };
  const fetchCalls: any[] = [];
  const dc: any = new DiscordClient('owen-1');
  dc.client = { channels: { fetch: async () => ({
    type: ChannelType.GuildAnnouncement, name: 'notification', guildId: null,
    send: async (opts: any) => { sent.push(opts); return { id: 'f1', channelId: 'c1', createdTimestamp: 0, guildId: null }; },
    messages: { fetch: async (q: any) => { fetchCalls.push(q); if (typeof q === 'string') return withAtt; return new Collection<string, any>(fetchCalls.length > 1 ? [] : [['a1', msg]]); } },
  }) } };
  const up = await dc.sendFile('c1', Buffer.from('abc'), { name: 'a.txt', content: 'file' });
  ok('owner upload to an announcement channel goes out', !!up && up.id === 'f1' && sent.length === 1 && (sent[0].files || []).length === 1);
  const found = await dc.searchMessages('c1', { keyword: 'news' }, 5, 50);
  ok('owner search of an announcement channel finds its messages', !!found && Array.isArray(found.messages) && found.messages.some((m: any) => m.id === 'a1'));
  const dir = mkdtempSync(join(tmpdir(), 'tertulia-att-'));
  process.env.DISCORD_ATTACHMENTS_DIR = dir;
  dc.downloadFile = async (_url: string, dest: string) => { writeFileSync(dest, 'abc'); };
  const got = await dc.fetchAttachment('c1', 'a2');
  ok('owner attachment fetch downloads from an announcement channel',
    got.errors.length === 0 && got.downloaded.length === 1 && readFileSync(got.downloaded[0], 'utf8') === 'abc');
  rmSync(dir, { recursive: true, force: true });
  delete process.env.DISCORD_ATTACHMENTS_DIR;
})();

// The real owner entry point passes ownerTool; nothing else needs to.
await (async () => {
  const seen: any[] = [];
  const fakeClient: any = { getRecentMessages: async (_c: string, _l: number, o: any) => { seen.push(o); return []; } };
  await handleDirectToolCall('discord_read_messages', { channel_id: 'c1', limit: 5 }, { discordClient: fakeClient, memory: {} as any, pendingMentions: [], pendingDMs: [] });
  ok('discord_read_messages asks with ownerTool', seen.length === 1 && seen[0]?.ownerTool === true);
})();

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
