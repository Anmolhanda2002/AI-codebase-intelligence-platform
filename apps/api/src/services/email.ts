import fs from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { RenderedEmail } from './emailTemplates';

const transport = env.smtpConfigured
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    })
  : null;

/** In-memory outbox used by tests to read sent codes and links. */
export const testOutbox: { to: string; subject: string; text: string; html: string }[] = [];

/** Development without SMTP: emails are saved here as .html files so the design can be previewed in a browser. */
export const DEV_EMAIL_DIR = path.resolve(process.cwd(), 'data/emails');

export async function sendEmail(to: string, email: RenderedEmail): Promise<void> {
  const { subject, text, html } = email;
  if (env.isTest) {
    testOutbox.push({ to, subject, text, html });
    return;
  }
  if (!transport) {
    if (env.isProd) {
      logger.error({ subject }, 'SMTP not configured; email not sent');
      return;
    }
    await saveDevPreview(to, email, 'SMTP is not configured');
    return;
  }
  try {
    await transport.sendMail({ from: env.EMAIL_FROM, to, subject, text, html });
  } catch (err) {
    const e = err as { code?: string; response?: string; message?: string };
    const reason = e.code === 'EAUTH'
      ? `the mail server rejected the SMTP login for ${env.SMTP_USER}. For Gmail, SMTP_PASSWORD must be a 16-character App Password (https://myaccount.google.com/apppasswords), not your normal password`
      : `sending failed: ${e.response ?? e.message ?? String(err)}`;
    if (env.isProd) {
      logger.error({ code: e.code, subject }, `email not sent: ${reason}`);
      throw err;
    }
    // Development: don't block sign-up on a mail problem; show the email locally instead.
    await saveDevPreview(to, email, reason);
  }
}

/** Development only: writes the email to the log and to data/emails/ as an HTML preview. */
async function saveDevPreview(to: string, { subject, text, html }: RenderedEmail, reason: string) {
  let preview: string | undefined;
  try {
    await fs.mkdir(DEV_EMAIL_DIR, { recursive: true });
    const slug = to.replace(/[^a-z0-9]+/gi, '_');
    preview = path.join(DEV_EMAIL_DIR, `${Date.now()}-${slug}.html`);
    await fs.writeFile(preview, html, 'utf8');
    await fs.writeFile(path.join(DEV_EMAIL_DIR, `latest-${slug}.json`), JSON.stringify({ to, subject, text, sentAt: new Date().toISOString() }, null, 2));
  } catch (err) {
    logger.warn({ err }, 'could not save development email preview');
  }
  logger.warn({ to, subject, preview }, `EMAIL NOT SENT (${reason}). Development fallback: "${subject}"`);
}
