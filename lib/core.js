// Shared helpers for the Designer Furniture order backend (Vercel serverless).
const nodemailer = require("nodemailer");
const catalogList = require("./catalog.json");

const ENV = {
  token: process.env.HUBSPOT_TOKEN,
  portal: process.env.HUBSPOT_PORTAL || "248235871",
  site: process.env.SITE_URL || "https://order.designerfurniturepk.com",
  from: process.env.MAIL_FROM || "info@designerfurniturepk.com",
  admin: process.env.ADMIN_EMAIL || "info@designerfurniturepk.com",
  smtpHost: process.env.SMTP_HOST || "mail.designerfurniturepk.com",
  smtpPort: Number(process.env.SMTP_PORT || 465),
  smtpUser: process.env.SMTP_USER || "info@designerfurniturepk.com",
  smtpPass: process.env.SMTP_PASS,
  origins: (process.env.ALLOWED_ORIGINS || "https://order.designerfurniturepk.com,https://umair-ikhlas.github.io").split(","),
};
const CATALOG = Object.fromEntries(catalogList.map(p => [p.sku, p]));

function cors(req, res) {
  const o = req.headers.origin;
  if (o && ENV.origins.includes(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") { res.status(204).end(); return true; }
  return false;
}

async function hs(method, path, body) {
  const r = await fetch("https://api.hubapi.com" + path, {
    method,
    headers: { Authorization: `Bearer ${ENV.token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await r.json(); } catch { }
  return { status: r.status, ok: r.ok, data };
}

const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let transport;
async function sendMail({ to, subject, html, text, replyTo }) {
  if (!ENV.smtpPass) { console.error("SMTP_PASS not set; email skipped:", subject); return false; }
  transport ||= nodemailer.createTransport({
    host: ENV.smtpHost, port: ENV.smtpPort, secure: ENV.smtpPort === 465,
    auth: { user: ENV.smtpUser, pass: ENV.smtpPass },
  });
  try {
    await transport.sendMail({ from: `"Designer Furniture" <${ENV.from}>`, to, subject, html, text, replyTo: replyTo || ENV.from });
    return true;
  } catch (e) { console.error("mail failed", to, subject, e.message); return false; }
}

function emailShell(title, inner) {
  const logo = ENV.site + "/img/logo-dark.png";
  return `<!DOCTYPE html><html><body style="margin:0;background:#f9f7f2;font-family:Arial,Helvetica,sans-serif;color:#1c2420">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9f7f2;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e4ddd0;border-radius:10px;overflow:hidden">
<tr><td style="background:#142a24;padding:22px 28px"><img src="${h(logo)}" alt="Designer Furniture" width="180" style="display:block;width:180px;height:auto"></td></tr>
<tr><td style="padding:28px"><h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:26px;color:#142a24;margin:0 0 14px">${h(title)}</h1>${inner}</td></tr>
<tr><td style="background:#142a24;color:#d9d3c6;font-size:12px;padding:16px 28px">Designer Furniture · Made to order in Pakistan<br>
<a href="mailto:info@designerfurniturepk.com" style="color:#b8945a">info@designerfurniturepk.com</a> · 0300 8490911 ·
<a href="https://www.instagram.com/designerfurniturepk/" style="color:#b8945a">@designerfurniturepk</a></td></tr>
</table></td></tr></table></body></html>`;
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return null; } }
  const chunks = []; for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

// Find the DF order pipeline + first stage (set up by /api/setup)
async function orderPipeline() {
  const r = await hs("GET", "/crm/v3/pipelines/orders");
  const list = r.data.results || [];
  const p = list.find(x => x.label === "DF Orders") || list[0];
  if (!p) return {};
  const stage = (p.stages || []).sort((a, b) => a.displayOrder - b.displayOrder)[0];
  return { pipeline: p.id, stage: stage && stage.id };
}

async function productIds() {
  const r = await hs("POST", "/crm/v3/objects/products/search", {
    filterGroups: [{ filters: [{ propertyName: "hs_sku", operator: "HAS_PROPERTY" }] }],
    properties: ["hs_sku"], limit: 100,
  });
  return Object.fromEntries((r.data.results || []).map(p => [p.properties.hs_sku, p.id]));
}

module.exports = { ENV, CATALOG, catalogList, cors, hs, clean, h, sendMail, emailShell, readBody, orderPipeline, productIds };
