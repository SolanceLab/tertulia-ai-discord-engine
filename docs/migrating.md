# Moving to 1.8.0

This page lists every name that changed, every behaviour that changed, and what to do about each. Most renames need nothing from you: the earlier name still works, the new name wins when both are set, and the engine logs one warning per process that names the new one. The earlier names stay until the next major version.

A test (`engine/src/migrating-doc.test.ts`) fails the build when a name the engine still reads is missing from this page.

## What stops working until you act

| If your install... | It now... | You do |
|---|---|---|
| uses the plug value `sanctum` or `solance-api`, or a config file with no `plugs` that names a hosted service URL | stops at start with an error that names `custom` and the hooks file | write a hooks file that supplies the provider, set the plug to `custom` |
| has no model provider | refuses to start and names the settings to set | set `MODEL_API_KEY` and `MODEL_NAME`, or set `plugs.model` to `custom` and supply `modelProvider` |
| relied on the earlier fixed time zone (seven hours ahead of UTC) | reads UTC | set `timezone` (for example `Asia/Jakarta`) |
| set `TERTULIA_HOOKS_PATH` to a file that is missing | stops at start | fix the path or unset it |
| set `CONFIG_PATH` (or the earlier `HOUSE_CONFIG_PATH`) to a file that is missing or not valid JSON | stops at start with an error naming the path (it used to fall back to neutral defaults quietly) | fix the path, or unset it to use the default places and neutral defaults |

## What changed behind the same name

- **Time zone.** `timezone` is a new setting, an IANA name, default `UTC`. It now drives quiet hours, the away return time and the times shown in the conversation the model reads (`[HH:MM]` on each line, a day-break line where the date changes, and a `Now:` line in the prompts).
- **Status text.** The default is empty. A public bot shows no status until you set `identity.custom_status` (or use `discord_status_set`).
- **Profile files.** `PROFILE_FILES_DIR` is off by default: the profile tools refuse local file paths. Set it to a folder and they read only regular files inside it, at most 8 MB.
- **Owner read tools.** `discord_read_messages`, `discord_find_message`, `discord_search_messages` and `discord_list_pins` return every message, including messages from ignored or hidden authors. Hiding (the ignore list, `hideAuthor`, `hideMessage`) governs what the bot's own model sees, not what its owner reads.
- **Model ids.** The engine carries no default model ids. With a gateway provider, name yours with `PRESENCE_PRIMARY_MODEL`, `PRESENCE_FALLBACK_MODELS` and `PRESENCE_VISION_MODELS`.
- **Care replies.** The care-reply config is gone. Use the `onChannelReply` hook.

## Moving on to the next minor release (no breaking change)

Nothing you set stops working.

New in 2.4.4, nothing to set: the Docker image now runs on Node 26.15.1 (was 22.23.4). Rebuild the image to pick it up. Outside Docker, the minimum stays Node 22.23.4.

New in 2.4.3, nothing to set: images are collected from the messages since the bot last spoke, within the newest 8 (`IMAGE_LOOKBACK_MESSAGES`, was 3). A picture followed by a few quick reactions is now seen; once the bot has spoken, earlier pictures are not sent to the model again.

New in 2.4.2, nothing to set: link replies now carry the persona. The bot puts its own persona in the prompt, and a custom model provider is now asked for its identity text on link replies too (the same flag as an ordinary reply). Private notes, recall and stickers still stay out of any request that carries web content.

New in 2.4.1, nothing to set: "Send to" and "Add to context" are the owner's own picks, so they now go through whoever wrote the message, including a hidden person. Hidden people are still left out of the messages gathered around it (before, after, the reply chain) and out of everything the bot takes in by itself.

New in 2.4.0, nothing to set: three tools, `discord_hidden_list`, `discord_hide_person` and `discord_unhide_person`, let the connected AI change the Hidden people list itself. They write the same list as the settings page, through the same settings store, and change nothing else; they refuse to hide the bot or the owner. Where the list is not held by this bot (direct mode with settings outside the local file), they say so and change nothing. An `onDirectMessage` hook no longer sees messages from hidden people. A reply to a mention found by the background sweep now points at that mention, not at the newest message.

New in 2.3.3, nothing to set: link replies are quieter. When nobody asked, the bot reads only the newest message's own links, never older links in the window, so it does not announce what the room has already seen. A direct question still reads links from earlier messages. The note under a reply lists only links read for it; a reading reused from earlier gets one short line, and links beyond the limit are no longer counted out loud. When someone replies to a message and mentions the bot, the bot now sees the start of the message they replied to (when it is among the recent messages), so it no longer guesses which one they meant.

New in 2.3.2, nothing to set: `/followup` is retired, and Discuss on the draft card replaces it. The old command now only answers that it is retired; to remove it, run `node scripts/register-aside.mjs --remove-followup` from `engine`. `FOLLOWUP_COMMAND_NAME` only names the retired `/followup` command, so the bot can answer it and `--remove-followup` can find it. On draft cards, the status line now sits above the quoted draft.

New in 2.3.1, nothing to set: long private answers come as several private messages, your agent can answer the same ask again (privately while Discord allows, then by DM, for up to 24 hours), and each draft card names where Post will go.

New in 2.3.0, nothing to set:

- A Discuss button next to Post and Discard on every private draft card (agent answers, `/aside` drafts, Reply as). It opens a pop-up box for your note; the answer comes back privately. No new permission or command; the bot needs no restart beyond the update.

New in 2.2.0, both optional:

- Link reading: per server `link_reading` (default off; the "Read links people post" switch on the server's card). With it on, the bot may open up to two public links from the conversation when it replies or considers joining in, even if it then stays silent; a reply written this way leaves out recall and private notes.
- The owner's tools (`discord_send_message`, `discord_read_messages`, search, attachments, send file) reach announcement channels. The bot by itself still never speaks in them.

New in 2.1.0, both optional:

- Five wording keys under `identity.text` (`presence.balanced_label`, `presence.friend_phrase`, `respond.host_phrase`, `respond.narration_walls`, `draft.private_register`; defaults in the README) let you put your own words into the presence prompts. The one default that changed: the BALANCED step now says "a friend of the server" where it said "a friend of the deployment".
- The build writes your layer's hooks file to `dist/deployment-hooks.js`. Before, it wrote `dist/hooks.js`, which is also where the engine's own hooks loader is built, so a deployment with a hooks file replaced the loader and the engine failed to load. `TERTULIA_HOOKS_PATH` still wins. Nothing to do: rebuild.

## Hosted values that were removed

| Removed | Replaced by |
|---|---|
| plug value `sanctum` (model) | plug value `custom`, with `modelProvider(opts)` in the hooks file |
| plug value `solance-api` (settings) | plug value `custom`, with `settingsStore(opts)` in the hooks file |
| a hosted store for the context log | plug `memory` set to `custom`, with `contextSink(opts)` in the hooks file; or `off` (the default) |
| config keys `modelServiceUrl`, `settingsApiUrl` | nothing; the provider in your hooks file holds its own addresses (`sanctumUrl` and `solanceApiUrl` are still recognised in an old file, as the renames in the table below, only so that file is read as before and then stopped by the plug error) |
| variables `MODEL_SERVICE_URL`, `MODEL_SERVICE_KEY`, `SETTINGS_API_URL`, `SETTINGS_API_TOKEN` | the same values, read by your hooks file from its own environment |
| identity `care`, config key `careChannelId` | the `onChannelReply` hook |

The hooks file is found through `TERTULIA_HOOKS_PATH`. It exports `hooks` with any of `modelProvider`, `settingsStore`, `contextSink`, `auditSink`, `authorNotes`, `onChannelReply`, `hideAuthor`, `revealAuthor`, `hideMessage` and `onDirectMessage`.

## Renamed environment variables

| Earlier | Now |
|---|---|
| `HOUSE_CONFIG_PATH` | `CONFIG_PATH` |
| `STUDY_ASIDE_GUEST_TEXT` | `AGENT_ASIDE_GUEST_TEXT` |

## Renamed files

| Earlier | Now |
|---|---|
| `discord.house.json` | `discord.config.json` |
| `house/` (the folder beside the bot) | `deployment/` |
| `house.hooks.js` | `deployment-hooks.js` (the built copy of your layer's `deployment/hooks.ts`) |
| `house/hooks.ts` | `deployment/hooks.ts` |

## Renamed config keys

These are read at any depth of the config file, of the stored settings document and of a request body to the settings page. Stored settings are read under the earlier key and written under the new one on the next save.

| Earlier | Now |
|---|---|
| `curfew` | `quiet_hours` |
| `curfew_events` | `quiet_hours_events` |
| `curfew_stickers` | `quiet_hours_stickers` |
| `curfewStickers` | `quietHoursStickers` |
| `scene` | `focus` |
| `scene_sighting` | `focus_sighting` |
| `scene_sightings` | `focus_sightings` |
| `study` | `agent_window` |
| `study_command` | `agent_command` |
| `intimate_tells` | `private_tells` |
| `intimateStickerIds` | `ownerOnlyStickerIds` |
| `hosServerId` | `homeServerId` |
| `solanceApiUrl` | `settingsApiUrl` |
| `sanctumUrl` | `modelServiceUrl` |

Per-server rules (`servers[id].rules`):

| Earlier | Now |
|---|---|
| `curfew` | `quiet_hours` |
| `flag` | `focus` |

Identity text keys (sentence templates): `curfew.*` is now `quiet.*`, and `scene.*` is now `focus.*` (for example `curfew.tone.1` is `quiet.tone.1`).

## Renamed values

| Where | Earlier | Now |
|---|---|---|
| context-log level (config, stored settings, settings page requests) | `house_channels` | `this_server` |
| aside `to:` choice | `sanctum` | `model` |
| aside `to:` choice | `study` | `agent` |
| stored `source` of an away status | `curfew` | `quiet_hours` |

## Renamed command-line flag

| Earlier | Now |
|---|---|
| `--study` (`scripts/register-aside.mjs`) | `--agent` |

## Renamed HTTP routes

| Earlier | Now |
|---|---|
| `/api/aside/study/*` | `/api/aside/agent/*` |

The earlier paths still answer.

## Settings page: host methods and labels

A host written against the earlier contract is wrapped automatically.

| Earlier | Now |
|---|---|
| `getCurfew` | `getQuietHours` |
| `setCurfew` | `setQuietHours` |
| config key `scene` and `scene_sightings` | `focus` and `focus_sightings` |
| `rules.curfew`, `rules.flag` | `rules.quiet_hours`, `rules.focus` |
| label `house_channels_option` | `this_server_option` |
| label `curfew_description` | `quiet_hours_description` |
| label `server_rule_curfew` | `server_rule_quiet_hours` |
| label `server_rule_flag` | `server_rule_focus` |

Context-log rows stored before the rename, whose quiet-hours instruction says `curfew`, are still recognised when the log is read back.

## New settings, for reference

`TERTULIA_HOOKS_PATH`, `MODEL_API_KEY`, `MODEL_NAME`, `PROFILE_FILES_DIR`, `timezone`, `identity.custom_status`, `identity.text["judge.intro"]`, and the tools `discord_status_read`, `discord_status_set`, `discord_profile_read` and `discord_profile_set` (53 tools in all).
