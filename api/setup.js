// One-time HubSpot setup for DF. Call: /api/setup?key=SETUP_KEY  (safe to re-run; skips what exists)
const { ENV, catalogList, hs } = require("../lib/core");

async function ensureProperty(objectType, def, log) {
  const g = await hs("GET", `/crm/v3/properties/${objectType}/${def.name}`);
  if (g.ok) return log.push(`${objectType}.${def.name}: exists`);
  if (!def.groupName) {
    const groups = await hs("GET", `/crm/v3/properties/${objectType}/groups`);
    def.groupName = (groups.data.results || [])[0]?.name;
  }
  const r = await hs("POST", `/crm/v3/properties/${objectType}`, def);
  log.push(`${objectType}.${def.name}: ${r.ok ? "created" : "FAILED " + (r.data.message || r.status)}`);
}

module.exports = async (req, res) => {
  if (!process.env.SETUP_KEY || req.query.key !== process.env.SETUP_KEY) return res.status(403).json({ ok: false });
  const log = [];

  // 1. Custom properties
  await ensureProperty("contacts", {
    name: "df_contact_type", label: "DF Contact Type", type: "enumeration", fieldType: "select", groupName: "contactinformation",
    description: "Designer Furniture: Customer (placed an order) or Lead (signed up, not buying yet)",
    options: [{ label: "Customer", value: "Customer", displayOrder: 0 }, { label: "Lead", value: "Lead", displayOrder: 1 }],
  }, log);
  await ensureProperty("orders", { name: "df_delivery_date", label: "Preferred Delivery Date", type: "date", fieldType: "date" }, log);
  await ensureProperty("orders", { name: "df_order_notes", label: "Order Notes", type: "string", fieldType: "textarea" }, log);
  await ensureProperty("orders", { name: "df_whatsapp", label: "Customer WhatsApp", type: "string", fieldType: "phonenumber" }, log);
  await ensureProperty("orders", { name: "df_receipt_token", label: "Receipt Token", type: "string", fieldType: "text", description: "Used for the customer's receipt link. Do not edit." }, log);

  // 2. Order pipeline
  const pl = await hs("GET", "/crm/v3/pipelines/orders");
  const existing = (pl.data.results || []).find(p => p.label === "DF Orders");
  if (existing) log.push("pipeline DF Orders: exists");
  else {
    const stages = ["New request", "Price confirmed", "Advance received", "In production", "Ready for delivery", "Delivered", "Cancelled"]
      .map((label, i) => ({ label, displayOrder: i, metadata: { state: i >= 5 ? "CLOSED" : "OPEN" } }));
    const r = await hs("POST", "/crm/v3/pipelines/orders", { label: "DF Orders", displayOrder: 0, stages });
    log.push(`pipeline DF Orders: ${r.ok ? "created" : "FAILED " + (r.data.message || r.status)}`);
    if (!r.ok) log.push("existing order pipelines: " + (pl.data.results || []).map(p => `${p.label} [${p.stages.map(s => s.label).join(", ")}]`).join(" | "));
  }

  // 3. Products (catalogue = admin inventory)
  const ex = await hs("POST", "/crm/v3/objects/products/search", {
    filterGroups: [{ filters: [{ propertyName: "hs_sku", operator: "HAS_PROPERTY" }] }], properties: ["hs_sku"], limit: 100,
  });
  const have = new Set((ex.data.results || []).map(p => p.properties.hs_sku));
  const toCreate = catalogList.filter(p => !have.has(p.sku)).map(p => ({ properties: {
    name: `${p.sku} · ${p.name}`, hs_sku: p.sku,
    description: `${p.category}. ${p.specs}. Sizes: ${p.sizes.filter(s => !s.startsWith("Custom")).join(" / ")}. Made to order.`,
    hs_images: `${ENV.site}/${p.img}`, hs_product_type: "inventory",
  } }));
  if (toCreate.length) {
    let r = await hs("POST", "/crm/v3/objects/products/batch/create", { inputs: toCreate });
    if (!r.ok) {
      toCreate.forEach(i => { delete i.properties.hs_images; delete i.properties.hs_product_type; });
      r = await hs("POST", "/crm/v3/objects/products/batch/create", { inputs: toCreate });
    }
    log.push(`products: ${r.ok ? `created ${toCreate.length}` : "FAILED " + (r.data.message || r.status)}`);
  } else log.push("products: all exist");

  // 4. Contact segments (lists)
  for (const [name, val] of [["DF – Customers", "Customer"], ["DF – Leads", "Lead"]]) {
    const g = await hs("GET", `/crm/v3/lists/object-type-id/0-1/name/${encodeURIComponent(name)}`);
    if (g.ok && g.data.list) { log.push(`list ${name}: exists`); continue; }
    const r = await hs("POST", "/crm/v3/lists", {
      name, objectTypeId: "0-1", processingType: "DYNAMIC",
      filterBranch: { filterBranchType: "OR", filters: [], filterBranches: [{ filterBranchType: "AND", filterBranches: [], filters: [
        { filterType: "PROPERTY", property: "df_contact_type", operation: { operationType: "ENUMERATION", operator: "IS_ANY_OF", values: [val] } },
      ] }] },
    });
    log.push(`list ${name}: ${r.ok ? "created" : "FAILED " + (r.data.message || r.status)}`);
  }

  // 5. Check email config
  log.push(`SMTP_PASS set: ${!!process.env.SMTP_PASS}`);
  res.json({ ok: true, log });
};
