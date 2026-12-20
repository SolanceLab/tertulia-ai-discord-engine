# Changelog

## 2.4.4

- Changed: the Docker image moves from Node 22.23.4 to Node 26.15.1. The bot's behaviour does not change. If you run it outside Docker, the minimum stays Node 22.23.4.
- Migration: nothing to set; rebuild the image to pick it up. See [docs/migrating.md](docs/migrating.md).

## 2.4.3

- Fixed: the bot no longer misses a picture when people react quickly after it. Images are now collected from the messages since the bot last spoke, within the newest 8 (was: the newest 3). Once the bot has spoken, nothing before its message is sent to the model again, so a picture is never re-sent after the bot has answered it.
- Migration: nothing to set; see [docs/migrating.md](docs/migrating.md).

## 2.4.2

- Link replies keep the bot's persona: its own persona goes in the prompt, and a custom model provider is asked for its identity text as on an ordinary reply. Private notes, recall and stickers still stay out of any request that carries web content.
- Migration: nothing to set; see [docs/migrating.md](docs/migrating.md).

## 2.4.1

- Changed: "Send to" and "Add to context" now work on any message you pick, including one from a hidden person. Messages gathered around it are still filtered.
- Migration: nothing to set; see [docs/migrating.md](docs/migrating.md).

## 2.4.0

- Added: `discord_hidden_list`, `discord_hide_person` and `discord_unhide_person`, so the connected AI can hide people from its own view and unhide them. They change only the Hidden people list the owner sees on the settings page, and refuse to hide the bot or the owner.
- Fixed: when the bot answers a mention some minutes later, the reply now points at that mention instead of the newest message in the channel.
- Changed: an `onDirectMessage` hook no longer receives messages from hidden people.
- Migration: nothing to set; see [docs/migrating.md](docs/migrating.md).

## 2.3.3

- Changed: when nobody asked, the bot reads only the newest message's own links, so it no longer brings up an older link the room has already seen.
- Changed: the note under a link reply lists only links read for that reply. A reused reading gets one short line, and the "more link(s) not opened" count is gone.
- Changed: the model no longer describes what was read, skipped or not opened, unless the question asks about it.
- Fixed: when someone replies to a message and mentions the bot, the bot now sees which message they replied to (the start of it is quoted), instead of guessing among several messages by the same person.
- Migration: nothing to set; see [docs/migrating.md](docs/migrating.md).

## 2.3.2

- Changed: `/followup` is retired; Discuss on the draft card replaces it. A `/followup` still registered only answers that it is retired; `node scripts/register-aside.mjs --remove-followup` removes it.
- Fixed: on draft cards, "Post will …" and the later "Posted …" lines sit above the quoted draft, so they no longer look like part of it.
- Docs: the README shows speaking in a server the bot isn't in, step by step.
- Migration: nothing to set; see [docs/migrating.md](docs/migrating.md).

## 2.3.1

- Fixed: after a Discuss round, Post still replies to the message you right-clicked (it could point at the private card instead). Missing from the 2.3.1 notes when it shipped.
- Fixed: long private answers arrive in full. When an answer does not fit in one Discord message, it now comes as several private messages in order, with the proposed draft and its buttons in a message of their own after the note. The same applies to the DM sent when an answer is late.
- Changed: your agent can answer the same ask again. Privately with buttons while Discord's private window is open, then by DM, for up to 24 hours.
- New: every draft card says where Post will go, in a line above the buttons.
- Migration: nothing to do; see [docs/migrating.md](docs/migrating.md).

## 2.3.0

- New: a Discuss button on every private draft card (your agent's answers, the model's `/aside` drafts and Reply as), next to Post to channel and Discard. It opens a box for your note; the answer comes back privately, with a revised draft when there is one. The earlier card keeps working until its draft expires.
- Migration: nothing to do, the button appears by itself; see [docs/migrating.md](docs/migrating.md).

## 2.2.1

- Security: `cross-spawn` 7.1.2 and `ws` 8.23.1 in the bot, and the tools server's locked packages updated, for two advisories published this week (a Windows-only command injection in `cross-spawn`; memory exhaustion from unbounded pong replies in `ws`). The package updates change nothing in how the bot behaves.
- New: the bot's own unprompted replies read links too, under the same Read links people post switch. Those replies leave out the persona, private notes, recall and stickers.
- Migration: nothing to do but reinstall; see [docs/migrating.md](docs/migrating.md).

## 2.2.0

- New: the bot can read links. With `link_reading` on for a server (off by default; set it with `{"servers": {"<server id>": {"link_reading": true}}}` with the "Read links people post" switch on each server's card in the settings page, through the settings API, or in the config file), a direct reply opens up to 2 links, from the message being answered and then from the earlier messages of the recent window, newest first: public https pages, public GitHub repositories (README, file list, licence and chosen files at one commit), and the public previews of X and TikTok posts. The reply ends with what was read and skipped, pings nobody and shows no link previews, and is written without the persona, memory recall or stored notes (the recent messages still go with it). While a read link stays in the window, every direct reply there is written this way. A reading is kept in the process while the message holding its link stays in the channel's recent window (6 hours at most, 20 per channel), so a later reply reuses it, marked with the time it was read; it is gone on restart or when the setting is turned off. Nothing is read in a silent channel or a DM. Private and internal addresses are blocked. Optional: `GITHUB_TOKEN` (read-only, public repositories) raises GitHub's request limit. Adds the `@mozilla/readability`, `linkedom` and `undici` dependencies.
- Fixed: the owner's tools can post to, read, search and fetch attachments from announcement channels (before, a send failed with "Failed to send message" and a read came back empty). The bot by itself still never speaks in or reads announcement channels for its own context.
- Migration: no breaking change; link reading stays off until you turn it on for a server. See [docs/migrating.md](docs/migrating.md).

## 2.1.0

- New: wording keys for single phrases inside the presence prompts, set under `identity.text` like `judge.intro`: `presence.balanced_label`, `presence.friend_phrase`, `respond.host_phrase`, `respond.narration_walls`, `draft.private_register` (the last one is used in the private aside's two drafting prompts and in reply-as-the-bot). Defaults are neutral; see the README table.
- Changed: the BALANCED step's default reads "a friend of the server" (was "a friend of the deployment").
- Fixed: the build wrote a deployment's hooks file to `dist/hooks.js`, the same path the engine's own hooks loader compiles to, so the engine could not load. It is now written to `dist/deployment-hooks.js`, and the loader looks there. `TERTULIA_HOOKS_PATH` still wins.
- Migration: no breaking change, nothing to do but rebuild; see [docs/migrating.md](docs/migrating.md).

## 2.0.0

- Changed: neutral names everywhere. Every earlier name below still works: the new name wins, and if only the earlier one is set the engine uses it and logs one warning per process naming the new one (when both are set and differ, the warning says the new one is used). Rename when convenient; the earlier names stay until the next major version.
  - Environment: `CONFIG_PATH` (was `HOUSE_CONFIG_PATH`), `AGENT_ASIDE_GUEST_TEXT` (was `STUDY_ASIDE_GUEST_TEXT`).
  - Files: `discord.config.json` in a `deployment/` folder or `dist/` (was `discord.house.json` in `house/`); the hooks module is `hooks.js` (was `house.hooks.js`; from source `deployment/hooks.ts`, was `house/hooks.ts`).
  - Config keys: `homeServerId` (was `hosServerId`), `ownerOnlyStickerIds` (was `intimateStickerIds`), `quietHoursStickers` (was `curfewStickers`), identity `agent_command` (was `study_command`), `private_tells` (was `intimate_tells`), identity text keys `quiet.*` and `focus.*` (were `curfew.*` and `scene.*`).
  - Plug value `custom` replaces the two built-in hosted plug values, which are no longer read as aliases: see the provider socket below.
  - Context-log value `this_server` (was `house_channels`), in the config, in stored settings and in requests to the settings page.
  - Stored settings (read under the earlier keys, written under the new ones on the next save): `quiet_hours`, `quiet_hours_events`, `quiet_hours_stickers`, `focus`, `focus_sighting`, `agent_window` (were `curfew`, `curfew_events`, `curfew_stickers`, `scene`, `scene_sighting`, `study`); per-server rules `quiet_hours` and `focus` (were `curfew` and `flag`).
  - Aside `to:` values: `model` and `agent` (the earlier `sanctum` and `study` are still accepted).
  - HTTP: the agent-window queue is `/api/aside/agent/*` (was `/api/aside/study/*`; the earlier paths still answer). The settings page's host contract has `getQuietHours` / `setQuietHours`, a `focus` config key, `focus_sightings`, and the label keys `this_server_option`, `quiet_hours_description`, `server_rule_quiet_hours`, `server_rule_focus`; a host that still offers `getCurfew` / `setCurfew`, `scene`, `rules.curfew` / `rules.flag` or the earlier label keys is wrapped automatically.
  - Command line: `node scripts/register-aside.mjs --agent` (was `--study`; the earlier flag still works).
  - Words in the prompts and tool descriptions: the model is no longer told it is in a named community's channel, and the role tools say "home server" instead of naming a community.
- Changed (breaking for installs on the removed values): **one provider socket in the hooks file.** Set a plug in the config file to `custom` and the hooks file supplies it: `modelProvider(opts)`, `settingsStore(opts)` and `contextSink(opts)` return the engine's own `ModelProvider`, `SettingsStore` and memory provider; `auditSink(opts)` (optional) switches the audit-log copy on; a memory provider may carry `flush(rows)` (the context-log sink) and `readJournal(limit)` (the journal). The hooks file is found through `TERTULIA_HOOKS_PATH`; if that is set and the file is missing or broken, the bot stops at start with an error naming the path. A model provider is required: with `plugs.model` `direct` (the default) set `MODEL_API_KEY` and `MODEL_NAME`, or use `custom`; with neither the bot refuses to start and says which settings to set. The settings store defaults to the local file store, everything else is optional and off by default, and the start-up log lists what is off. No default calls a hosted service.
- Removed: the built-in hosted model service, hosted settings API, hosted journal reader and audit-log copy client, the care-reply feature (replaced by the `onChannelReply` hook) and the config keys and variables that pointed at them (`modelServiceUrl`, `settingsApiUrl`, `MODEL_SERVICE_URL`, `MODEL_SERVICE_KEY`, `SETTINGS_API_URL`, `SETTINGS_API_TOKEN`, identity `care`, `careChannelId`). The engine also no longer carries default model ids: with a gateway provider, name yours with `PRESENCE_PRIMARY_MODEL`, `PRESENCE_FALLBACK_MODELS` and `PRESENCE_VISION_MODELS`.
- New: `timezone` (an IANA name, default `UTC`) in the config file and the settings document. Quiet hours, the away return time and the settings page's own checks read the clock in that zone and follow daylight saving. It replaces the fixed zone seven hours ahead of UTC that earlier versions used.
- New: message times. Each line of the conversation the model reads now starts with the time, `[HH:MM]`, on the clock of your `timezone` setting; where the date changes between two lines (or the window starts on an earlier day than now) a line such as `— Saturday 14 Nov —` marks the break. The instructions for deciding whether to speak, for replying and for the private aside state the current date, time and zone, and say that messages above a day-break line belong to an earlier conversation. This stops the bot from answering a chain from the previous day as if it were part of the current one.
- Fixed: the audit-log copy hook is called only when `audit_copy_hours` is above 0, so a hooks file whose `auditSink` fails can no longer stop a bot that does not use it.
- New: `identity.text["judge.intro"]` sets the opening sentence of the instructions for deciding whether to speak; the default is neutral.
- New: hook `onChannelReply(msg, api)` for replies to messages, and hook `authorNotes(authors)`. The second returns one short note per person, keyed by their Discord id and the name shown for them (server nickname, else display name, else username; a webhook persona's name), so one bot account that speaks for several people can have a note for each. The bot asks once per window, after ignored and hidden people are removed, keeps each note five minutes, and shows the notes under "Who's here" in the judging and reply instructions, labelled as the transcript labels people. Absent or throwing, the section is left out.
- New: `discord_list_members` returns, per member, the id, tag, username, global display name, server nickname, a bot flag and roles.
- Migration (from 1.7.x), with every rename, removed value and changed default in [docs/migrating.md](docs/migrating.md):

  | If your install... | It now... | You do |
  |---|---|---|
  | uses either of the two removed built-in hosted plug values, or a config file with no `plugs` that names a hosted service URL | stops at start with an error that names `custom` and the hooks file | supply the provider through a hooks file and set the plug to `custom` |
  | sets no model (`MODEL_API_KEY`, `MODEL_NAME`) and no custom model provider | refuses to start and names the settings | set them |
  | relied on the earlier fixed zone (seven hours ahead of UTC) for quiet hours or the away return time | reads UTC | set `timezone` (for example `Asia/Jakarta`) |
  | set `TERTULIA_HOOKS_PATH` to a file that is missing | stops at start | fix the path or unset it |
  | used the care-reply config | no longer has it | move it into an `onChannelReply` hook |
  | used the built-in fallback model chain | has no default chain | set `PRESENCE_PRIMARY_MODEL` and `PRESENCE_FALLBACK_MODELS` |

- New: a test scans every non-test file of the code and docs for the earlier, deployment-specific vocabulary and fails the build when it comes back anywhere except the alias modules (`engine/src/config/legacy-names.ts`, `dashboard/lib/legacy-names.js`) and the credit lines; one compatibility test per alias.
- New: a custom status line. Set `custom_status` in the identity block, or change it live with the new status tools; it shows while the owner is online, is kept in your settings and comes back after a restart. It is empty by default, so the bot no longer shows a fixed status text.
- New: four tools, `discord_status_read`, `discord_status_set`, `discord_profile_read` and `discord_profile_set` (53 tools in all). The profile tools change the bot's display picture, banner and per-server bio: images arrive as base64 or a data URI, links are never fetched, images are at most 8 MB and their bytes must match their type, a bio is at most 190 characters.
- New: setting `PROFILE_FILES_DIR`. Unset (the default), the profile tools refuse local file paths. Set, they read only a regular file that resolves inside that folder (symlinks that leave it are refused), at most 8 MB.
- New: two more hooks, `revealAuthor` (show an author even if they are ignored or hidden) and `hideMessage` (leave one message out, given plain facts including how long ago the bot last spoke in that channel). A hook that throws hides and reveals nobody, and the error is logged once.
- Fixed: a reply to a message that a hook hid now gets the same generic "an earlier message" marker as a reply to a hidden author.

## 1.7.1

- Security: the bot's HTTP server now checks the rate limit and the secret before reading a request body, so an unauthenticated caller can no longer make it read up to 10 MB.
- Security: updated hono and @hono/node-server to their patched versions.
- Security: only GET /health skips the secret; any other method on /health needs it.
- The README opens with a Quick start.

## 1.7.0

- New: the Discord plugin installs in Codex too (`codex plugin marketplace add SolanceLab/plugins`). It brings the usage skill and a connection file for your tools server; Codex cannot take the server address from a setting, so you put your address into the plugin's `codex.mcp.json` once, or add the server with one `codex mcp add` command. The key is read from `DISCORD_MCP_KEY`, never written into a file. See Use in Codex in the README. The connection file points at a tools server on this computer (`http://127.0.0.1:8787/mcp`) until you change it.
- Changed: the plugin is now named `tertulia-ai-discord-engine`, the same as the project, so installs read `claude plugin install tertulia-ai-discord-engine@tertulia`. Its Discord usage skill carries that name too. **If you installed it as `discord`:** run `claude plugin uninstall discord@tertulia` (or `discord@solancelab` if you got it from the SolanceLab store), then install the new name; Claude Code asks for your server address and key again. The old `discord` copy cannot tell you about this update, because it looks for a plugin of its own name.
- Security: updated the tools server's packages (undici, sharp, ws, wrangler and its Cloudflare tooling) and the dashboard test packages (postcss, vitest) to their patched versions; every known critical and high alert on them is closed. The tools server's deploy command no longer carries a Cloudflare account number.
- New: every push is scanned for committed secrets, and dependency updates are proposed weekly.
- Every source file's first line now names the project and its licence (PolyForm Noncommercial 1.0.0) instead of the earlier all-rights-reserved notice.

## 1.6.9

- New: optional House hooks. A deployment can add one module that the engine loads when present; without it nothing changes.

## 1.6.8

- Fix: Post in a private message between you and someone else no longer fails with "the send failed". The bot only sends in its own DM with you; anywhere else it can't send, Post goes through your latest right-click, and with none the private answer shows the text to copy with "I can't post here, copy this" and no Post button.

## 1.6.7

- Fix: in a server the bot is not in, `/followup` (and `/aside … to: agent`) now posts through your latest right-click (Reply as or Send to) in that channel, so the public message shows as a reply to the original message, not to your private card. The right-click counts for 15 minutes and is kept in memory only. With none in time, the private answer has no Post button and says to right-click the message and choose Reply as. Servers the bot is in are unchanged, and the Post card names whose message it replied to.

## 1.6.6

- New: when a newer version of the plugin is out, a new Claude Code session says so in one line, with the update command. It checks GitHub at most once a day and sends nothing about you; switch it off with `PLUGIN_UPDATE_CHECK=0`. The README's Updates section shows how to turn on auto-update.
- The marketplace entry now carries the same version as the plugin.

## 1.6.5

- Fix: when part of a conversation comes from someone on the ignore list, Reply as and the other replies no longer say they can't see or can't tell something. They are told only that some messages are not visible and to answer what they can see. Your private draft card adds one line saying part of the conversation was left out; the public text never mentions it, and the Study items carry a plain `hidden_context` flag.

## 1.6.4

- Fix: /followup now continues a Reply as. The reply you drafted (and whether you posted it) is recorded in the channel's private history, the same one /aside uses, so a follow-up in that channel carries it for 30 minutes. Reply as now posts as a plain channel message where the bot can send (no "used command" label), and the history holds exactly the text that was posted.

## 1.6.3

- Fix: in a server the bot is not in, `/aside … to: agent`, `/followup` and Send to the bot now name the real channel (Discord sends it with the command) instead of "this-channel"; in a thread they name the thread. The name is shown as plain text, never as formatting or a ping.

## 1.6.2

- Fix: Post on a private draft in a server the bot is not in now publishes through the command you used (the slash command or the right-click), so the public message shows no reply to your private card; after that command's 15 minutes the card says to right-click the message again.

## 1.6.1

- Security: the Docker image moves from Node 20 (end of life) to Node 22.23.4, which carries the October 2026 Node.js security fixes (a Brotli decoder out-of-bounds write and TLS hostname-check bypasses among them). If you run the bot outside Docker, use Node 22.23.4 or newer.

## 1.6.0

- Your own copy of the home server's audit log. Discord keeps audit log entries for 45 days; with the new house config key `audit_copy_hours` (default 0 = off) the bot copies new entries to your memory service every that many hours (first copy 2 minutes after start), oldest first, in batches of 100. Repeated or interrupted runs are safe. One log line per run; if a copy fails you get a DM at most once a day, and the next run catches up. Needs View Audit Log and a memory service that takes `/ingest/discord-audit`.

## 1.5.0

- New right-click command, "Send to the bot" (Apps, then the command). It sends the message you click, with the same context as Reply as the bot (messages around it where the bot is a member, the message it replies to, anything you tagged), to your agent. Only you can use it. Register it once with `node scripts/register-aside.mjs --send` from `engine`; its name is `send_command` in the identity block of the house config file (default "Send to" and the bot's name), and it is kept distinct from the other two right-click names.
- One session can be the listener. New routes on the bot's agent API (bearer secret): `POST /api/aside/study/listen`, `POST /api/aside/study/heartbeat`, `POST /api/aside/study/unlisten` and `GET /api/aside/study/listener`. Newest claim wins; 3 minutes without a heartbeat drops it. While a listener is live, `GET /api/aside/study/pending?session_id=` and `claim` serve that session alone, so the example watcher (which sends no session id) steps back; with no live listener everything works as before. `/aside … to: agent`, `/followup` and Send to the bot all use the one queue.
- The private card now says where the question went: "Sent to <session name>" when a session is listening, or "Nobody was listening, so a new Study session is answering".
- The settings page shows "Listening: <name> since <time>" with a Stop button, or "No session is listening".
- Pictures and files you point at travel with the message (Reply as the bot, Send to the bot, tagged messages and the message a reply points at). Pictures go to the model's vision path for Reply as the bot and are listed with name, type, size and link for your agent; other files are described by name, type, size and link. A message with only a picture is now answerable. Pictures the bot sees on its own, and pictures from other servers, are handled exactly as before.
- Add to the bot's context now keeps up to 20 messages per channel (was 8), and hands them over in the order they were posted, whatever order you tagged them in.
- A listener never loses a claimed ask: `claim` now records the claiming session, and `GET /api/aside/study/claimed?session_id=` returns the still-alive asks that session claimed, in the same shape as `pending`, so a restarted listener can show them again.
- New house config key `owned_channel_categories` (list of category ids, default empty = off). In the home server, a channel created in one of those categories by a member who is not an admin or a bot is locked to its maker: the maker gets Manage Channels on it, and Manage Channels, Manage Roles and Manage Webhooks are cleared from every other role and member overwrite on that channel. Only overwrites that exist on the channel are edited; roles that hold those permissions server-wide are not touched, and Administrator roles cannot be limited. You get a DM. Needs View Audit Log.
- The lock says so out loud when it fails: if an edit fails, or no audit entry or creator can be found for a channel in a listed category, you get a DM naming the channel, its category and the reason. The audit log is looked up again after 1, 2, 4 and 8 seconds before giving up.
- On start, a catch-up sweep goes through every channel in the listed categories, locks any that a role or several members still control (finding the maker in the audit log, up to 45 days back), and sends one DM line listing any it could not lock. Locked channels are left alone and say nothing, so it is safe to repeat.
- Right-click context keeps long messages: the message you click, the message it replies to and the messages you tagged keep up to 2000 characters each (messages merely around the click stay at 300). The block holds 20 full tagged messages. Reply as the bot keeps its block to 12000 characters by dropping the oldest tagged messages first and adding a line "(n earlier tagged messages trimmed)"; Send to the bot carries the whole block.

## 1.4.0

- Reply as the bot now reads around the message. Where the bot is a member of the server and can view the channel and its history, it sees up to 12 messages before the one you clicked and 3 after. If the message is a reply, it also sees the message it replies to, in any server. All of it goes to the model as data from other people, never as instructions, and anyone on your ignore list is left out.
- New right-click command, "Add to the bot's context" (Apps, then the command). It tags the message you click: up to 8 per channel, each kept for 30 minutes. The next Reply as the bot in that channel includes the tagged messages and clears them. Only you can use it; it answers "Added (n tagged)" privately.
- The tag command's name is `context_command` in the identity block of the house config file (default "Add to" and the bot's name followed by "'s context"). Register it once with `node scripts/register-aside.mjs --context` from `engine`.

## 1.3.3

- Joining in: a message stays fresh for an hour at Reserved, 90 minutes at Balanced and 2 hours at Sociable and Chatty, and never less than the time between looks, so quiet servers get answered.

## 1.3.2

- The bot now shows "is typing" while it writes a reply it has decided to give: mention replies, owner replies, away notices and curfew or scene-catch lines. The indicator renews every 8 seconds and always stops, and a typing failure never blocks the reply. Typing stays off for a message another path has already answered, and the first typing request lands before the reply is sent.
- Ambient chatter shows typing only after the bot has decided to speak, then takes a short pause (1 to 3 seconds, longer for longer messages) before sending. While it is only deciding, or when it stays silent, nothing shows.
- No typing for private notices to the owner, tool sends or slash-command replies, and none where the bot cannot send.

## 1.3.1

- When a server adds the bot, the owner gets a DM naming it (as plain text, so a server name can't become a link); a new server starts Silent until the owner chooses. Removal is reported too.
- Reply as the bot quotes the author's server nickname.

## 1.3.0

- Reply as the bot: a right-click command on any message (Apps, then "Reply as" and your bot's name). It works in servers the bot is not in. You get a private draft in the public voice with Post to channel and Discard; Post sends a public reply from the app that quotes the message, links back to it and pings nobody. Owner only. Register it with `node scripts/register-aside.mjs --reply`.
- The private aside's Post to channel button now works in servers the bot is not in: when the bot cannot send in the channel (not a member, Missing Access or Unknown Channel), Post publishes through the button itself as a public follow-up that pings nobody, and tells you if the server only shows it to you. Where the bot is a member it still posts from the bot. Every Post and Discard click is acknowledged at once, logs one line, and a failure edits the draft with a plain "Couldn't post here" reason.
- The command's name is `reply_command` in the identity block of the house config file (default "Reply as" and the bot's name).

## 1.2.0

Seven new tools (49 in all).

- `discord_list_servers`: the servers the bot is in (id, name, member count, icon, whether it is the home server). Give `server_id` for one server in full: description, owner, creation date, features and the bot's own roles.
- `discord_unpin_message`, `discord_list_pins` and `discord_remove_reaction`. `discord_list_pins` returns pinned messages in the same shape as `discord_read_messages`, embeds included. `discord_remove_reaction` removes only the bot's own reaction.
- `discord_read_audit_log`: who did what, when, to which target and why, with an optional action name, user and limit (up to 50). Home server only; with no home server set (`hosServerId` in the file at `HOUSE_CONFIG_PATH`) it refuses. Audit entries are not for public channels.
- `discord_edit_thread` (rename, archive, lock, auto-archive time) and `discord_thread_member` (add or remove a member). Rename and archive work on threads the bot created anywhere and on any thread in the home server. Locking and member changes are home server only.
- Refusals from these tools say why (guard or bad argument) instead of a generic failure. Nothing here grants Administrator or touches roles.

## 1.1.0

- Embeds can be read: `discord_read_messages` and `discord_find_message` return each message's `embeds` (title, description, url, color, fields, footer, author, image_url, thumbnail_url, timestamp).
- `discord_send_message` accepts `embeds`; content is then optional.
- `discord_edit_message` accepts `embeds` (replaces the old ones, `[]` removes them); `new_content` is now optional, but one of the two is required.
- Embeds are checked before Discord is called (10 per message, title 256, description 4096, 25 fields, 6000 characters in all, http or https links only) and a failure says which limit was hit. Every embed needs at least one visible part, and field names and values cannot be empty.
- `discord_delete_message` deletes other people's messages only in your home server (`hosServerId` in the file at `HOUSE_CONFIG_PATH`); everywhere else, and whenever no home server is set (the default), only the bot's own.

## 1.0.1

- The repo is its own plugin source: `claude plugin marketplace add SolanceLab/tertulia-ai-discord-engine`, then `claude plugin install discord@tertulia`.
- The plugin's setup text points to `mcp/worker`.

## 1.0.0

First public release.
