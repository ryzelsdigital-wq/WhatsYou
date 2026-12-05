import nodemailer, { Transporter } from 'nodemailer';
import type { EmailJobPayload } from '@replymate/shared';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export class EmailService {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: SmtpConfig) {
    this.from = config.from;
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined,
    });
  }

  async sendJobEmail(payload: EmailJobPayload): Promise<{ messageId: string }> {
    const rendered = this.renderEmail(payload);
    const info = await this.transporter.sendMail({
      from: this.from,
      to: payload.toEmail,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
    return { messageId: info.messageId };
  }

  renderEmail(payload: EmailJobPayload): { subject: string; text: string; html: string } {
    switch (payload.kind) {
      case 'SEND_INVITE': {
        const safeName = escapeHtml(payload.recipientName);
        const safeBiz = escapeHtml(payload.businessName);
        const safeUrl = escapeHtml(payload.inviteUrl);
        return {
          subject: `You're invited to ${payload.businessName} on ReplyMate`,
          text: [
            `Hi ${payload.recipientName},`,
            '',
            `Your ReplyMate workspace for ${payload.businessName} is ready.`,
            `Set your password using this link (expires in ${payload.expiresHours} hours):`,
            payload.inviteUrl,
          ].join('\n'),
          html: `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111827;">
              <h2 style="margin:0 0 12px;">Welcome to ReplyMate</h2>
              <p>Hi ${safeName},</p>
              <p>Your ReplyMate workspace for <strong>${safeBiz}</strong> has been created.</p>
              <p style="margin:24px 0;">
                <a href="${safeUrl}" style="background:#0f172a;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block;">
                  Set Your Password
                </a>
              </p>
              <p style="color:#6b7280;font-size:13px;">This invite expires in ${payload.expiresHours} hours.</p>
            </div>
          `,
        };
      }

      case 'SEND_LOGIN_OTP': {
        const safeName = escapeHtml(payload.recipientName);
        const safeCode = escapeHtml(payload.otpCode);
        return {
          subject: `Your ReplyMate verification code: ${payload.otpCode}`,
          text: [
            `Hi ${payload.recipientName},`,
            '',
            `Your ReplyMate login verification code is: ${payload.otpCode}`,
            `This code expires in ${payload.expiresMinutes} minutes. If you did not request it, ignore this email.`,
          ].join('\n'),
          html: `
            <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111827;">
              <h2 style="margin:0 0 12px;">ReplyMate Login Verification</h2>
              <p>Hi ${safeName},</p>
              <p>Enter this verification code to finish signing in:</p>
              <div style="font-size:28px;font-weight:700;letter-spacing:6px;background:#f3f4f6;padding:16px 20px;border-radius:8px;text-align:center;margin:20px 0;">
                ${safeCode}
              </div>
              <p style="color:#6b7280;font-size:13px;">Expires in ${payload.expiresMinutes} minutes.</p>
            </div>
          `,
        };
      }

      case 'SEND_USAGE_LIMIT_ALERT': {
        const safeOwner = escapeHtml(payload.ownerName);
        const safeBiz = escapeHtml(payload.businessName);
        const safeUrl = escapeHtml(payload.dashboardUrl);
        return {
          subject: `[ReplyMate] Monthly AI reply limit reached for ${payload.businessName}`,
          text: [
            `Hi ${payload.ownerName},`,
            '',
            `${payload.businessName} has reached its monthly AI reply limit (${payload.usedReplies}/${payload.monthlyLimit}) for ${payload.periodKey}.`,
            'Automated AI replies are paused until your plan renews or is upgraded.',
            `View usage: ${payload.dashboardUrl}`,
          ].join('\n'),
          html: `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111827;">
              <h2 style="margin:0 0 12px;color:#b91c1c;">Monthly AI Reply Limit Reached</h2>
              <p>Hi ${safeOwner},</p>
              <p><strong>${safeBiz}</strong> has used <strong>${payload.usedReplies} / ${payload.monthlyLimit}</strong> AI replies for <strong>${escapeHtml(payload.periodKey)}</strong>.</p>
              <p>Automated WhatsApp AI replies are paused to protect your plan quota. Human replies in your dashboard remain available.</p>
              <p style="margin:24px 0;">
                <a href="${safeUrl}" style="background:#0f172a;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block;">
                  Open Dashboard
                </a>
              </p>
            </div>
          `,
        };
      }

      case 'SEND_WHATSAPP_LOGGED_OUT_ALERT': {
        const safeOwner = escapeHtml(payload.ownerName);
        const safeBiz = escapeHtml(payload.businessName);
        const safeReason = escapeHtml(payload.reason);
        const safeUrl = escapeHtml(payload.dashboardUrl);
        return {
          subject: `[ReplyMate] WhatsApp disconnected for ${payload.businessName} — rescan QR`,
          text: [
            `Hi ${payload.ownerName},`,
            '',
            `Your WhatsApp session for ${payload.businessName} was logged out (${payload.reason}).`,
            'Please open the WhatsApp page in your dashboard and scan a new QR code to resume replies:',
            payload.dashboardUrl,
          ].join('\n'),
          html: `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111827;">
              <h2 style="margin:0 0 12px;color:#b91c1c;">WhatsApp Session Logged Out</h2>
              <p>Hi ${safeOwner},</p>
              <p>The WhatsApp connection for <strong>${safeBiz}</strong> was logged out (reason: <code>${safeReason}</code>).</p>
              <p>Stored credentials have been cleared for security. Please reconnect by scanning a fresh QR code:</p>
              <p style="margin:24px 0;">
                <a href="${safeUrl}" style="background:#0f172a;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block;">
                  Reconnect WhatsApp
                </a>
              </p>
            </div>
          `,
        };
      }
    }
  }
}
