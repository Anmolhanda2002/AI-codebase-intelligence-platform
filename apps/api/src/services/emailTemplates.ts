/**
 * Branded CodeMind AI email templates.
 * Table-based layout with inline styles so it renders consistently in Gmail, Outlook, Apple Mail and mobile clients.
 * No remote images (often blocked by mail clients): the logo is drawn with HTML and CSS only.
 */
import { env } from '../config/env';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const BRAND = {
  primary: '#6366F1',
  secondary: '#8B5CF6',
  accent: '#0891B2',
  ink: '#0F172A',
  body: '#334155',
  muted: '#64748B',
  border: '#E2E8F0',
  page: '#F1F5F9',
  font: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  mono: "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
};

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || 'there';
}

interface LayoutOptions {
  preheader: string;
  heading: string;
  /** Already-escaped HTML blocks placed in the card body. */
  content: string;
  recipient: string;
  reason: string;
}

function layout({ preheader, heading, content, recipient, reason }: LayoutOptions): string {
  const year = new Date().getFullYear();
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:${BRAND.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.page};">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">

        <!-- Logo -->
        <tr>
          <td align="center" style="padding-bottom:24px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="width:40px;height:40px;border-radius:10px;background-color:${BRAND.primary};background-image:linear-gradient(135deg,${BRAND.primary},${BRAND.secondary} 60%,${BRAND.accent});text-align:center;vertical-align:middle;font-family:${BRAND.font};font-size:16px;font-weight:700;color:#ffffff;">CM</td>
                <td style="padding-left:12px;font-family:${BRAND.font};font-size:20px;font-weight:700;color:${BRAND.ink};letter-spacing:-0.3px;">CodeMind <span style="color:${BRAND.primary};">AI</span></td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Card -->
        <tr>
          <td style="background-color:#ffffff;border:1px solid ${BRAND.border};border-radius:16px;overflow:hidden;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td style="height:4px;line-height:4px;font-size:0;background-color:${BRAND.primary};background-image:linear-gradient(90deg,${BRAND.primary},${BRAND.secondary} 60%,${BRAND.accent});">&nbsp;</td></tr>
              <tr>
                <td style="padding:40px 40px 36px 40px;font-family:${BRAND.font};">
                  <h1 style="margin:0 0 20px 0;font-size:24px;line-height:32px;font-weight:700;color:${BRAND.ink};letter-spacing:-0.4px;">${esc(heading)}</h1>
                  ${content}
                  <p style="margin:32px 0 0 0;font-size:15px;line-height:24px;color:${BRAND.body};">
                    Thanks,<br><strong style="color:${BRAND.ink};">The CodeMind Team</strong>
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td align="center" style="padding:28px 24px 0 24px;font-family:${BRAND.font};font-size:12px;line-height:19px;color:${BRAND.muted};">
            <p style="margin:0 0 6px 0;">This email was sent to <span style="color:${BRAND.body};">${esc(recipient)}</span> ${esc(reason)}</p>
            <p style="margin:0;">&copy; ${year} CodeMind AI &middot; Codebase intelligence for engineering teams</p>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

const p = (html: string) => `<p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:${BRAND.body};">${html}</p>`;

function codeBlock(code: string, minutes: number): string {
  const digits = code.split('').map((d) => esc(d)).join('');
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
    <tr>
      <td align="center" style="background-color:#F5F3FF;border:1px dashed #C4B5FD;border-radius:12px;padding:24px 16px;">
        <div style="font-family:${BRAND.font};font-size:12px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:${BRAND.muted};margin-bottom:10px;">Your verification code</div>
        <div style="font-family:${BRAND.mono};font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:${BRAND.ink};padding-left:10px;">${digits}</div>
        <div style="font-family:${BRAND.font};font-size:13px;color:${BRAND.muted};margin-top:10px;">Expires in ${minutes} minutes</div>
      </td>
    </tr>
  </table>`;
}

function button(label: string, url: string): string {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
    <tr>
      <td style="border-radius:10px;background-color:${BRAND.primary};background-image:linear-gradient(135deg,${BRAND.primary},${BRAND.secondary});">
        <a href="${esc(url)}" target="_blank" style="display:inline-block;padding:13px 28px;font-family:${BRAND.font};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(label)}</a>
      </td>
    </tr>
  </table>`;
}

function notice(html: string): string {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px 0;">
    <tr>
      <td style="background-color:#F8FAFC;border-left:3px solid ${BRAND.primary};border-radius:6px;padding:14px 16px;font-family:${BRAND.font};font-size:13px;line-height:20px;color:${BRAND.muted};">${html}</td>
    </tr>
  </table>`;
}

const textFooter = (recipient: string, reason: string) =>
  `\n\nThanks,\nThe CodeMind Team\n\n---\nThis email was sent to ${recipient} ${reason}`;

// ------------------------------------------------------------------ templates

export function signupCodeEmail(opts: { name: string; email: string; code: string; minutes: number }): RenderedEmail {
  const reason = 'because it was used to sign up for CodeMind AI.';
  const subject = `${opts.code} is your CodeMind AI verification code`;
  const html = layout({
    preheader: `Your CodeMind AI verification code is ${opts.code}. It expires in ${opts.minutes} minutes.`,
    heading: 'Verify your email address',
    recipient: opts.email,
    reason,
    content: [
      p(`Hi ${esc(firstName(opts.name))},`),
      p('Welcome to CodeMind AI! Enter the code below on the sign-up page to confirm your email address and create your account.'),
      codeBlock(opts.code, opts.minutes),
      notice('<strong style="color:#334155;">Keep this code private.</strong> The CodeMind team will never ask you for it. If you didn\'t try to sign up, you can safely ignore this email: no account is created without this code.'),
    ].join('\n'),
  });
  const text = `Hi ${firstName(opts.name)},\n\nWelcome to CodeMind AI! Your verification code is:\n\n    ${opts.code}\n\nEnter it on the sign-up page to create your account. The code expires in ${opts.minutes} minutes.\n\nKeep this code private. If you didn't try to sign up, ignore this email: no account is created without this code.${textFooter(opts.email, reason)}`;
  return { subject, html, text };
}

export function welcomeEmail(opts: { name: string; email: string }): RenderedEmail {
  const reason = 'because a CodeMind AI account was created with this address.';
  const url = `${env.WEB_URL}/repositories`;
  const steps = [
    ['Connect a repository', 'Import from GitHub or upload a ZIP archive.'],
    ['Let CodeMind index it', 'Files, symbols, APIs and dependencies are mapped automatically.'],
    ['Ask anything', 'Get answers with file and line citations, and run bug, security and performance scans.'],
  ];
  const stepsHtml = `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px 0;">
    ${steps.map(([title, body], i) => `
    <tr>
      <td valign="top" style="width:36px;padding:0 0 14px 0;">
        <div style="width:26px;height:26px;line-height:26px;border-radius:13px;background-color:#EEF2FF;color:${BRAND.primary};font-family:${BRAND.font};font-size:13px;font-weight:700;text-align:center;">${i + 1}</div>
      </td>
      <td valign="top" style="padding:2px 0 14px 0;font-family:${BRAND.font};font-size:14px;line-height:22px;color:${BRAND.body};">
        <strong style="color:${BRAND.ink};">${title}</strong><br>${body}
      </td>
    </tr>`).join('')}
  </table>`;
  const html = layout({
    preheader: 'Your CodeMind AI account is ready. Connect your first repository to get started.',
    heading: `Welcome aboard, ${firstName(opts.name)}!`,
    recipient: opts.email,
    reason,
    content: [
      p('Your email is verified and your CodeMind AI account is ready. Here is how to get started:'),
      stepsHtml,
      button('Open CodeMind AI', url),
      p(`<span style="font-size:13px;color:${BRAND.muted};">Your code is analysed in isolation within your workspace, and fixes are never pushed without your approval.</span>`),
    ].join('\n'),
  });
  const text = `Welcome aboard, ${firstName(opts.name)}!\n\nYour email is verified and your CodeMind AI account is ready.\n\n1. Connect a repository: import from GitHub or upload a ZIP archive.\n2. Let CodeMind index it.\n3. Ask anything, and run bug, security and performance scans.\n\nOpen CodeMind AI: ${url}${textFooter(opts.email, reason)}`;
  return { subject: 'Welcome to CodeMind AI: your account is ready', html, text };
}

export function verifyLinkEmail(opts: { name: string; email: string; url: string }): RenderedEmail {
  const reason = 'because it is the email address of a CodeMind AI account.';
  const html = layout({
    preheader: 'Confirm your email address for CodeMind AI.',
    heading: 'Confirm your email address',
    recipient: opts.email,
    reason,
    content: [
      p(`Hi ${esc(firstName(opts.name))},`),
      p('Please confirm that this is your email address. The link expires in 24 hours.'),
      button('Verify email address', opts.url),
      p(`<span style="font-size:13px;color:${BRAND.muted};">Button not working? Paste this link into your browser:<br><a href="${esc(opts.url)}" style="color:${BRAND.primary};word-break:break-all;">${esc(opts.url)}</a></span>`),
    ].join('\n'),
  });
  const text = `Hi ${firstName(opts.name)},\n\nVerify your email address: ${opts.url}\n\nThe link expires in 24 hours.${textFooter(opts.email, reason)}`;
  return { subject: 'Verify your CodeMind AI email', html, text };
}

export function resetPasswordEmail(opts: { name: string; email: string; url: string }): RenderedEmail {
  const reason = 'because a password reset was requested for this CodeMind AI account.';
  const html = layout({
    preheader: 'Reset your CodeMind AI password. The link expires in 1 hour.',
    heading: 'Reset your password',
    recipient: opts.email,
    reason,
    content: [
      p(`Hi ${esc(firstName(opts.name))},`),
      p('We received a request to reset the password for your CodeMind AI account. Click the button below to choose a new one. The link expires in 1 hour.'),
      button('Reset password', opts.url),
      notice('If you didn\'t request this, you can ignore this email. Your password won\'t change. Resetting it signs you out of every device.'),
      p(`<span style="font-size:13px;color:${BRAND.muted};">Button not working? Paste this link into your browser:<br><a href="${esc(opts.url)}" style="color:${BRAND.primary};word-break:break-all;">${esc(opts.url)}</a></span>`),
    ].join('\n'),
  });
  const text = `Hi ${firstName(opts.name)},\n\nReset your password: ${opts.url}\n\nThe link expires in 1 hour. If you did not request this, ignore this email.${textFooter(opts.email, reason)}`;
  return { subject: 'Reset your CodeMind AI password', html, text };
}
