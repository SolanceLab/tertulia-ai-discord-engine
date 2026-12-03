// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/**
 * aside.ts — the private aside.
 *
 * A USER-INSTALLED slash command (like /wake): it exists only in the owner's own slash menu. She asks
 * me something while a channel conversation carries on; I read the channel through the same window
 * every other path uses (mute applied) and answer her PRIVATELY ("Only you can see this"). The
 * answer has two parts: a note to her (never posted) and, when useful, ONE message proposed for
 * the channel, under a "Post to channel" button. Nothing reaches the channel until she taps it,
 * and even then only after the public-register guard passes.
 *
 * The command's name is configurable: a deployment can name it, the default is /aside.
 */
import { identity } from './config/identity.js';
import { normalizeAsideTo } from './config/legacy-names.js';
import type { Identity } from './config/identity-defaults.js';
import { windowHidden } from './presence/window.js';
import { Listener, cleanSessionId } from './agent-listener.js';
import { splitForDiscord, sendParts, DISCORD_MAX, PART_MAX } from './split-message.js';

export const ASIDE_POST_PREFIX = 'aside-post:';
export const ASIDE_DEFAULT_NAME = 'aside';
export const ASIDE_DISCARD_PREFIX = 'aside-drop:';
/** Discuss: the button, then one modal prefix per kind of draft (the model's, the Agent window's). */
export const ASIDE_DISCUSS_PREFIX = 'aside-discuss:';
export const ASIDE_TALK_PREFIX = 'aside-talk:';
export const ASIDE_AGENT_TALK_PREFIX = 'aside-talk-agent:';
export const DISCUSS_INPUT_ID = 'note';
export const DISCUSS_EXPIRED = 'This draft has expired or was already used. Ask again.';
export const DISCUSS_NOTE_MAX = 2000;
export const ASIDE_DRAFT_TTL_MS = 15 * 60_000;      // a Discord interaction token lives 15 min
export const ASIDE_HISTORY_TTL_MS = 30 * 60_000;
export const ASIDE_HISTORY_MAX = 6;
export const ASIDE_QUESTION_MAX = 1500;
const EPHEMERAL = 1 << 6;

/** Discord application-command body. integration_types [1] = user install; contexts 0,1,2 = guild, bot DM, private channel. */
export function asideCommand(
  name: string = ASIDE_DEFAULT_NAME,
  to: { description: string; choices: Array<{ name: string; value: string }> } = { description: 'Who answers: the model quickly, or your agent in the background', choices: [{ name: 'Model (quick)', value: 'model' }, { name: 'Agent (your agent, background)', value: 'agent' }] },
) {
  return {
    name,
    type: 1,
    description: 'Ask privately about this channel. Only you see the answer.',
    integration_types: [1],
    contexts: [0, 1, 2],
    options: [
      { type: 3, name: 'message', description: 'What you want to ask or say', required: true, max_length: ASIDE_QUESTION_MAX },
      { type: 3, name: 'to', description: to.description, required: false, choices: to.choices },
    ],
  };
}

export const FOLLOWUP_DEFAULT_NAME = 'followup';

/** The registered bodies for a deployment's identity (Deployment names live in its config, generic ones are the defaults). */
export function asideCommandFor(id: Identity = identity) {
  return asideCommand(id.aside_command, { description: id.aside_to_description, choices: id.aside_choices });
}
/** 'to' values: 'agent' goes to the background agent; 'model' or empty go to the model. Earlier spellings of both are still read. */
export function asideTargetsAgent(to: string | null | undefined): boolean {
  return normalizeAsideTo(to) === 'agent';
}

export interface AsideTurn { question: string; note: string; proposal: string | null; at: number; /** The proposal was posted to the channel (set by Reply as on Post). */ posted?: true }
/**
 * The ORIGINAL command interaction's public follow-up, kept with a draft. A public post made through it
 * shows as "<owner> used <command>" with no reply to the private card; it works for 15 minutes from `startedAt`.
 * In-process only, never serialized.
 */
export interface DraftOrigin {
  followUp(opts: { content: string; allowedMentions?: { parse: string[] } }): Promise<unknown>;
  /** When the command was used (ms). */
  startedAt: number;
  /** Set when the origin is a right-click (Reply as / Send to): the message it was used on. A follow-up there shows as a reply to that message. */
  targetMessageId?: string;
  targetAuthorName?: string;
}
/** A right-click origin: it always names its message. */
export type RightClickOrigin = DraftOrigin & { targetMessageId: string; targetAuthorName: string };
/** What Discuss needs to know about a draft: who wrote it and where. */
export interface AsideDraftTalk { agent: boolean; guildId: string | null; channelName: string }
export interface AsideDraft { channelId: string; text: string; expiresAt: number; origin?: DraftOrigin; talk?: AsideDraftTalk }

/** Short-lived, in-process memory: drafts waiting for a tap, and the back-and-forth per channel. */
export class AsideMemory {
  private drafts = new Map<string, AsideDraft>();
  private history = new Map<string, AsideTurn[]>();
  /** The latest right-click (Reply as / Send to) per channel. In memory only; never reaches the Agent window queue. */
  private origins = new Map<string, RightClickOrigin>();
  constructor(private now: () => number = Date.now) {}

  /** Remember the owner's latest right-click in a channel, so a later /followup can post through it. */
  noteOrigin(channelId: string, origin: RightClickOrigin): void {
    this.origins.set(channelId, origin);
  }
  /** That right-click while its 15 minutes from the click are not over; null otherwise. */
  freshOrigin(channelId: string): RightClickOrigin | null {
    const o = this.origins.get(channelId);
    if (!o) return null;
    if (this.now() - o.startedAt >= ASIDE_DRAFT_TTL_MS) { this.origins.delete(channelId); return null; }
    return o;
  }

  /**
   * A draft lives its own 15 minutes from now, whatever the age of its origin. The origin's token limits only
   * the Post route that uses it, which Post checks at the click.
   */
  putDraft(id: string, channelId: string, text: string, origin?: DraftOrigin, talk?: AsideDraftTalk): void {
    this.prune();
    const expiresAt = this.now() + ASIDE_DRAFT_TTL_MS;
    this.drafts.set(id, { channelId, text, expiresAt, ...(origin ? { origin } : {}), ...(talk ? { talk } : {}) });
  }
  /** Reads a draft without using it up (Discuss leaves the card as it was). */
  peekDraft(id: string): AsideDraft | null {
    this.prune();
    return this.drafts.get(id) ?? null;
  }
  /** One-shot: a draft can be posted or discarded once, never twice. */
  takeDraft(id: string): AsideDraft | null {
    this.prune();
    const d = this.drafts.get(id) ?? null;
    this.drafts.delete(id);
    return d;
  }
  restoreDraft(id: string, draft: AsideDraft): void { this.drafts.set(id, draft); }

  turns(channelId: string): AsideTurn[] {
    const cutoff = this.now() - ASIDE_HISTORY_TTL_MS;
    const kept = (this.history.get(channelId) ?? []).filter((t) => t.at > cutoff);
    this.history.set(channelId, kept);
    return kept;
  }
  /** Returns the stored turn, so a caller can mark that exact one later (markPosted) even when two turns read alike. */
  addTurn(channelId: string, turn: Omit<AsideTurn, 'at'>): AsideTurn {
    const stored: AsideTurn = { ...turn, at: this.now() };
    this.history.set(channelId, [...this.turns(channelId), stored].slice(-ASIDE_HISTORY_MAX));
    return stored;
  }
  /** Marks exactly this turn (the one addTurn returned) as posted. Returns false when it has aged out or been pushed out. */
  markPosted(channelId: string, turn: AsideTurn): boolean {
    const hit = this.turns(channelId).find((t) => t === turn);
    if (!hit) return false;
    hit.posted = true;
    return true;
  }
  private prune(): void {
    const t = this.now();
    for (const [id, d] of this.drafts) if (d.expiresAt <= t) this.drafts.delete(id);
  }
}

// ── The Agent window path ──
// /aside to:agent window queues the ask here, in the bot's memory only (never a database). The Mac's
// agent window watcher reads the queue over the bot's secret API, a Agent window session claims it exactly once
// and answers through the same API. Inside Discord's 15-minute interaction window the answer is a
// PRIVATE follow-up in the channel; after it, a DM to the owner. Nothing here posts to the channel.
export const AGENT_REPLY_WINDOW_MS = 14 * 60_000;
export const AGENT_ASIDE_KEEP_MS = 60 * 60_000;
/** A claimed ask lives this long after its claim: the session budget (25 min) plus slack. */
export const AGENT_CLAIM_KEEP_MS = 30 * 60_000;
/** An answered ask takes further answers for this long after it was created. */
export const AGENT_ANSWERED_KEEP_MS = 24 * 60 * 60_000;
export const AGENT_ASK_CLOSED = 'this ask is closed; use Discuss on the card';
export const AGENT_ANSWERED_MAX = 50;

/** A file that came with an owner-pointed message, as the session sees it. Only Discord's own CDN links. */
export interface AgentAttachment { name: string; content_type: string | null; size: number | null; url: string; image: boolean }

/** What "Send to <bot>" adds to an item: the message she pointed at, with the context around it. */
export interface AgentSend {
  messageId: string;
  authorName: string;
  link: string | null;
}

export interface AgentAside {
  id: string;
  channelId: string;
  guildId: string | null;
  channelName: string;
  question: string;
  /** The channel as the bot saw it (mute applied), other people's words fenced as data. */
  transcript: string;
  history: AsideTurn[];
  /** Sent through Discuss: the Mac resumes the channel's last Agent window session when it can. */
  followUpAsk?: boolean;
  /** Sent through "Send to <bot>": the pointed-at message; the transcript carries it and its context, fenced as data. */
  send?: AgentSend;
  /** Owner-pointed attachments only (images and files); never anything the bot took in on its own. */
  attachments?: AgentAttachment[];
  /** Part of the conversation was removed because its author is on the ignore list; the session must not reveal the gap. Carries no names or counts. */
  hiddenContext?: true;
  createdAt: number;
  /** When the owner used the command (the interaction's createdTimestamp); the follow-up token's 15 minutes run from here. Defaults to createdAt. */
  startedAt?: number;
  claimedAt: number | null;
  /** The session that claimed it (kept so a restarted listener can find its own asks); cleared on release. */
  claimedBy?: string | null;
  /** The ORIGINAL command interaction's follow-up. With `flags: EPHEMERAL` it is private; without flags it is a public post. Never serialized. */
  followUp(opts: { content: string; flags?: number; components?: unknown[]; allowedMentions?: { parse: string[] } }): Promise<unknown>;
  /**
   * Sent through Discuss: `followUp` belongs to the modal and is used privately only. A public post can only
   * go through the discussed draft's own origin (absent when that draft had none). Never serialized.
   */
  discussed?: { origin?: DraftOrigin };
  /** Send to only: the ask's OWN right-click. Its drafts post through it, never a later one. Never serialized. */
  rightClick?: RightClickOrigin;
}

export interface AgentPendingItem {
  id: string; channel_id: string; guild_id: string | null; channel_name: string; question: string; transcript: string;
  history: AsideTurn[]; created_at: string; follow_up?: true;
  send?: { message_id: string; author: string; link: string | null };
  attachments?: Array<{ name: string; content_type: string | null; size: number | null; url: string; image: boolean }>;
  hidden_context?: true;
}

function toPendingItem(a: AgentAside): AgentPendingItem {
  return {
    id: a.id, channel_id: a.channelId, guild_id: a.guildId, channel_name: a.channelName, question: a.question, transcript: a.transcript, history: a.history,
    created_at: new Date(a.createdAt).toISOString(),
    ...(a.followUpAsk ? { follow_up: true as const } : {}),
    ...(a.send ? { send: { message_id: a.send.messageId, author: a.send.authorName, link: a.send.link } } : {}),
    ...(a.attachments?.length ? { attachments: a.attachments.map((x) => ({ ...x })) } : {}),
    ...(a.hiddenContext ? { hidden_context: true as const } : {}),
  };
}

export class AgentAsideQueue {
  private items = new Map<string, AgentAside>();
  /** Answered asks, oldest first. Never pending or claimable again; only an answer by id reaches them. */
  private done = new Map<string, AgentAside>();
  /** The one session that is listening (agent-listener.ts). While it is live the queue serves it alone. */
  readonly listener: Listener;
  /** onExpire: an ask that aged out unanswered — tell the owner once, never let it vanish silently (Grok, 12 Oct). */
  constructor(private now: () => number = Date.now, private onExpire?: (a: AgentAside) => void, listener?: Listener) {
    this.listener = listener ?? new Listener(now);
  }
  add(a: AgentAside): void { this.prune(); this.items.set(a.id, a); }
  /**
   * What the Mac may see: unclaimed asks only, no Discord tokens or functions. While a session is listening
   * only that session (sessionId equal to the listener's) sees anything; the fresh-session watcher sends none
   * and so gets nothing. With nobody listening it is open to every caller, as before.
   */
  pending(sessionId?: string | null): AgentPendingItem[] {
    this.prune();
    if (!this.listener.allows(sessionId)) return [];
    return [...this.items.values()].filter((a) => a.claimedAt === null).map(toPendingItem);
  }
  /** The still-alive asks this session claimed, in the pending shape (no tokens, no functions). */
  claimedBy(sessionId: string): AgentPendingItem[] {
    this.prune();
    const sid = cleanSessionId(sessionId);
    if (!sid) return [];
    return [...this.items.values()].filter((a) => a.claimedAt !== null && a.claimedBy === sid).map(toPendingItem);
  }
  /** Exactly once: a second claim of the same ask is refused. While a session listens, only it may claim. */
  claim(id: string, sessionId?: string | null): boolean {
    this.prune();
    if (!this.listener.allows(sessionId)) return false;
    const a = this.items.get(id);
    if (!a || a.claimedAt !== null) return false;
    a.claimedAt = this.now();
    a.claimedBy = cleanSessionId(sessionId) || null;
    return true;
  }
  /** The Mac could not start a session for a claimed ask: put it back in pending. */
  release(id: string): boolean {
    const a = this.items.get(id);
    if (!a || a.claimedAt === null) return false;
    a.claimedAt = null;
    a.claimedBy = null;
    return true;
  }
  /** A claimed ask, left in place until its answer is actually delivered. */
  claimed(id: string): AgentAside | null {
    this.prune();
    const a = this.items.get(id);
    return a && a.claimedAt !== null ? a : null;
  }
  isClaimed(id: string): boolean { return this.claimed(id) !== null; }
  /** An answer was delivered: the ask leaves the queue and is kept for further answers. */
  markAnswered(a: AgentAside): void {
    this.items.delete(a.id);
    this.done.delete(a.id);
    this.done.set(a.id, a);
    while (this.done.size > AGENT_ANSWERED_MAX) this.done.delete(this.done.keys().next().value!);
  }
  /** An already answered ask, whatever its age (the caller says when it is closed). */
  answered(id: string): AgentAside | null { return this.done.get(id) ?? null; }
  take(id: string): AgentAside | null {
    const a = this.items.get(id) ?? null;
    this.items.delete(id);
    return a;
  }
  private prune(): void {
    const t = this.now();
    for (const [id, a] of this.items) {
      // Unclaimed: an hour from the ask. Claimed: the session's full budget from the CLAIM (Grok, 12 Oct).
      const alive = a.claimedAt === null ? t - a.createdAt < AGENT_ASIDE_KEEP_MS : t - a.claimedAt < AGENT_CLAIM_KEEP_MS;
      if (alive) continue;
      this.items.delete(id);
      try { this.onExpire?.(a); } catch { /* the notice is best-effort; the row is gone either way */ }
    }
  }
}

/**
 * Text that crosses into a FULL-PERMISSION session (Grok, 12 Oct): NFKC folds lookalikes (＞＞ → >>),
 * then every control/format character (U+0085, bidi marks, zero-widths) and every angle bracket or
 * guillemet is removed, and whitespace collapses — so no line can be forged and no fence closed.
 */
export function cleanForAgentWindow(s: unknown, max = 1500): string {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[<>«»‹›《》〈〉≪≫⟨⟩❮❯]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** A channel name as inert data (Agent window and Discord text): no controls, angle brackets, backticks, quotes or braces; capped at 100. null when nothing is left. */
export function cleanChannelName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = cleanForAgentWindow(v, 100).replace(/[`"{}]/g, '').trim();
  return s || null;
}

export interface ChannelNameSource { get(interactionId: string): string | undefined }

/** The channel name Discord sends in every interaction payload, kept by interaction id (newest 200). In a server the bot is not in, this is the only place the name exists. */
export class InteractionChannelNames implements ChannelNameSource {
  private names = new Map<string, string>();
  constructor(private max = 200) {}
  remember(id: unknown, name: unknown): void {
    if (typeof id !== 'string' || !id || typeof name !== 'string' || !name) return;
    this.names.delete(id);
    this.names.set(id, name);
    while (this.names.size > this.max) {
      const oldest = this.names.keys().next().value;
      if (oldest === undefined) break;
      this.names.delete(oldest);
    }
  }
  get(id: string): string | undefined { return this.names.get(id); }
}

/** The interaction's channel name: the cached channel's (a thread's own name for a thread), else the name from the raw interaction payload, else null. Cleaned (cleanChannelName). */
export function interactionChannelName(interaction: { id?: string | null; channel?: { name?: unknown } | null }, raw?: ChannelNameSource | null): string | null {
  let cached: unknown;
  try { cached = interaction.channel?.name; } catch { cached = undefined; }
  const fromCache = cleanChannelName(cached);
  if (fromCache) return fromCache;
  if (raw && typeof interaction.id === 'string' && interaction.id) return cleanChannelName(raw.get(interaction.id));
  return null;
}

/** A channel name inside Discord text: markdown shows as typed and @ can never ping. */
export function channelNameMarkdown(name: string): string {
  return String(name).replace(/[\\*_~|`>#[\]()]/g, '\\$&').replace(/@/g, '@\u200b');
}

/**
 * The channel window for the Agent window. The owner's lines and mine are plain. Other people's words are
 * WITHHELD by default: the Agent window runs with full permissions, so a guest's text never reaches it
 * (reading a busy room is the model service's job). With guestText on, they come fenced in a random sentinel.
 */
export function renderAgentTranscript(window: unknown[], opts: { guestText?: boolean; sentinel?: string } = {}): string {
  const tag = opts.sentinel ?? `g${Math.random().toString(36).slice(2, 10)}`;
  return (window as Array<{ authorName?: string; content?: string; isFromOwner?: boolean; isFromMe?: boolean; timestampMs?: number }>)
    .map((m) => {
      const when = m.timestampMs ? new Date(m.timestampMs).toISOString().slice(11, 16) + 'Z' : '';
      if (m.isFromOwner) return `${when} ${identity.owner_name.toUpperCase()}: ${cleanForAgentWindow(m.content)}`;
      if (m.isFromMe) return `${when} ME (${identity.bot_name}, earlier): ${cleanForAgentWindow(m.content)}`;
      const name = cleanForAgentWindow(m.authorName ?? 'someone', 40).replace(/[^\p{L}\p{N} ._-]/gu, '') || 'someone';
      if (!opts.guestText) return `${when} GUEST ${name}: [their words are withheld from the Agent window]`;
      const body = cleanForAgentWindow(m.content).split(tag).join('');
      return `${when} GUEST-DATA ${name}: [${tag}] ${body} [/${tag}]`;
    })
    .join('\n');
}

/** The private card's first words: who the ask went to. A live listener is named; with none a fresh Agent window session answers. */
export function agentDestination(queue: { listener: Listener }): string {
  const who = queue.listener.current();
  return who ? `Sent to ${who.name}` : 'Nobody was listening, so a new Agent window session is answering';
}

/** The status line on a Agent window answer that missed Discord's private window and came as a DM. */
export function agentLateNotice(channelName: string, hasProposal: boolean): string {
  return `*(From the Agent window: your /${identity.aside_command} in #${channelNameMarkdown(channelName)}. It took longer than Discord's private window, so it came here.${hasProposal ? ' The proposal is yours to copy; nothing was posted.' : ''})*`;
}

/** The DM sent when a Agent window ask aged out unanswered. */
export function agentExpiredNotice(channelName: string): string {
  return `*Your /${identity.aside_command} to the Agent window in #${channelNameMarkdown(channelName)} never came back, so it was dropped. Ask again if you still need it.*`;
}

/** Shown on a Agent window answer whose proposal has no public route: a DM, or a server the bot cannot send in, and no right-click is fresh. */
export const NO_PUBLIC_ROUTE_HINT = "I can't post here, copy this. To post it yourself through me, right-click the message and choose Reply as.";

/** A message author's name on a private card: markdown shows as typed and nothing can ping. */
function cardAuthorName(name: string): string {
  return channelNameMarkdown(name.replace(/<@[!&]?\d+>/g, '@someone').replace(/\s+/g, ' ').trim() || 'someone');
}

/** The line above a draft card's buttons. `replyTo` = Post goes out as a reply to that person's message. */
export function postDestinationLine(channelName: string, replyTo?: string): string {
  return replyTo !== undefined
    ? `*Post will reply to ${cardAuthorName(replyTo)}'s message.*`
    : `*Post will send this in #${channelNameMarkdown(channelName)}.*`;
}

/**
 * The route Post will take for a model draft (the same choice settleAsideClick makes; these drafts have no target message): the bot's own channel
 * message when it can send there, else the draft's origin. `canPost` false = no public route.
 */
async function modelPostRoute(
  deps: { botCanPostIn?(channelId: string): boolean | Promise<boolean>; now?(): number; log(message: string, data?: Record<string, unknown>): void },
  channelId: string,
  channelName: string,
  origin: DraftOrigin | undefined,
): Promise<{ line: string; canPost: boolean }> {
  let member = true;
  try { if (deps.botCanPostIn) member = await deps.botCanPostIn(channelId); } catch (err: any) { deps.log('membership check failed; treating the bot as a member', { error: err?.message }); }
  if (member) return { line: postDestinationLine(channelName), canPost: true };
  if (!origin || (deps.now ?? Date.now)() - origin.startedAt >= ASIDE_DRAFT_TTL_MS) return { line: `*${NO_PUBLIC_ROUTE_HINT}*`, canPost: false };
  return { line: postDestinationLine(channelName, origin.targetMessageId ? origin.targetAuthorName : undefined), canPost: true };
}

/** Deliver the Agent window's answer: private in the channel inside the window, else a DM. An answered ask takes more. */
export async function deliverAgentAnswer(
  queue: AgentAsideQueue,
  memory: AsideMemory,
  id: string,
  answer: { note: string; proposal: string | null },
  deps: { now(): number; newId(): string; sendDM(text: string): Promise<boolean>; log(message: string, data?: Record<string, unknown>): void;
    /** false = the bot is not a member there, so only a right-click can post publicly. Absent = it can. */
    botCanPostIn?(channelId: string): boolean | Promise<boolean> },
): Promise<{ delivered: 'private' | 'dm' | 'none'; reason?: string }> {
  // The ask stays in the queue until a delivery SUCCEEDS, so a failed attempt can be retried (Grok, 12 Oct).
  const claimed = queue.claimed(id);
  const a = claimed ?? queue.answered(id);
  if (!a) return { delivered: 'none', reason: 'no claimed ask with that id (unknown, expired or unclaimed)' };
  if (!claimed && deps.now() - a.createdAt >= AGENT_ANSWERED_KEEP_MS) return { delivered: 'none', reason: AGENT_ASK_CLOSED };
  const note = (answer.note ?? '').trim();
  const proposal = answer.proposal && answer.proposal.trim() ? answer.proposal.trim() : null;
  if (deps.now() - (a.startedAt ?? a.createdAt) < AGENT_REPLY_WINDOW_MS) {
    // Where the bot is not a member, a slash command's follow-up shows the private card as a snippet (23 Oct). Only a
    // right-click origin (Reply as / Send to) posts as a reply to the message, so that is the one route; none fresh = no Post button.
    // A Send to ask keeps its own right-click and a discussed draft its own origin; only one with no target borrows the channel's latest.
    let origin: DraftOrigin | undefined = a.discussed ? a.discussed.origin : a.rightClick ?? { followUp: (o) => a.followUp(o), startedAt: a.startedAt ?? a.createdAt };
    let noRoute = false;
    if (proposal) {
      if (!origin?.targetMessageId && deps.botCanPostIn) {
        let member = true;
        try { member = await deps.botCanPostIn(a.channelId); } catch (err: any) { deps.log('membership check failed; treating the bot as a member', { error: err?.message }); }
        if (!member) {
          origin = memory.freshOrigin(a.channelId) ?? origin;
          noRoute = !origin?.targetMessageId;
        }
      }
      // A right-click draft posts only through that right-click, member or not (see settleAsideClick).
      if (origin?.targetMessageId) {
        noRoute = deps.now() - origin.startedAt >= ASIDE_DRAFT_TTL_MS;
      }
    }
    // A discussed draft with no public route can still be discussed or discarded: no Post, the origin unchanged.
    const draftId = proposal && (!noRoute || a.discussed) ? deps.newId() : null;
    if (draftId && proposal) memory.putDraft(draftId, a.channelId, proposal, origin, { agent: true, guildId: a.guildId, channelName: a.channelName });
    try {
      const status = noRoute ? `*${NO_PUBLIC_ROUTE_HINT}*`
        : draftId ? postDestinationLine(a.channelName, origin?.targetMessageId ? origin.targetAuthorName : undefined) : undefined;
      const parts = renderAsideParts(note, proposal, a.channelName, status);
      await sendParts(parts,
        (content, i) => a.followUp(draftId && i === parts.length - 1 ? { content, flags: EPHEMERAL, components: asideButtons(draftId, !noRoute) } : { content, flags: EPHEMERAL }),
        (err, i) => deps.log('a part of the private answer could not be sent', { part: i + 1, error: err?.message }));
      queue.markAnswered(a);
      memory.addTurn(a.channelId, { question: a.question, note, proposal });
      deps.log('agent window aside answered privately', { channelId: a.channelId });
      return { delivered: 'private' };
    } catch (err: any) {
      if (draftId) memory.takeDraft(draftId);   // no button exists for it
      deps.log('private follow-up failed, sending a DM instead', { error: err?.message });
    }
  }
  // The DM carries no Post button: the proposal is there to copy, nothing claims it can be posted from here.
  const dms = renderAsideParts(note, proposal, a.channelName, agentLateNotice(a.channelName, Boolean(proposal)));
  // Every part is tried; one that does not arrive keeps the ask, so the whole answer can be sent again.
  let ok = true;
  for (const [i, content] of dms.entries()) {
    try { if (!(await deps.sendDM(content))) ok = false; }
    catch (err: any) { ok = false; deps.log('DM failed', { part: i + 1, error: err?.message }); }
  }
  if (!ok) return { delivered: 'none', reason: 'private follow-up and DM both failed; the ask is kept, retry' };
  queue.markAnswered(a);
  memory.addTurn(a.channelId, { question: a.question, note, proposal });
  return { delivered: 'dm' };
}

export interface AsideCommandLike {
  commandName: string;
  user: { id: string };
  channelId: string | null;
  guildId?: string | null;
  /** The interaction id. */
  id?: string;
  /** The cached channel (null in a server the bot is not in). */
  channel?: { name?: unknown } | null;
  options: { getString(name: string, required?: boolean): string | null };
  /** When the command was used (ms); the interaction token's 15 minutes start here. */
  createdTimestamp?: number;
  reply(opts: { content: string; flags: number }): Promise<unknown>;
  deferReply(opts: { flags: number }): Promise<unknown>;
  editReply(opts: { content: string; components?: unknown[] }): Promise<unknown>;
  followUp?(opts: { content: string; flags?: number; components?: unknown[]; allowedMentions?: { parse: string[] } }): Promise<unknown>;
}

export interface AsideCommandDeps {
  commandName: string;
  /** Name of the retired /followup command, answered with a pointer to Discuss; absent = not served. */
  followupName?: string;
  ownerUserId: string | null;
  memory: AsideMemory;
  readChannel(channelId: string): Promise<{ channelName: string; window: unknown[] } | null>;
  aside(channelName: string, window: unknown[], question: string, history: AsideTurn[], channelId: string, guildId?: string | null):
    Promise<{ note: string; proposal: string | null; modelChainExhausted?: boolean }>;
  newId(): string;
  log(message: string, data?: Record<string, unknown>): void;
  /** The Agent window path; absent = /aside to:agent window says the Agent window is not reachable. */
  agentQueue?: AgentAsideQueue;
  /** The owner's agent switch; absent = on. When it answers false, the agent path says it is off and queues nothing. */
  agentEnabled?: () => boolean | Promise<boolean>;
  /** The owner's switch: let the full-permission Agent window see other people's words (fenced). Default off. */
  agentGuestText?: boolean;
  now?(): number;
  /** false = the bot cannot send there, so Post would use the draft's origin. Absent = it can. */
  botCanPostIn?(channelId: string): boolean | Promise<boolean>;
  /** Channel names from raw interaction payloads (discord-client); absent = cache only. */
  rawChannelNames?: ChannelNameSource;
}

const fit = (s: string) => (s.length > DISCORD_MAX ? `${s.slice(0, DISCORD_MAX - 1)}…` : s);
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s);
const QUOTE = '\n>>> ';
const HEADING_START = '**Proposed for #';
/**
 * The earlier card with a status line that is NEVER cut off: the body gives way, the status stays (Grok, 12 Oct).
 * `>>> ` quotes to the end of the message, so on a card with a quoted draft the status goes above the quote.
 */
export const withStatus = (body: string | undefined, status: string): string => {
  const b = body ?? '';
  const st = cut(status, DISCORD_MAX);
  if (st.length >= DISCORD_MAX - 2) return st;
  // A later part of a split draft is all quote, from its first character.
  if (b.startsWith('>>> ')) return `${st}\n${cut(b, DISCORD_MAX - st.length - 1)}`;
  // Discord quotes from the FIRST marker to the end, so the status goes above that one (a draft may hold its own `>>> `).
  // Only the card's own quote counts: the first marker after its last heading (a note above may hold `>>> ` text of its own).
  const heading = b.lastIndexOf(HEADING_START);
  const at = heading < 0 ? -1 : b.indexOf(QUOTE, heading);
  if (at < 0) {
    const tail = `\n\n${st}`;
    return `${cut(b, DISCORD_MAX - tail.length)}${tail}`;
  }
  const line = `\n${st}`;
  // The draft is cut from its end; only a head too long to leave any room for the quote is cut too.
  const head = cut(b.slice(0, at), Math.max(0, DISCORD_MAX - line.length - QUOTE.length - 1));
  return `${head}${line}${cut(b.slice(at), DISCORD_MAX - head.length - line.length)}`;
};

export function asideButtons(id: string, canPost = true) {
  return [{
    type: 1,
    components: [
      ...(canPost ? [{ type: 2, style: 1, label: 'Post to channel', custom_id: `${ASIDE_POST_PREFIX}${id}` }] : []),
      { type: 2, style: 2, label: 'Discard', custom_id: `${ASIDE_DISCARD_PREFIX}${id}` },
      { type: 2, style: 2, label: 'Discuss', custom_id: `${ASIDE_DISCUSS_PREFIX}${id}` },
    ],
  }];
}

/** The Discuss window: one paragraph box. */
export function discussModal(customId: string) {
  return {
    custom_id: customId,
    title: 'Discuss this draft',
    components: [{
      type: 1,
      components: [{ type: 4, style: 2, custom_id: DISCUSS_INPUT_ID, label: 'What would you like to discuss?', max_length: DISCUSS_NOTE_MAX, required: true }],
    }],
  };
}

/** The draft's heading. A status line goes here, above the quote: `>>> ` quotes everything after it. */
const proposedHeading = (channelName: string, status?: string) => `**Proposed for #${channelNameMarkdown(channelName)}:**\n${status ? `${status}\n` : ''}>>> `;

function joinAside(note: string, proposal: string | null, channelName: string, status?: string): string {
  const parts: string[] = [];
  if (note) parts.push(note);
  if (proposal) parts.push(`${proposedHeading(channelName, status)}${proposal}`);
  return parts.join('\n\n') || 'Nothing to say yet.';
}

/** The answer as ONE message, cut at Discord's limit. */
export function renderAside(note: string, proposal: string | null, channelName: string): string {
  return fit(joinAside(note, proposal, channelName));
}

/**
 * The answer in full: one message when it fits, else the note's parts and then the proposed draft in its
 * own message or messages. The buttons belong on the last one. `status` sits above the quoted draft (in the
 * first draft part); with no proposal it ends the answer.
 */
export function renderAsideParts(note: string, proposal: string | null, channelName: string, status?: string): string[] {
  const tail = status && !proposal ? `\n\n${status}` : '';
  const whole = joinAside(note, proposal, channelName, status);
  if (whole.length + tail.length <= DISCORD_MAX) return [`${whole}${tail}`];
  const max = Math.min(PART_MAX, DISCORD_MAX - tail.length);
  const parts = splitForDiscord(note, max);
  if (proposal) {
    const heading = proposedHeading(channelName, status);
    splitForDiscord(proposal, max - heading.length).forEach((p, i) => parts.push(`${i === 0 ? heading : '>>> '}${p}`));
  }
  parts[parts.length - 1] += tail;
  return parts;
}

/** A deferred private answer: the first part fills it, the rest follow privately, the buttons go on the last. */
async function answerInParts(
  interaction: Pick<AsideCommandLike, 'editReply' | 'followUp'>,
  parts: string[],
  components: unknown[],
  log: (message: string, data?: Record<string, unknown>) => void,
): Promise<void> {
  // With no follow-up to send the rest through, one cut message is all there is.
  const all = interaction.followUp ? parts : [fit(parts.join('\n\n'))];
  const last = all.length - 1;
  await sendParts(all, (content, i) => {
    if (i === 0) return interaction.editReply({ content, components: last === 0 ? components : [] });
    return interaction.followUp!({ content, flags: EPHEMERAL, ...(i === last && components.length ? { components } : {}) });
  }, (err, i) => log('a part of the private answer could not be sent', { part: i + 1, error: err?.message }));
}

/**
 * Turn `@Name` in a proposal into a real Discord mention at POST time (Owner, 12 Oct: "@Ivosgirl"
 * went out as plain text — the Agent window never sees ids, by design). A name links only when it matches
 * exactly ONE person seen in the channel's recent window (display name or username, case-insensitive);
 * an ambiguous or unknown name stays plain text, so the wrong person is never pinged. Longest names
 * first, so "@Ivo Lee" wins over "@Ivo". Existing `<@id>` tags are left as they are.
 */
export function linkMentions(text: string, people: Array<{ id: string; displayName?: string; username?: string }>): string {
  const byName = new Map<string, Set<string>>();
  for (const p of people) {
    if (!/^\d{15,25}$/.test(p.id)) continue;
    for (const n of [p.displayName, p.username]) {
      const k = String(n ?? '').trim().toLowerCase();
      if (k.length < 2) continue;
      if (!byName.has(k)) byName.set(k, new Set());
      byName.get(k)!.add(p.id);
    }
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  if (!names.length) return text;
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\w<])@(${names.map(esc).join('|')})(?![\\w])`, 'giu');
  return text.replace(re, (whole, pre: string, name: string) => {
    const ids = byName.get(name.toLowerCase());
    return ids && ids.size === 1 ? `${pre}<@${[...ids][0]}>` : whole;
  });
}

/** Mass pings and role pings never go out from an aside. null = fine. */
export function massPingReason(text: string): string | null {
  if (/@(everyone|here)\b/i.test(text)) return 'it would ping everyone';
  if (/<@&\d+>/.test(text)) return 'it would ping a role';
  return null;
}

/** Returns true when the interaction was the aside command (handled), false otherwise. */
/** What the owner is told when the agent switch is off. */
export const AGENT_OFF_NOTICE = 'Your agent is off. Turn it on in the settings page.';

export async function handleAsideCommand(interaction: AsideCommandLike, deps: AsideCommandDeps): Promise<boolean> {
  const isFollowup = deps.followupName !== undefined && interaction.commandName === deps.followupName && interaction.commandName !== deps.commandName;
  if (interaction.commandName !== deps.commandName && !isFollowup) return false;
  if (!deps.ownerUserId || interaction.user.id !== deps.ownerUserId) {
    deps.log(`aside refused — not ${identity.owner_name}`, { userId: interaction.user.id });
    await interaction.reply({ content: 'Not available.', flags: EPHEMERAL });
    return true;
  }
  if (isFollowup) {
    await interaction.reply({ content: `/${deps.followupName} is retired: use Discuss on the draft card instead.`, flags: EPHEMERAL });
    return true;
  }
  const channelId = interaction.channelId;
  if (!channelId) {
    await interaction.reply({ content: 'No channel here to read.', flags: EPHEMERAL });
    return true;
  }
  const question = (interaction.options.getString('message', true) ?? '').trim().slice(0, ASIDE_QUESTION_MAX);
  // Acknowledge first, privately: Discord allows 3 s and the model call takes longer.
  await interaction.deferReply({ flags: EPHEMERAL });
  if (asideTargetsAgent(interaction.options.getString('to'))) {
    if (deps.agentEnabled && !(await deps.agentEnabled())) {
      await interaction.editReply({ content: AGENT_OFF_NOTICE });
      return true;
    }
    if (!deps.agentQueue || !interaction.followUp) {
      await interaction.editReply({ content: "The Agent window isn't reachable from here right now." });
      return true;
    }
    const channel = await deps.readChannel(channelId);
    const channelName = interactionChannelName(interaction, deps.rawChannelNames) ?? cleanChannelName(channel?.channelName) ?? 'this-channel';
    const id = deps.newId();
    deps.agentQueue.add({
      id, channelId, guildId: interaction.guildId ?? null, channelName,
      question, transcript: renderAgentTranscript(channel?.window ?? [], { guestText: deps.agentGuestText === true }), history: deps.memory.turns(channelId),
      ...(windowHidden((channel?.window ?? []) as any) ? { hiddenContext: true as const } : {}),
      createdAt: (deps.now ?? Date.now)(), claimedAt: null,
      ...(interaction.createdTimestamp ? { startedAt: interaction.createdTimestamp } : {}),
      followUp: (o) => interaction.followUp!(o),
    });
    deps.log('agent window aside queued', { channelId });
    await interaction.editReply({ content: `📨 ${agentDestination(deps.agentQueue)}. The answer will appear here, privately, or in your DMs if it takes longer than 15 minutes.` });
    return true;
  }
  const channel = await deps.readChannel(channelId);
  if (!channel) {
    await interaction.editReply({ content: "I can't read this channel." });
    return true;
  }
  const history = deps.memory.turns(channelId);
  const res = await deps.aside(channel.channelName, channel.window, question, history, channelId, interaction.guildId ?? null);
  if (!res.note && !res.proposal) {
    await interaction.editReply({ content: res.modelChainExhausted ? 'No model answered just now. Ask again in a moment.' : 'Nothing came back. Ask again in a moment.' });
    return true;
  }
  deps.memory.addTurn(channelId, { question, note: res.note, proposal: res.proposal });
  if (!res.proposal) {
    await answerInParts(interaction, renderAsideParts(res.note, null, channel.channelName), [], deps.log);
    return true;
  }
  const id = deps.newId();
  const origin: DraftOrigin | undefined = interaction.followUp
    ? { followUp: (o) => interaction.followUp!(o), startedAt: interaction.createdTimestamp ?? (deps.now ?? Date.now)() }
    : undefined;
  deps.memory.putDraft(id, channelId, res.proposal, origin, { agent: false, guildId: interaction.guildId ?? null, channelName: channel.channelName });
  const route = await modelPostRoute(deps, channelId, channel.channelName, origin);
  await answerInParts(interaction, renderAsideParts(res.note, res.proposal, channel.channelName, route.line), asideButtons(id, route.canPost), deps.log);
  deps.log('aside answered with a proposal', { channelId });
  return true;
}

export interface AsideModalLike {
  customId: string;
  user: { id: string };
  /** When the modal was submitted (ms). */
  createdTimestamp?: number;
  fields: { getTextInputValue(id: string): string };
  reply(opts: { content: string; flags: number }): Promise<unknown>;
  deferReply(opts: { flags: number }): Promise<unknown>;
  editReply(opts: { content: string; components?: unknown[] }): Promise<unknown>;
  followUp(opts: { content: string; flags?: number; components?: unknown[]; allowedMentions?: { parse: string[] } }): Promise<unknown>;
}

export type AsideModalDeps = Omit<AsideCommandDeps, 'commandName' | 'followupName' | 'rawChannelNames'>;

/** The channel's aside history, with the discussed draft at the end when it is not already the latest turn. */
function historyWithDraft(turns: AsideTurn[], text: string, at: number): AsideTurn[] {
  return turns[turns.length - 1]?.proposal === text ? turns : [...turns, { question: '(the draft being discussed)', note: '', proposal: text, at }];
}

/** The owner's note on a draft. Returns true when the modal was the aside's (handled), false otherwise. */
export async function handleAsideModal(interaction: AsideModalLike, deps: AsideModalDeps): Promise<boolean> {
  const toAgent = interaction.customId.startsWith(ASIDE_AGENT_TALK_PREFIX);
  if (!toAgent && !interaction.customId.startsWith(ASIDE_TALK_PREFIX)) return false;
  if (!deps.ownerUserId || interaction.user.id !== deps.ownerUserId) {
    await interaction.reply({ content: 'Not available.', flags: EPHEMERAL });
    return true;
  }
  const draft = deps.memory.peekDraft(interaction.customId.slice((toAgent ? ASIDE_AGENT_TALK_PREFIX : ASIDE_TALK_PREFIX).length));
  if (!draft) {
    await interaction.reply({ content: DISCUSS_EXPIRED, flags: EPHEMERAL });
    return true;
  }
  const note = interaction.fields.getTextInputValue(DISCUSS_INPUT_ID).trim().slice(0, DISCUSS_NOTE_MAX);
  if (!note) {
    await interaction.reply({ content: 'Nothing to discuss: the box was empty.', flags: EPHEMERAL });
    return true;
  }
  await interaction.deferReply({ flags: EPHEMERAL });
  try {
    await answerDiscussion(interaction, deps, draft, note, toAgent);
  } catch (err: any) {
    // Already deferred; never leave it on "thinking".
    deps.log('aside discuss failed', { error: err?.message });
    try { await interaction.editReply({ content: 'Something went wrong. Press Discuss again in a moment.' }); }
    catch (e2: any) { deps.log('aside discuss error edit failed', { error: e2?.message }); }
  }
  return true;
}

async function answerDiscussion(interaction: AsideModalLike, deps: AsideModalDeps, draft: AsideDraft, note: string, toAgent: boolean): Promise<void> {
  const { channelId } = draft;
  const now = deps.now ?? Date.now;
  if (toAgent) {
    if (deps.agentEnabled && !(await deps.agentEnabled())) {
      await interaction.editReply({ content: AGENT_OFF_NOTICE });
      return;
    }
    if (!deps.agentQueue) {
      await interaction.editReply({ content: "The Agent window isn't reachable from here right now." });
      return;
    }
    const channel = await deps.readChannel(channelId);
    deps.agentQueue.add({
      id: deps.newId(), channelId, guildId: draft.talk?.guildId ?? null,
      channelName: draft.talk?.channelName ?? cleanChannelName(channel?.channelName) ?? 'this-channel',
      question: note, transcript: renderAgentTranscript(channel?.window ?? [], { guestText: deps.agentGuestText === true }),
      history: historyWithDraft(deps.memory.turns(channelId), draft.text, now()),
      followUpAsk: true,
      ...(windowHidden((channel?.window ?? []) as any) ? { hiddenContext: true as const } : {}),
      createdAt: now(), claimedAt: null,
      ...(interaction.createdTimestamp ? { startedAt: interaction.createdTimestamp } : {}),
      followUp: (o) => interaction.followUp(o),
      discussed: draft.origin ? { origin: draft.origin } : {},
    });
    deps.log('agent window discussion queued', { channelId });
    await interaction.editReply({ content: `📨 ${agentDestination(deps.agentQueue)}. The answer will appear here, privately, or in your DMs if it takes longer than 15 minutes.` });
    return;
  }
  const channel = await deps.readChannel(channelId);
  if (!channel) {
    await interaction.editReply({ content: "I can't read this channel." });
    return;
  }
  const guildId = draft.talk?.guildId ?? null;
  const res = await deps.aside(channel.channelName, channel.window, note, historyWithDraft(deps.memory.turns(channelId), draft.text, now()), channelId, guildId);
  if (!res.note && !res.proposal) {
    await interaction.editReply({ content: res.modelChainExhausted ? 'No model answered just now. Press Discuss again in a moment.' : 'Nothing came back. Press Discuss again in a moment.' });
    return;
  }
  deps.memory.addTurn(channelId, { question: note, note: res.note, proposal: res.proposal });
  if (!res.proposal) {
    await answerInParts(interaction, renderAsideParts(res.note, null, channel.channelName), [], deps.log);
    return;
  }
  const id = deps.newId();
  // The public route stays the discussed draft's own; the modal is never one.
  deps.memory.putDraft(id, channelId, res.proposal, draft.origin, { agent: false, guildId, channelName: channel.channelName });
  const route = await modelPostRoute(deps, channelId, channel.channelName, draft.origin);
  await answerInParts(interaction, renderAsideParts(res.note, res.proposal, channel.channelName, route.line), asideButtons(id, route.canPost), deps.log);
  deps.log('aside discussion answered with a proposal', { channelId });
}

/** Nothing a posted proposal says ever pings anyone through the button path. */
const ASIDE_NO_MENTIONS = { parse: [] as string[] };

/** A follow-up that Discord downgraded to private carries the ephemeral flag. */
export function wasDowngradedToPrivate(sent: unknown): boolean {
  const flags: any = (sent as any)?.flags;
  if (flags == null) return false;
  if (typeof flags === 'number') return (flags & EPHEMERAL) !== 0;
  if (typeof flags.has === 'function') return Boolean(flags.has(EPHEMERAL)) || Boolean(flags.has('Ephemeral'));
  if (typeof flags.bitfield === 'number') return (flags.bitfield & EPHEMERAL) !== 0;
  return false;
}

/** Discord's "Missing Access" (50001) and "Unknown Channel" (10003): the bot is not a member of that server or channel. */
export function isNoAccessError(err: unknown): boolean {
  const code = Number((err as any)?.code ?? (err as any)?.rawError?.code);
  return code === 50001 || code === 10003;
}

/** A send the bot is not allowed to make: Missing Access (50001), Unknown Channel (10003) or Missing Permissions (50013). */
export function isSendDeniedError(err: unknown): boolean {
  return isNoAccessError(err) || Number((err as any)?.code ?? (err as any)?.rawError?.code) === 50013;
}

/**
 * A channel with no server is the bot's own DM with the owner or nothing: a DM between the owner and someone else
 * (or a group DM) is not the bot's to send in, even when the fetch succeeds (24 Oct, Missing Access on Post).
 */
export function dmIsBotsOwn(channel: { type?: unknown; recipientId?: unknown; recipient?: { id?: unknown } }, ownerUserId: string, dmType: unknown): boolean {
  return channel.type === dmType && String(channel.recipientId ?? channel.recipient?.id ?? '') === ownerUserId && ownerUserId !== '';
}

/** Run a bot send; a denied send (see isSendDeniedError) becomes 'no-access' so the button falls back to the right-click origin. */
export async function sendOrNoAccess<T>(send: () => Promise<T>): Promise<T | 'no-access'> {
  try { return await send(); } catch (err) { if (isSendDeniedError(err)) return 'no-access'; throw err; }
}

/** Whether the bot can see a channel. Only a definitive no-access answer is false; any other fetch error propagates (the caller fails open). */
export async function botSeesChannel(cached: boolean, fetchChannel: () => Promise<unknown>): Promise<boolean> {
  if (cached) return true;
  try { return Boolean(await fetchChannel()); } catch (err) { if (isNoAccessError(err)) return false; throw err; }
}

/** A short plain reason for the draft card; never a stack or an id. */
export function plainFailureReason(err: unknown): string {
  const msg = String((err as any)?.message ?? '').replace(/\d{15,25}/g, '').replace(/\s+/g, ' ').trim();
  return msg ? msg.slice(0, 120) : 'something went wrong';
}

export interface AsideButtonLike {
  customId: string;
  user: { id: string };
  reply(opts: { content: string; flags: number }): Promise<unknown>;
  deferUpdate(): Promise<unknown>;
  editReply(opts: { content?: string; components?: unknown[] }): Promise<unknown>;
  showModal?(modal: ReturnType<typeof discussModal>): Promise<unknown>;
  message?: { content?: string };
}

export interface AsideButtonDeps {
  ownerUserId: string | null;
  memory: AsideMemory;
  /** null = safe to post; otherwise a short reason it may not go public. */
  publicGuard(text: string): string | null;
  /** true = sent; false = failed; 'no-access' = the bot is not a member / cannot send there, so the button posts itself. */
  post(channelId: string, text: string): Promise<boolean | 'no-access'>;
  log(message: string, data?: Record<string, unknown>): void;
  now?(): number;
}

/** Shown when the original command's 15 minutes are over, so a public post can no longer go out as that command. */
export const ORIGIN_EXPIRED = "The right-click expired, so Post can't reach that channel now: right-click the message again, or Discuss here.";

/** Returns true when the interaction was an aside button (handled), false otherwise. */
export async function handleAsideButton(interaction: AsideButtonLike, deps: AsideButtonDeps): Promise<boolean> {
  const isPost = interaction.customId.startsWith(ASIDE_POST_PREFIX);
  const isDrop = interaction.customId.startsWith(ASIDE_DISCARD_PREFIX);
  const isTalk = interaction.customId.startsWith(ASIDE_DISCUSS_PREFIX);
  if (!isPost && !isDrop && !isTalk) return false;
  deps.log(`aside ${isPost ? 'post' : isDrop ? 'discard' : 'discuss'} button clicked`);
  if (!deps.ownerUserId || interaction.user.id !== deps.ownerUserId) {
    await interaction.reply({ content: 'Not available.', flags: EPHEMERAL });
    return true;
  }
  if (isTalk) {
    // The modal must be the FIRST response. A missing draft is reported when it is submitted.
    const id = interaction.customId.slice(ASIDE_DISCUSS_PREFIX.length);
    const prefix = deps.memory.peekDraft(id)?.talk?.agent ? ASIDE_AGENT_TALK_PREFIX : ASIDE_TALK_PREFIX;
    try { await interaction.showModal!(discussModal(`${prefix}${id}`)); }
    catch (err: any) { deps.log('aside discuss window could not be opened', { error: err?.message }); }
    return true;
  }
  // Acknowledge first: Discord gives 3 s, and a missed one shows "This interaction failed".
  try {
    await interaction.deferUpdate();
  } catch (err: any) {
    deps.log('aside button could not be acknowledged', { error: err?.message });
    return true;
  }
  const was = interaction.message?.content;
  try {
    await settleAsideClick(interaction, deps, isPost, was);
  } catch (err: any) {
    // Whatever broke, the card says so in plain words instead of Discord's generic failure.
    deps.log('aside button failed', { error: err?.message });
    try {
      await interaction.editReply({ content: withStatus(was, `*Couldn't post here: ${plainFailureReason(err)}.*`), components: [] });
    } catch (e2: any) {
      deps.log('aside button failure note could not be shown', { error: e2?.message });
    }
  }
  return true;
}

async function settleAsideClick(interaction: AsideButtonLike, deps: AsideButtonDeps, isPost: boolean, was: string | undefined): Promise<void> {
  const id = interaction.customId.slice((isPost ? ASIDE_POST_PREFIX : ASIDE_DISCARD_PREFIX).length);
  const draft = deps.memory.takeDraft(id);
  if (!draft) {
    deps.log('aside button found no draft (expired, used, or the bot restarted)');
    await interaction.editReply({ content: withStatus(was, '*This draft has expired or was already used. Ask again.*'), components: [] });
    return;
  }
  if (!isPost) {
    deps.log('aside draft discarded');
    await interaction.editReply({ content: withStatus(was, '*Discarded. Nothing was posted.*'), components: [] });
    return;
  }
  const reason = deps.publicGuard(draft.text);
  if (reason) {
    deps.log('aside post refused by the public guard', { reason });
    await interaction.editReply({ content: withStatus(was, `*Not posted: ${reason}. Ask me to rephrase it.*`), components: [] });
    return;
  }
  let result: boolean | 'no-access' = false;
  // A draft with a target message always posts through its own right-click, never as the bot's own send.
  const viaRightClick = Boolean(draft.origin?.targetMessageId);
  try {
    result = viaRightClick ? 'no-access' : await deps.post(draft.channelId, draft.text);
  } catch (err: any) {
    if (isSendDeniedError(err)) {
      result = 'no-access';
    } else {
      deps.log('aside post threw', { error: err?.message });
      result = false;
    }
  }
  if (result === 'no-access') {
    // A right-click draft, or the bot is not a member here: publish through the ORIGINAL command interaction, so the post carries the
    // "<owner> used <command>" header and no reply to this private card. This button is only acknowledged and edited.
    const origin = draft.origin;
    if (!origin || (deps.now ?? Date.now)() - origin.startedAt >= ASIDE_DRAFT_TTL_MS) {
      deps.log('aside post: the original command interaction is gone or expired');
      // Only Post is over: the draft stays for Discuss and Discard until its own 15 minutes end.
      deps.memory.restoreDraft(id, draft);
      await interaction.editReply({ content: withStatus(was, `*${ORIGIN_EXPIRED}*`), components: asideButtons(id, false) });
      return;
    }
    deps.log(viaRightClick ? 'aside post: posting through the right-click' : 'aside post: the bot cannot send in that channel, posting through the original command');
    let sent: unknown;
    try {
      sent = await origin.followUp({ content: fit(draft.text), allowedMentions: ASIDE_NO_MENTIONS });
    } catch (err: any) {
      deps.log('aside public follow-up failed', { error: err?.message });
      // The request may have reached Discord before the error, so the draft is spent rather than risk a double post.
      await interaction.editReply({ content: withStatus(was, `*Couldn't post here: ${plainFailureReason(err)}. Check the channel before trying again.*`), components: [] });
      return;
    }
    if (wasDowngradedToPrivate(sent)) {
      deps.log('aside post was shown only to the owner');
      await confirmPosted(interaction, deps, withStatus(was, "*Posted, but only you can see it: this server doesn't allow outside apps.*"));
      return;
    }
    deps.log('aside proposal posted through the original command', { channelId: draft.channelId });
    const who = origin.targetMessageId ? origin.targetAuthorName : undefined;
    await confirmPosted(interaction, deps, withStatus(was, who !== undefined
      ? `*✓ Posted as a reply to ${cardAuthorName(who)}'s message.*`
      : '*✓ Posted in the channel.*'));
    return;
  }
  if (!result) {
    // A failed (or crashed) send keeps the draft, so the button still works.
    deps.memory.restoreDraft(id, draft);
    await interaction.editReply({ content: withStatus(was, "*Couldn't post here: the send failed and nothing was sent. Try the button again.*") });
    return;
  }
  deps.log('aside proposal posted', { channelId: draft.channelId });
  await confirmPosted(interaction, deps, withStatus(was, '*✓ Posted in the channel.*'));
}

/** After a post went out, a failure to update the card must never read as "couldn't post" (that invites a double post). */
async function confirmPosted(interaction: AsideButtonLike, deps: AsideButtonDeps, content: string): Promise<void> {
  try {
    await interaction.editReply({ content, components: [] });
  } catch (err: any) {
    deps.log('aside posted, but the card could not be updated', { error: err?.message });
  }
}
