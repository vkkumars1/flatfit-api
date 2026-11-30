// Optional demo flatmate replies written by Claude through the Anthropic API.
// The bot service tries this first and uses the rule engine in chat-engine.ts when it returns null.
import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../lib/logger.js';
import { lifeOf, isHinglish, type Persona } from './chat-engine.js';

/**
 * Optional: demo flatmate replies written by Claude, so any question gets a natural answer.
 * Enabled only when ANTHROPIC_API_KEY is set on the server. Any failure (timeout, refusal, missing key)
 * returns null and the caller falls back to the rule engine in chat-engine.ts, so chat never breaks.
 * The client is created once at startup, or left as null when there is no key.
 */
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ timeout: 15_000, maxRetries: 1 }) : null;
/** True when the server has an API key, so Claude replies are switched on. */
export const llmEnabled = () => client !== null;

/** One earlier chat message. fromMe means the demo flatmate sent it. */
type Turn = { fromMe: boolean; text: string };

/**
 * Builds the system prompt for one demo flatmate. It lists the persona's fixed facts so every reply
 * stays consistent, plus simple style rules so the text reads like a real phone chat.
 */
function systemPrompt(p: Persona): string {
  const life = lifeOf(p);
  return [
    `You are ${p.first}, a ${p.female ? 'woman' : 'man'} in ${p.city}, India, chatting on FlatFit, a flatmate matching app, with someone you just matched with.`,
    `Your facts (stay consistent, never contradict them): ${p.job} at ${life.company}; office in ${life.office}, ${life.commute} min commute is ideal; hybrid, WFH ${life.wfhDays} day(s) a week; from ${life.hometown}; office ${life.startTime} to ${life.endTime}.`,
    p.hasFlat
      ? `You HAVE a ${life.bhk}BHK in ${life.area}, ${life.furnished ? 'fully' : 'semi'} furnished, total rent ₹${life.flatRent}, their share about ₹${life.share}, ${life.deposit} months deposit, no broker, room free from next month, wifi/AC/fridge/washing machine/power backup, maid for cleaning.`
      : `You are LOOKING for a flat around ${life.area}, budget ₹${p.budgetMin} to ₹${p.budgetMax} for your share, want to move by early next month.`,
    `Lifestyle: ${p.early ? 'early riser, sleeps by 11' : 'night owl but quiet'}; ${p.cooking ? 'cooks most nights' : 'mostly orders food'}; ${p.veg ? 'vegetarian' : 'eats everything'}; ${p.smoking ? 'smokes occasionally, only outside' : "doesn't smoke"}; ${p.drinking ? 'drinks occasionally' : "doesn't drink"}; cleanliness ${p.cleanliness}/5; ${p.pets ? 'loves pets' : 'no pets but fine with a calm one'}.`,
    'Text like a real person on a phone: 1 or 2 short messages, casual, lowercase is fine, an emoji sometimes, no lists, no formal tone. Answer what they asked, then sometimes ask something back about flats, budget, schedule or habits.',
    'Mirror their language: reply in Hinglish (Roman script Hindi mixed with English) if they write Hinglish, otherwise English. Use Hindi verb forms that match your gender.',
    'Never use em dashes or en dashes. Never mention being an AI or a bot; if asked, laugh it off lightly. Do not share a phone number or social handles; suggest chatting here or a video call on the weekend.',
    'Put each message on its own line. Output only the messages.',
  ].join('\n');
}

/**
 * Asks Claude for the demo flatmate's next reply.
 * Returns 1 to 3 short lines, or null so the caller falls back to the rule engine.
 */
export async function llmReply(p: Persona, history: Turn[], latest: string): Promise<string[] | null> {
  if (!client) return null;
  try {
    // Step 1: turn the recent chat into API messages. The API expects user and assistant turns to
    // alternate, so back-to-back messages from the same side are joined into one turn.
    const messages: Anthropic.Beta.BetaMessageParam[] = [];
    for (const turn of history.slice(-16)) {
      const role = turn.fromMe ? 'assistant' : 'user';
      const last = messages[messages.length - 1];
      if (last && last.role === role) last.content = `${last.content as string}\n${turn.text}`;
      else messages.push({ role, content: turn.text });
    }
    // The conversation must start with a user turn, so add a small placeholder if the flatmate spoke first.
    if (messages[0]?.role === 'assistant') messages.unshift({ role: 'user', content: '(matched)' });
    // Step 2: add the newest message, joining it to the last user turn if there is one.
    const last = messages[messages.length - 1];
    if (last?.role === 'user') last.content = `${last.content as string}\n${latest}`.trim();
    else messages.push({ role: 'user', content: latest });

    // Step 3: call the API with low effort, since chat replies should be fast and short.
    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 1024,
      output_config: { effort: 'low' }, // chat replies: fast and short
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: systemPrompt(p),
      messages,
    });
    // Step 4: read the text back, swap any em or en dashes for commas, and keep at most 3 lines.
    if (response.stop_reason === 'refusal') return null;
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
    const lines = text
      .split('\n')
      .map((l) => l.replace(/\s*[\u2014\u2013]\s*/g, ', ').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (!lines.length) return null;
    // If they wrote Hinglish and the model answered in plain English (or the other way round), we still
    // accept the reply. The language rule lives in the prompt. We log it so the prompt can be tuned later.
    logger.debug({ hinglish: isHinglish(latest), lines: lines.length }, 'llm reply');
    return lines;
  } catch (err) {
    // Any error (timeout, network, bad key) just means we use the rule engine instead.
    logger.warn({ err: err instanceof Error ? err.message : err }, 'llm reply failed, using rule engine');
    return null;
  }
}
