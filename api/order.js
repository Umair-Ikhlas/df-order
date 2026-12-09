const crypto = require("crypto");
const { ENV, CATALOG, cors, hs, clean, h, sendMail, emailShell, readBody, orderPipeline, productIds } = require("../lib/core");

const ASSOC = (id, typeId) => ({ to: { id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: typeId }] });
const fail = (res, code, error) => res.status(code).json({ ok: false, error });

// Light in-memory rate limit (per warm instance)
const hits = new Map();
function limited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => t > now - 600000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 6;
}

async function nextOrderId() {
  const r = await hs("POST", "/crm/v3/objects/orders/search", {
    filterGroups: [{ filters: [{ propertyName: "df_receipt_token", operator: "HAS_PROPERTY" }] }],
    sorts: [{ propertyName: "hs_createdate", direction: "DESCENDING" }], properties: ["hs_order_name"], limit: 1,
  });
  const last = r.data.results?.[0]?.properties?.hs_order_name || "";
  const n = parseInt(last.replace(/\D/g, ""), 10);
  return "DF-" + (Number.isFinite(n) && n >= 1001 ? n + 1 : 1001);
}

module.exports = async (req, res) => {
  if (cors(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return fail(res, 405, "POST only");
  const b = await readBody(req);
  if (!b) return fail(res, 400, "Invalid request");
  if (b.company) return res.json({ ok: true, type: "signup" }); // honeypot
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0] || "x";
  if (limited(ip)) return fail(res, 429, "Too many submissions. Please wait a few minutes and try again.");

  const intent = b.intent === "order" ? "order" : "signup";
  const name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase(), city = clean(b.city, 60);
  const address = clean(b.address, 300), notes = clean(b.notes, 1000), interest = clean(b.interest, 500);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.deliveryDate || "") ? b.deliveryDate : "";
  const updates = !!b.updates;
  let digits = String(b.whatsapp || "").replace(/\D/g, "");
  if (!name || !city || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || digits.length < 10)
    return fail(res, 422, "Please check your name, email, WhatsApp number and city.");
  if (digits.length === 11 && digits[0] === "0") digits = "92" + digits.slice(1);
  const wa = "+" + digits;

  let items = [];
  if (intent === "order") {
    if (!address) return fail(res, 422, "Please add your delivery address.");
    items = (Array.isArray(b.items) ? b.items : []).slice(0, 30).filter(i => CATALOG[i.sku]).map(i => {
      const p = CATALOG[i.sku];
      const size = p.sizes.includes(i.size) ? i.size : p.sizes[0];
      return { sku: p.sku, name: p.name, size, qty: Math.max(1, Math.min(50, parseInt(i.qty, 10) || 1)), fabric: clean(i.fabric, 150) };
    });
    if (!items.length) return fail(res, 422, "Please choose at least one piece.");
  }

  const [first, ...rest] = name.split(/\s+/); const last = rest.join(" ");
  const errors = [];

  // ---- 1. Contact: create or update by email ----
  let contactId = null, existingType = "", existingStage = "";
  const s = await hs("POST", "/crm/v3/objects/contacts/search", {
    filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: email }] }],
    properties: ["df_contact_type", "lifecyclestage"], limit: 1,
  });
  if (s.ok && s.data.results?.length) {
    contactId = s.data.results[0].id;
    existingType = s.data.results[0].properties.df_contact_type || "";
    existingStage = s.data.results[0].properties.lifecyclestage || "";
  }
  const isCustomer = intent === "order" || existingType === "Customer";
  const props = {
    email, firstname: first, lastname: last, mobilephone: wa, phone: wa, city, country: "Pakistan",
    df_contact_type: isCustomer ? "Customer" : "Lead",
  };
  if (address) props.address = address;
  if (isCustomer) props.lifecyclestage = "customer";
  else if (!contactId || ["", "subscriber"].includes(existingStage)) props.lifecyclestage = "lead";

  let c;
  if (contactId) {
    c = await hs("PATCH", `/crm/v3/objects/contacts/${contactId}`, { properties: props });
    if (!c.ok) { delete props.lifecyclestage; c = await hs("PATCH", `/crm/v3/objects/contacts/${contactId}`, { properties: props }); }
  } else {
    c = await hs("POST", "/crm/v3/objects/contacts", { properties: props });
    if (c.ok) contactId = c.data.id;
  }
  if (!c.ok) errors.push("contact: " + (c.data.message || c.status));

  // ---- Signup only ----
  if (intent === "signup") {
    if (interest && contactId) {
      await hs("POST", "/crm/v3/objects/notes", {
        properties: { hs_timestamp: new Date().toISOString(), hs_note_body: "Signed up on the DF order form. Interested in: " + h(interest) },
        associations: [ASSOC(contactId, 202)],
      });
    }
    const inner = `<p style="font-size:15px;line-height:1.6">Hi ${h(first)},</p>
<p style="font-size:15px;line-height:1.6">Thank you for signing up with <b>Designer Furniture</b>. Every piece we make is built on a solid wood frame, hand-finished in high-gloss lacquers and detailed in brass and gold — and made to order for your space.</p>
<p style="font-size:15px;line-height:1.6">${updates ? "We'll keep you posted on new pieces and offers. " : ""}Whenever you're ready, send us an order request or simply WhatsApp us on <b>0300 8490911</b> to talk fabrics, finishes and sizes.</p>
<p style="margin:24px 0"><a href="${h(ENV.site)}" style="background:#142a24;color:#ffffff;text-decoration:none;padding:13px 24px;border-radius:6px;font-weight:bold;display:inline-block">Browse the collection</a>
&nbsp; <a href="https://www.instagram.com/designerfurniturepk/" style="color:#9c7a44;font-weight:bold">Follow us on Instagram</a></p>
<p style="font-size:15px;line-height:1.6">Warm regards,<br>Team Designer Furniture</p>`;
    await Promise.all([
      sendMail({ to: email, subject: "Welcome to Designer Furniture", html: emailShell(`Welcome, ${first}`, inner),
        text: `Hi ${first},\n\nThank you for signing up with Designer Furniture. Whenever you're ready, send us an order request at ${ENV.site} or WhatsApp 0300 8490911.\n\nTeam Designer Furniture` }),
      sendMail({ to: ENV.admin, replyTo: email, subject: `New DF lead: ${name}`,
        html: emailShell("New lead signed up", `<p>${h(name)} · ${h(email)} · ${h(wa)} · ${h(city)}</p>${interest ? `<p><b>Interested in:</b> ${h(interest)}</p>` : ""}${errors.length ? `<p style="color:#b3412f"><b>HubSpot sync problem:</b> ${h(errors.join("; "))}</p>` : "<p>Saved in HubSpot as a Lead.</p>"}`),
        text: `New lead: ${name}, ${email}, ${wa}, ${city}` }),
    ]);
    if (errors.length) console.error("signup", email, errors);
    return res.json({ ok: true, type: "signup" });
  }

  // ---- 2. Order ----
  const [orderId, pipe, prodIds] = await Promise.all([nextOrderId(), orderPipeline(), productIds()]);
  const token = crypto.randomBytes(16).toString("hex");

  const li = await hs("POST", "/crm/v3/objects/line_items/batch/create", {
    inputs: items.map(i => ({ properties: {
      name: `${i.sku} · ${i.name}`, quantity: String(i.qty), price: "0", hs_sku: i.sku,
      description: `Size/option: ${i.size} | Fabric/colour: ${i.fabric || "As catalogue"}`,
      ...(prodIds[i.sku] ? { hs_product_id: String(prodIds[i.sku]) } : {}),
    } })),
  });
  const lineIds = li.ok ? li.data.results.map(r => r.id) : [];
  if (!li.ok) errors.push("line items: " + (li.data.message || li.status));

  const oprops = {
    hs_order_name: orderId, hs_currency_code: "PKR",
    hs_shipping_address_street: address, hs_shipping_address_city: city,
    df_order_notes: notes, df_whatsapp: wa, df_receipt_token: token,
    ...(date ? { df_delivery_date: date } : {}),
    ...(pipe.pipeline ? { hs_pipeline: pipe.pipeline, hs_pipeline_stage: pipe.stage } : {}),
  };
  const assoc = [...(contactId ? [ASSOC(contactId, 507)] : []), ...lineIds.map(id => ASSOC(id, 513))];
  const o = await hs("POST", "/crm/v3/objects/orders", { properties: oprops, associations: assoc });
  const hsOrderId = o.ok ? o.data.id : null;
  if (!o.ok) errors.push("order: " + (o.data.message || o.status));

  const fmt = d => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", ...d });
  const now = new Date();
  const dateLabel = fmt({ hour: "numeric", minute: "2-digit" }).format(now);
  const deliveryLabel = date ? fmt({ timeZone: "UTC" }).format(new Date(date + "T00:00:00Z")) : "";
  const order = { orderId, date: dateLabel, name, email, whatsapp: wa, city, address, deliveryDate: deliveryLabel, notes, items };

  // ---- 3. Emails ----
  const receiptUrl = `${ENV.site}/?r=${token}`;
  const rows = items.map(i => `<tr><td style="padding:9px 8px;border-bottom:1px solid #eee;color:#9c7a44;font-weight:bold">${h(i.sku)}</td>
<td style="padding:9px 8px;border-bottom:1px solid #eee">${h(i.name)}<br><span style="color:#6b6f69;font-size:12px">${h(i.size)} · ${h(i.fabric || "As catalogue")}</span></td>
<td style="padding:9px 8px;border-bottom:1px solid #eee;text-align:center">${i.qty}</td></tr>`).join("");
  const textRows = items.map(i => `- ${i.sku} ${i.name} | ${i.size} | ${i.fabric || "As catalogue"} | Qty ${i.qty}`).join("\n");
  const table = `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin:8px 0 18px">
<tr style="background:#142a24;color:#fff"><th align="left" style="padding:9px 8px">Ref</th><th align="left" style="padding:9px 8px">Piece</th><th style="padding:9px 8px">Qty</th></tr>${rows}</table>`;
  const tr = (k, v) => `<tr><td style="color:#6b6f69;width:150px;vertical-align:top">${k}</td><td>${v}</td></tr>`;
  const details = `<table width="100%" style="font-size:14px;line-height:1.6;margin-bottom:14px">
${tr("Order number", `<b>${h(orderId)}</b>`)}${tr("Date", h(dateLabel))}${tr("WhatsApp", h(wa))}
${tr("Delivery address", `${h(address)}, ${h(city)}`)}${tr("Preferred delivery", h(deliveryLabel || "To be confirmed"))}
${notes ? tr("Notes", h(notes).replace(/\n/g, "<br>")) : ""}</table>`;
  const inner = `<p style="font-size:15px;line-height:1.6">Hi ${h(first)}, thank you for your order request. Here is your receipt.</p>${details}${table}
<p style="background:#fbf6ec;border-radius:6px;padding:12px 14px;font-size:14px;line-height:1.5;color:#142a24">Every piece is made to order. Our team will contact you on WhatsApp to confirm pricing, fabric, finish and delivery before production begins.</p>
<p style="margin:22px 0"><a href="${h(receiptUrl)}" style="background:#142a24;color:#ffffff;text-decoration:none;padding:13px 24px;border-radius:6px;font-weight:bold;display:inline-block">View / download PDF receipt</a></p>
<p style="font-size:15px;line-height:1.6">Warm regards,<br>Team Designer Furniture</p>`;
  const hsLink = hsOrderId ? `https://app-na2.hubspot.com/contacts/${ENV.portal}/record/0-123/${hsOrderId}` : "";

  const [sent] = await Promise.all([
    sendMail({ to: email, subject: `Your order receipt ${orderId} · Designer Furniture`, html: emailShell(`Order receipt ${orderId}`, inner),
      text: `Hi ${first},\n\nThank you for your order request ${orderId} (${dateLabel}).\n\n${textRows}\n\nDelivery: ${address}, ${city}\nPreferred delivery: ${deliveryLabel || "To be confirmed"}\n\nOur team will contact you on WhatsApp to confirm pricing and details.\nPDF receipt: ${receiptUrl}\n\nTeam Designer Furniture` }),
    sendMail({ to: ENV.admin, replyTo: email, subject: `New DF order ${orderId} — ${name}`,
      html: emailShell(`New order ${orderId}`, `<p><b>${h(name)}</b> · ${h(email)} · ${h(wa)}</p>${details}${table}${hsLink ? `<p><a href="${h(hsLink)}">Open order in HubSpot</a></p>` : ""}${errors.length ? `<p style="color:#b3412f"><b>HubSpot sync problem:</b> ${h(errors.join("; "))}</p>` : ""}`),
      text: `New order ${orderId} from ${name} (${email}, ${wa})\n${textRows}` }),
  ]);
  if (errors.length) console.error("order", orderId, errors);
  return res.json({ ok: true, type: "order", emailed: sent, order: { ...order, receipt: receiptUrl } });
};
