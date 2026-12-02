// Email notifications: "someone wants to match with you" and "it's a match".
// Emails go out through Brevo's or Resend's HTTP API, whichever key is set. With no key, nothing is sent.

import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { isBotPhone } from './bot.js';

// At most one email of each kind per person every 10 minutes, so a busy day does not flood an inbox.
// ponytail: kept in memory, so it resets on restart; move to the database if the app runs on many servers.
const lastSent = new Map<string, number>();
const QUIET_MS = 10 * 60 * 1000;

/** The site link used in emails: the first allowed frontend origin. */
const appUrl = () => env.FRONTEND_ORIGIN[0] ?? 'http://localhost:3000';

/** Makes a name safe to put inside the email HTML. */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The subject and HTML for each kind of email. Kept in one place so the two emails look the same. */
export function emailFor(kind: 'like' | 'match', toName: string, fromName: string) {
  const to = esc(toName.split(' ')[0] ?? toName);
  const from = esc(fromName.split(' ')[0] ?? fromName);
  const [subject, line, button, path] =
    kind === 'like'
      ? [
          `${from} wants to match with you on FlatFit`,
          `<b>${from}</b> liked your profile and wants to be your flatmate. Open FlatFit to accept or decline.`,
          'See the request',
          '/discover',
        ]
      : [
          `It's a match! You and ${from} can chat now`,
          `You and <b>${from}</b> both said yes. Say hi and plan your flat together.`,
          'Open the chat',
          '/matches',
        ];
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;background:#f4efe6;border:2px solid #111">
  <h2 style="margin:0 0 12px">flat<span style="color:#ff4d2e">fit</span></h2>
  <p>Hi ${to},</p><p>${line}</p>
  <p><a href="${appUrl()}${path}" style="display:inline-block;padding:12px 20px;background:#ff4d2e;color:#fff;text-decoration:none;font-weight:bold;border:2px solid #111">${button}</a></p>
  <p style="color:#666;font-size:12px">You get this email because you have a FlatFit account.</p></div>`;
  return { subject, html };
}

/** Splits "FlatFit <hello@site.com>" into a name and an address. A bare address gets the name FlatFit. */
export function parseSender(from: string): { name: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || 'FlatFit', email: m[2]! } : { name: 'FlatFit', email: from.trim() };
}

/** Hands one email to the provider that has a key. Returns the HTTP status and, on failure, the reason. */
async function deliver(to: string, subject: string, html: string): Promise<{ status: number; reason: string }> {
  const done = async (res: Response) => ({ status: res.status, reason: res.ok ? '' : (await res.text()).slice(0, 200) });
  if (env.BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: parseSender(env.EMAIL_FROM), to: [{ email: to }], subject, htmlContent: html }),
    });
    return done(res);
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, html }),
  });
  return done(res);
}

/**
 * Emails a real person about a like or a match. It never throws: a failed email must not break a swipe.
 * Skipped for demo flatmates, test addresses and when no email key is set.
 */
export async function notifyByEmail(toUserId: string, kind: 'like' | 'match', fromName: string): Promise<void> {
  try {
    if (!env.BREVO_API_KEY && !env.RESEND_API_KEY) return;
    const to = await prisma.user.findUnique({
      where: { id: toUserId },
      select: { email: true, name: true, phone: true },
    });
    if (!to?.email || isBotPhone(to.phone) || to.email.endsWith('@example.com')) return;
    const key = `${kind}:${toUserId}`;
    if (Date.now() - (lastSent.get(key) ?? 0) < QUIET_MS) return;
    lastSent.set(key, Date.now());
    const { subject, html } = emailFor(kind, to.name, fromName);
    const { status, reason } = await deliver(to.email, subject, html);
    if (status >= 300) logger.warn({ status, reason, kind }, 'email was not accepted');
    else logger.info({ kind }, 'email sent');
  } catch (err) {
    logger.warn({ err }, 'email could not be sent');
  }
}
