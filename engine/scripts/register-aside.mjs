#!/usr/bin/env node
// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
// Registers the private aside as a USER-INSTALLED command (only in the installing user's own slash
// menu). Usage: node scripts/register-aside.mjs [name]   (default name: aside; a deployment can pick its own;
// /followup is retired: --followup registers nothing and says so; --remove-followup deletes that one old command, nothing else.
// --agent registers the agent-window command (default wake),
// --reply registers the "Reply as <bot>" message command (right-click a message, Apps; its name is the identity's reply_command).
// --context registers the "Add to <bot>'s context" message command (its name is the identity's context_command).
// --send registers the "Send to <bot>" message command (its name is the identity's send_command): it queues the
// pointed-at message for the listening session, or a fresh Agent window session when nobody listens.
// With no name given, the names, choices and descriptions come from the deployment's identity config.)
// Reads DISCORD_BOT_TOKEN from the environment or ./.env. Registering POSTs one command: it ADDS or updates
// that name and never touches the app's other commands (a PUT to /commands would replace them all).
// .env first: the identity config (CONFIG_PATH) is read at import time, so the config-dependent
// modules are imported only after the env is loaded (Codex, 16 Oct).
import '../dist/load-env.js';
const { asideCommand } = await import('../dist/aside.js');
const { agentCommand } = await import('../dist/agent-window.js');
const { replyCommand } = await import('../dist/reply-as.js');
const { contextCommand } = await import('../dist/reply-context.js');
const { sendCommand } = await import('../dist/send-to.js');
const { identity } = await import('../dist/config/identity.js');
const { resolveCommandNames } = await import('../dist/config/identity-defaults.js');
const { normalizeCliFlag } = await import('../dist/config/legacy-names.js');

const args = process.argv.slice(2).map(normalizeCliFlag);   // the earlier flag spelling still works
const isRemoveFollowup = args.includes('--remove-followup');
if (args.includes('--followup') && !isRemoveFollowup) {
  console.log('/followup is retired (Discuss on the draft card replaces it). To remove the old command: node scripts/register-aside.mjs --remove-followup');
  process.exit(0);
}
const isAgentWindow = args.includes('--agent');
const isReply = args.includes('--reply');
const isContext = args.includes('--context');
const isSend = args.includes('--send');
const given = args.find((a) => !a.startsWith('--'));
let token = process.env.DISCORD_BOT_TOKEN;
// The same resolver the running bot uses: env overrides (ASIDE_COMMAND_NAME, FOLLOWUP_COMMAND_NAME) are
// validated and collision-checked exactly as at runtime, so what is registered is what is handled.
const names = resolveCommandNames(identity, process.env);
const name = given || (isReply ? identity.reply_command : null) || (isContext ? identity.context_command : null) || (isSend ? identity.send_command : null) || (isAgentWindow ? names.agent_window : names.aside);
if (!token) { console.error('DISCORD_BOT_TOKEN missing'); process.exit(1); }
const headers = { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' };
const app = await (await fetch('https://discord.com/api/v10/applications/@me', { headers })).json();
if (!app?.id) { console.error('could not read the application'); process.exit(1); }
const commandsUrl = `https://discord.com/api/v10/applications/${app.id}/commands`;
if (isRemoveFollowup) {
  const listed = await fetch(commandsUrl, { headers });
  const commands = await listed.json();
  if (!listed.ok || !Array.isArray(commands)) { console.error('could not list the commands', listed.status, JSON.stringify(commands).slice(0, 300)); process.exit(1); }
  // Only the retired command's own shape: one required text option named "message", and never the active aside's name.
  const isOldFollowup = (c) => c.name === names.followup && c.name !== names.aside && c.type === 1
    && Array.isArray(c.options) && c.options.length === 1 && c.options[0].name === 'message' && c.options[0].type === 3 && c.options[0].required === true;
  const old = commands.find(isOldFollowup);
  if (!old && commands.some((c) => c.name === names.followup)) { console.log(`/${names.followup} exists but is not the retired follow-up command, so it was left alone.`); process.exit(0); }
  if (!old) { console.log(`No /${names.followup} command registered.`); process.exit(0); }
  console.log(`Removing /${old.name} (id ${old.id})`);
  const gone = await fetch(`${commandsUrl}/${old.id}`, { method: 'DELETE', headers });
  if (!gone.ok) { console.error('remove failed', gone.status, (await gone.text()).slice(0, 300)); process.exit(1); }
  process.exit(0);
}
const res = await fetch(commandsUrl, { method: 'POST', headers, body: JSON.stringify(isReply ? replyCommand(name) : isContext ? contextCommand(name) : isSend ? sendCommand(name) : isAgentWindow ? agentCommand(name) : asideCommand(name, { description: identity.aside_to_description, choices: identity.aside_choices })) });
const body = await res.json();
if (!res.ok) { console.error('register failed', res.status, JSON.stringify(body).slice(0, 300)); process.exit(1); }
console.log(`registered ${body.type === 3 ? '' : '/'}${body.name} (id ${body.id}, user-install only)`);
