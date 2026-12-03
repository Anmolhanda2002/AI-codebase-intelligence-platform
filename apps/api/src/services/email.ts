import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../config/logger';

const transport = env.smtpConfigured
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    })
  : null;

/** In-memory outbox used by tests to read sent links. */
export const testOutbox: { to: string; subject: string; text: string }[] = [];

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (env.isTest) {
    testOutbox.push({ to, subject, text });
    return;
  }
  if (!transport) {
    if (env.isProd) {
      logger.error({ subject }, 'SMTP not configured; email not sent');
      return;
    }
    // Development only: no SMTP configured, so the email (including its link) is written to the log.
    logger.warn({ to, subject, text }, 'SMTP not configured — development email logged instead of sent');
    return;
  }
  await transport.sendMail({ from: env.EMAIL_FROM, to, subject, text });
}
