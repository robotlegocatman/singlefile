/* Lumen AI: the chatbot on Lumen's AI page, answered by Cloudflare Workers AI.
 *
 *   POST /~chat/ai  {messages: [{role: 'user' | 'assistant', content}]}  (signed in)
 *     -> the answer as server-sent events, as Workers AI streams it (OpenAI style: choices[0].delta.content).
 *        Headers x-lumen-ai-left / x-lumen-ai-limit: answers left today after this one, and the daily limit.
 *   GET  /~chat/ai  -> {used, limit, left, resetAt}   (the chat Durable Object answers this one, src/chat.js)
 *
 * Workers AI's free plan gives 10,000 "neurons" a day to the whole account, reset at 00:00 UTC; past that, every
 * request fails until the reset. Gemma 4 with its reasoning off costs ~9,100 neurons per million tokens read and ~27,300
 * per million written: a short answer measured 2.7 neurons, a long one with some conversation is about 10–20, so the
 * free amount is roughly 500–2,000+ answers a day for everyone together.
 * So each account gets PER_DAY answers a day (counted in the chat Durable Object, also reset at 00:00 UTC), what is
 * sent is capped (the newest MAX_TURNS messages, MAX_HISTORY characters, MAX_MESSAGE for the new one) and so is the
 * answer (MAX_ANSWER tokens). An answer that fails before it starts isn't counted.
 *
 * The answer streams from this Worker, not from the Durable Object, so the chat object isn't kept busy while it types.
 */

export const MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const PER_DAY = 25;       // answers per account per day (the owner's account has no limit)
// The AI page's other models. They run on Nook, an outside service, through a friend's Worker, so the browser asks it
// directly; the page only says which model answered (POST /~chat/ai/nook), for the insights page. Same ids as MODELS in Lumen.
export const NOOK_MODELS = {
  'anthropic/claude-sonnet-5.6': 'Sonnet 5.6', 'anthropic/claude-haiku-5.5': 'Haiku 5.5', 'openai/gpt-6-luna': 'GPT-6 Luna',
  'deepseek/deepseek-v4.1-flash': 'DeepSeek V4.1 Flash', 'deepseek/deepseek-v4.1-flash-1214': 'DeepSeek Flash 1214',
  'meta/muse-ember-1.1': 'Muse Ember 1.1', 'upstage/solar-mini-4-5': 'Solar Mini 4.5'
};
export const PER_MINUTE = 6;      // and at most this many a minute
const MAX_MESSAGE = 2000;         // characters in the new message
const MAX_HISTORY = 8000;         // characters of conversation sent with it (oldest dropped first)
const MAX_TURNS = 12;             // messages of conversation sent with it
const MAX_ANSWER = 700;           // tokens in an answer (about 500 words)

const SYSTEM = `You are Lumen AI, the assistant built into Lumen (a website for browsing through a proxy, games, chat and more). Be friendly, clear and to the point: keep answers short unless asked for more. Use Markdown (lists, **bold**, code blocks) when it helps. The chat can't show LaTeX: write math, symbols and arrows as plain text (x², √2, →). Many people using Lumen are students: help them learn (explain the steps, don't just hand over answers when they're clearly doing schoolwork) and keep everything appropriate for school-age users. If you don't know something or it may have changed recently, say so. Today's date is {date}.`;

// How Lumen works, from robotlegocatman/lumen's LumenProxy/index.html. Sent only when the conversation looks like it's
// about Lumen (LUMEN_TOPIC), since every token sent costs neurons: this adds about 700 tokens (~6 neurons) to an answer.
// Keep it in step with Lumen when features change.
const LUMEN_GUIDE = `How Lumen works (use this for questions about Lumen; don't make up features that aren't here; if unsure, say where in Lumen to look; give short steps like "Settings → Engine"):
- Browsing: type a site or a search in the box on Home and press Launch. Sites open inside Lumen in tabs (Back, Reload, New tab, Fullscreen). Searches use DuckDuckGo unless changed in Settings → Engine. Home also has bookmarks/shortcuts and "Open in About:Blank", which opens Lumen in an about:blank tab, and "Patch Notes", which lists recent changes to Lumen by date.
- If a site won't load or looks broken: reload it; switch the Routing Engine in Settings → Engine (Scramjet is the default, Ultraviolet is the backup); check the Wisp servers' ping in Settings → Engine (Proxy Server); some sites just don't work through a proxy. Settings → Other can turn on a debug console (the >_ button) with logs.
- Games page: GN-Math and Library are browser games. Cloud has big games that run on CloudMoon's servers and stream to you. To play a cloud game: pick it, then sign in with a CloudMoon account (email and CloudMoon password, or "Sign in on CloudMoon's site" for accounts made with Google/Apple; Lumen brings you back signed in and starts the game). No account? Click "Create an account": CloudMoon makes accounts with Google or Apple on its own site, about a minute. When signed in to Lumen, the CloudMoon sign-in is kept with the Lumen account, so it's only needed once. CloudMoon's rules apply: limited free play time per day ("Get more time" on CloudMoon), ads, 3 minutes between game launches, some games need CloudMoon Pro, and when CloudMoon is crowded free players may have to try later. A stable, fast connection helps cloud games; close other heavy tabs.
- AI page: Lumen AI (you), with a number of free answers per account per day, more at 00:00 UTC; plus other AIs (Gemini, ChatGPT, Claude, Copilot, DeepSeek, Perplexity and more) opened through the proxy.
- Media page: Browserling, a browser running elsewhere, opened through the proxy.
- Accounts: a free Lumen account (username and password) is needed for Chat, the Shop, Lumen AI and notifications. Signed in, Lumen's settings follow the account to Lumen's other sites and browsers.
- Chat: servers with text channels, direct messages, friends (add by username), voice and video calls, pictures/GIFs/videos up to 25 MB, emoji, reactions, replies and @mentions. Set a status (like "playing Slope") in your profile; friends see it in their list. Create a server or join one with an invite link; the Lumen Official server has updates and community chat. Moderators can time out or ban people who break the rules.
- Lux and the Shop: Lux is Lumen's coin. Claim +100 Lux daily (Shop or Chat). Spend it in the Shop on profile picture accessories, profile picture effects, name tags, username colors and name fonts; the Locker shows what you own. Redeem promo codes in the Shop for bonus Lux and items. The Leaderboard (Shop, or the top of Lumen Official's channel list) ranks who has the most Lux, who has sent the most chat messages and who has the longest daily streak. More ways to earn Lux: claim daily to build a streak (rewards at 5, 10, 20, 30, 50 and 100 days), do the three Daily quests (the Daily quests button on Home, or your profile; new ones at midnight UTC), and be quick when the owner drops Lux in a channel. The Shop's This week items change every Monday. Trade (in the Shop, or on someone's profile card) swaps items or Lux with another person for a small fee; accounts must be 3 days old. Edit your profile picture, banner and bio from the Shop or your profile.
- Notifications (Settings → Chat): message pop-ups for Everything, Only mentions, or none; call notifications; sounds; desktop notifications, including "Even when Lumen is closed".
- Look (Settings → Wallpapers and Customize): wallpapers (upload a picture or paste a link), themes Dark, Light and Jet Black (pure black for OLED), accent color, glass opacity and blur, corner rounding, wallpaper dim. Low Detail Mode on Home turns off heavy effects for slow computers.
- Cloaking (Settings → Cloaking): Tab Cloak changes the tab's title and icon; the Panic key (pick any key or combo) instantly switches the tab to another page, the Panic URL you set.`;
const LUMEN_TOPIC = /lumen|cloud ?gam|cloudmoon|proxy|scramjet|ultraviolet|\bwisp|\blux\b|\bshop\b|promo|cosmetic|about:?blank|cloak|panic|wallpaper|theme|setting|notif|\bchat\b|server|\bdms?\b|friend|voice|video call|browserling|\bmedia\b|\bgames?\b|gn-?math|unblock|blocked|won'?t load|not loading|\bsync|account|sign ?in|log ?in|profile|pfp|status|banner|tab|bookmark|this (site|app|website)/i;
// The guide goes with the conversation when one of the person's last few messages is about Lumen.
const aboutLumen = messages => messages.filter(m => m.role === 'user').slice(-4).some(m => LUMEN_TOPIC.test(m.content));

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'x-lumen-ai-left, x-lumen-ai-limit'
};
const fail = (error, status = 400, extra) => new Response(JSON.stringify({ error, ...extra }), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS }
});

// When the daily counts start over: the next 00:00 UTC.
export const nextReset = (now = Date.now()) => Math.floor(now / 86400e3) * 86400e3 + 86400e3;
export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

// The conversation to send: valid messages only, the newest that fit, starting with the person's own.
export function trimConversation(list) {
  if (!Array.isArray(list) || !list.length) return { error: 'Say something first.' };
  const clean = list.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map(m => ({ role: m.role, content: m.content.trim() })).filter(m => m.content);
  const last = clean[clean.length - 1];
  if (!last || last.role !== 'user') return { error: 'Say something first.' };
  if (last.content.length > MAX_MESSAGE) return { error: 'That message is too long (at most ' + MAX_MESSAGE + ' characters).' };
  const out = [last];
  let size = last.content.length;
  for (let i = clean.length - 2; i >= 0 && out.length < MAX_TURNS; i--) {
    size += clean[i].content.length;
    if (size > MAX_HISTORY) break;
    out.unshift(clean[i]);
  }
  while (out.length > 1 && out[0].role !== 'user') out.shift();
  return { messages: out };
}

// Workers AI's refusal once the account's free neurons for the day are gone.
const outOfNeurons = e => /4006|daily free allocation|neurons/i.test(String(e && e.message || e));

export async function askAi(request, env, room) {
  if (!env.AI) return fail('Lumen AI isn’t set up here.', 503);
  if (Number(request.headers.get('content-length') || 0) > 64 * 1024) return fail('That conversation is too long. Start a new chat.', 413);
  let body;
  try { body = await request.json(); } catch (e) { return fail('Bad request.'); }
  const convo = trimConversation(body && body.messages);
  if (convo.error) return fail(convo.error);

  // Signed in, not over the limits: the chat Durable Object counts the answer and says how many are left.
  const auth = { authorization: request.headers.get('authorization') || '' };
  const use = await room.fetch(new Request(new URL('/~chat/_ai/use', request.url), { method: 'POST', headers: auth }));
  if (!use.ok) return new Response(use.body, { status: use.status, headers: { ...Object.fromEntries(use.headers), ...CORS } });
  const { left, limit } = await use.json();
  const refund = () => room.fetch(new Request(new URL('/~chat/_ai/refund', request.url), { method: 'POST', headers: auth })).catch(() => {});

  let stream;
  try {
    stream = await env.AI.run(MODEL, {
      messages: [{ role: 'system', content: SYSTEM.replace('{date}', today()) + (aboutLumen(convo.messages) ? '\n\n' + LUMEN_GUIDE : '') }, ...convo.messages],
      stream: true,
      max_completion_tokens: MAX_ANSWER,
      temperature: 0.7,
      chat_template_kwargs: { enable_thinking: false }
    });
  } catch (e) {
    console.error('Lumen AI:', e && e.message);
    await refund();
    if (outOfNeurons(e)) return fail('Lumen AI has used up today’s free answers for everyone. It’s back at 00:00 UTC.', 503, { resetAt: nextReset(), pool: true });
    return fail('Lumen AI couldn’t answer just now. Try again in a moment.', 502);
  }
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store',
      'x-lumen-ai-left': String(left), 'x-lumen-ai-limit': String(limit), ...CORS
    }
  });
}
