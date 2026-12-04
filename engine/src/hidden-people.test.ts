// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/** Run: npx tsx src/hidden-people.test.ts — the hide / unhide / list tools: only the ignore list changes, refusals write nothing. */
import './test-env.js';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { SettingsStore } from './seams/settings-store.js';
import { logger } from './logger.js';

let pass = 0, fail = 0;
function ok(name: string, cond: boolean) { if (cond) { pass++; console.log(`  ok   ${name}`); } else { fail++; console.log(`  FAIL ${name}`); } }
for (const k of ['info', 'warn', 'error', 'debug'] as const) (logger as any)[k] = () => {};

const OWNER = '111111111111111111', BOT = '222222222222222222', A = '333333333333333333', B = '444444444444444444';

async function run() {
  process.env.OWNER_USER_ID = OWNER;
  const { LocalSettingsStore } = await import('./seams/local-settings-store.js');
  const { listHidden, hidePeople, unhidePeople, HiddenPeopleError } = await import('./hidden-people.js');
  const { createHttpServer } = await import('./http-server.js');
  const { DiscordClient } = await import('./discord-client.js');
  const { PresenceConfig } = await import('./presence-config.js');
  const { DEFINITIONS } = await import('./mcp/tool-definitions.js');

  const path = join(mkdtempSync(join(tmpdir(), 'hidden-')), 'settings.json');
  writeFileSync(path, JSON.stringify({ custom_status: 'Keep me', memory_filter: { context_log: 'all', keyword_blocklist: ['x'] } }));
  const store = new LocalSettingsStore(path);
  await store.setCustomStatus('Keep me');
  const others = () => { const s = JSON.parse(readFileSync(path, 'utf8')); delete s.ignored_user_ids; return JSON.stringify(s); };
  const before = others();
  const refused = async (fn: () => Promise<unknown>) => {
    const raw = readFileSync(path, 'utf8');
    try { await fn(); return false; } catch (e) { return e instanceof HiddenPeopleError && readFileSync(path, 'utf8') === raw; }
  };

  let r = await hidePeople(store, [A, B], BOT, 'noisy');
  ok('hide adds and says what changed', r.hidden.join() === `${A},${B}` && r.added!.join() === `${A},${B}` && r.unchanged.length === 0 && r.note === 'noisy');
  ok('hide leaves every other setting untouched, note not stored', others() === before && !readFileSync(path, 'utf8').includes('noisy'));
  ok('the bot reads the new list', ((await (await store.getPresenceConfig()).json()) as any).discord.ignored_user_ids.join() === `${A},${B}`);
  r = await hidePeople(store, [A], BOT);
  ok('hiding again is not an error', r.added!.length === 0 && r.unchanged.join() === A && r.hidden.length === 2);

  const names = await listHidden(store, async (id) => { if (id === B) throw new Error('unknown'); return 'Ash'; });
  ok('list gives names, null where the lookup fails', JSON.stringify(names) === JSON.stringify([{ id: A, name: 'Ash' }, { id: B, name: null }]));

  r = await unhidePeople(store, [A]);
  ok('unhide removes', r.hidden.join() === B && r.removed!.join() === A && others() === before);
  r = await unhidePeople(store, [A]);
  ok('unhiding someone not hidden is not an error', r.removed!.length === 0 && r.unchanged.join() === A && r.hidden.join() === B);

  ok('bad id refused, no write', await refused(() => hidePeople(store, [A, 'abc'], BOT)) && await refused(() => unhidePeople(store, ['12345'])));
  ok('empty or over 25 ids refused', await refused(() => hidePeople(store, [], BOT)) && await refused(() => hidePeople(store, Array(26).fill(A), BOT)));
  ok('long note refused', await refused(() => hidePeople(store, [A], BOT, 'n'.repeat(201))));
  ok('the bot id is refused, no write', await refused(() => hidePeople(store, [A, BOT], BOT)));
  ok('the owner id is refused, no write', await refused(() => hidePeople(store, [A, OWNER], BOT)));
  ok('unknown bot id: hide refused', await refused(() => hidePeople(store, [A], null)));
  ok('a store the tools cannot reach is refused', await refused(() => hidePeople({} as any, [A], BOT)) && await refused(() => listHidden({} as any, async () => null)));

  let remoteRecord: Record<string, unknown> = {};
  let wrapped = true;
  let getStatus = 200;
  let putStatus = 204;
  const writes: unknown[] = [];
  const remote: SettingsStore = {
    async getPresenceConfig() {
      if (getStatus !== 200) return new Response('upstream details', { status: getStatus });
      return Response.json(wrapped ? { discord: remoteRecord } : remoteRecord);
    },
    async putPresenceConfig(body) {
      writes.push(body);
      if (putStatus !== 204) return new Response('upstream details', { status: putStatus });
      remoteRecord = { ...remoteRecord, ...body as object };
      return new Response(null, { status: 204 });
    },
    async getQuietHours() { throw new Error('unexpected quiet hours read'); },
    async getAwayStatus() { throw new Error('unexpected away status read'); },
    async postQuietHoursEvent() { throw new Error('unexpected quiet hours write'); },
  };
  const failsWith = async (fn: () => Promise<unknown>, status: number, upstreamStatus?: number) => {
    try { await fn(); return false; } catch (e) {
      return e instanceof HiddenPeopleError && e.status === status && !e.message.includes('upstream details')
        && (upstreamStatus === undefined || e.message.includes(String(upstreamStatus)));
    }
  };
  r = await hidePeople(remote, [A, B], BOT);
  ok('required methods: hide adds to a missing list with a partial PUT',
    r.added?.join() === `${A},${B}` && JSON.stringify(writes) === JSON.stringify([{ ignored_user_ids: [A, B] }]));
  r = await unhidePeople(remote, [A]);
  ok('required methods: unhide removes with a partial PUT',
    r.removed?.join() === A && JSON.stringify(writes[1]) === JSON.stringify({ ignored_user_ids: [B] }));

  wrapped = false;
  const remoteNames = await listHidden(remote, async () => 'Brook');
  ok('required methods: list resolves names from an unwrapped record',
    JSON.stringify(remoteNames) === JSON.stringify([{ id: B, name: 'Brook' }]));

  const writesBeforeFailures = writes.length;
  getStatus = 503;
  ok('required methods: failed GET returns 502 and makes no PUT',
    await failsWith(() => hidePeople(remote, [A], BOT), 502) && writes.length === writesBeforeFailures);
  getStatus = 200;
  remoteRecord.ignored_user_ids = [B, 42];
  ok('required methods: malformed IDs fail closed without a PUT',
    await failsWith(() => hidePeople(remote, [A], BOT), 502)
    && await failsWith(() => listHidden(remote, async () => null), 502) && writes.length === writesBeforeFailures);
  remoteRecord.ignored_user_ids = [B];
  ok('required methods: bot and owner refusals make no PUT',
    await failsWith(() => hidePeople(remote, [A, BOT], BOT), 400)
    && await failsWith(() => hidePeople(remote, [A, OWNER], BOT), 400) && writes.length === writesBeforeFailures);
  putStatus = 409;
  ok('required methods: failed PUT returns 502 with its status and omits its body',
    await failsWith(() => hidePeople(remote, [A], BOT), 502, 409) && writes.length === writesBeforeFailures + 1);
  putStatus = 204;

  // routes
  const client = new DiscordClient(OWNER);
  client.getBotUserId = () => BOT;
  client.getUserName = async () => null;
  const config = new PresenceConfig('', '', { store: remote });
  client.setPresenceConfig(config);
  let srv = createHttpServer(client, {} as any, 'bot-secret', 0, { settingsStore: store, plugs: { model: 'direct', settings: 'local', memory: 'off' } as any });
  const listening = () => new Promise((res) => srv.listening ? res(null) : srv.once('listening', res));
  await listening();
  const post = async (p: string, b: unknown = {}) => {
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer bot-secret' }, body: JSON.stringify(b) });
    return { status: res.status, json: await res.json().catch(() => null) as any };
  };
  let h = await post('/api/hide-person', { user_ids: [A] });
  ok('route: hide', h.status === 200 && h.json.added.join() === A);
  h = await post('/api/hidden-list');
  ok('route: list', h.status === 200 && h.json.length === 2 && h.json[0].name === null);
  h = await post('/api/unhide-person', { user_ids: [A, B] });
  ok('route: unhide', h.status === 200 && h.json.hidden.length === 0);
  ok('route: owner refused with 400', (await post('/api/hide-person', { user_ids: [OWNER] })).status === 400);
  srv.close();

  srv = createHttpServer(client, {} as any, 'bot-secret', 0);
  await listening();
  h = await post('/api/hidden-list');
  ok('route without dashboard: list uses the running client store', h.status === 200 && h.json.map((user: { id: string }) => user.id).join() === B);
  h = await post('/api/hide-person', { user_ids: [A] });
  ok('route without dashboard: hide writes and refreshes the running client',
    h.status === 200 && config.getCached().ignored_user_ids.join() === `${B},${A}`);
  h = await post('/api/unhide-person', { user_ids: [B] });
  ok('route without dashboard: unhide writes and refreshes the running client',
    h.status === 200 && config.getCached().ignored_user_ids.join() === A);
  srv.close();

  // direct mode: the running client reads the store the tool writes, so its messages are really dropped
  process.env.SETTINGS_PATH = path;
  const { deployConfig } = await import('./config/deployment-config.js');
  (deployConfig.plugs as any).settings = 'local';
  const { handleDirectToolCall, settingsStoreFor } = await import('./mcp/direct.js');
  const { wireLiveSettings } = await import('./hidden-people.js');
  await wireLiveSettings(client, settingsStoreFor(path));
  let heard = 0, n = 0;
  client.on('dm', () => { heard++; });
  const dmFrom = async (id: string) => {
    const was = heard;
    (client as any).client.emit('messageCreate', {
      id: `90000000000000000${++n}`, channelId: '555555555555555555', channel: { type: 1 }, guild: null, guildId: null,
      author: { id, tag: 'guest', username: 'guest', bot: false }, content: 'hello',
      mentions: { has: () => false, users: new Map() }, attachments: new Map(), createdAt: new Date(), createdTimestamp: Date.now(),
    });
    await new Promise((res) => setTimeout(res, 50));
    return heard > was;
  };
  const tool = (name: string) => handleDirectToolCall(name, { user_ids: [A] }, { discordClient: client, memory: {} as any, pendingMentions: [], pendingDMs: [] });
  ok('direct mode: a guest is heard before hiding', await dmFrom(A));
  await tool('discord_hide_person');
  ok('direct mode: hiding blocks the guest', !(await dmFrom(A)));
  await tool('discord_unhide_person');
  ok('direct mode: unhiding restores the guest', await dmFrom(A));

  const hide = DEFINITIONS.find((d) => d.name === 'discord_hide_person')!;
  ok('definitions: the three tools and their routes', ['hidden-list', 'hide-person', 'unhide-person'].every((e) => DEFINITIONS.some((d) => d.endpoint === `/api/${e}`)) && 'user_ids' in hide.shape && 'note' in hide.shape);
}

run().then(() => { console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }, (e) => { console.error(e); process.exit(1); });
