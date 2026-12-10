const nodemailer = require('nodemailer');

function getSmtpConfig() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || user || 'ASHA Mitra Security <no-reply@ashamitra.local>';
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  if (!host || !user || !pass) {
    return null;
  }

  return { host, port, secure, auth: { user, pass }, from };
}

/**
 * Sends a 6-digit password reset OTP email using Nodemailer SMTP.
 * In local non-production environments without SMTP configured, logs to the server console.
 */
async function sendPasswordResetOtpEmail({ to, name, otp, expiresMinutes = 10 }) {
  const smtp = getSmtpConfig();

  if (!smtp) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SMTP email configuration is missing in production.');
    }
    console.info(`\n[DEV EMAIL FALLBACK] Password Reset OTP for ${to} (${name || 'User'}): ${otp} (valid for ${expiresMinutes} minutes)\n`);
    return { delivered: true, mode: 'dev-console' };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.auth
  });

  const safeName = name ? String(name).replace(/[<>]/g, '') : 'User';
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #FDFBF7; border: 1px solid #E2E8F0; border-radius: 16px;">
      <div style="background: #0A2540; color: #FFFFFF; padding: 16px 20px; border-radius: 12px; margin-bottom: 20px;">
        <h2 style="margin: 0; font-size: 18px;">ASHA Mitra · Account Security</h2>
      </div>
      <p style="color: #0A2540; font-size: 14px; line-height: 1.6;">Hello <strong>${safeName}</strong>,</p>
      <p style="color: #475569; font-size: 14px; line-height: 1.6;">
        We received a request to reset your ASHA Mitra password. Use the verification code below to set a new password:
      </p>
      <div style="margin: 24px 0; padding: 16px; background: #FFFFFF; border: 2px dashed #E07A5F; border-radius: 12px; text-align: center;">
        <span style="font-size: 28px; font-weight: 800; letter-spacing: 8px; color: #0A2540;">${otp}</span>
      </div>
      <p style="color: #64748B; font-size: 12px; line-height: 1.5;">
        This code expires in <strong>${expiresMinutes} minutes</strong> and can only be used once.
        If you did not request a password reset, you can safely ignore this email—your password has not been changed.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: smtp.from,
    to,
    subject: 'ASHA Mitra - Password Reset OTP',
    text: `Hello ${safeName},\n\nYour ASHA Mitra password reset OTP is: ${otp}\nThis code expires in ${expiresMinutes} minutes.\n\nIf you did not request this, ignore this email.`,
    html
  });

  return { delivered: true, mode: 'smtp' };
}

module.exports = {
  sendPasswordResetOtpEmail
};
