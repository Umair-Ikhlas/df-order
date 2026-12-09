(() => {
  const API = "https://designerfurniturepk.com/df-api";
  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const form = $("#orderForm"), plist = $("#plist"), search = $("#search"), cats = $("#cats");
  const selBox = $("#selected"), selCount = $("#selCount"), errBox = $("#err"), btn = $("#submitBtn");
  let products = [], cat = "All", lastReceipt = null;
  const selected = new Map(); // sku -> {qty,size,fabric}

  // ---------- receipt-only view (link from email) ----------
  const params = new URLSearchParams(location.search);
  if (params.get("r")) {
    form.hidden = true;
    fetch(`${API}/receipt.php?t=${encodeURIComponent(params.get("r"))}`)
      .then(r => r.json())
      .then(d => {
        if (!d.ok) throw new Error(d.error || "Receipt not found");
        showResult(d.order, true);
      })
      .catch(e => { showMessage("Receipt not found", "This receipt link is invalid or has expired. Please contact info@designerfurniturepk.com."); });
  }

  // ---------- catalog ----------
  fetch("products.json").then(r => r.json()).then(list => {
    products = list;
    const cs = ["All", ...new Set(list.map(p => p.category))];
    cats.innerHTML = cs.map(c => `<button type="button" class="chip${c === "All" ? " on" : ""}" data-c="${esc(c)}">${esc(c)}</button>`).join("");
    renderList();
  });

  cats.addEventListener("click", e => {
    const b = e.target.closest(".chip"); if (!b) return;
    cat = b.dataset.c;
    cats.querySelectorAll(".chip").forEach(x => x.classList.toggle("on", x === b));
    renderList();
  });
  search.addEventListener("input", renderList);
  search.addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });

  function renderList() {
    const q = search.value.trim().toLowerCase();
    const hits = products.filter(p =>
      (cat === "All" || p.category === cat) &&
      (!q || `${p.sku} ${p.name} ${p.category} ${p.specs}`.toLowerCase().includes(q)));
    plist.innerHTML = hits.length ? hits.map(p => `
      <li class="pitem${selected.has(p.sku) ? " on" : ""}" role="option" aria-selected="${selected.has(p.sku)}" tabindex="0" data-sku="${esc(p.sku)}">
        <img src="${esc(p.img)}" alt="" loading="lazy">
        <div class="pt"><span class="ref">REF. ${esc(p.sku)} · ${esc(p.category)}</span><b>${esc(p.name)}</b><span>${esc(p.specs)}</span></div>
        <div class="box">${selected.has(p.sku) ? "✓" : ""}</div>
      </li>`).join("") : `<li class="noresult">No pieces match "${esc(q)}"</li>`;
  }
  function toggle(sku) {
    if (selected.has(sku)) selected.delete(sku);
    else { const p = products.find(x => x.sku === sku); selected.set(sku, { qty: 1, size: p.sizes[0], fabric: "" }); }
    renderList(); renderSelected();
  }
  plist.addEventListener("click", e => { const li = e.target.closest(".pitem"); if (li) toggle(li.dataset.sku); });
  plist.addEventListener("keydown", e => { const li = e.target.closest(".pitem"); if (li && (e.key === " " || e.key === "Enter")) { e.preventDefault(); toggle(li.dataset.sku); } });

  function renderSelected() {
    selCount.textContent = selected.size;
    if (!selected.size) { selBox.innerHTML = `<p class="empty">No pieces selected yet — tick items above.</p>`; return; }
    selBox.innerHTML = [...selected].map(([sku, v]) => {
      const p = products.find(x => x.sku === sku);
      return `<div class="sitem" data-sku="${esc(sku)}">
        <img src="${esc(p.img)}" alt="">
        <div><span class="ref">REF. ${esc(sku)}</span> <b>${esc(p.name)}</b>
          <div class="row">
            <label>Qty<input type="number" min="1" max="50" value="${v.qty}" data-f="qty"></label>
            <label>Size / option<select data-f="size">${p.sizes.map(s => `<option${s === v.size ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
            <label class="fab">Fabric / colour preference<input maxlength="150" value="${esc(v.fabric)}" placeholder="As catalogue, or e.g. emerald velvet" data-f="fabric"></label>
          </div>
        </div>
        <button type="button" class="rm" aria-label="Remove ${esc(p.name)}">×</button>
      </div>`;
    }).join("");
  }
  selBox.addEventListener("input", e => {
    const it = e.target.closest(".sitem"), f = e.target.dataset.f; if (!it || !f) return;
    const v = selected.get(it.dataset.sku);
    v[f] = f === "qty" ? Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 1)) : e.target.value;
  });
  selBox.addEventListener("click", e => { if (e.target.closest(".rm")) toggle(e.target.closest(".sitem").dataset.sku); });

  // ---------- intent toggle ----------
  const today = new Date(); today.setDate(today.getDate() + 1);
  form.deliveryDate.min = today.toISOString().slice(0, 10);
  form.addEventListener("change", e => { if (e.target.name === "intent") setIntent(); });
  function setIntent() {
    const order = form.intent.value === "order";
    document.querySelectorAll(".order-only").forEach(el => el.hidden = !order);
    document.querySelectorAll(".signup-only").forEach(el => el.hidden = order);
    btn.textContent = order ? "Send order request" : "Sign me up";
  }
  setIntent();

  // ---------- submit ----------
  form.addEventListener("submit", async e => {
    e.preventDefault();
    errBox.hidden = true;
    form.querySelectorAll(".invalid").forEach(x => x.classList.remove("invalid"));
    const order = form.intent.value === "order";
    const need = ["name", "email", "whatsapp", "city"].concat(order ? ["address"] : []);
    const bad = need.filter(n => !form[n].value.trim());
    if (form.email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.value.trim())) bad.push("email");
    if (form.whatsapp.value && form.whatsapp.value.replace(/\D/g, "").length < 10) bad.push("whatsapp");
    bad.forEach(n => form[n].classList.add("invalid"));
    if (bad.length) return fail("Please fill in the highlighted fields.");
    if (order && !selected.size) return fail("Please choose at least one piece, or pick “Just sign up”.");

    const payload = {
      intent: form.intent.value,
      name: form.name.value.trim(), email: form.email.value.trim(), whatsapp: form.whatsapp.value.trim(),
      city: form.city.value.trim(), address: form.address.value.trim(),
      deliveryDate: form.deliveryDate.value, notes: form.notes.value.trim(), interest: form.interest.value.trim(),
      updates: form.updates.checked, company: form.company.value,
      items: order ? [...selected].map(([sku, v]) => ({ sku, qty: v.qty, size: v.size, fabric: v.fabric.trim() })) : []
    };
    btn.disabled = true; const label = btn.textContent; btn.textContent = "Sending…";
    try {
      const r = await fetch(`${API}/order.php`, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || "Something went wrong. Please try again or WhatsApp us on 0300 8490911.");
      if (d.type === "order") showResult(d.order, false);
      else showMessage(`Welcome, ${payload.name.split(" ")[0]}!`, `You're on the list. We've sent a welcome email to ${payload.email} — and we'll keep you posted on new pieces and offers.`);
    } catch (err) { fail(err.message); }
    finally { btn.disabled = false; btn.textContent = label; }
  });
  function fail(m) { errBox.textContent = m; errBox.hidden = false; errBox.scrollIntoView({ block: "center", behavior: "smooth" }); }

  // ---------- result + receipt ----------
  function showMessage(title, text) {
    form.hidden = true; $("#result").hidden = false;
    $("#resTitle").textContent = title; $("#resText").textContent = text;
    $("#receiptBox").innerHTML = ""; $("#dlBtn").hidden = true;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function showResult(o, fromLink) {
    lastReceipt = o;
    showMessage(fromLink ? `Order ${o.orderId}` : "Order request received", fromLink
      ? "Here is your order receipt. Download a PDF copy below."
      : `Thank you, ${o.name.split(" ")[0]}! Your order number is ${o.orderId}. A copy of this receipt has been emailed to ${o.email}. Our team will contact you on WhatsApp to confirm pricing and details.`);
    $("#receiptBox").innerHTML = `<div class="rcpt">
      <div class="rcpt-h"><span>Order <b>${esc(o.orderId)}</b></span><span>${esc(o.date)}</span></div>
      <div class="meta">
        <div><span>Name</span>${esc(o.name)}</div><div><span>WhatsApp</span>${esc(o.whatsapp)}</div>
        <div><span>Email</span>${esc(o.email)}</div><div><span>Preferred delivery</span>${esc(o.deliveryDate || "To be confirmed")}</div>
        <div style="grid-column:1/-1"><span>Delivery address</span>${esc(o.address)}, ${esc(o.city)}</div>
      </div>
      <table><thead><tr><th>Ref</th><th>Piece</th><th>Size / option</th><th>Fabric / colour</th><th>Qty</th></tr></thead><tbody>
      ${o.items.map(i => `<tr><td>${esc(i.sku)}</td><td>${esc(i.name)}</td><td>${esc(i.size)}</td><td>${esc(i.fabric || "As catalogue")}</td><td>${i.qty}</td></tr>`).join("")}
      </tbody></table>
      ${o.notes ? `<div class="meta"><div style="grid-column:1/-1"><span>Notes</span>${esc(o.notes)}</div></div>` : ""}
      <div class="meta"><div style="grid-column:1/-1"><span>Pricing</span>Made to order — our team will confirm pricing on WhatsApp.</div></div>
    </div>`;
    $("#dlBtn").hidden = false;
  }
  $("#againBtn").addEventListener("click", () => {
    if (params.get("r")) { location.href = location.pathname; return; }
    $("#result").hidden = true; form.hidden = false; form.reset(); selected.clear(); renderList(); renderSelected(); setIntent();
  });
  $("#dlBtn").addEventListener("click", () => lastReceipt && downloadPdf(lastReceipt));

  let logoData = null;
  fetch("img/logo-dark.png").then(r => r.blob()).then(b => { const fr = new FileReader(); fr.onload = () => logoData = fr.result; fr.readAsDataURL(b); });

  function downloadPdf(o) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const W = doc.internal.pageSize.getWidth(), G = [20, 42, 36], GOLD = [184, 148, 90];
    doc.setFillColor(...G); doc.rect(0, 0, W, 110, "F");
    if (logoData) doc.addImage(logoData, "PNG", 40, 24, 170, 62);
    doc.setTextColor(...GOLD); doc.setFont("times", "bold"); doc.setFontSize(11);
    doc.text("ORDER RECEIPT", W - 40, 46, { align: "right" });
    doc.setTextColor(255); doc.setFontSize(20); doc.text(o.orderId, W - 40, 72, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.text(o.date, W - 40, 90, { align: "right" });

    doc.setTextColor(30); doc.setFontSize(10);
    let y = 140;
    const kv = (k, v, x, yy, w) => { doc.setTextColor(120); doc.setFontSize(8); doc.text(k.toUpperCase(), x, yy); doc.setTextColor(30); doc.setFontSize(10.5); const lines = doc.splitTextToSize(v || "-", w); doc.text(lines, x, yy + 14); return lines.length * 13; };
    kv("Customer", o.name, 40, y, 240); kv("WhatsApp", o.whatsapp, 320, y, 230);
    y += 38; kv("Email", o.email, 40, y, 240); kv("Preferred delivery", o.deliveryDate || "To be confirmed", 320, y, 230);
    y += 38; y += kv("Delivery address", `${o.address}, ${o.city}`, 40, y, W - 80) + 18;

    doc.autoTable({
      startY: y, margin: { left: 40, right: 40 },
      head: [["Ref", "Piece", "Size / option", "Fabric / colour", "Qty"]],
      body: o.items.map(i => [i.sku, i.name, i.size, i.fabric || "As catalogue", String(i.qty)]),
      styles: { font: "helvetica", fontSize: 9.5, cellPadding: 6, textColor: 30, lineColor: [228, 221, 208], lineWidth: .5 },
      headStyles: { fillColor: G, textColor: 255, fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 46 }, 4: { cellWidth: 34, halign: "center" } },
      alternateRowStyles: { fillColor: [249, 247, 242] }
    });
    y = doc.lastAutoTable.finalY + 24;
    if (o.notes) { y += kv("Notes", o.notes, 40, y, W - 80) + 18; }
    doc.setFillColor(251, 246, 236); doc.roundedRect(40, y, W - 80, 46, 4, 4, "F");
    doc.setTextColor(...G); doc.setFontSize(10);
    doc.text("Every piece is made to order. Our team will contact you on WhatsApp to confirm", 52, y + 19);
    doc.text("pricing, fabric, finish and delivery before production begins.", 52, y + 34);
    const H = doc.internal.pageSize.getHeight();
    doc.setFillColor(...G); doc.rect(0, H - 50, W, 50, "F");
    doc.setTextColor(...GOLD); doc.setFontSize(9);
    doc.text("Designer Furniture · Made to order in Pakistan", 40, H - 22);
    doc.setTextColor(255); doc.text("info@designerfurniturepk.com · 0300 8490911 · @designerfurniturepk", W - 40, H - 22, { align: "right" });
    doc.save(`${o.orderId}-Designer-Furniture-Receipt.pdf`);
  }
})();
