import { AppError } from '../../lib/app-error.js';
export type Mailer = (message: { to: string; subject: string; link: string }) => Promise<void>;

export function resendMailer(settings: { key: string; from: string }, transport = fetch): Mailer {
  return async ({ to, subject, link }) => {
    try {
      const response = await transport('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: 'Bearer ' + settings.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: settings.from,
          to: [to],
          subject,
          text: subject + '\n\n' + link,
        }),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      /* Provider response and request material are intentionally excluded from logs. */
    }
    throw new AppError(
      503,
      'EMAIL_DELIVERY_UNAVAILABLE',
      'Email delivery is temporarily unavailable.',
    );
  };
}
