// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/**
 * hidden-people.ts — the one place the hidden people list (ignored_user_ids) is read and changed
 * by the tools. The bot-secret routes and the Mac server's direct mode both call these, and they
 * write through the same settings store as the settings page.
 */
import { ValidationError, idList, LIST_CAP } from './dashboard/routes.js';
import { resolveOwnerUserId } from './config/identity.js';
import type { SettingsStore } from './seams/settings-store.js';
import { unwrapPresenceConfig, PresenceConfig } from './presence-config.js';
import type { DiscordClient } from './discord-client.js';

const NOT_HERE = 'settings are managed outside this bot for this setup';
const NOTE_MAX = 200;
const PER_CALL_MAX = 25;

export class HiddenPeopleError extends Error { constructor(public readonly status: number, message: string) { super(message); } }

export interface HiddenChange { hidden: string[]; added?: string[]; removed?: string[]; unchanged: string[]; note?: string }

function checked<T>(fn: () => T): T {
  try { return fn(); } catch (err) {
    if (err instanceof ValidationError) throw new HiddenPeopleError(400, err.message);
    throw err;
  }
}

function inputIds(input: unknown): string[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > PER_CALL_MAX) {
    throw new HiddenPeopleError(400, `user_ids must be a list of 1 to ${PER_CALL_MAX} Discord ids`);
  }
  return checked(() => idList(input, 'user_ids'));
}

/**
 * Give a running client the live settings from `store`, so its ignore filter sees the hidden people.
 * For direct mode, which has no other reader: the timer picks up later changes.
 */
export async function wireLiveSettings(client: Pick<DiscordClient, 'setPresenceConfig'>, store: SettingsStore, everyMs = 120_000): Promise<PresenceConfig> {
  const config = new PresenceConfig('', '', { store });
  await config.refresh();
  client.setPresenceConfig(config);
  setInterval(() => { void config.refresh(); }, everyMs).unref();
  return config;
}

async function readPresenceIgnoredIds(store: SettingsStore): Promise<string[]> {
  if (!store.getPresenceConfig) throw new HiddenPeopleError(501, NOT_HERE);
  const response = await store.getPresenceConfig();
  if (!response.ok) throw new HiddenPeopleError(502, `could not read hidden people settings (status ${response.status})`);
  const record = unwrapPresenceConfig(await response.json().catch(() => undefined));
  const ids = record?.ignored_user_ids;
  if (!record || (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')))) {
    throw new HiddenPeopleError(502, 'invalid hidden people settings');
  }
  return ids ?? [];
}

// The required methods do not offer an atomic update. Serialize changes made through the same store instance.
const pendingChanges = new WeakMap<SettingsStore, Promise<void>>();

/** Read-modify-write of only the ignore list. */
async function change(store: SettingsStore, derive: (current: string[]) => string[]): Promise<void> {
  if (store.updateIgnoredUserIds) return store.updateIgnoredUserIds(derive);
  if (store.updateDocument) {
    await store.updateDocument((doc) => ({ ...doc, ignored_user_ids: derive([...doc.ignored_user_ids]) }));
    return;
  }
  if (!store.putPresenceConfig) throw new HiddenPeopleError(501, NOT_HERE);
  const write = async () => {
    const next = derive(await readPresenceIgnoredIds(store));
    const response = await store.putPresenceConfig({ ignored_user_ids: next });
    if (!response.ok) throw new HiddenPeopleError(502, `could not save hidden people settings (status ${response.status})`);
  };
  const pending = (pendingChanges.get(store) ?? Promise.resolve()).then(write, write);
  pendingChanges.set(store, pending);
  try {
    await pending;
  } finally {
    if (pendingChanges.get(store) === pending) pendingChanges.delete(store);
  }
}

export async function listHidden(store: SettingsStore, nameOf: (id: string) => Promise<string | null>): Promise<Array<{ id: string; name: string | null }>> {
  const ignored_user_ids = store.getDocument ? (await store.getDocument()).ignored_user_ids : await readPresenceIgnoredIds(store);
  return Promise.all(ignored_user_ids.map(async (id) => {
    let name: string | null = null;
    try { name = await nameOf(id); } catch { /* one failed lookup never fails the list */ }
    return { id, name };
  }));
}

export async function hidePeople(store: SettingsStore, userIds: unknown, botUserId: string | null, note?: unknown): Promise<HiddenChange> {
  const ids = inputIds(userIds);
  if (note !== undefined && (typeof note !== 'string' || note.length > NOTE_MAX)) {
    throw new HiddenPeopleError(400, `note must be text of at most ${NOTE_MAX} characters`);
  }
  // Hiding the bot would strip its own lines from everything it reads, so its id must be known here.
  if (!botUserId) throw new HiddenPeopleError(503, 'the bot is not connected to Discord yet; try again shortly');
  if (ids.includes(botUserId)) throw new HiddenPeopleError(400, 'the bot cannot be hidden from itself; nothing was changed');
  const owner = resolveOwnerUserId();
  if (owner && ids.includes(owner)) throw new HiddenPeopleError(400, 'the owner cannot be hidden; nothing was changed');
  let hidden: string[] = [], added: string[] = [], unchanged: string[] = [];
  await change(store, (current) => {
    added = ids.filter((id) => !current.includes(id));
    unchanged = ids.filter((id) => current.includes(id));
    hidden = [...current, ...added];
    if (added.length && hidden.length > LIST_CAP) throw new HiddenPeopleError(400, `the hidden people list is full (max ${LIST_CAP})`);
    return hidden;
  });
  return { hidden, added, unchanged, ...(typeof note === 'string' && note ? { note } : {}) };
}

export async function unhidePeople(store: SettingsStore, userIds: unknown): Promise<HiddenChange> {
  const ids = inputIds(userIds);
  let hidden: string[] = [], removed: string[] = [], unchanged: string[] = [];
  await change(store, (current) => {
    removed = ids.filter((id) => current.includes(id));
    unchanged = ids.filter((id) => !current.includes(id));
    hidden = current.filter((id) => !ids.includes(id));
    return hidden;
  });
  return { hidden, removed, unchanged };
}
