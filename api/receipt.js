const { cors, hs } = require("../lib/core");

module.exports = async (req, res) => {
  if (cors(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  const t = String(req.query.t || "");
  if (!/^[a-f0-9]{32}$/.test(t)) return res.status(404).json({ ok: false, error: "Receipt not found" });

  const s = await hs("POST", "/crm/v3/objects/orders/search", {
    filterGroups: [{ filters: [{ propertyName: "df_receipt_token", operator: "EQ", value: t }] }],
    properties: ["hs_order_name", "hs_createdate", "hs_shipping_address_street", "hs_shipping_address_city", "df_delivery_date", "df_order_notes", "df_whatsapp"],
    limit: 1,
  });
  const o = s.data.results?.[0];
  if (!o) return res.status(404).json({ ok: false, error: "Receipt not found" });

  const a = await hs("GET", `/crm/v3/objects/orders/${o.id}?associations=contacts,line_items`);
  const liIds = (a.data.associations?.["line items"]?.results || a.data.associations?.line_items?.results || []).map(x => ({ id: x.id }));
  const cId = (a.data.associations?.contacts?.results || [])[0]?.id;

  const [li, c] = await Promise.all([
    liIds.length ? hs("POST", "/crm/v3/objects/line_items/batch/read", { inputs: liIds, properties: ["name", "quantity", "description", "hs_sku"] }) : { data: { results: [] } },
    cId ? hs("GET", `/crm/v3/objects/contacts/${cId}?properties=firstname,lastname,email`) : { data: { properties: {} } },
  ]);
  const p = o.properties, cp = c.data.properties || {};
  const fmt = (d, opt) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", ...opt }).format(d);
  const items = (li.data.results || []).map(r => {
    const q = r.properties, d = q.description || "";
    const size = (d.match(/Size\/option: (.*?)( \||$)/) || [])[1] || "";
    const fabric = (d.match(/Fabric\/colour: (.*)$/) || [])[1] || "";
    return { sku: q.hs_sku || "", name: (q.name || "").replace(/^\S+ · /, ""), size, fabric: fabric === "As catalogue" ? "" : fabric, qty: Number(q.quantity) || 1 };
  }).sort((x, y) => x.sku.localeCompare(y.sku, "en", { numeric: true }));

  res.json({ ok: true, order: {
    orderId: p.hs_order_name, date: fmt(new Date(p.hs_createdate), { hour: "numeric", minute: "2-digit" }),
    name: [cp.firstname, cp.lastname].filter(Boolean).join(" "), email: cp.email || "", whatsapp: p.df_whatsapp || "",
    address: p.hs_shipping_address_street || "", city: p.hs_shipping_address_city || "",
    deliveryDate: p.df_delivery_date ? fmt(new Date(p.df_delivery_date + (p.df_delivery_date.length === 10 ? "T00:00:00Z" : "")), { timeZone: "UTC" }) : "",
    notes: p.df_order_notes || "", items,
  } });
};
