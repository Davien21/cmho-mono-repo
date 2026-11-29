export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

const wrap = (body: string) =>
  `<div style="font-family:system-ui,sans-serif;font-size:15px;color:#111827;line-height:1.5">${body}</div>`;

export const loginCodeEmail = (name: string, code: string): EmailContent => ({
  subject: `Your sign-in code: ${code}`,
  text: `Hello ${name},\n\nYour sign-in code is ${code}. It expires in 10 minutes.\n\nIf you did not try to sign in, tell your manager.`,
  html: wrap(
    `<p>Hello ${name},</p><p>Your sign-in code is <strong style="font-size:20px;letter-spacing:2px">${code}</strong>. It expires in 10 minutes.</p><p>If you did not try to sign in, tell your manager.</p>`
  ),
});

export const careAlertEmail = (title: string, message: string): EmailContent => ({
  subject: title,
  text: message,
  html: wrap(`<p><strong>${title}</strong></p><p>${message}</p>`),
});
