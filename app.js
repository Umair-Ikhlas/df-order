(() => {
  // ---- HubSpot (aWahid portal) — public form endpoints, no secret keys needed ----
  const PORTAL = "248235871";
  const FORM_SIGNUP = "2c4c83e8-3d2d-4d78-b9b8-838aa6b510c7"; // DF – Lead Signup
  const FORM_ORDER = "2a9d0a78-e157-4c36-8bcd-98a0485fd003";  // DF – Order Request
  const WA = "923008490911";
  // ---- Meta Pixel — paste the numeric Pixel (dataset) ID between the quotes to switch it on; empty = off ----
  const META_PIXEL_ID = "";
  const SHOP = {
    name: "Designer Furniture",
    address: ["114-B, Commercial Broadway", "DHA Phase 8, Lahore, Pakistan"],
    phone: "0300 8490911", email: "info@designerfurniturepk.com", insta: "@designerfurniturepk",
  };
  const STATE_KEY = "df_state", STAFF_KEY = "df_staff", STATE_TTL = 12 * 3600e3; // progress is kept for 12 hours
  const INTERESTS = ["Sofas", "Accent Chairs", "Coffee & Side Tables", "Dining", "Bedroom", "Consoles", "Full home / interior project"];

  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } } };

  const loadedAt = Date.now();
  const isTouch = window.matchMedia && matchMedia("(pointer: coarse)").matches;
  const inApp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|WhatsApp|Line\/|Snapchat|TikTok|musical_ly|BytedanceWebview/i.test(navigator.userAgent);
  const signupForm = $("#signupForm"), orderForm = $("#orderForm"), welcome = $("#welcome"), result = $("#result");
  let lead = null, products = [], lastOrder = null;
  const cats_on = new Set(); // empty = All
  const selected = new Map();

  // ---------- campaign tracking ----------
  const params = new URLSearchParams(location.search);
  const staff = params.get("staff") === "1"; // DF team link (?staff=1): WhatsApp doesn't open by itself, no Pixel events
  if (!staff && /^\d+$/.test(META_PIXEL_ID)) {
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");
    fbq("init", META_PIXEL_ID); fbq("track", "PageView");
  }
  function track(kind, name, data) { try { if (window.fbq && !staff) fbq(kind, name, data || {}); } catch { } }
  // Short ad reference (from utm_ tags) added to the WhatsApp message, so each chat shows which ad it came from
  const adRef = ["utm_source", "utm_campaign", "utm_content"].map(k => (params.get(k) || "").replace(/[^\p{L}\p{N} _.\-]/gu, "").trim().slice(0, 40)).filter(Boolean).join(" / ");
  const refLine = adRef ? `\nRef: ${adRef}` : "";

  // ---------- helpers ----------
  function cookie(n) { return (document.cookie.match("(^|;)\\s*" + n + "=([^;]+)") || [])[2]; }
  async function submitHubSpot(formId, fields, pageName) {
    const body = {
      fields: Object.entries(fields).filter(([, v]) => v !== undefined && v !== "").map(([name, value]) => ({ objectTypeId: "0-1", name, value: String(value) })),
      // hutk + full URL (incl. utm_ tags) let HubSpot record where the lead came from: direct, Instagram, Facebook, QR code, ads…
      // When shop staff fill the form for a customer, the device's visitor cookie belongs to someone else:
      // leave it out, or HubSpot would merge this customer into the last person entered on this device.
      context: { pageUri: location.href, pageName, ...(cookie("hubspotutk") && !fields.df_filled_by ? { hutk: cookie("hubspotutk") } : {}) },
    };
    const r = await fetch(`https://api.hsforms.com/submissions/v3/integration/submit/${PORTAL}/${formId}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      const msg = (d.errors || []).map(e => e.message).join(" ") || "";
      throw new Error(/email/i.test(msg) ? "Please check your email address." : "Something went wrong. Please try again or WhatsApp us on 0300 8490911.");
    }
  }
  function normPhone(v) {
    let d = String(v).replace(/\D/g, "");
    if (d.length === 11 && d[0] === "0") d = "92" + d.slice(1);
    return "+" + d;
  }
  function setStep(n) {
    document.querySelectorAll(".steps li").forEach(li => {
      const s = +li.dataset.step; li.classList.toggle("on", s === n); li.classList.toggle("done", s < n);
    });
  }
  function show(el, scroll = true) {
    [signupForm, welcome, orderForm, result].forEach(x => x.hidden = x !== el);
    if (scroll) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function fail(form, m) { const e = form.querySelector(".err"); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: "center", behavior: "smooth" }); }
  function busy(btn, on, label) { btn.disabled = on; if (on) { btn.dataset.l = btn.textContent; btn.textContent = label; } else btn.textContent = btn.dataset.l || btn.textContent; }
  const waLink = text => `https://wa.me/${WA}?text=${encodeURIComponent(text)}`;

  // ---------- progress kept in this browser ----------
  // After signup, the customer often taps a WhatsApp button and later comes back to this page.
  // We remember where they were (welcome / choosing pieces / receipt) so they land back on the same screen
  // instead of an empty signup form. "Start a new signup" clears it.
  let view = "signup", resultMode = null;
  function saveState() {
    if (!lead) return;
    store.set(STATE_KEY, {
      t: Date.now(), lead, view, resultMode, order: lastOrder,
      picks: [...selected], form: view === "order" ? orderFields() : null,
    });
  }
  function orderFields() {
    const f = orderForm, o = {};
    ["address", "timeline", "deliveryDate", "notes", "price", "delivery", "advance"].forEach(n => o[n] = f[n].value);
    return o;
  }
  function clearState() { try { localStorage.removeItem(STATE_KEY); localStorage.removeItem("df_lead"); } catch { } }

  // ---------- STEP 1: signup ----------
  $("#interestChips").innerHTML = INTERESTS.map(i => `<label class="chip"><input type="checkbox" name="interest" value="${esc(i)}">${esc(i)}</label>`).join("");
  // style chips with a class (CSS :has() isn't supported on older iPhones/Android phones)
  $("#interestChips").addEventListener("change", e => { const l = e.target.closest("label.chip"); if (l) l.classList.toggle("on", e.target.checked); });
  $("#interestChips").addEventListener("focusin", e => { const l = e.target.closest("label.chip"); if (l) l.classList.add("focus"); });
  $("#interestChips").addEventListener("focusout", e => { const l = e.target.closest("label.chip"); if (l) l.classList.remove("focus"); });
  if (inApp) document.querySelectorAll(".inapp-tip").forEach(t => t.hidden = false);

  // WhatsApp links: open reliably on phones and in Instagram/Facebook in-app browsers
  document.addEventListener("click", e => {
    const a = e.target.closest('a[href^="https://wa.me/"]'); if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href");
    track("track", "Contact");
    if (isTouch || inApp) { location.href = href; return; }   // hands off to the WhatsApp app
    const w = window.open(href, "_blank", "noopener"); if (!w) location.href = href;
  });

  signupForm.addEventListener("submit", async e => {
    e.preventDefault();
    const f = signupForm, err = f.querySelector(".err"); err.hidden = true;
    f.querySelectorAll(".invalid").forEach(x => x.classList.remove("invalid"));
    const bad = ["name", "email", "whatsapp", "city"].filter(n => !f[n].value.trim());
    if (f.email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) bad.push("email");
    if (f.whatsapp.value && f.whatsapp.value.replace(/\D/g, "").length < 10) bad.push("whatsapp");
    bad.forEach(n => f[n].classList.add("invalid"));
    if (bad.length) return fail(f, "Please fill in the highlighted fields.");
    if (Date.now() - loadedAt < 2500) return fail(f, "Please check your details and try again."); // bots submit instantly

    const [first, ...rest] = f.name.value.trim().split(/\s+/);
    const interests = [...f.querySelectorAll('input[name="interest"]:checked')].map(i => i.value);
    const filledBy = f.filledBy.value.trim();
    lead = {
      name: f.name.value.trim(), first, last: rest.join(" "), email: f.email.value.trim().toLowerCase(),
      whatsapp: normPhone(f.whatsapp.value), city: f.city.value.trim(), interests, filledBy,
      message: f.message.value.trim(),
    };
    const btn = f.querySelector('button[type="submit"]'); busy(btn, true, "Sending…");
    try {
      await submitHubSpot(FORM_SIGNUP, {
        email: lead.email, firstname: lead.first, lastname: lead.last, mobilephone: lead.whatsapp, city: lead.city,
        df_interests: interests.join(";"), message: lead.message,
        brand_affiliation: "Designer Furniture", lifecyclestage: "lead",
        df_tag: "Order form lead", df_filled_by: filledBy,
      }, "DF – Catalogue signup");
      track("track", "Lead", { content_name: "DF catalogue signup" });
      if (filledBy) store.set(STAFF_KEY, filledBy); // staff don't need to retype their name for the next customer
      openWelcome();
      autoOpenWhatsApp();
    } catch (x) { fail(f, x.message); }
    finally { busy(btn, false); }
  });

  function openWelcome(scroll = true) {
    $("#welcomeTitle").textContent = `You're in, ${lead.first}!`;
    $("#waChat").href = waLink(`Hi Designer Furniture! Please send me the 2026 catalogue.\nName: ${lead.name}\nCity: ${lead.city}${lead.interests.length ? "\nInterested in: " + lead.interests.join(", ") : ""}${refLine}`);
    setStep(2); show(welcome, scroll);
    view = "welcome"; saveState();
  }
  // Phones: open WhatsApp by itself after signup (the lead is already saved in HubSpot). The button stays as a backup.
  function autoOpenWhatsApp() {
    if (staff || !(isTouch || inApp)) return;
    $("#welcomeText").innerHTML = "WhatsApp is opening with your message ready — just press <b>Send</b> and we'll reply with the catalogue. Didn't open? Tap the button below. We've also emailed you a copy.";
    setTimeout(() => { if (!welcome.hidden) location.href = $("#waChat").href; }, 1200);
  }
  function notNow(scroll = true) {
    setStep(3); resultMode = "later";
    showResult(`Thank you, ${lead.first}!`, "Your catalogue is ready to download. Whenever you're ready to order, come back to this page or message us on WhatsApp — we're happy to help with fabrics, finishes and sizes.", null, scroll);
  }
  $("#notNow").addEventListener("click", () => notNow());
  $("#startOrder").addEventListener("click", () => startOrder());
  $("#editDetails").addEventListener("click", () => { setStep(1); fillSignup(lead); show(signupForm); view = "signup"; });
  function fillSignup(l) {
    const f = signupForm; if (!l) return;
    f.name.value = l.name; f.email.value = l.email; f.whatsapp.value = l.whatsapp; f.city.value = l.city;
    f.message.value = l.message || ""; f.filledBy.value = l.filledBy || "";
    if (l.filledBy) $("#staffBox").open = true;
    f.querySelectorAll('input[name="interest"]').forEach(i => { i.checked = (l.interests || []).includes(i.value); i.closest("label").classList.toggle("on", i.checked); });
  }

  // ---------- STEP 2: optional order ----------
  const plist = $("#plist"), search = $("#search"), cats = $("#cats"), selBox = $("#selected"), selCount = $("#selCount");
  const catalogue = fetch("products.json").then(r => r.json()).then(list => {
    products = list;
    const cs = ["All", ...new Set(list.map(p => p.category))];
    cats.innerHTML = cs.map(c => `<button type="button" class="chip${c === "All" ? " on" : ""}" data-c="${esc(c)}">${esc(c)}</button>`).join("");
  });

  async function startOrder(saved = null, scroll = true) {
    await catalogue;
    $("#who").textContent = `${lead.name} · ${lead.whatsapp}${lead.filledBy ? " · filled by " + lead.filledBy : ""}`;
    // open on the first category they said they're interested in
    cats_on.clear();
    lead.interests.filter(i => products.some(p => p.category === i)).forEach(i => cats_on.add(i));
    if (saved) {   // coming back to the page: put their picks and typed details back
      selected.clear();
      (saved.picks || []).forEach(([sku, v]) => { if (products.some(p => p.sku === sku)) selected.set(sku, v); });
      Object.entries(saved.form || {}).forEach(([n, v]) => { if (orderForm[n]) orderForm[n].value = v ?? ""; });
      calcPay();
    }
    paintCats(); renderList(); renderSelected();
    const minDate = new Date(); minDate.setDate(minDate.getDate() + 1);
    orderForm.deliveryDate.min = minDate.toISOString().slice(0, 10);
    setStep(2); show(orderForm, scroll);
    view = "order"; saveState();
  }
  // keep picks and typed order details if they leave mid-order (e.g. to ask something on WhatsApp)
  orderForm.addEventListener("input", () => view === "order" && saveState());
  orderForm.addEventListener("change", () => view === "order" && saveState());
  function paintCats() { cats.querySelectorAll(".chip").forEach(x => x.classList.toggle("on", x.dataset.c === "All" ? !cats_on.size : cats_on.has(x.dataset.c))); }
  cats.addEventListener("click", e => {
    const b = e.target.closest(".chip"); if (!b) return;
    const c = b.dataset.c;
    if (c === "All") cats_on.clear(); else if (cats_on.has(c)) cats_on.delete(c); else cats_on.add(c);
    paintCats(); renderList();
  });
  search.addEventListener("input", renderList);
  search.addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });

  function renderList() {
    const q = search.value.trim().toLowerCase();
    const hits = products.filter(p => (!cats_on.size || cats_on.has(p.category) || q) &&
      (!q || `${p.sku} ${p.name} ${p.category} ${p.specs}`.toLowerCase().includes(q)));
    plist.innerHTML = hits.length ? hits.map(p => `
      <li class="pitem${selected.has(p.sku) ? " on" : ""}" role="option" aria-selected="${selected.has(p.sku)}" tabindex="0" data-sku="${esc(p.sku)}">
        <button type="button" class="zoom" data-view="${esc(p.sku)}" aria-label="View ${esc(p.name)} ${esc(p.sku)} full size"><img src="${esc(p.img)}" alt="" loading="lazy"><span aria-hidden="true">⤢</span></button>
        <div class="pt"><span class="ref">REF. ${esc(p.sku)} · ${esc(p.category)}</span><b>${esc(p.name)}</b><span>${esc(p.specs)}</span></div>
        <div class="box">${selected.has(p.sku) ? "✓" : ""}</div>
      </li>`).join("") : `<li class="noresult">No pieces match "${esc(q)}"</li>`;
  }
  function toggle(sku) {
    if (selected.has(sku)) selected.delete(sku);
    else { const p = products.find(x => x.sku === sku); selected.set(sku, { qty: 1, size: p.sizes[0], fabric: "" }); }
    renderList(); renderSelected(); saveState();
  }
  plist.addEventListener("click", e => {
    const z = e.target.closest("[data-view]"); if (z) { e.stopPropagation(); openViewer(z.dataset.view, "list"); return; }
    const li = e.target.closest(".pitem"); if (li) toggle(li.dataset.sku);
  });
  plist.addEventListener("keydown", e => {
    if (e.target.closest("[data-view]")) return;   // Enter on the photo opens it, doesn't tick the piece
    const li = e.target.closest(".pitem"); if (li && (e.key === " " || e.key === "Enter")) { e.preventDefault(); toggle(li.dataset.sku); }
  });

  // ---------- full-size photo viewer ----------
  const viewer = $("#viewer"), vImg = $("#vImg");
  let vList = [], vIdx = 0, vReturn = null;
  const fullImg = p => p.img.replace("img/", "img/full/");
  function openViewer(sku, from) {
    vReturn = document.activeElement;
    vList = from === "selected" ? [...selected.keys()] : [...plist.querySelectorAll(".pitem")].map(li => li.dataset.sku);
    if (!vList.includes(sku)) vList = [sku];
    vIdx = vList.indexOf(sku);
    paintViewer(); viewer.hidden = false; document.body.classList.add("noscroll");
    $(".v-close", viewer).focus();
  }
  function paintViewer() {
    const p = products.find(x => x.sku === vList[vIdx]);
    vImg.src = p.img;                                  // show the small photo instantly…
    const big = new Image(); big.onload = () => { if (vList[vIdx] === p.sku) vImg.src = big.src; }; big.src = fullImg(p); // …then swap in the sharp one
    vImg.alt = `${p.name} (REF. ${p.sku})`;
    $("#vRef").textContent = `REF. ${p.sku} · ${p.category}`;
    $("#vName").textContent = p.name;
    $("#vSpecs").textContent = p.specs;
    $("#vSizes").textContent = "Sizes: " + p.sizes.filter(s => !/^Custom/.test(s)).join(" · ") + " · or a custom size";
    const on = selected.has(p.sku);
    $("#vPick").textContent = on ? "✓ Selected — tap to remove" : "Select this piece";
    $("#vPick").classList.toggle("ghost", on);
    viewer.querySelectorAll(".v-nav").forEach(b => b.hidden = vList.length < 2);
  }
  function closeViewer() { viewer.hidden = true; document.body.classList.remove("noscroll"); if (vReturn) vReturn.focus({ preventScroll: true }); }
  const step = d => { vIdx = (vIdx + d + vList.length) % vList.length; paintViewer(); };
  viewer.addEventListener("click", e => {
    if (e.target === viewer || e.target.closest(".v-close")) closeViewer();
    else if (e.target.closest(".prev")) step(-1);
    else if (e.target.closest(".next")) step(1);
  });
  $("#vPick").addEventListener("click", () => { toggle(vList[vIdx]); paintViewer(); });
  document.addEventListener("keydown", e => {
    if (viewer.hidden) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else if (e.key === "Tab") {   // keep keyboard focus inside the viewer
      const f = [...viewer.querySelectorAll("button:not([hidden])")], i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });
  let tx = null;   // swipe left/right on phones
  vImg.addEventListener("touchstart", e => { tx = e.touches[0].clientX; }, { passive: true });
  vImg.addEventListener("touchend", e => { if (tx === null) return; const dx = e.changedTouches[0].clientX - tx; tx = null; if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1); });

  function renderSelected() {
    selCount.textContent = selected.size;
    if (!selected.size) { selBox.innerHTML = `<p class="empty">No pieces selected yet — tick items above.</p>`; return; }
    selBox.innerHTML = [...selected].map(([sku, v]) => {
      const p = products.find(x => x.sku === sku);
      return `<div class="sitem" data-sku="${esc(sku)}">
        <button type="button" class="zoom" data-view="${esc(sku)}" aria-label="View ${esc(p.name)} full size"><img src="${esc(p.img)}" alt=""><span aria-hidden="true">⤢</span></button>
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
  selBox.addEventListener("click", e => {
    const z = e.target.closest("[data-view]"); if (z) { openViewer(z.dataset.view, "selected"); return; }
    if (e.target.closest(".rm")) toggle(e.target.closest(".sitem").dataset.sku);
  });

  const num = v => Math.max(0, Math.round(parseFloat(v) || 0));
  const rs = n => "Rs " + n.toLocaleString("en-PK");
  function calcPay() {
    const f = orderForm, price = num(f.price.value), delivery = num(f.delivery.value), advance = num(f.advance.value);
    const any = f.price.value !== "" || f.delivery.value !== "" || f.advance.value !== "";
    const total = price + delivery, remaining = Math.max(0, total - advance);
    f.remaining.value = any ? remaining.toLocaleString("en-PK") : "";
    $("#totalLine").hidden = !any;
    $("#totalLine").textContent = any ? `Total ${rs(total)} (price ${rs(price)} + delivery ${rs(delivery)}) · Advance ${rs(advance)} · Remaining ${rs(remaining)}` : "";
    return any ? { price, delivery, total, advance, remaining } : null;
  }
  ["price", "delivery", "advance"].forEach(n => orderForm[n].addEventListener("input", calcPay));

  orderForm.addEventListener("submit", async e => {
    e.preventDefault();
    const f = orderForm; f.querySelector(".err").hidden = true; f.address.classList.remove("invalid");
    if (!selected.size) return fail(f, "Please choose at least one piece.");
    if (!f.address.value.trim()) { f.address.classList.add("invalid"); return fail(f, "Please add your delivery address."); }

    const now = new Date(), pad = n => String(n).padStart(2, "0");
    const orderId = `DF-${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const items = [...selected].map(([sku, v]) => { const p = products.find(x => x.sku === sku); return { sku, name: p.name, category: p.category, size: v.size, qty: v.qty, fabric: v.fabric.trim() }; });
    const fmt = d => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const order = {
      orderId, date: `${fmt(now)}, ${now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`,
      name: lead.name, email: lead.email, whatsapp: lead.whatsapp, city: lead.city, address: f.address.value.trim(), filledBy: lead.filledBy || "",
      deliveryDate: f.deliveryDate.value ? fmt(new Date(f.deliveryDate.value + "T00:00")) : "", notes: f.notes.value.trim(), items,
      pay: calcPay(),
    };
    if (order.pay && order.pay.advance > order.pay.total && order.pay.total > 0) return fail(f, "Advance can't be more than the total (price + delivery).");
    const summary = [`${orderId} | ${order.date}`,
      ...items.map(i => `${i.sku} ${i.name} | ${i.size} | ${i.fabric || "As catalogue"} | Qty ${i.qty}`),
      `Deliver to: ${order.address}, ${order.city}`, `Preferred delivery: ${order.deliveryDate || "To be confirmed"}`,
      order.pay ? `Price: ${rs(order.pay.price)} | Delivery: ${rs(order.pay.delivery)} | Total: ${rs(order.pay.total)} | Advance: ${rs(order.pay.advance)} | Remaining: ${rs(order.pay.remaining)}` : "Pricing: to be confirmed",
      ...(order.filledBy ? [`Filled by (staff): ${order.filledBy}`] : [])].join("\n");
    const interests = [...new Set([...lead.interests, ...items.map(i => i.category)])].filter(i => INTERESTS.includes(i));

    const btn = f.querySelector('button[type="submit"]'); busy(btn, true, "Sending…");
    try {
      await submitHubSpot(FORM_ORDER, {
        email: lead.email, firstname: lead.first, lastname: lead.last, mobilephone: lead.whatsapp, city: lead.city,
        address: order.address, df_last_order: summary, df_interests: interests.join(";"), message: order.notes,
        df_buying_timeline: f.timeline.value,
        brand_affiliation: "Designer Furniture", lifecyclestage: "customer",
        df_tag: "Order form customer", df_filled_by: order.filledBy,
        df_order_id: orderId, df_preferred_delivery: order.deliveryDate,
        df_order_items: items.map(i => `${i.sku} ${i.name} | ${i.size} | ${i.fabric || "As catalogue"} | Qty ${i.qty}`).join("\n"),
        ...(order.pay ? { df_order_total: order.pay.total, df_order_advance: order.pay.advance, df_order_remaining: order.pay.remaining } : {}),
      }, "DF – Order request");
      track("trackCustom", "OrderRequest");
      lastOrder = order; resultMode = "order";
      setStep(3);
      showResult(order.pay ? "Order confirmed" : "Order request received", order.pay
        ? `Thank you, ${lead.first}! Your order number is ${orderId}. Download the receipt below or send it on WhatsApp.`
        : `Thank you, ${lead.first}! Your order number is ${orderId}. Download your receipt below, and tap “Send order on WhatsApp” so our team can confirm pricing, fabric and delivery with you.`, order);
    } catch (x) { fail(f, x.message); }
    finally { busy(btn, false); }
  });

  // ---------- STEP 3: result / receipt ----------
  function showResult(title, text, o, scroll = true) {
    $("#resTitle").textContent = title; $("#resText").textContent = text;
    $("#dlBtn").hidden = !o; $("#waOrder").hidden = !o;
    $("#waChat2").hidden = !!o; $("#orderLater").hidden = !!o;
    if (!o) $("#waChat2").href = waLink(`Hi Designer Furniture! I'm ${lead.name} from ${lead.city}. I'd like some help choosing furniture from your 2026 catalogue.`);
    $("#receiptBox").innerHTML = o ? `<div class="rcpt">
      <div class="rcpt-brand">
        <img src="img/logo-dark.png" alt="Designer Furniture">
        <address>${SHOP.address.map(esc).join("<br>")}<br><a href="tel:+92${SHOP.phone.replace(/\D/g, "").slice(1)}">${esc(SHOP.phone)}</a> · ${esc(SHOP.email)}</address>
      </div>
      <div class="rcpt-h"><span class="rcpt-t">Order receipt</span><span>No. <b>${esc(o.orderId)}</b></span><span>${esc(o.date)}</span></div>
      <div class="meta">
        <div><span>Name</span>${esc(o.name)}</div><div><span>WhatsApp</span>${esc(o.whatsapp)}</div>
        <div><span>Email</span>${esc(o.email)}</div><div><span>Preferred delivery</span>${esc(o.deliveryDate || "To be confirmed")}</div>
        <div style="grid-column:1/-1"><span>Delivery address</span>${esc(o.address)}, ${esc(o.city)}</div>
      </div>
      <table><thead><tr><th>Ref</th><th>Piece</th><th>Size / option</th><th>Fabric / colour</th><th>Qty</th></tr></thead><tbody>
      ${o.items.map(i => `<tr><td>${esc(i.sku)}</td><td>${esc(i.name)}</td><td>${esc(i.size)}</td><td>${esc(i.fabric || "As catalogue")}</td><td>${i.qty}</td></tr>`).join("")}
      </tbody></table>
      ${o.notes ? `<div class="meta"><div style="grid-column:1/-1"><span>Notes</span>${esc(o.notes)}</div></div>` : ""}
      ${o.pay ? `<table class="pay-t"><tbody>
        <tr><td>Price</td><td>${rs(o.pay.price)}</td></tr>
        <tr><td>Delivery charges</td><td>${rs(o.pay.delivery)}</td></tr>
        <tr><td>Total</td><td>${rs(o.pay.total)}</td></tr>
        <tr><td>Advance paid</td><td>${rs(o.pay.advance)}</td></tr>
        <tr class="due"><td>Remaining balance</td><td>${rs(o.pay.remaining)}</td></tr></tbody></table>`
      : `<div class="meta"><div style="grid-column:1/-1"><span>Pricing</span>Made to order — our team will confirm pricing on WhatsApp.</div></div>`}
      <div class="rcpt-f">${o.filledBy ? `Prepared by ${esc(o.filledBy)} · ` : ""}Thank you for choosing Designer Furniture · Made to order in Pakistan · ${esc(SHOP.insta)}</div>
    </div>` : "";
    if (o) $("#waOrder").href = waLink(`Hi Designer Furniture! I've placed order request ${o.orderId}:\n` +
      o.items.map(i => `• ${i.sku} ${i.name} — ${i.size}${i.fabric ? ", " + i.fabric : ""} × ${i.qty}`).join("\n") +
      `\nDeliver to: ${o.address}, ${o.city}${o.deliveryDate ? "\nPreferred delivery: " + o.deliveryDate : ""}` +
      (o.pay ? `\nTotal: ${rs(o.pay.total)} · Advance: ${rs(o.pay.advance)} · Remaining: ${rs(o.pay.remaining)}` : "") + `\nName: ${o.name}${refLine}`);
    show(result, scroll);
    view = "result"; saveState();
  }
  $("#dlBtn").addEventListener("click", () => lastOrder && downloadPdf(lastOrder));
  $("#orderLater").addEventListener("click", () => { setStep(2); startOrder(); });

  // Back on the page (e.g. after tapping a WhatsApp button): reopen the screen they were on
  async function restore() {
    const st = store.get(STATE_KEY);
    if (!st || !st.lead || Date.now() - st.t > STATE_TTL) { clearState(); return; }
    lead = st.lead; lastOrder = st.order || null; resultMode = st.resultMode || null;
    fillSignup(lead);
    // don't jump past the hero if they're opening the plain page; do take them to their screen if they came via #signup
    const scroll = !!location.hash;
    if (st.view === "order") await startOrder(st, scroll);
    else if (st.view === "result" && resultMode === "order" && lastOrder) {
      setStep(3);
      showResult(lastOrder.pay ? "Order confirmed" : "Order request received",
        `Welcome back, ${lead.first}! Your order number is ${lastOrder.orderId}. Download the receipt below or send it on WhatsApp.`, lastOrder, scroll);
    }
    else if (st.view === "result") notNow(scroll);
    else openWelcome(scroll);
  }

  // "Start a new signup": wipe everything and go back to step 1 (for staff entering several customers)
  // Clears the HubSpot visitor cookie so the next person on this device becomes a new contact
  // (otherwise HubSpot would merge them into the previous customer), then reloads a fresh page.
  function newSignup() {
    const host = location.hostname, parts = host.split(".");
    const domains = ["", host, "." + host, "." + parts.slice(-2).join(".")];
    ["hubspotutk", "__hstc", "__hssc", "__hssrc"].forEach(n => domains.forEach(d =>
      document.cookie = `${n}=; Max-Age=0; path=/${d ? "; domain=" + d : ""}`));
    clearState();   // keeps the staff name (df_staff) so the next customer is quicker to enter
    location.href = location.pathname + (staff ? "?staff=1" : "") + "#signup";
    location.reload();
  }
  document.querySelectorAll(".newSignup").forEach(b => b.addEventListener("click", newSignup));

  // Shop staff: open the "filled by" box with their saved name (also opens with the ?staff=1 link)
  const staffName = store.get(STAFF_KEY);
  if (staffName) signupForm.filledBy.value = staffName;
  if (staffName || staff) $("#staffBox").open = true;
  restore();

  document.querySelector(".hero .btn").addEventListener("click", e => {
    const v = [signupForm, welcome, orderForm, result].find(x => !x.hidden);
    if (v) { e.preventDefault(); v.scrollIntoView({ behavior: "smooth", block: "start" }); }
  });

  let logoData = null;
  fetch("img/logo-dark.png").then(r => r.blob()).then(b => { const fr = new FileReader(); fr.onload = () => logoData = fr.result; fr.readAsDataURL(b); });

  function downloadPdf(o) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const W = doc.internal.pageSize.getWidth(), G = [20, 42, 36], GOLD = [184, 148, 90];
    // Brand header: logo left, shop address and contact top right
    doc.setFillColor(...G); doc.rect(0, 0, W, 112, "F");
    doc.setFillColor(...GOLD); doc.rect(0, 112, W, 3, "F");
    if (logoData) doc.addImage(logoData, "PNG", 40, 24, 170, 62);
    doc.setTextColor(...GOLD); doc.setFont("times", "bold"); doc.setFontSize(13);
    doc.text(SHOP.name.toUpperCase(), W - 40, 38, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(255);
    [...SHOP.address, `Phone / WhatsApp: ${SHOP.phone}`, SHOP.email].forEach((l, i) => doc.text(l, W - 40, 56 + i * 12.5, { align: "right" }));

    // Title row: ORDER RECEIPT · order number · date
    doc.setTextColor(...G); doc.setFont("times", "bold"); doc.setFontSize(20);
    doc.text("Order Receipt", 40, 152);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(120);
    doc.text("ORDER NO.", W - 40, 136, { align: "right" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...G);
    doc.text(o.orderId, W - 40, 152, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(120);
    doc.text(o.date + (o.filledBy ? `  ·  Prepared by ${o.filledBy}` : ""), W - 40, 166, { align: "right" });
    doc.setDrawColor(...GOLD); doc.setLineWidth(.8); doc.line(40, 178, W - 40, 178);

    let y = 202;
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
    if (o.pay) {
      const pr = n => "Rs " + n.toLocaleString("en-PK");
      doc.autoTable({
        startY: y, margin: { left: W - 40 - 260, right: 40 }, tableWidth: 260, theme: "plain",
        body: [["Price", pr(o.pay.price)], ["Delivery charges", pr(o.pay.delivery)], ["Total", pr(o.pay.total)], ["Advance paid", pr(o.pay.advance)], ["Remaining balance", pr(o.pay.remaining)]],
        styles: { font: "helvetica", fontSize: 10, cellPadding: 5, textColor: 30 },
        columnStyles: { 1: { halign: "right", fontStyle: "bold" } },
        didParseCell: d => { if (d.row.index === 4) { d.cell.styles.fillColor = G; d.cell.styles.textColor = 255; d.cell.styles.fontStyle = "bold"; } if (d.row.index === 2) d.cell.styles.fontStyle = "bold"; }
      });
      y = doc.lastAutoTable.finalY + 18;
    }
    doc.setFillColor(251, 246, 236); doc.roundedRect(40, y, W - 80, 46, 4, 4, "F");
    doc.setTextColor(...G); doc.setFontSize(10);
    if (o.pay) {
      doc.text("Thank you for your order. Every piece is made to order — production begins once", 52, y + 19);
      doc.text("fabric, finish and details are confirmed with our team on WhatsApp.", 52, y + 34);
    } else {
      doc.text("Every piece is made to order. Our team will contact you on WhatsApp to confirm", 52, y + 19);
      doc.text("pricing, fabric, finish and delivery before production begins.", 52, y + 34);
    }
    const H = doc.internal.pageSize.getHeight();
    doc.setFillColor(...G); doc.rect(0, H - 50, W, 50, "F");
    doc.setTextColor(...GOLD); doc.setFontSize(9);
    doc.text("Made to order in Pakistan", 40, H - 22);
    doc.setTextColor(255); doc.text(`${SHOP.address.join(", ")} · ${SHOP.insta}`, W - 40, H - 22, { align: "right" });
    deliverPdf(doc, `${o.orderId}-Designer-Furniture-Receipt.pdf`);
  }

  // Phones: share sheet (save to Files / send on WhatsApp) → open PDF → plain download
  function deliverPdf(doc, name) {
    if (!isTouch && !inApp) { doc.save(name); return; }
    const blob = doc.output("blob");
    try {
      const file = new File([blob], name, { type: "application/pdf" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: name }).catch(err => { if (err.name !== "AbortError") openBlob(blob, name); });
        return;
      }
    } catch { }
    openBlob(blob, name);
  }
  function openBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = name; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    if (inApp) setTimeout(() => { location.href = url; }, 300);   // in-app browsers ignore downloads: show the PDF instead
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
})();
