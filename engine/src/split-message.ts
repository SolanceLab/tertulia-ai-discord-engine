// Tertúlia — Copyright (c) 2026 House of Solance. PolyForm Noncommercial 1.0.0. Required Notice: Copyright (c) 2026 House of Solance (https://github.com/SolanceLab)
/**
 * split-message.ts — a private answer longer than one Discord message goes out as several, in order.
 */
export const DISCORD_MAX = 2000;
/** The size of each part once a text has to be split; leaves room for a card's status line. */
export const PART_MAX = 1900;

const FENCE = '```';
const FENCE_CLOSE = `\n${FENCE}`;

/** The code block still open at the end of `text`, as the line that reopens it; '' when none is. */
function openFence(text: string): string {
  let open = '';
  for (const m of text.matchAll(/```([\w+-]{0,20}(?=\n|$))?/g)) open = open ? '' : `${FENCE}${m[1] ?? ''}\n`;
  return open;
}

/**
 * Parts of at most `max` characters, cut at a paragraph, else a line, else a space. Only a single word
 * longer than a whole part is cut inside. A code block that spans a cut is closed and reopened.
 */
export function splitForDiscord(text: string, max: number = PART_MAX): string[] {
  const parts: string[] = [];
  let rest = text;
  let reopen = '';
  while (reopen.length + rest.length > max) {
    const room = max - reopen.length - FENCE_CLOSE.length;
    const window = rest.slice(0, room + 1);
    let cut = -1;
    for (const boundary of ['\n\n', '\n', ' ']) {
      const at = window.lastIndexOf(boundary);
      if (at > 0 && window.slice(0, at).trim()) { cut = at; break; }
    }
    const atWord = cut > 0 && rest[cut] === ' ';
    if (cut < 0) cut = /[\uD800-\uDBFF]/.test(rest[room - 1]) ? room - 1 : room;   // never inside an emoji
    let part = reopen + rest.slice(0, cut).trimEnd();
    rest = rest.slice(cut).replace(atWord ? /^ +/ : /^\n+/, '');
    reopen = openFence(part);
    if (reopen) {
      part += FENCE_CLOSE;
      // The block's own closing line is next: it is already closed, so do not open an empty one.
      const closing = /^\s*```(?:\n+|$)/.exec(rest);
      if (closing) { rest = rest.slice(closing[0].length); reopen = ''; }
    }
    parts.push(part);
  }
  if (rest.trim()) parts.push(reopen + rest);
  return parts;
}

/** One message when the text fits Discord's limit, else its parts. */
export function wholeOrSplit(text: string): string[] {
  return text.length <= DISCORD_MAX ? [text] : splitForDiscord(text);
}

/**
 * Sends the parts in order. The first and the last (which carries the buttons or the draft) throw when
 * they fail, so the caller's failure handling applies; a lost part in between is reported and the rest still go.
 */
export async function sendParts(parts: string[], send: (content: string, index: number) => Promise<unknown>, lost: (err: any, index: number) => void): Promise<void> {
  for (let i = 0; i < parts.length; i++) {
    try { await send(parts[i], i); }
    catch (err) {
      if (i === 0 || i === parts.length - 1) throw err;
      lost(err, i);
    }
  }
}
