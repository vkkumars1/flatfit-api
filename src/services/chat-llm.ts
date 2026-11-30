import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../lib/logger.js';
import { lifeOf, isHinglish, type Persona } from './chat-engine.js';

/**
 * Optional: demo flatmate replies written by Claude, so any question gets a natural answer.
 * Enabled only when ANTHROPIC_API_KEY is set on the server. Any failure (timeout, refusal, missing key)
 * returns null and the caller falls back to the rule engine in chat-engine.ts, so chat never breaks.
 */
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ timeout: 15_000, maxRetries: 1 }) : null;
export const llmEnabled = () => client !== null;

type Turn = { fromMe: boolean; text: string };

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

/** Returns 1-2 reply lines, or null to fall back to the rule engine. */
export async function llmReply(p: Persona, history: Turn[], latest: string): Promise<string[] | null> {
  if (!client) return null;
  try {
    const messages: Anthropic.Beta.BetaMessageParam[] = [];
    for (const turn of history.slice(-16)) {
      const role = turn.fromMe ? 'assistant' : 'user';
      const last = messages[messages.length - 1];
      if (last && last.role === role) last.content = `${last.content as string}\n${turn.text}`;
      else messages.push({ role, content: turn.text });
    }
    if (messages[0]?.role === 'assistant') messages.unshift({ role: 'user', content: '(matched)' });
    const last = messages[messages.length - 1];
    if (last?.role === 'user') last.content = `${last.content as string}\n${latest}`.trim();
    else messages.push({ role: 'user', content: latest });

    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 1024,
      output_config: { effort: 'low' }, // chat replies: fast and short
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: systemPrompt(p),
      messages,
    });
    if (response.stop_reason === 'refusal') return null;
    const text = response.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n');
    const lines = text.split('\n').map((l) => l.replace(/\s*[—–]\s*/g, ', ').trim()).filter(Boolean).slice(0, 3);
    if (!lines.length) return null;
    // Guard: if they wrote Hinglish and the model answered in plain English (or vice versa) we still accept it;
    // the language rule is in the prompt. Log for tuning.
    logger.debug({ hinglish: isHinglish(latest), lines: lines.length }, 'llm reply');
    return lines;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'llm reply failed, using rule engine');
    return null;
  }
}
