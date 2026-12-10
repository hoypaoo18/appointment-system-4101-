import { mailTransport } from './mail.mjs';
import { isProduction, productionOrigin } from './config.mjs';
import { emailConfigured } from './notifications.mjs';
import { PASSWORD_RESET_MINUTES } from './accounts.mjs';

export async function deliverPasswordReset(email, token, origin) {
  const link = `${origin}/#reset=${token}`;
  const transport = mailTransport();
  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: email,
      subject: 'Reset your Meridian password',
      text: `Use this link to reset your Meridian password:\n\n${link}\n\nThe link expires in ${PASSWORD_RESET_MINUTES} minutes and can be used once. If you did not request a reset, you can ignore this email.`,
    });
  } finally {
    transport.close();
  }
}

export function verificationOrigin(req) {
  if (isProduction()) return productionOrigin();
  // Never build account emails from an arbitrary Host header.
  const origin = req.headers.origin;
  if (origin) {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol)) return url.origin;
  }
  const host = req.headers.host || '';
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) throw Object.assign(new Error('Use the configured application address'), { status: 400 });
  return `${req.socket.encrypted ? 'https' : 'http'}://${host}`;
}

export async function deliverVerification(email, token, origin) {
  const url = `${origin}/#verify=${token}`;
  if (!emailConfigured()) {
    if (isProduction()) throw Object.assign(new Error('Client registration requires email delivery. Please contact the office.'), { status: 503 });
    return { developmentVerificationUrl: url };
  }
  const transport = mailTransport();
  try {
    await transport.sendMail({ from: process.env.SMTP_FROM, to: email,
      subject: 'Verify your Meridian client account',
      text: `Verify your email to book appointments:\n\n${url}\n\nThis link expires in 24 hours. If you did not request this account, ignore this message.`,
    });
    return {};
  } catch {
    throw Object.assign(new Error('Unable to send verification email. Please try Resend verification shortly.'), { status: 503 });
  } finally { transport.close(); }
}
