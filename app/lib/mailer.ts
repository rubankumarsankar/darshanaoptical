import nodemailer, { Transporter } from "nodemailer";
import { query } from "@/app/lib/db";
import { getShopContact } from "@/app/lib/shop-contact.server";

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeSubject(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

type NotificationRecipients = { to: string; cc?: string; bcc?: string };

export type TestEmailResult = NotificationRecipients & { messageId?: string };

function cleanEmailList(value: unknown): string | undefined {
  const addresses = String(value ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);
  return addresses.length ? addresses.join(', ') : undefined;
}

async function getNotificationRecipients(sender: string): Promise<NotificationRecipients> {
  try {
    const [settings] = await query(
      'SELECT notification_to, notification_cc, notification_bcc FROM shop_settings WHERE id=1'
    ) as any[];
    return {
      to: cleanEmailList(settings?.notification_to) || sender,
      cc: cleanEmailList(settings?.notification_cc),
      bcc: cleanEmailList(settings?.notification_bcc),
    };
  } catch (error) {
    // This fallback also keeps mail working during a rolling deployment before
    // the recipient-settings migration has reached the database.
    console.error('[mailer] Could not load notification recipients; using SMTP_FROM.', error);
    return { to: sender };
  }
}

// ─── Singleton Transporter ───────────────────────────────────────────────────

let _transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (_transporter) return _transporter;

  const user = process.env.SMTP_FROM?.trim();
  // Google displays app passwords in four-character groups. Nodemailer needs
  // the actual 16-character password, so tolerate copied display spaces.
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, '');

  if (!user || !pass) {
    console.warn('[mailer] Email skipped: configure SMTP_FROM and SMTP_PASS as Cloudflare runtime bindings.');
    return null;
  }

  _transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });

  return _transporter;
}

export async function sendTestNotification(): Promise<TestEmailResult> {
  const transporter = getTransporter();
  if (!transporter) throw new Error('SMTP_FROM and SMTP_PASS must be configured before sending a test email.');

  const sender = process.env.SMTP_FROM!.trim();
  const recipients = await getNotificationRecipients(sender);
  const sentAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'long', timeStyle: 'medium' });
  const info = await transporter.sendMail({
    from: `"Darshana Optical System" <${sender}>`,
    to: recipients.to,
    cc: recipients.cc,
    bcc: recipients.bcc,
    subject: 'Darshana Optical email settings test',
    text: `This is a test of the Darshana Optical internal notification settings. Sent at ${sentAt} IST.`,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a"><h2 style="color:#fc5a06">Email settings are working</h2><p>This is a test of the Darshana Optical internal notification settings.</p><p><strong>Sent:</strong> ${escapeHtml(sentAt)} IST</p><p>No customer received this message.</p></div>`,
  });

  return { ...recipients, messageId: info?.messageId };
}

// ─── Shared Store Metadata ───────────────────────────────────────────────────

/** The shop's details for emails, read from Admin › Settings each time one is sent. */
async function storeInfo() {
  const c = await getShopContact();
  return {
    name: escapeHtml(c.name),
    phone: escapeHtml(c.phone),
    phoneRaw: c.whatsappNumber,
    tel: c.tel,
    email: escapeHtml(c.email),
    address: escapeHtml(`${c.address}, ${c.state}`),
    websiteUrl: 'https://www.darshanaoptical.com',
  };
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return "As soon as possible";
  try {
    return new Date(dateStr).toLocaleDateString("en-IN", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    return dateStr;
  }
}

// ─── Email Types ─────────────────────────────────────────────────────────────

export interface AppointmentEmailData {
  name: string;
  phone: string;
  email?: string | null;
  testType: string;
  preferredDate?: string | null;
  preferredTime?: string | null;
  wearsGlasses?: string | null;
  notes?: string | null;
}

export interface InquiryEmailData {
  name: string;
  phone: string;
  email?: string | null;
  interest: string;
  message?: string | null;
}

// ─── 1. Eye Test Booking: Dual Email (Owner + Customer) ───────────────────────

export async function sendAppointmentConfirmation(
  data: AppointmentEmailData
): Promise<void> {
  const transporter = getTransporter();
  if (!transporter) return;
  const ownerEmail = process.env.SMTP_FROM!.trim();
  const recipients = await getNotificationRecipients(ownerEmail);
  const STORE_INFO = await storeInfo();
  const dateDisplay = escapeHtml(formatDate(data.preferredDate));
  const timeDisplay = escapeHtml(data.preferredTime || "Flexible");
  const safe = {
    name: escapeHtml(data.name),
    phone: escapeHtml(data.phone),
    email: escapeHtml(data.email || 'Not provided'),
    testType: escapeHtml(data.testType),
    wearsGlasses: escapeHtml(data.wearsGlasses),
    notes: escapeHtml(data.notes),
  };
  const phoneDigits = data.phone.replace(/[^0-9]/g, '');

  // ── A. Email to Store Owner / Staff ──
  const ownerHtml = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8" /></head>
    <body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;">
      <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
              <!-- Header -->
              <tr>
                <td style="background:#0f172a;padding:28px 32px;border-bottom:4px solid #fc5a06;">
                  <span style="background:#fc5a06;color:#ffffff;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;text-transform:uppercase;letter-spacing:0.8px;">
                    New Appointment Alert
                  </span>
                  <h1 style="margin:12px 0 0;color:#ffffff;font-size:22px;font-weight:800;">
                    Eye Test Booking Request
                  </h1>
                  <p style="margin:4px 0 0;color:#94a3b8;font-size:13px;">
                    Submitted via Darshana Optical Website
                  </p>
                </td>
              </tr>
              <!-- Content -->
              <tr>
                <td style="padding:32px;">
                  <p style="margin:0 0 20px;font-size:15px;line-height:1.5;">
                    A new eye examination request has been submitted by <strong>${safe.name}</strong>. Details below:
                  </p>
                  
                  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:24px;">
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;width:140px;">Customer Name</td><td style="padding:8px 0;font-size:14px;font-weight:700;color:#0f172a;">${safe.name}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Phone Number</td><td style="padding:8px 0;font-size:14px;font-weight:700;color:#fc5a06;"><a href="tel:${safe.phone}" style="color:#fc5a06;text-decoration:none;">${safe.phone}</a></td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Customer Email</td><td style="padding:8px 0;font-size:13px;color:#0f172a;">${safe.email}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Service Requested</td><td style="padding:8px 0;font-size:14px;font-weight:600;color:#0f172a;">${safe.testType}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Preferred Date</td><td style="padding:8px 0;font-size:14px;font-weight:600;color:#0f172a;">${dateDisplay}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Preferred Time</td><td style="padding:8px 0;font-size:14px;font-weight:600;color:#0f172a;">${timeDisplay}</td></tr>
                    ${data.wearsGlasses ? `<tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Currently Wears Glasses?</td><td style="padding:8px 0;font-size:13px;color:#0f172a;">${safe.wearsGlasses}</td></tr>` : ''}
                    ${data.notes ? `<tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Notes / Concerns</td><td style="padding:8px 0;font-size:13px;color:#0f172a;font-style:italic;">${safe.notes}</td></tr>` : ''}
                  </table>

                  <!-- Action Buttons -->
                  <table width="100%" cellpadding="0" cellspacing="0">
                    <tr>
                      <td align="center">
                        <a href="tel:${safe.phone}" style="display:inline-block;background:#fc5a06;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;margin-right:12px;">
                          📞 Call Customer
                        </a>
                        <a href="https://wa.me/91${phoneDigits}" style="display:inline-block;background:#25d366;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;">
                          💬 Message on WhatsApp
                        </a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
              <!-- Footer -->
              <tr>
                <td style="background:#f8fafc;padding:16px 32px;text-align:center;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
                  Darshana Optical Internal Notifications · Harur, Tamil Nadu
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const tasks: Promise<any>[] = [
    transporter.sendMail({
      from: `"Darshana Optical System" <${ownerEmail}>`,
      to: recipients.to,
      cc: recipients.cc,
      bcc: recipients.bcc,
      subject: `🔔 New Eye Test Booking: ${safeSubject(data.name)} (${safeSubject(data.phone)})`,
      html: ownerHtml,
      replyTo: data.email || ownerEmail,
    }),
  ];

  // ── B. Email to Customer (if email provided) ──
  if (data.email && data.email.includes("@")) {
    const customerHtml = `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8" /></head>
      <body style="margin:0;padding:0;background:#f8fafc;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;">
        <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
          <tr>
            <td align="center">
              <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.06);">
                <!-- Header -->
                <tr>
                  <td style="background:linear-gradient(135deg, #fc5a06 0%, #ea580c 100%);padding:36px 32px;text-align:center;">
                    <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:800;letter-spacing:-0.4px;">
                      Darshana Optical
                    </h1>
                    <p style="margin:6px 0 0;color:rgba(255,255,255,0.9);font-size:13px;">
                      Eye Care &amp; Premium Eyewear · Harur
                    </p>
                  </td>
                </tr>
                <!-- Content -->
                <tr>
                  <td style="padding:36px 32px;">
                    <p style="margin:0 0 12px;font-size:16px;color:#0f172a;">
                      Dear <strong>${safe.name}</strong>,
                    </p>
                    <p style="margin:0 0 24px;font-size:14.5px;color:#334155;line-height:1.6;">
                      Thank you for choosing <strong>Darshana Optical</strong>. We have successfully received your eye testing appointment request. Our team will review your requested slot and confirm shortly.
                    </p>

                    <!-- Summary Card -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #ffedd5;border-radius:14px;padding:24px;margin-bottom:28px;">
                      <tr>
                        <td style="padding:0 0 14px;border-bottom:1px solid #fed7aa;">
                          <span style="font-size:12px;font-weight:800;color:#ea580c;text-transform:uppercase;letter-spacing:0.5px;">
                            Appointment Summary
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding-top:14px;">
                          <table width="100%" cellpadding="0" cellspacing="0">
                            <tr><td style="padding:6px 0;font-size:13px;color:#7c2d12;width:140px;">Service</td><td style="padding:6px 0;font-size:14px;font-weight:700;color:#431407;">${safe.testType}</td></tr>
                            <tr><td style="padding:6px 0;font-size:13px;color:#7c2d12;">Date</td><td style="padding:6px 0;font-size:14px;font-weight:700;color:#431407;">${dateDisplay}</td></tr>
                            <tr><td style="padding:6px 0;font-size:13px;color:#7c2d12;">Time Window</td><td style="padding:6px 0;font-size:14px;font-weight:700;color:#431407;">${timeDisplay}</td></tr>
                            <tr><td style="padding:6px 0;font-size:13px;color:#7c2d12;">Phone</td><td style="padding:6px 0;font-size:13px;color:#431407;">${safe.phone}</td></tr>
                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- Visit Tips -->
                    <div style="background:#f8fafc;border-left:4px solid #fc5a06;padding:16px 20px;border-radius:0 12px 12px 0;margin-bottom:28px;">
                      <h4 style="margin:0 0 8px;font-size:13.5px;color:#0f172a;">Important tips for your visit:</h4>
                      <ul style="margin:0;padding-left:20px;font-size:13px;color:#475569;line-height:1.6;">
                        <li>If you wear glasses or contact lenses, please bring your existing pair with you.</li>
                        <li>A comprehensive eye examination typically takes 20 to 30 minutes.</li>
                      </ul>
                    </div>

                    <!-- Store Location & Contact -->
                    <p style="margin:0 0 6px;font-size:13px;color:#334155;line-height:1.5;">
                      📍 <strong>Address:</strong> ${STORE_INFO.address}
                    </p>
                    <p style="margin:0 0 20px;font-size:13px;color:#334155;line-height:1.5;">
                      📞 <strong>Phone:</strong> <a href="${STORE_INFO.tel}" style="color:#fc5a06;text-decoration:none;font-weight:600;">${STORE_INFO.phone}</a>
                    </p>

                    <table width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td align="center">
                          <a href="https://wa.me/${STORE_INFO.phoneRaw}?text=Hi%20Darshana%20Optical,%20checking%20on%20my%20appointment" style="display:inline-block;background:#25d366;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:13.5px;">
                            💬 Chat on WhatsApp
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <!-- Footer -->
                <tr>
                  <td style="background:#f1f5f9;padding:20px 32px;text-align:center;border-top:1px solid #e2e8f0;">
                    <p style="margin:0;font-size:12px;color:#64748b;">
                      © ${new Date().getFullYear()} ${STORE_INFO.name} · Harur, Tamil Nadu<br />
                      <a href="${STORE_INFO.websiteUrl}" style="color:#fc5a06;text-decoration:none;">${STORE_INFO.websiteUrl}</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
    `;

    tasks.push(
      transporter.sendMail({
        from: `"${STORE_INFO.name}" <${ownerEmail}>`,
        to: data.email,
        subject: `Appointment Request Confirmed — Darshana Optical`,
        html: customerHtml,
      })
    );
  }

  // Execute both mail dispatches safely
  const results = await Promise.allSettled(tasks);
  results.forEach((res, i) => {
    if (res.status === "rejected") {
      console.error(`[mailer] Appointment email #${i + 1} failed:`, res.reason);
    }
  });
}

// ─── 2. Inquiry Notification: Dual Email (Owner + Customer) ───────────────────

export async function sendInquiryNotification(
  data: InquiryEmailData
): Promise<void> {
  const transporter = getTransporter();
  if (!transporter) return;
  const ownerEmail = process.env.SMTP_FROM!.trim();
  const recipients = await getNotificationRecipients(ownerEmail);
  const STORE_INFO = await storeInfo();
  const safe = {
    name: escapeHtml(data.name),
    phone: escapeHtml(data.phone),
    email: escapeHtml(data.email || 'Not provided'),
    interest: escapeHtml(data.interest),
    message: escapeHtml(data.message),
  };
  const phoneDigits = data.phone.replace(/[^0-9]/g, '');

  // ── A. Email to Store Owner / Staff ──
  const ownerHtml = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8" /></head>
    <body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;">
      <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
              <!-- Header -->
              <tr>
                <td style="background:#0f172a;padding:28px 32px;border-bottom:4px solid #fc5a06;">
                  <span style="background:#fc5a06;color:#ffffff;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;text-transform:uppercase;letter-spacing:0.8px;">
                    New Website Inquiry
                  </span>
                  <h1 style="margin:12px 0 0;color:#ffffff;font-size:22px;font-weight:800;">
                    Customer Inquiry Received
                  </h1>
                </td>
              </tr>
              <!-- Content -->
              <tr>
                <td style="padding:32px;">
                  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:24px;">
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;width:130px;">Name</td><td style="padding:8px 0;font-size:14px;font-weight:700;color:#0f172a;">${safe.name}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Phone</td><td style="padding:8px 0;font-size:14px;font-weight:700;color:#fc5a06;"><a href="tel:${safe.phone}" style="color:#fc5a06;text-decoration:none;">${safe.phone}</a></td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Email</td><td style="padding:8px 0;font-size:13px;color:#0f172a;">${safe.email}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Interest</td><td style="padding:8px 0;font-size:14px;font-weight:600;color:#0f172a;">${safe.interest}</td></tr>
                    <tr><td style="padding:8px 0;font-size:13px;color:#64748b;">Message</td><td style="padding:8px 0;font-size:14px;color:#334155;line-height:1.5;">${data.message ? safe.message : 'No additional message provided.'}</td></tr>
                  </table>

                  <!-- Actions -->
                  <table width="100%" cellpadding="0" cellspacing="0">
                    <tr>
                      <td align="center">
                        <a href="tel:${safe.phone}" style="display:inline-block;background:#fc5a06;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;margin-right:12px;">
                          📞 Call Customer
                        </a>
                        <a href="https://wa.me/91${phoneDigits}" style="display:inline-block;background:#25d366;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;">
                          💬 Message on WhatsApp
                        </a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
              <!-- Footer -->
              <tr>
                <td style="background:#f8fafc;padding:16px 32px;text-align:center;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
                  Darshana Optical Internal Notifications · Harur
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const tasks: Promise<any>[] = [
    transporter.sendMail({
      from: `"Darshana Optical Website" <${ownerEmail}>`,
      to: recipients.to,
      cc: recipients.cc,
      bcc: recipients.bcc,
      subject: `📩 New Customer Inquiry: ${safeSubject(data.name)} (${safeSubject(data.interest)})`,
      html: ownerHtml,
      replyTo: data.email || ownerEmail,
    }),
  ];

  // ── B. Email to Customer (if email provided) ──
  if (data.email && data.email.includes("@")) {
    const customerHtml = `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8" /></head>
      <body style="margin:0;padding:0;background:#f8fafc;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;">
        <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
          <tr>
            <td align="center">
              <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.06);">
                <!-- Header -->
                <tr>
                  <td style="background:linear-gradient(135deg, #fc5a06 0%, #ea580c 100%);padding:36px 32px;text-align:center;">
                    <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:800;letter-spacing:-0.4px;">
                      Darshana Optical
                    </h1>
                    <p style="margin:6px 0 0;color:rgba(255,255,255,0.9);font-size:13px;">
                      Eye Care &amp; Premium Eyewear · Harur
                    </p>
                  </td>
                </tr>
                <!-- Content -->
                <tr>
                  <td style="padding:36px 32px;">
                    <p style="margin:0 0 12px;font-size:16px;color:#0f172a;">
                      Dear <strong>${safe.name}</strong>,
                    </p>
                    <p style="margin:0 0 20px;font-size:14.5px;color:#334155;line-height:1.6;">
                      Thank you for contacting <strong>Darshana Optical</strong>. We have received your inquiry regarding <strong>${safe.interest}</strong>. Our optometrist or customer support team will be in touch with you shortly.
                    </p>

                    <!-- Inquiry Summary -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:14px;padding:20px;margin-bottom:24px;">
                      <tr><td style="padding:6px 0;font-size:13px;color:#64748b;width:130px;">Inquiry Topic</td><td style="padding:6px 0;font-size:14px;font-weight:700;color:#0f172a;">${safe.interest}</td></tr>
                      ${data.message ? `<tr><td style="padding:6px 0;font-size:13px;color:#64748b;">Your Message</td><td style="padding:6px 0;font-size:13.5px;color:#334155;font-style:italic;">"${safe.message}"</td></tr>` : ''}
                    </table>

                    <p style="margin:0 0 8px;font-size:13.5px;color:#334155;line-height:1.5;">
                      Need immediate optical advice or looking for a specific frame? Feel free to call us directly:
                    </p>
                    <p style="margin:0 0 20px;font-size:13px;color:#334155;line-height:1.5;">
                      📞 <strong>Phone:</strong> <a href="${STORE_INFO.tel}" style="color:#fc5a06;text-decoration:none;font-weight:600;">${STORE_INFO.phone}</a><br />
                      📍 <strong>Address:</strong> ${STORE_INFO.address}
                    </p>

                    <table width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td align="center">
                          <a href="https://wa.me/${STORE_INFO.phoneRaw}?text=Hi%20Darshana%20Optical,%20following%20up%20on%20my%20inquiry" style="display:inline-block;background:#25d366;color:#ffffff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:13.5px;">
                            💬 Chat on WhatsApp
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <!-- Footer -->
                <tr>
                  <td style="background:#f1f5f9;padding:20px 32px;text-align:center;border-top:1px solid #e2e8f0;">
                    <p style="margin:0;font-size:12px;color:#64748b;">
                      © ${new Date().getFullYear()} ${STORE_INFO.name} · Harur, Tamil Nadu<br />
                      <a href="${STORE_INFO.websiteUrl}" style="color:#fc5a06;text-decoration:none;">${STORE_INFO.websiteUrl}</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
    `;

    tasks.push(
      transporter.sendMail({
        from: `"${STORE_INFO.name}" <${ownerEmail}>`,
        to: data.email,
        subject: `Thank you for contacting Darshana Optical!`,
        html: customerHtml,
      })
    );
  }

  // Execute both mail dispatches safely
  const results = await Promise.allSettled(tasks);
  results.forEach((res, i) => {
    if (res.status === "rejected") {
      console.error(`[mailer] Inquiry email #${i + 1} failed:`, res.reason);
    }
  });
}
