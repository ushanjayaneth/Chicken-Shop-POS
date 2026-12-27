import { cloneData, randomId } from "../lib/browser-compat";
import { createCoconutAi } from "./ai.js";
import { play, setSoundEnabled, soundEnabled, soundReady, subscribeToSound } from "../lib/sound";
import {
  retailDrawer,
  retailExpenses,
  retailHuskingPayments,
  retailSaleTotals as sT,
  retailWageBalance,
  roundMoney,
} from "../../shared/coconut/retail.mjs";
import { showCoconutReceipt } from "./receipt.js";
import {demoMode, demoStorageKey, shopDemoUrl} from "../lib/demo-mode";
import {isFullscreen, subscribeFullscreen, toggleFullscreen} from "../lib/fullscreen";
import {googlePhotoSearchUrl} from "../../shared/product-photo-catalog";

const $ = (s) => document.querySelector(s),
  V = (i) => $("#" + i)?.value ?? "",
  N = (i) => +String(V(i)).replace(/,/g, "").trim() || 0;
const uid = () => randomId();
const f = (n) =>
  (+n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const q = (n) => Math.round((+n || 0) * 1000) / 1000;
const E = (s) =>
  String(s == null ? "" : s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const sg = (v) => (v > 0 ? "+" : "") + f(v),
  cl = (v) => (v > 0 ? "pf" : v < 0 ? "ls" : "");
const businessDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Colombo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dk = (timestamp) => businessDate.format(timestamp);
const TD = () => dk(Date.now()),
  dt = (t) =>
    new Date(t).toLocaleString("en-GB", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Asia/Colombo",
    });

let S;
let baseline;
let latest;
let store;
let saving = false;
let actionCount = 0;
const actions = new Map();

function action(type, handler) {
  const key = String(++actionCount);
  actions.set(key, handler);
  return "data-act-" + type + '="' + key + '"';
}

function mount(target, markup) {
  target.innerHTML = markup;
  for (const type of ["click", "input", "change", "keydown"]) {
    const attribute = "data-act-" + type;
    for (const element of target.querySelectorAll("[" + attribute + "]")) {
      const handler = actions.get(element.getAttribute(attribute));
      element.removeAttribute(attribute);
      if (!handler) continue;
      element.addEventListener(type, async (event) => {
        if (saving) return;
        try {
          await handler(event, element);
        } catch (error) {
          toast(error.message);
        }
      });
    }
  }
  actions.clear();
}

function image(product) {
  return product.img ? `<img src="${E(product.img)}" alt="">` : E(product.ic);
}

function useState(state) {
  S = state;
  baseline = cloneData(state);
}

let aiWidget;

function aiContext() {
  const today = TD(),
    td = sum(today, today),
    d = drawer();
  return {
    today,
    drawerCash: d.bal,
    todaySummary: {
      revenue: td.r,
      costOfGoods: td.c,
      grossProfit: td.g,
      wastage: td.w,
      expenses: td.x,
      netProfit: td.net,
      orders: td.n,
    },
    products: S.p.map((p) => ({
      id: p.id,
      name: p.n,
      cat: p.cat,
      unit: p.u,
      sellUnit: p.sellU || p.u,
      role: p.role || "",
      stock: p.stock,
      cost: p.cost,
    })),
    staff: S.st.map((w) => ({
      id: w.id,
      name: w.n,
      role: w.r,
      dailyWage: w.dw,
      huskingRate: w.hr,
      balanceOwed: wageBalance(w.id),
    })),
    suppliers: S.su.map((s) => ({ id: s.id, name: s.n, weOwe: owe(s.id) })),
    customers: S.cu.map((c) => ({ id: c.id, name: c.n, loanBalance: bal(c.id) })),
  };
}

async function aiConfirmAction(actionItem) {
  if (!S) throw new Error("Workspace is not ready.");
  const a = actionItem.args || {};
  let msg = "";
  switch (actionItem.tool) {
    case "coconut_record_husking": {
      const worker = S.st.find((w) => w.id === a.workerId);
      if (!worker) throw new Error("Worker not found.");
      const n = q(Number(a.count));
      const r = Number(a.ratePerNut);
      if (!(n > 0) || !(r > 0)) throw new Error("Invalid count or rate.");
      const raw = a.rawPid ? P(a.rawPid) : findRoleProduct("unhusked");
      const out = a.outPid ? P(a.outPid) : findRoleProduct("dehusked");
      const husk = a.huskPid ? P(a.huskPid) : findRoleProduct("husk");
      if (raw && raw.stock + 1e-9 < n) throw new Error(`Only ${q(raw.stock)} pcs in ${raw.n}`);
      const rawCost = raw ? raw.cost : 0;
      const earned = roundMoney(n * r);
      if (raw) raw.stock = q(raw.stock - n);
      if (out) {
        const nextStock = q(out.stock + n);
        if (raw && nextStock > 0) out.cost = roundCost((out.stock * out.cost + n * rawCost) / nextStock);
        out.stock = nextStock;
      }
      if (husk) {
        const nextStock = q(husk.stock + n);
        if (nextStock > 0) husk.cost = roundCost((husk.stock * husk.cost + n * r) / nextStock);
        husk.stock = nextStock;
      }
      S.hk.unshift({
        id: uid(),
        ts: Date.now(),
        d: a.date || TD(),
        sid: worker.id,
        n,
        r,
        amt: earned,
        ...(raw ? { rawPid: raw.id, rawCost } : {}),
        ...(out ? { outPid: out.id } : {}),
        ...(husk ? { huskPid: husk.id, huskCosted: true } : {}),
      });
      msg = `Husking saved for ${worker.n}`;
      break;
    }
    case "coconut_record_sorting": {
      const src = P(a.srcPid) || findRoleProduct("dehusked");
      if (!src) throw new Error("Source dehusked product not found.");
      const outputs = (Array.isArray(a.outputs) ? a.outputs : [])
        .map((o) => ({ pid: o.pid, q: q(Number(o.qty)) }))
        .filter((o) => o.pid && o.q > 0 && P(o.pid));
      const waste = q(Number(a.wasteQty || 0));
      const total = q(outputs.reduce((s, o) => s + o.q, 0) + waste);
      if (!(total > 0)) throw new Error("Enter at least one sorted or rejected count.");
      if (total > src.stock + 1e-9) throw new Error(`Only ${q(src.stock)} pcs in ${src.n}`);
      const ts = Date.now(),
        srcCost = src.cost;
      src.stock = q(src.stock - total);
      for (const entry of outputs) {
        const target = P(entry.pid);
        const nextStock = q(target.stock + entry.q);
        if (nextStock > 0) target.cost = roundCost((target.stock * target.cost + entry.q * srcCost) / nextStock);
        target.stock = nextStock;
      }
      if (waste > 0) {
        S.w.unshift({
          id: uid(),
          ts,
          pid: src.id,
          n: src.n,
          q: waste,
          v: roundMoney(waste * srcCost),
          r: a.wasteReason || "Spoiled",
          m: "Sorting batch",
        });
      }
      S.sr = S.sr || [];
      S.sr.unshift({
        id: uid(),
        ts,
        d: a.date || TD(),
        srcPid: src.id,
        total,
        outputs,
        waste,
        ...(waste > 0 ? { wasteReason: a.wasteReason || "Spoiled" } : {}),
      });
      msg = `Sorted ${q(total)} pcs from ${src.n}`;
      break;
    }
    case "coconut_add_stock": {
      const p = P(a.pid);
      if (!p) throw new Error("Product not found.");
      const qty = q(Number(a.qty));
      const c = Number(a.unitCost);
      if (!(qty > 0) || c < 0) throw new Error("Invalid quantity or cost.");
      const sid = a.supplierId || "";
      p.cost = roundCost((p.stock * p.cost + qty * c) / (p.stock + qty));
      p.stock = q(p.stock + qty);
      S.pu.unshift({
        id: uid(),
        ts: Date.now(),
        sid,
        pid: p.id,
        n: p.n,
        u: p.u,
        q: qty,
        c,
        paid: Boolean(a.paid) || !sid,
      });
      msg = `${p.n} added to stock`;
      break;
    }
    case "coconut_pay_worker": {
      const worker = S.st.find((w) => w.id === a.workerId);
      if (!worker) throw new Error("Worker not found.");
      const amt = roundMoney(Number(a.amount));
      const kind = a.kind === "advance" ? "advance" : "settlement";
      const err = wagePaymentError({ sid: worker.id, a: amt, kind });
      if (err) throw new Error(err);
      const id = uid(),
        ts = Date.now();
      S.wp.unshift({ id, ts, d: dk(ts), sid: worker.id, amt, kind });
      S.ex.unshift({ id, ts, d: (kind === "advance" ? "Advance" : "Wages") + " – " + worker.n, cat: "Payroll", amt });
      msg = `Rs. ${f(amt)} paid to ${worker.n}`;
      break;
    }
    case "coconut_record_expense": {
      const amt = roundMoney(Number(a.amount));
      const d = String(a.description || "").trim();
      if (!d || !(amt > 0)) throw new Error("Enter description and amount.");
      S.ex.unshift({ id: uid(), ts: Date.now(), d, cat: a.category || "Other", amt });
      msg = `Expense saved: ${d}`;
      break;
    }
    case "coconut_record_wastage": {
      const p = P(a.pid);
      const qty = q(Number(a.qty));
      if (!p || !(qty > 0) || qty > p.stock + 1e-9) throw new Error("Check product stock for wastage.");
      p.stock = q(p.stock - qty);
      S.w.unshift({
        id: uid(),
        ts: Date.now(),
        pid: p.id,
        n: p.n,
        q: qty,
        v: roundMoney(qty * p.cost),
        r: a.reason || "Spoiled",
        m: "",
      });
      msg = `Wastage recorded for ${p.n}`;
      break;
    }
    case "coconut_drawer_movement": {
      const amt = roundMoney(Number(a.amount));
      const t = a.direction === "in" ? "in" : "out";
      const eff = a.effect || (t === "in" ? "cash" : "cash");
      if (!(amt > 0)) throw new Error("Enter a positive amount.");
      if (t === "out" && amt > drawer().bal + 1e-7) throw new Error("Not enough cash in drawer.");
      const id = uid(),
        ts = Date.now(),
        r = String(a.reason || "").trim() || "AI entry";
      S.dr.unshift({ id, ts, t, amt, r, eff, ...(a.note ? { note: String(a.note) } : {}) });
      if (t === "out" && eff === "profit") S.ex.unshift({ id, ts, d: r, cat: "Drawer", amt });
      if (t === "in" && eff === "income") S.oi.unshift({ id, ts, d: r, amt });
      msg = `Drawer ${t === "in" ? "deposit" : "withdrawal"} saved`;
      break;
    }
    default:
      throw new Error("Unsupported AI action.");
  }
  if (!(await save())) throw new Error("Could not save changes.");
  draw();
  toast(msg);
}

export function renderRetail(state, persist) {
  store = persist;
  useState(state);
  draw();
  if (!aiWidget) {
    aiWidget = createCoconutAi({
      getContext: aiContext,
      onConfirmAction: aiConfirmAction,
      onToast: (message) => toast(message),
    });
  }
}

export function retailUpdateBlocker() {
  if (saving) return "Wait for the current save to finish, then try again.";
  if (SO || W || ed || $("#ccReceipt[open], #ccInstallHelp[open]"))
    return "Finish or close the open screen before updating.";
  if (cart.length) return "Finish or hold the current bill before updating.";
  return "";
}

export function refreshRetail(state) {
  latest = state;
  if (
    !S ||
    saving ||
    SO ||
    W ||
    ed ||
    cart.length ||
    document.activeElement?.matches("#v input, #v select")
  )
    return;
  if (JSON.stringify(baseline) !== JSON.stringify(state)) {
    useState(state);
    draw();
  }
}

async function save() {
  saving = true;
  try {
    const state = await store(baseline, S);
    latest = state;
    useState(state);
    return true;
  } catch (error) {
    S = cloneData(baseline);
    toast(error.message);
    return false;
  } finally {
    saving = false;
  }
}

function navigate(destination) {
  if (destination !== tab) {
    ed = null;
    SO = null;
    W = null;
    if (latest && !cart.length) useState(latest);
  }
  tab = destination;
  navO = 0;
  draw();
}

async function removeHeld(id) {
  S.h = S.h.filter((row) => row.id !== id);
  if (await save()) draw();
}

async function removeExpense(id) {
  S.ex = S.ex.filter((row) => row.id !== id);
  S.dr = S.dr.filter((row) => row.id !== id);
  if (await save()) draw();
}
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function isDarkTheme() {
  const selected = document.documentElement.dataset.theme;
  return selected ? selected === "dark" : systemTheme.matches;
}

function theme() {
  const r = document.documentElement;
  r.dataset.theme = isDarkTheme() ? "light" : "dark";
  try {
    localStorage.setItem(demoStorageKey("pol-theme"), r.dataset.theme);
  } catch (e) {}
  renderThemeButton();
}

function renderThemeButton() {
  const dark = isDarkTheme();
  $("#ccThemeSetting")?.setAttribute("aria-pressed", String(dark));
  $("meta[name='theme-color']")?.setAttribute("content", dark ? "#011505" : "#eef8f0");
}
function toast(t, bad, quiet) {
  const m = $("#msg"),
    k = bad
      ? "bad"
      : /added|saved|held|recorded|removed|restored|returned|paid|updated|put in|taken out|deducted|Photo/i.test(
            t,
          )
        ? "ok"
        : "er";
  m.textContent = t;
  m.className = k;
  m.style.display = "flex";
  m.style.animation = "none";
  void m.offsetWidth;
  m.style.animation = "";
  if (!quiet) play(k === "ok" ? "success" : k === "bad" ? "warn" : "error");
  clearTimeout(toast.h);
  toast.h = setTimeout(() => {
    m.style.display = "none";
  }, 3500);
}
const isPcsToKg = (p) => Boolean(p && p.u === "pcs" && p.sellU === "kg");
const roundCost = (n) => Math.round((+n || 0) * 10000) / 10000;
const P = (id) => S.p.find((p) => p.id == id),
  CU = (id) => S.cu.find((c) => c.id == id),
  SU = (id) => S.su.find((c) => c.id == id);
const roleMatch = {
  unhusked: /unhusk|raw|ලෙලි\s*සහිත/i,
  dehusked: /dehusk|peeled|ලෙලි\s*ගැසූ|ලෙලි\s*ගහපු/i,
  husk: /^coconut husk$|husk(?!.*chip)|ලෙලි$/i,
  large: /large|ලොකු/i,
  small: /small|පොඩි/i,
  dc: /\bdc\b/i,
};
const findRoleProduct = (role) =>
  S.p.find((p) => p.role === role) ||
  S.p.find((p) => roleMatch[role]?.test(p.n)) ||
  null;
const ok = () => S.s.filter((s) => !s.ret),
  inR = (t, a, b) => {
    const k = dk(t);
    return k >= a && k <= b;
  };
const bal = (id) =>
  ok()
    .filter((s) => s.cid == id && s.pay == "Loan")
    .reduce((a, s) => a + sT(s).r, 0) -
  S.rp.filter((r) => r.cid == id).reduce((a, r) => a + r.a, 0);
const owe = (id) =>
  S.pu
    .filter((u) => u.sid == id && !u.paid)
    .reduce((a, u) => a + roundMoney(u.q * u.c), 0) -
  S.sp.filter((x) => x.sid == id).reduce((a, x) => a + x.a, 0);
function sum(a, b) {
  const o = { r: 0, c: 0, n: 0, w: 0, x: 0, hkPaid: 0, by: { Cash: 0, Loan: 0 } };
  ok()
    .filter((s) => inR(s.ts, a, b))
    .forEach((s) => {
      const t = sT(s);
      o.r = roundMoney(o.r + t.r);
      o.c = roundMoney(o.c + t.c);
      o.n++;
      o.by[s.pay] = roundMoney((o.by[s.pay] || 0) + t.r);
    });
  S.w.filter((w) => inR(w.ts, a, b)).forEach((w) => (o.w = roundMoney(o.w + w.v)));
  o.expenses = retailExpenses(S).filter((expense) => {
    const date = expense.payrollDate ?? dk(expense.ts);
    return date >= a && date <= b;
  });
  o.huskingPayments = retailHuskingPayments(S).filter((payment) => {
    const date = payment.payrollDate ?? dk(payment.ts);
    return date >= a && date <= b;
  });
  o.x = roundMoney(o.expenses.reduce((total, expense) => total + expense.amt, 0));
  o.hkPaid = roundMoney(o.huskingPayments.reduce((total, payment) => total + payment.amt, 0));
  o.oi = 0;
  S.oi.filter((e) => inR(e.ts, a, b)).forEach((e) => (o.oi = roundMoney(o.oi + e.amt)));
  o.g = roundMoney(o.r - o.c);
  o.net = roundMoney(o.g - o.w - o.x + o.oi);
  return o;
}
const st = (l, v, c) =>
  `<div class="st"><small>${l}</small><b class="${c || ""}">${v}</b></div>`;
const inp = (id, l, t, v, x) =>
  `<div><label for="${id}">${E(l)}</label><input id="${id}" type="${t || "text"}" value="${E(v)}" ${t == "number" ? "step=any inputmode=decimal min=0" : ""} ${x || ""}></div>`;
const sel = (id, l, o, v, x) =>
  `<div><label for="${id}">${E(l)}</label><select id="${id}" ${x || ""}>${o.map((a) => `<option value="${E(a[0])}"${a[0] == v ? " selected" : ""}>${E(a[1])}</option>`).join("")}</select></div>`;
const tbl = (h, r) =>
  r.length
    ? `<div class="tw"><table><tr>${h.map((x) => `<th>${x}</th>`).join("")}</tr>${r.map((x) => `<tr>${x.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></div>`
    : '<div class="em">Nothing here yet.</div>';
const th = (p) => `<div class="th">${image(p)}</div>`;
const NI = {
  ov: "📊",
  pos: "🛒",
  sl: "🧾",
  hk: "🥥",
  inv: "📦",
  wa: "🗑️",
  pr: "🏷️",
  pc: "🚚",
  cu: "👥",
  dr: "💰",
  ac: "📒",
  hr: "👤",
  settings: "⚙️",
};
const NAV = [
  ["ov", "Overview"],
  ["pos", "Point of sale"],
  ["sl", "Sales & returns"],
  ["hk", "Husking & sorting"],
  ["inv", "Inventory"],
  ["wa", "Wastage"],
  ["pr", "Products"],
  ["pc", "Purchases & suppliers"],
  ["cu", "Customers & loans"],
  ["dr", "Cash drawer"],
  ["ac", "Accounting"],
  ["hr", "Staff & payroll"],
  ["settings", "Settings"],
];
const NAV_GROUPS = [
  { label: "WORKSPACE", keys: ["ov", "pos", "sl"] },
  { label: "PROCESSING & STOCK", keys: ["hk", "inv", "wa", "pr", "pc"] },
  { label: "MANAGEMENT", keys: ["cu", "dr", "ac", "hr", "settings"] },
];
let ovM = 0,
  tab = "pos",
  ed = null,
  AR = { a: TD().slice(0, 8) + "01", b: TD() };
function draw() {
  if (!S) return;
  if (tab != "ov") {
    ovR = "t";
    ovO = 0;
  }
  const _t = tab !== lastTab,
    _r = ovR !== lastR;
  const moveNav =
    _t &&
    lastTab !== null &&
    matchMedia("(pointer:fine) and (prefers-reduced-motion:no-preference)")
      .matches;
  const previousNav = moveNav ? $(".nv .on")?.getBoundingClientRect() : null;
  const navLookup = new Map(NAV.map((n, index) => [n[0], { title: n[1], index }]));
  const navGroupsHtml = NAV_GROUPS.map((group) => {
    const buttons = group.keys
      .map((key) => {
        const entry = navLookup.get(key);
        if (!entry) return "";
        return `<button style="--i:${entry.index}" ${key === tab ? 'class="on" aria-current="page"' : ""} ${action("click", () => navigate(key))}><span class="ic">${NI[key]}</span><span>${entry.title}</span></button>`;
      })
      .join("");
    return `<div class="nav-section"><div class="nav-group-label">${group.label}</div>${buttons}</div>`;
  }).join("");
  mount(
    $("#sd"),
    `<div class="sh"><button class="hb${navO ? " op" : ""}" ${action(
      "click",
      () => {
        navO = !navO;
        draw();
      },
    )} aria-label="Menu" aria-expanded="${Boolean(navO)}"><i></i><i></i><i></i></button><h1><span class="lg">🥥</span><span>Coconut<small>Workspace</small></span></h1></div><nav class="nv${navO ? " open" : ""}" aria-label="Coconut workspace">${navGroupsHtml}
    <div class="nv-footer">
      <a id="ccShopLink" class="nav-demo nav-shop" href="${demoMode ? shopDemoUrl : "/"}"><span aria-hidden="true">↗</span>${demoMode ? "Shop demo" : "Shop POS"}</a>
      <a id="ccDemoLink" class="nav-demo" href="/coconut.html${demoMode ? "" : "?demo=1"}" data-active="${demoMode}"><span aria-hidden="true"></span>${demoMode ? "Exit demo" : "Open demo"}</a>
    </div></nav>`,
  );
  const title = NAV.find((n) => n[0] === tab)[1];
  const date = new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Colombo",
  });
  $("#ccWorkspace").classList.toggle("register-view", tab === "pos");
  $("#tt").textContent = title;
  $("#dt").textContent = date;
  mount(
    $("#v"),
    VW[tab](title, date) + (ed ? modal() : "") + (W ? wzM() : "") + (SO ? saleM() : ""),
  );
  if (SO) {
    const i = $("#sp_");
    if (i) {
      i.focus();
      svw();
    }
  } else if (W) {
    const i = $(".md input");
    if (i) i.focus();
  }
  renderSoundButton();
  renderThemeButton();
  const hm = !!(ed || W || SO);
  if (hm && !hadM) {
    const o = $(".ov");
    if (o) o.classList.add("in");
    play("open");
  } else if (!hm && hadM) play("close");
  hadM = hm;
  if (_t && lastTab !== null) {
    const active = $(".nv .on");
    active?.classList.add("nav-entered");
    if (previousNav?.height && active?.offsetHeight) {
      const offset = previousNav.top - active.getBoundingClientRect().top;
      const marker = document.createElement("span");
      marker.className = "nav-glide";
      active.append(marker);
      marker.animate(
        [
          { transform: `translateY(${offset}px)`, opacity: 0.7 },
          { transform: "translateY(0)", opacity: 0 },
        ],
        { duration: 250, easing: "cubic-bezier(.3,.65,.34,1)" },
      ).onfinish = () => marker.remove();
    }
    pgAnim();
    play("nav");
  }
  if (tab == "ov" && lastTab !== null && (_t || _r)) cu();
  lastTab = tab;
  lastR = ovR;
  NL = -1;
}
/* Overview */
let ovR = "t",
  ovO = 0;
const OVR = [
  ["t", "Today"],
  ["d3", "Last 3 days"],
  ["w", "This week"],
  ["m", "This month"],
];
function ovStart() {
  const n = Date.parse(TD() + "T12:00:00+05:30");
  if (ovR == "d3") return dk(n - 2 * 864e5);
  if (ovR == "w")
    return dk(
      n - ((new Date(TD() + "T12:00:00Z").getUTCDay() + 6) % 7) * 864e5,
    );
  if (ovR == "m") return TD().slice(0, 8) + "01";
  return TD();
}
function vOv() {
  const b = TD(),
    a = ovStart(),
    o = sum(a, b),
    L = OVR.find((x) => x[0] == ovR)[1],
    pT = S.pu.filter((u) => inR(u.ts, a, b)).reduce((x, u) => x + u.q * u.c, 0);
  const c = a < dk(Date.now() - 6 * 864e5) ? a : dk(Date.now() - 6 * 864e5),
    n = Math.round((new Date(b) - new Date(c)) / 864e5) + 1,
    days = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = dk(Date.now() - i * 864e5);
    days.push([d, sum(d, d).r, d >= a]);
  }
  const mx = Math.max(1, ...days.map((d) => d[1])),
    tot = o.r,
    cs = o.by.Cash || 0,
    ln = o.by.Loan || 0,
    cp = tot > 0 ? (cs / tot) * 100 : 0;
  const low = S.p.filter((p) => p.min > 0 && p.stock <= p.min);
  const rec = S.cu.reduce((x, c) => x + bal(c.id), 0),
    pay = S.su.reduce((x, c) => x + owe(c.id), 0),
    sv = S.p.reduce((x, p) => x + p.stock * p.cost, 0);
  const hd = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px"><div><b style="font-size:18px">${L}</b><small class="mut" style="display:block">${a == b ? b : a + " → " + b}</small></div><button class="g" ${action(
    "click",
    () => {
      ovO = !ovO;
      draw();
    },
  )} title="Choose period">📅 Period ▾</button></div>${
    ovO
      ? `<div class="seg" style="flex-wrap:wrap;margin-bottom:12px">${OVR.map(
          (x) =>
            `<button class="${x[0] == ovR ? "on" : ""}" ${action(
              "click",
              () => {
                ovR = x[0];
                ovO = 0;
                draw();
              },
            )}>${x[1]}</button>`,
        ).join("")}</div>`
      : ""
  }`;
  const dn = `<div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><div class="dn" style="width:136px;height:136px;border-radius:50%;background:${tot > 0 ? `conic-gradient(var(--ac) 0 ${cp}%,var(--c2) ${cp}% 100%)` : "var(--sd)"};display:grid;place-items:center"><div style="width:84px;height:84px;border-radius:50%;background:var(--cd);display:grid;place-items:center;text-align:center;font-size:11px;color:var(--mut)"><span>Total<br><b style="color:var(--ink);font-size:12px">Rs. ${f(tot)}</b></span></div></div><div style="flex:1;min-width:150px">${
    tot > 0
      ? [
          ["Cash", cs, "var(--ac)"],
          ["Loan", ln, "var(--c2)"],
        ]
          .map(
            (x) =>
              `<div style="display:flex;align-items:center;gap:8px;margin:6px 0"><i style="width:12px;height:12px;border-radius:3px;background:${x[2]};display:inline-block"></i><span style="flex:1">${x[0]}</span><span>Rs. ${f(x[1])} · ${Math.round((x[1] / tot) * 100)}%</span></div>`,
          )
          .join("")
      : '<div class="em">No sales in this period.</div>'
  }</div></div>`;
  return `${hd}<div class="grid">${st("Revenue (" + L + ")", "Rs. " + f(o.r))}${st("Orders", o.n)}${st("Stock purchases", "Rs. " + f(pT))}${st("Gross profit", "Rs. " + sg(o.g), cl(o.g))}${st("Net profit (after expenses & wastage)", "Rs. " + sg(o.net), cl(o.net))}</div>
 <div class="card"><h3>Revenue by day</h3><div class="bars" style="gap:${days.length > 10 ? 3 : 8}px">${days.map((d, k) => `<div style="--i:${k};opacity:${d[2] ? 1 : 0.35}"><i style="height:${(d[1] / mx) * 100}px"></i>${days.length > 10 ? d[0].slice(8) : d[0].slice(5)}</div>`).join("")}</div><small class="mut">Faded days are outside the selected period.</small></div>
 <div class="card"><h3>Payment breakdown (${L})</h3>${dn}</div>
 ${
   ovM
     ? `<div class="grid">${st("Stock value (at cost)", "Rs. " + f(sv))}${st("Customer loans to collect", "Rs. " + f(rec), rec > 0 ? "ls" : "")}${st("Owed to suppliers", "Rs. " + f(pay))}${st("Cash in drawer", "Rs. " + f(drawer().bal))}${st("Low stock items", low.length, low.length ? "ls" : "")}${st("Wages owed to staff", "Rs. " + f(totalWagesOwed()))}</div>
 <div class="card"><h3>Low stock</h3>${low.length ? low.map((p) => `<div>${E(p.n)} – <b class="ls">${q(p.stock)} ${E(p.u)}</b> (alert at ${q(p.min)})</div>`).join("") : '<div class="em">All stock levels are fine.</div>'}</div><button class="g" ${action(
   "click",
   () => {
     ovM = 0;
     draw();
   },
 )}>Show less</button>`
     : `<button class="g" ${action("click", () => {
         ovM = 1;
         draw();
       })}>Show more details</button>`
 }`;
}
/* POS */
let cart = [],
  mode = "Retail",
  cf = -1,
  qs = "",
  sortProducts = "catalog",
  cust = "",
  disc = 0,
  pay = "Cash",
  hel = 0;
let SO = null;
function gridH() {
  const query = qs.trim().toLowerCase();
  const products = S.p.filter(
    (p) =>
      (cf < 0 || p.cat === S.cat[cf]) && p.n.toLowerCase().includes(query),
  );
  if (sortProducts === "name") products.sort((first, second) => first.n.localeCompare(second.n));
  if (sortProducts === "stock") products.sort((first, second) => first.stock - second.stock);
  return (
    products.map(
      (p, i) =>
        `<button type="button" class="tile" style="--i:${Math.min(i, 12)}" aria-label="Sell ${E(p.n)}" aria-describedby="pos-stock-${E(p.id)}" ${action("click", () => openSale(p.id))}>
          <span class="im">${image(p)}</span>
          <span class="tb">
            <b>${E(p.n)}</b>
            <small id="pos-stock-${E(p.id)}">${p.stock <= p.min && p.min > 0 ? `<span class="lo">Low stock · ${q(p.stock)} left</span>` : `Stock ${q(p.stock)} ${E(p.u)}${isPcsToKg(p) ? " · Sell kg" : ""}`}</small>
            <span class="pr"><span class="pc">${isPcsToKg(p) ? "Price / kg" : "Enter price"}</span><span class="pl" aria-hidden="true">+</span></span>
          </span>
        </button>`,
    ).join("") || '<div class="card pos-product-empty">No products match.</div>'
  );
}

function newOrder() {
  if (cart.length && !window.confirm("Start a new order and discard the current draft?")) return;
  cart = [];
  cust = "";
  disc = 0;
  pay = "Cash";
  hel = 0;
  draw();
  $("#qs").focus({preventScroll: true});
}

function heldOrders() {
  return `<section class="card pos-held" id="pos-held" aria-labelledby="pos-held-title">
    <h3 id="pos-held-title">Held bills</h3>
    ${S.h.map((bill) => `<div class="pos-held-row">
      <span>${dt(bill.ts)} · ${bill.cart.length} ${bill.cart.length === 1 ? "line" : "lines"}</span>
      <div class="pos-actions">
        <button type="button" class="g" ${action("click", () => resume(bill.id))}>Resume</button>
        <button type="button" class="x" aria-label="Remove held bill from ${E(dt(bill.ts))}" ${action("click", () => removeHeld(bill.id))}>×</button>
      </div>
    </div>`).join("") || '<div class="em">No held bills.</div>'}
  </section>`;
}

function vPos(title, date) {
  return `<header class="pos-hero">
    <div><h2>${E(title)}</h2><p>${E(date)}</p></div>
    <div class="pos-actions">
      <button type="button" id="pos-held-toggle" class="pos-hero-secondary" aria-controls="pos-held" aria-expanded="${Boolean(hel)}" ${action("click", () => {
        hel = !hel;
        draw();
        $("#pos-held-toggle").focus({preventScroll: true});
      })}>Held bills <span class="pos-hero-count">${S.h.length}</span></button>
      <button type="button" class="b pos-new-order" ${action("click", newOrder)}><span aria-hidden="true">+</span> New order</button>
    </div>
  </header>
  ${hel ? heldOrders() : '<div id="pos-held" hidden></div>'}
  <div class="pos">
    <section class="pos-products" aria-labelledby="pos-products-title">
      <div class="pos-controls card">
        <div class="pos-mode"><span>Selling mode</span><strong>${E(mode)}</strong></div>
        <div class="pos-search">
          <label for="qs">Search products</label>
          <input id="qs" type="search" placeholder="Search by name" value="${E(qs)}" ${action("input", (_, element) => {
            qs = element.value;
            mount($("#tl"), gridH());
          })}>
        </div>
        ${sel("pos-sort", "Sort products", [["catalog", "Catalog order"], ["name", "Name A–Z"], ["stock", "Lowest stock"]], sortProducts,
          action("change", (_, element) => {
            sortProducts = element.value;
            mount($("#tl"), gridH());
          }))}
      </div>
      <div class="chips pos-categories" role="group" aria-label="Product categories">${[-1, ...S.cat.keys()].map((i) =>
        `<button type="button" class="${i === cf ? "on" : ""}" aria-pressed="${i === cf}" ${action("click", () => {
          cf = i;
          draw();
        })}>${i < 0 ? "All items" : E(S.cat[i])}</button>`).join("")}
      </div>
      <header class="pos-products-head">
        <h3 id="pos-products-title">Products</h3>
        <div class="pos-actions">
          <button type="button" class="g" ${action("click", () => wz("pc"))}>Add stock</button>
          <button type="button" class="g" ${action("click", () => openP())}>Add product</button>
        </div>
      </header>
      <div class="tiles" id="tl">${gridH()}</div>
    </section>
    <aside class="card pos-order" id="cart" aria-labelledby="pos-order-title">${cartH()}</aside>
  </div>
  ${cart.length ? `<button type="button" class="cbar${NL >= 0 ? " bump" : ""}" ${action("click", () => {
    $("#cart").scrollIntoView({behavior: "smooth"});
  })}><span id="cbar-text">${cart.length} ${cart.length === 1 ? "line" : "lines"} · Rs. ${f(roundMoney(cart.reduce((a, l) => a + roundMoney(l.q * l.pr), 0) - disc))}</span><b>View order ↓</b></button>` : ""}`;
}
function openSale(id) {
  SO = id;
  draw();
}
function saleM() {
  const p = P(SO),
    dual = isPcsToKg(p),
    sellUnit = dual ? "kg" : p.u,
    la = S.s.find((s) => !s.ret && s.items.some((i) => i.pid == SO)),
    li = la && la.items.find((i) => i.pid == SO),
    inC = cart.filter((x) => x.pid == SO).reduce((a, x) => a + (x.pcs ?? x.q), 0);
  return `<div class="ov" ${action("click", (event, element) => {
    if (event.target == element) {
      SO = null;
      draw();
    }
  })}><div class="md" style="max-width:420px" role="dialog" aria-modal="true" aria-labelledby="pos-sale-title"><h3 id="pos-sale-title">${E(p.ic)} ${E(p.n)}</h3>
 <div class="mut" style="margin-bottom:10px">Stock ${q(p.stock)} ${E(p.u)}${inC ? " (in order: " + q(inC) + " " + E(p.u) + ")" : ""} · cost Rs. ${f(p.cost)}/${E(p.u)}${li ? " · last sold Rs. " + f(li.pr) + "/" + E(li.u) : ""}</div>
 <div class="row">${inp(
   "sp_",
   "Selling price per " + sellUnit + " (Rs.)",
   "number",
   "",
   `${action("input", () => svw())} ${action("keydown", (event) => {
     if (event.key == "Enter") $("#sq").focus();
   })}`,
 )}${inp(
   "sq",
   dual ? "Weight sold (kg)" : "Count (" + p.u + ")",
   "number",
   1,
   `${action("input", () => svw())} ${action("keydown", (event) => {
     if (event.key == "Enter") {
       if (dual) $("#spcs").focus();
       else addSale();
     }
   })}`,
 )}${dual ? inp(
   "spcs",
   "Coconuts for this weight (pcs)",
   "number",
   "",
   `${action("input", () => svw())} ${action("keydown", (event) => {
     if (event.key == "Enter") addSale();
   })}`,
 ) : ""}</div>
 <div class="pv" id="svp"></div>
 <div class="row" style="margin-top:14px"><button class="g" ${action(
   "click",
   () => {
     SO = null;
     draw();
   },
 )}>Cancel</button><button class="b" ${action("click", () => {
   return addSale();
 })}>Add to order</button></div></div></div>`;
}
function svw() {
  const p = P(SO),
    dual = isPcsToKg(p),
    e = $("#svp");
  if (!e) return;
  if (V("sp_") === "") {
    e.className = "pv";
    e.textContent = "Enter the selling price";
    return;
  }
  const pr = N("sp_"),
    n = N("sq"),
    pcs = dual ? N("spcs") : n;
  if (dual && !(pcs > 0)) {
    e.className = "pv";
    e.textContent = `Total Rs. ${f(roundMoney(n * pr))} · Enter coconut count (pcs) to calculate profit & stock`;
    return;
  }
  const rev = roundMoney(n * pr),
    cost = roundMoney(pcs * p.cost),
    pf = roundMoney(rev - cost),
    lo = pf < 0;
  e.className = "pv " + (lo ? "l" : "p");
  e.textContent =
    (lo ? `⚠ Selling below cost (Rs. ${f(cost)}) · ` : "") +
    `Total Rs. ${f(rev)} · ${lo ? "Loss" : "Profit"} Rs. ${sg(pf)}`;
  const i = $("#sp_");
  if (i) {
    i.style.borderColor = lo ? "var(--ls)" : "";
    i.style.color = lo ? "var(--ls)" : "";
  }
}
function addSale() {
  const p = P(SO);
  const dual = isPcsToKg(p);
  if (V("sp_") === "") return toast("Enter the selling price");
  const pr = N("sp_"),
    n = q(N("sq")),
    pcs = dual ? q(N("spcs")) : n;
  if (!Number.isFinite(n) || !(n > 0) || !Number.isFinite(pr) || pr < 0)
    return toast(dual ? "Enter a valid price and weight" : "Enter a valid price and count");
  if (dual && (!Number.isFinite(pcs) || !(pcs > 0)))
    return toast("Enter the number of coconuts (pcs) for this weight");
  const inC = cart.filter((x) => x.pid == SO).reduce((a, x) => a + (x.pcs ?? x.q), 0);
  if (inC + pcs > p.stock + 1e-9)
    return toast(
      "Not enough stock: " + p.n + " (" + q(p.stock) + " " + p.u + ")",
    );
  const l = cart.find((x) => x.pid == SO && x.pr == pr);
  if (!l && cart.length >= 98)
    return toast("This bill can contain up to 98 lines.");
  if (l) {
    l.q = q(l.q + n);
    if (dual) l.pcs = q((l.pcs || 0) + pcs);
  } else {
    cart.push(dual ? { pid: SO, q: n, pr, pcs } : { pid: SO, q: n, pr });
  }
  NL = l ? cart.indexOf(l) : cart.length - 1;
  SO = null;
  play("add");
  draw();
}
function computeCartMetrics() {
  let r = 0,
    c = 0;
  const lines = cart.map((l) => {
    const p = P(l.pid),
      rev = roundMoney((+l.q || 0) * (+l.pr || 0)),
      cost = roundMoney((+(l.pcs ?? l.q) || 0) * (p?.cost || 0)),
      pf = roundMoney(rev - cost);
    r = roundMoney(r + rev);
    c = roundMoney(c + cost);
    return { rev, cost, pf, lo: pf < 0 };
  });
  const t = roundMoney(r - (+disc || 0)),
    pf = roundMoney(t - c);
  return { r, c, t, pf, lines };
}
function updateCartTotals() {
  const m = computeCartMetrics();
  cart.forEach((l, k) => {
    const info = m.lines[k];
    const lineNode = $("#cart-line-" + k);
    const profEl = $("#cart-line-profit-" + k);
    if (profEl && info) {
      profEl.className = cl(info.pf);
      profEl.innerHTML = `${info.pf < 0 ? "<b>⚠ loss</b>" : "profit"} ${sg(info.pf)}`;
    }
    if (lineNode && info) {
      lineNode.style.background = info.lo ? "var(--lsb)" : "";
      lineNode.style.borderRadius = info.lo ? "8px" : "";
      lineNode.style.padding = info.lo ? "8px" : "";
    }
  });
  const sub = $("#cart-subtotal"),
    cst = $("#cart-cost"),
    pbox = $("#cart-profit-box"),
    tot = $("#cart-total"),
    cbar = $("#cbar-text");
  if (sub) sub.textContent = "Rs. " + f(m.r);
  if (cst) cst.textContent = "Rs. " + f(m.c);
  if (tot) tot.textContent = "Rs. " + f(m.t);
  if (pbox) {
    pbox.className = "pv " + (cart.length ? (m.pf < 0 ? "l" : "p") : "");
    pbox.textContent = `${m.pf < 0 ? "Loss" : "Profit"} on this bill: Rs. ${sg(cart.length ? m.pf : 0)}`;
  }
  if (cbar) cbar.textContent = `${cart.length} ${cart.length === 1 ? "line" : "lines"} · Rs. ${f(m.t)}`;
}
function cartH() {
  const m = computeCartMetrics();
  const rows = cart
    .map((l, k) => {
      const p = P(l.pid),
        dual = isPcsToKg(p),
        info = m.lines[k];
      return `<div id="cart-line-${k}" class="ln${k == NL ? " new" : ""}${dual ? " ln-dual" : ""}" ${info.lo ? 'style="background:var(--lsb);border-radius:8px;padding:8px"' : ""}><div><b>${E(p.n)}</b><small>cost ${f(p.cost)}/${E(p.u)} · <span id="cart-line-profit-${k}" class="${cl(info.pf)}">${info.pf < 0 ? "<b>⚠ loss</b>" : "profit"} ${sg(info.pf)}</span></small></div><input type="number" step="any" aria-label="${dual ? "Weight (kg) for " : "Quantity for "}${E(p.n)}" value="${l.q}" ${action(
        "input",
        (_, element) => {
          cart[k].q = +String(element.value).replace(/,/g, "") || 0;
          updateCartTotals();
        },
      )} ${action("change", (_, element) => {
        const val = q(+String(element.value).replace(/,/g, "") || 0);
        if (!(val > 0)) toast("Enter a valid quantity");
        cart[k].q = val;
        updateCartTotals();
      })}>${dual ? `<input type="number" step="any" aria-label="Coconut count (pcs) for ${E(p.n)}" title="Nuts (pcs)" value="${l.pcs || ""}" ${action(
        "input",
        (_, element) => {
          cart[k].pcs = +String(element.value).replace(/,/g, "") || 0;
          updateCartTotals();
        },
      )} ${action("change", (_, element) => {
        cart[k].pcs = q(+String(element.value).replace(/,/g, "") || 0);
        updateCartTotals();
      })}>` : ""}<input type="number" step="any" aria-label="Price for ${E(p.n)}" value="${l.pr}" ${info.lo ? 'style="border-color:var(--ls);color:var(--ls)"' : ""} ${action(
        "input",
        (_, element) => {
          cart[k].pr = +String(element.value).replace(/,/g, "") || 0;
          updateCartTotals();
        },
      )} ${action("change", (_, element) => {
        cart[k].pr = +String(element.value).replace(/,/g, "") || 0;
        updateCartTotals();
      })}><button type="button" class="x" aria-label="Remove ${E(p.n)}" ${action("click", () => {
        cart.splice(k, 1);
        draw();
      })}>×</button></div>`;
    })
    .join("");
  return `<header class="pos-order-head"><h3 id="pos-order-title">Current order</h3><span>${cart.length} ${cart.length === 1 ? "line" : "lines"}</span></header>
 ${sel(
   "cs",
   "Customer",
   [["", "Walk-in customer"], ...S.cu.map((c) => [c.id, c.n])],
   cust,
   `${action("change", (_, element) => {
     cust = element.value;
   })}`,
 )}
 <div class="pos-order-items">${cart.length ? rows : '<div class="pos-order-empty">Select a product to start the order.</div>'}</div>
 ${inp(
   "ds",
   "Cart discount (Rs.)",
   "number",
   disc || "",
   `${action("input", (_, element) => {
     disc = +String(element.value).replace(/,/g, "") || 0;
     updateCartTotals();
   })} ${action("change", (_, element) => {
     disc = +String(element.value).replace(/,/g, "") || 0;
     updateCartTotals();
   })}`,
 )}
 <div class="tot"><span>Subtotal</span><b id="cart-subtotal">Rs. ${f(m.r)}</b></div><div class="tot"><span>Cost of goods</span><span id="cart-cost">Rs. ${f(m.c)}</span></div>
 <div id="cart-profit-box" class="pv ${cart.length ? (m.pf < 0 ? "l" : "p") : ""}">${m.pf < 0 ? "Loss" : "Profit"} on this bill: Rs. ${sg(cart.length ? m.pf : 0)}</div>
 <div class="seg pos-payment-method" role="group" aria-label="Payment method">${["Cash", "Loan"]
   .map(
     (mName) =>
       `<button type="button" class="${mName == pay ? "on" : ""}" aria-pressed="${mName === pay}" ${action("click", () => {
         pay = mName;
         draw();
       })}>${mName}</button>`,
   )
   .join("")}</div>
 <div class="tot pos-order-total"><span class="big">Total</span><span id="cart-total" class="big">Rs. ${f(m.t)}</span></div>
 <div class="pos-order-actions"><button type="button" class="b" ${action("click", () => {
   return charge();
 })}>Charge order</button><button type="button" class="g" ${action("click", () => charge(true))}>Charge &amp; print</button><button type="button" class="g" ${action(
   "click",
   () => {
     return hold();
   },
 )}>Hold bill</button></div>`;
}
async function hold() {
  if (!cart.length) return toast("Cart is empty");
  S.h.unshift({ id: uid(), cart, mode, cust, disc, pay, ts: Date.now() });
  if (!(await save())) return;
  cart = [];
  cust = "";
  disc = 0;
  draw();
  toast("Bill held");
}
async function resume(id) {
  if (cart.length) return toast("Hold the current bill before resuming another.");
  const h = S.h.find((x) => x.id == id);
  if (!h) return;
  S.h = S.h.filter((x) => x != h);
  if (!(await save())) return;
  cart = h.cart;
  mode = h.mode;
  cust = h.cust;
  disc = h.disc;
  pay = h.pay || "Cash";
  hel = 0;
  draw();
}
async function charge(printReceipt = false) {
  if (!cart.length) return toast("Cart is empty");
  if (pay == "Loan" && !cust) return toast("Choose a customer for a loan sale");
  for (const l of cart) {
    const p = P(l.pid);
    const dual = isPcsToKg(p);
    if (
      !p ||
      !Number.isFinite(l.q) ||
      !(l.q > 0) ||
      !Number.isFinite(l.pr) ||
      l.pr < 0 ||
      (dual && (!Number.isFinite(l.pcs) || !(l.pcs > 0)))
    )
      return toast(dual ? "Check the weight, coconut count and price" : "Check the product quantity and price");
    if (
      cart.filter((x) => x.pid == l.pid).reduce((a, x) => a + (x.pcs ?? x.q), 0) >
      p.stock + 1e-9
    )
      return toast("Not enough stock: " + p.n);
  }
  const subtotal = roundMoney(cart.reduce((total, line) => total + roundMoney(line.q * line.pr), 0));
  if (!Number.isFinite(disc) || disc < 0 || disc > subtotal + 1e-6)
    return toast("Check the discount");
  const s = {
    id: uid(),
    no: ++S.no,
    ts: Date.now(),
    items: cart.map((l) => {
      const p = P(l.pid);
      const dual = isPcsToKg(p);
      return {
        pid: p.id,
        n: p.n,
        u: dual ? "kg" : p.u,
        q: q(l.q),
        pr: l.pr,
        cost: p.cost,
        ...(dual ? { pcs: q(l.pcs) } : {}),
      };
    }),
    disc: roundMoney(disc),
    pay,
    cid: cust,
    mode,
  };
  s.items.forEach((i) => {
    const p = P(i.pid);
    p.stock = q(p.stock - (i.pcs ?? i.q));
  });
  S.s.unshift(s);
  if (!(await save())) return;
  const t = sT(s);
  cart = [];
  disc = 0;
  cust = "";
  draw();
  if (t.p < 0) play("warn");
  else {
    play("cash");
    burst();
  }
  toast(
    `Bill #${s.no} · Rs. ${f(t.r)} · ${t.p < 0 ? "⚠ Loss" : "Profit"} ${sg(t.p)}`,
    t.p < 0,
    1,
  );
  openReceipt(s, printReceipt);
}

function openReceipt(sale, printReceipt = false) {
  showCoconutReceipt(sale, CU(sale.cid)?.n, printReceipt, () => play("print"));
}
/* Sales */
function vSl() {
  return `<div class="card">${tbl(
    ["#", "Time", "Items", "Customer", "Pay", "Total", "Profit/Loss", ""],
    S.s.slice(0, 150).map((s) => {
      const t = sT(s),
        c = CU(s.cid);
      return [
        s.no,
        dt(s.ts),
        s.items
          .map((i) => `${E(i.n)} ×${q(i.q)}${i.pcs ? ` ${E(i.u)} (${q(i.pcs)} pcs)` : ""}`)
          .join(", "),
        c ? E(c.n) : "Walk-in",
        E(s.pay),
        f(t.r),
        s.ret
          ? "<i>Returned</i>"
          : `<b class="${cl(t.p)}">${t.p < 0 ? "Loss " : ""}${sg(t.p)}</b>`,
        `<div class="sale-actions"><button class="g" ${action("click", () => openReceipt(s))}>Receipt</button>${
          s.ret
            ? ""
            : `<button class="g" ${action("click", () => {
                return ret(s.id);
              })}>Return</button>`
        }</div>`,
      ];
    }),
  )}</div>`;
}
async function ret(id) {
  const s = S.s.find((x) => x.id == id);
  if (!s || s.ret) return;
  s.ret = 1;
  s.items.forEach((i) => {
    const p = P(i.pid);
    if (p) p.stock = q(p.stock + (i.pcs ?? i.q));
  });
  if (!(await save())) return;
  draw();
  toast("Bill #" + s.no + " returned – stock restored");
}
/* Inventory */
const ROLE_LABELS = {
  unhusked: "Unhusked",
  dehusked: "Dehusked",
  husk: "Husk",
  large: "Large",
  small: "Small",
  dc: "DC",
};
function vInv() {
  const sv = roundMoney(S.p.reduce((a, p) => a + roundMoney(p.stock * p.cost), 0)),
    lo = S.p.filter((p) => p.min > 0 && p.stock <= p.min);
  return `<div class="grid">${st("Stock value (at cost)", "Rs. " + f(sv))}${st("Low stock items", lo.length, lo.length ? "ls" : "")}</div>
 <div class="card"><div class="row" style="margin-bottom:10px"><button class="b" ${action("click", () => navigate("hk"))}>🥥 Husking &amp; sorting</button><button class="g" ${action("click", () => wz("pc"))}>+ Add stock</button></div>${tbl(
   ["Product", "Stock", "Avg cost", "Value", "Status"],
   S.p.map((p) => [
     th(p) +
       E(p.n) +
       (p.role ? ` <span class="role-chip">${E(ROLE_LABELS[p.role] || p.role)}</span>` : "") +
       (isPcsToKg(p) ? ' <span class="role-chip">Sell kg</span>' : ""),
     `<b class="${p.min > 0 && p.stock <= p.min ? "ls" : ""}">${q(p.stock)} ${E(p.u)}</b>`,
     f(p.cost),
     f(roundMoney(p.stock * p.cost)),
     p.min > 0 && p.stock <= p.min ? '<b class="ls">Low stock</b>' : "OK",
   ]),
 )}
 <div class="em">Stock updates when you buy stock, husk &amp; sort coconuts, sell, or record wastage.</div></div>`;
}
/* Husking & sorting */
function vHk() {
  const raw = findRoleProduct("unhusked"),
    deh = findRoleProduct("dehusked"),
    husk = findRoleProduct("husk"),
    large = findRoleProduct("large"),
    small = findRoleProduct("small"),
    dc = findRoleProduct("dc");
  const stockCards = [
    raw && st("Unhusked (raw)", `${q(raw.stock)} ${raw.u}`),
    deh && st("Dehusked (unsorted)", `${q(deh.stock)} ${deh.u}`),
    husk && st("Coconut husks", `${q(husk.stock)} ${husk.u}`),
    large && st("Sorted – Large", `${q(large.stock)} ${large.u}`),
    small && st("Sorted – Small", `${q(small.stock)} ${small.u}`),
    dc && st("DC Coconut", `${q(dc.stock)} ${dc.u}`),
  ].filter(Boolean).join("");
  const workerName = (sid) => S.st.find((w) => w.id === sid)?.n ?? sid;
  const prodName = (pid) => P(pid)?.n ?? pid;
  return `<div class="card">
    <h3>Coconut processing</h3>
    <div class="em" style="margin-top:0">Husk unhusked coconuts (updates raw, dehusked &amp; husk stock together; husk cost = husking rate paid per nut). Then sort dehusked nuts into Large, Small, DC &amp; rejects.</div>
    <div class="row">
      <button type="button" class="b" ${action("click", () => {
        if (!S.st.length) {
          toast("Add a husking worker in Staff & payroll first.");
          return navigate("hr");
        }
        wz("hk", {
          rawPid: raw?.id || "",
          outPid: deh?.id || "",
          huskPid: husk?.id || "",
          d: hrD,
        });
      })}>+ Husking batch</button>
      <button type="button" class="g" ${action("click", () => {
        if (!S.p.length) return toast("Add your coconut products first.");
        wz("sr", { srcPid: deh?.id || "", d: hrD, outputs: {} });
      })}>+ Sort dehusked batch</button>
      <button type="button" class="g" ${action("click", () => wz("pc"))}>+ Buy husks / stock</button>
    </div>
  </div>
  ${stockCards ? `<div class="grid">${stockCards}</div>` : '<div class="card em">Tip: Tag your products with roles (Unhusked, Dehusked, Husk, Large, Small, DC) in <b>Products → Edit</b> so processing picks them automatically.</div>'}
  <div class="card"><h3>Recent husking batches</h3>${tbl(
    ["Date", "Worker", "Nuts", "Rate", "Wages earned", "Stock flow", ""],
    (S.hk || []).slice(0, 40).map((h) => [
      E(h.d),
      E(workerName(h.sid)),
      q(h.n),
      "Rs. " + f(h.r),
      "Rs. " + f(h.amt),
      h.rawPid || h.outPid || h.huskPid
        ? [
            h.rawPid ? `−${q(h.n)} ${E(prodName(h.rawPid))}` : "",
            h.outPid ? `+${q(h.n)} ${E(prodName(h.outPid))}` : "",
            h.huskPid ? `+${q(h.n)} ${E(prodName(h.huskPid))}${h.huskCosted ? " (cost Rs. " + f(h.r) + ")" : ""}` : "",
          ].filter(Boolean).join(" · ")
        : "<i>Earnings only</i>",
      `<button type="button" class="x" aria-label="Undo husking batch" ${action("click", () => delHk(h.id))}>×</button>`,
    ]),
  )}</div>
  <div class="card"><h3>Recent sorting batches</h3>${tbl(
    ["Date", "From", "Sorted total", "Outputs", "Rejects / waste", ""],
    (S.sr || []).slice(0, 40).map((sr) => [
      E(sr.d),
      E(prodName(sr.srcPid)),
      q(sr.total),
      sr.outputs.map((o) => `${E(prodName(o.pid))}: ${q(o.q)}`).join(", ") || "–",
      sr.waste > 0 ? `<b class="ls">${q(sr.waste)}</b>${sr.wasteReason ? " · " + E(sr.wasteReason) : ""}` : "0",
      `<button type="button" class="x" aria-label="Undo sorting batch" ${action("click", () => delSr(sr.id))}>×</button>`,
    ]),
  )}</div>`;
}
/* Wastage */
function vWa() {
  const tot = S.w.reduce((a, w) => a + w.v, 0);
  return `<div class="card" style="text-align:center"><button class="b" ${action(
    "click",
    () => {
      return wz("wa");
    },
  )}>+ Record wastage</button>${S.w.length ? `<div class="pv l">Total wastage loss: Rs. ${f(tot)}</div>` : '<div class="em">Spoiled, damaged or lost goods. Stock goes down and the loss is counted in your profit.</div>'}</div>
 <div class="card"><h3>Wastage log</h3>${tbl(
   ["Time", "Product", "Qty", "Reason", "Loss (Rs.)", ""],
   S.w
     .map((w, i) => [
       dt(w.ts),
       E(w.n),
       q(w.q),
       E((w.r || "-") + (w.m ? " · " + w.m : "")),
       f(w.v),
       `<button class="x" ${action("click", () => {
         return delW(i);
       })}>×</button>`,
     ])
     .slice(0, 60),
 )}</div>`;
}
async function delW(i) {
  const w = S.w[i];
  if (!w) return;
  const p = P(w.pid);
  if (p) p.stock = q(p.stock + w.q);
  S.w.splice(i, 1);
  if (!(await save())) return;
  draw();
  toast("Wastage removed – stock restored");
}
/* Products */
function vPr() {
  return `<div class="card"><div class="row"><button class="b" ${action(
    "click",
    () => {
      return wz("pc");
    },
  )}>+ Add stock</button><button class="g" ${action("click", () => {
    return openP();
  })}>+ Add product</button></div><div class="em">Add stock for an existing or a new product here. The buying price sets the cost; the selling price is entered when you sell. Tip: tap a product thumbnail to add a photo.</div></div>
 <div class="card">${tbl(
   ["Product", "Category", "Avg cost", "Stock", ""],
   S.p.map((p) => [
     `<span style="cursor:pointer" title="Tap to add photo" ${action(
       "click",
       () => {
         return qpick(p.id);
       },
     )}>${th(p)}</span>` +
       E(p.n) +
       (p.role ? ` <span class="role-chip">${E(ROLE_LABELS[p.role] || p.role)}</span>` : "") +
       (isPcsToKg(p) ? ' <span class="role-chip">Sell kg</span>' : ""),
     E(p.cat),
     f(p.cost),
     q(p.stock) + " " + E(p.u),
     `<button class="g" ${action("click", () => {
       return openP(p.id);
     })}>Edit</button>`,
   ]),
 )}</div>`;
}
function openP(id) {
  ed = id
    ? { ...P(id) }
    : {
        id: uid(),
        n: "",
        cat: S.cat[0],
        u: "kg",
        ic: "🥥",
        pr: 0,
        wp: 0,
        cost: 0,
        min: 0,
        stock: 0,
        img: "",
        nw: 1,
      };
  draw();
}
let pendingProductPhoto;

const modal = () => `<div class="ov" ${action("click", (event, element) => {
  if (event.target == element) {
    ed = null;
    draw();
  }
})}><div class="md" role="dialog" aria-modal="true" aria-labelledby="product-editor-title"><h3 id="product-editor-title">${ed.nw ? "Add" : "Edit"} product</h3>
 <div class="row">${inp("en", "Product name", "text", ed.n, action("input", (_, input) => {
   $("#product-photo-search").disabled = !input.value.trim();
 }))}${sel(
   "ec",
   "Category",
   S.cat.map((c) => [c, c]),
   ed.cat,
 )}${sel(
   "eu",
   "Stock unit",
   ["pcs", "kg", "L", "bundle"].map((c) => [c, c]),
   ed.u,
   action("change", (_, input) => {
     const sellEl = $("#esellu");
     if (sellEl) sellEl.disabled = input.value !== "pcs";
     if (sellEl && input.value !== "pcs") sellEl.value = "";
   }),
 )}${sel(
   "esellu",
   "Selling unit (POS)",
   [["", "Same as stock unit"], ["kg", "Sell by kg (enter pcs count at POS)"]],
   ed.u === "pcs" && ed.sellU === "kg" ? "kg" : "",
   ed.u === "pcs" ? "" : "disabled",
 )}${sel(
   "erole",
   "Processing role",
   [
     ["", "Normal product"],
     ["unhusked", "Unhusked coconut (raw)"],
     ["dehusked", "Dehusked coconut (unsorted)"],
     ["husk", "Coconut husk"],
     ["large", "Sorted – Large"],
     ["small", "Sorted – Small"],
     ["dc", "Sorted – DC"],
   ],
   ed.role || "",
 )}${inp("ei", "Emoji icon", "text", ed.ic)}
 ${inp("em", "Low stock alert at", "number", ed.min)}${inp("es", "Counted stock", "number", ed.stock)}</div>
 <div class="product-photo-editor">
   <div class="ph" id="ph" role="img" aria-label="Product photo preview">${image(ed)}</div>
   <div class="product-photo-options">
     <input id="product-camera" type="file" accept="image/*" capture="environment" hidden ${action("change", (_, input) => photo(input))}>
     <input id="product-photo-file" type="file" accept="image/*" hidden ${action("change", (_, input) => photo(input))}>
     <div class="product-photo-buttons">
       <button type="button" class="g" ${action("click", () => $("#product-camera").click())}>Take photo</button>
       <button type="button" class="g" ${action("click", () => $("#product-photo-file").click())}>Choose photo</button>
       <button type="button" class="g" id="product-photo-search" ${ed.n.trim() ? "" : "disabled"} ${action("click", searchProductPhotos)}>Search Sri Lanka photos</button>
       <button type="button" class="g" ${action("click", removeProductPhoto)}>Remove photo</button>
     </div>
     <small id="product-photo-status" role="status"></small>
   </div>
 </div>
 <div class="row" style="margin-top:14px"><button class="g" ${action(
   "click",
   () => {
     ed = null;
     draw();
   },
 )}>Cancel</button><button class="b" id="save-product" ${action("click", () => {
   return saveP();
 })}>Save product</button></div></div></div>`;
function searchProductPhotos() {
  const name = V("en").trim();
  if (!name) return;
  if (navigator.onLine === false) return toast("Connect to the internet to search for photos.");
  const url = new URL(googlePhotoSearchUrl(name));
  url.searchParams.set("gl", "lk");
  window.open(url.href, "_blank", "noopener,noreferrer");
}
function removeProductPhoto() {
  pendingProductPhoto = undefined;
  ed.img = "";
  $("#ph").textContent = V("ei") || "🥥";
  $("#product-photo-status").textContent = "";
  $("#save-product").disabled = false;
}
async function photo(input) {
  const file = input.files[0];
  if (!file) return;
  input.value = "";
  const product = ed;
  const request = {product};
  pendingProductPhoto = request;
  const status = $("#product-photo-status");
  const saveButton = $("#save-product");
  status.textContent = "Preparing photo…";
  saveButton.disabled = true;
  try {
    const data = await shrink(file);
    if (ed !== product || pendingProductPhoto !== request) return;
    product.img = data;
    $("#ph").innerHTML = image(product);
    status.textContent = "Photo ready to save";
  } catch (error) {
    if (ed === product && pendingProductPhoto === request) status.textContent = error.message;
  } finally {
    if (pendingProductPhoto === request) {
      pendingProductPhoto = undefined;
      if (ed === product) saveButton.disabled = false;
    }
  }
}
async function saveP() {
  if (pendingProductPhoto?.product === ed) return;
  const n = V("en").trim();
  if (!n) return toast("Enter a product name");
  const u = V("eu");
  const sellU = u === "pcs" && V("esellu") === "kg" ? "kg" : undefined;
  const role = V("erole") || undefined;
  Object.assign(ed, {
    n,
    cat: V("ec"),
    u,
    ic: V("ei") || "🥥",
    min: N("em"),
    stock: q(N("es")),
  });
  if (sellU) ed.sellU = sellU;
  else delete ed.sellU;
  if (role) ed.role = role;
  else delete ed.role;
  if (ed.min < 0 || ed.stock < 0) return toast("Check the stock quantities");
  const { nw, ...product } = ed;
  if (nw) S.p.push(product);
  else {
    const existing = P(ed.id);
    Object.assign(existing, product);
    if (!sellU) delete existing.sellU;
    if (!role) delete existing.role;
  }
  if (await save()) {
    ed = null;
    draw();
  }
}
async function shrink(file) {
  const url = URL.createObjectURL(file);
  const photo = new Image();
  try {
    photo.src = url;
    await photo.decode().catch(() => {throw new Error("Could not open this photo");});
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 240 / Math.max(photo.width, photo.height));
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    canvas.getContext("2d").drawImage(photo, 0, 0, canvas.width, canvas.height);
    let jpeg = canvas.toDataURL("image/jpeg", 0.8);
    if (jpeg.length > 100000) jpeg = canvas.toDataURL("image/jpeg", 0.5);
    if (jpeg.length > 100000) throw new Error("This photo is too large");
    return jpeg;
  } finally {
    URL.revokeObjectURL(url);
  }
}
function qpick(id) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const data = await shrink(file);
      const product = P(id);
      if (!product) return;
      product.img = data;
      if (await save()) {
        draw();
        toast("Photo saved");
      }
    } catch (error) {
      toast(error.message);
    }
  };
  input.click();
}
/* Purchases */
function vPc() {
  return `<div class="card" style="text-align:center"><button class="b" ${action(
    "click",
    () => {
      return wz("pc");
    },
  )}>+ Add stock</button><div class="em">Pick the product, quantity and buying price. Stock and average cost update automatically.</div></div>
 <div class="card"><h3>Recent purchases</h3>${tbl(
   ["Time", "Product", "Qty", "Cost", "Value", "Supplier", "Status"],
   S.pu
     .slice(0, 30)
     .map((u) => [
       dt(u.ts),
       E(u.n),
       q(u.q) + " " + E(u.u),
       f(u.c),
       f(roundMoney(u.q * u.c)),
       SU(u.sid) ? E(SU(u.sid).n) : "–",
       u.paid ? "Paid" : "Credit",
     ]),
 )}</div>
 <div class="card"><h3>Suppliers</h3><div class="row">${inp("sn", "Name")}${inp("sph", "Phone")}<button class="g" ${action(
   "click",
   () => {
     return addSu();
   },
 )}>Add supplier</button></div>
 ${tbl(
   ["Supplier", "Phone", "We owe", "Pay"],
   S.su.map((s) => [
     E(s.n),
     E(s.ph),
     `<b class="${owe(s.id) > 0 ? "ls" : ""}">${f(owe(s.id))}</b>`,
     `<input class="sm" id="sp${s.id}" type="number" step="any"><button class="g" ${action(
       "click",
       () => {
         return paySu(s.id);
       },
     )}>Pay</button>`,
   ]),
 )}</div>`;
}
async function addSu() {
  const n = V("sn").trim();
  if (!n) return toast("Enter supplier name");
  S.su.push({ id: uid(), n, ph: V("sph") });
  if (!(await save())) return;
  draw();
}
async function paySu(id) {
  const a = +$("#sp" + id).value;
  if (!(a > 0)) return;
  S.sp.unshift({ id: uid(), ts: Date.now(), sid: id, a });
  if (!(await save())) return;
  draw();
  toast("Payment recorded");
}
/* Customers */
function vCu() {
  return `<div class="card"><h3>Add customer</h3><div class="row">${inp("cn", "Name")}${inp("cp", "Phone")}<button class="b" ${action(
    "click",
    () => {
      return addCu();
    },
  )}>Add customer</button></div></div>
 <div class="card">${tbl(
   ["Customer", "Phone", "Loan balance", "Repayment"],
   S.cu.map((c) => [
     E(c.n),
     E(c.ph),
     `<b class="${bal(c.id) > 0 ? "ls" : ""}">${f(bal(c.id))}</b>`,
     `<input class="sm" id="rp${c.id}" type="number" step="any"><button class="g" ${action(
       "click",
       () => {
         return repay(c.id);
       },
     )}>Receive</button>`,
   ]),
 )}</div>`;
}
async function addCu() {
  const n = V("cn").trim();
  if (!n) return toast("Enter customer name");
  S.cu.push({ id: uid(), n, ph: V("cp") });
  if (!(await save())) return;
  draw();
}
async function repay(id) {
  const a = +$("#rp" + id).value;
  if (!(a > 0)) return;
  S.rp.unshift({ id: uid(), ts: Date.now(), cid: id, a });
  if (!(await save())) return;
  draw();
  toast("Repayment received");
}
/* Cash drawer */
function drawer() {
  return retailDrawer(S);
}
const drawerAction = (movement) =>
  movement.t === "in" ? "Deposit" : movement.eff === "profit" ? "Profit withdrawal" : "Cash withdrawal";
let drB = 0;
function vDr() {
  const d = drawer(),
    t = TD(),
    td = sum(t, t),
    m = sum(t.slice(0, 8) + "01", t);
  return `<div class="card" style="text-align:center"><small class="mut">Cash in drawer now</small><div class="big ${d.bal < 0 ? "ls" : "pf"}" style="font-size:34px">Rs. ${f(d.bal)}</div>
 <div class="row" style="margin-top:12px">
   <button class="b" ${action("click", () => wz("dr", { t: "in" }))}>Deposit cash</button>
   <button class="g" ${action("click", () => wz("dr", { t: "out", e: "cash" }))}>Withdraw cash</button>
   <button class="g" ${action("click", () => wz("dr", { t: "out", e: "profit" }))}>Withdraw from profit</button>
 </div></div>
 <div class="grid">${st("Net profit today", "Rs. " + sg(td.net), cl(td.net))}${st("Net profit this month", "Rs. " + sg(m.net), cl(m.net))}</div>
 <div class="card"><h3>Recent drawer entries</h3>${tbl(
   ["Time", "Type", "Reason / note", "Effect", "Amount", ""],
   S.dr.slice(0, 40).map((x) => [
     dt(x.ts),
     drawerAction(x),
     `<div class="drawer-entry-text">${E(x.r)}${x.note ? `<small class="mut">${E(x.note)}</small>` : ""}</div>`,
     x.eff == "profit"
       ? "Reduces profit"
       : x.eff == "income"
         ? "Adds to profit"
         : "Drawer only",
     `<b class="${x.t == "in" ? "pf" : "ls"}">${x.t == "in" ? "+" : "-"}${f(x.amt)}</b>`,
     `<button class="x" ${action("click", () => {
       return delDr(x.id);
     })}>×</button>`,
   ]),
 )}</div>
 <button class="g" ${action("click", () => {
   drB = !drB;
   draw();
 })}>${drB ? "Hide" : "Show"} how the drawer total is made</button>
 ${
   drB
     ? `<div class="card" style="margin-top:12px">${tbl(
         ["Item", "Amount (Rs.)"],
         [
           ["Cash sales", f(d.cs)],
           ["Loan repayments received", f(d.rp)],
           ["Money put in", f(d.di)],
           ["Stock purchases paid", sg(-d.pu)],
           ["Supplier payments", sg(-d.sp)],
           ["Expenses and wages", sg(-d.ex)],
           ["Money taken out (drawer cash only)", sg(-d.dc)],
           ["<b>Cash in drawer</b>", "<b>" + f(d.bal) + "</b>"],
         ],
       )}<div class="em">Credit sales count only after the customer pays. Expenses, wages and supplier payments are taken from the drawer.</div></div>`
     : ""
 }`;
}
async function delDr(id) {
  S.dr = S.dr.filter((x) => x.id != id);
  S.ex = S.ex.filter((x) => x.id != id);
  S.oi = S.oi.filter((x) => x.id != id);
  if (!(await save())) return;
  draw();
  toast("Entry removed");
}
/* Accounting */
let payrollStaffId = "";

function accountingPayroll(from, to) {
  const worker = S.st.find((person) => person.id === payrollStaffId) ?? S.st[0];
  const rows = S.st.map((worker) => {
    const { earned, paid } = retailWageBalance(S, worker.id, to, from);
    const { balance } = retailWageBalance(S, worker.id, to);
    return { name: worker.n, earned, paid, balance };
  }).filter((row) => row.earned || row.paid || row.balance);
  return `<section class="card" aria-label="Staff payroll"><h3>Staff payroll</h3>
    ${worker ? accountingStaffPayments(worker) : '<p class="mut">Add an employee in Staff &amp; payroll to record a payment.</p>'}
    <p class="mut">Wages earned and paid within the selected dates. Balances are shown through ${E(to)}.</p>
    ${from > to ? '<div class="em">Choose an end date on or after the start date.</div>' : tbl(
      ["Employee", "Wages earned", "Wages paid", "Balance owed", "Advance"],
      rows.map((row) => [
        E(row.name), f(row.earned), f(row.paid), f(Math.max(0, row.balance)), f(Math.max(0, -row.balance)),
      ]),
    )}</section>`;
}

function accountingStaffPayments(worker) {
  const balance = wageBalance(worker.id);
  const picker = sel("accounting-staff", "Employee to pay", S.st.map(({id, n}) => [id, n]), worker.id,
    action("change", (_, field) => {
      payrollStaffId = field.value;
      draw();
    }),
  );
  return `<div class="staff-cash-controls">
    <div class="staff-cash-detail">${picker}
      <div><small class="mut">${balance < 0 ? "Current advance" : "Current balance owed"}</small><b>Rs. ${f(Math.abs(balance))}</b></div>
      <div><small class="mut">Cash in drawer</small><b>Rs. ${f(drawer().bal)}</b></div>
    </div>
    <div class="staff-cash-actions">${staffPaymentButtons(worker.id, balance, true)}</div>
  </div>`;
}

function vAc() {
  const o = sum(AR.a, AR.b),
    rin = S.rp
      .filter((r) => inR(r.ts, AR.a, AR.b))
      .reduce((a, r) => a + r.a, 0);
  const pout =
    S.pu
      .filter(
        (u) =>
          (u.paid && u.sid && inR(u.ts, AR.a, AR.b)) ||
          (u.paid && !u.sid && inR(u.ts, AR.a, AR.b)),
      )
      .reduce((a, u) => a + u.q * u.c, 0) +
    S.sp.filter((x) => inR(x.ts, AR.a, AR.b)).reduce((a, x) => a + x.a, 0);
  const dI = S.dr
      .filter((d) => d.t == "in" && inR(d.ts, AR.a, AR.b))
      .reduce((a, d) => a + d.amt, 0),
    dO = S.dr
      .filter((d) => d.t == "out" && d.eff == "cash" && inR(d.ts, AR.a, AR.b))
      .reduce((a, d) => a + d.amt, 0),
    cin = o.by.Cash + rin + dI,
    cout = pout + o.x + dO;
  const ee = o.expenses.sort((a, b) => b.ts - a.ts);
  const wages = roundMoney(
    ee.filter((expense) => expense.cat === "Payroll")
      .reduce((total, expense) => total + expense.amt, 0),
  );
  const hkPaid = o.hkPaid || 0;
  return `<div class="card"><div class="row">${inp(
    "fa",
    "From",
    "date",
    AR.a,
    `${action("change", (_, element) => {
      AR.a = element.value || TD();
      draw();
    })}`,
  )}${inp(
    "fb",
    "To",
    "date",
    AR.b,
    `${action("change", (_, element) => {
      AR.b = element.value || TD();
      draw();
    })}`,
  )}</div></div>
 <div class="grid">${st("Revenue", "Rs. " + f(o.r))}${st("Cost of goods sold", "Rs. " + f(o.c))}${st("Gross profit", "Rs. " + sg(o.g), cl(o.g))}${st("Wastage loss", "Rs. " + f(o.w))}${st("Other expenses", "Rs. " + f(roundMoney(o.x - wages)))}${st("Staff wages paid", "Rs. " + f(wages))}${hkPaid > 0 ? st("Husking paid (in Husk stock)", "Rs. " + f(hkPaid)) : ""}${st("Other income", "Rs. " + f(o.oi))}${st("Net profit", "Rs. " + sg(o.net), cl(o.net))}</div>
 <div class="grid">${st("Cash book – money in", "Rs. " + f(cin))}${st("Cash book – money out", "Rs. " + f(roundMoney(cout + hkPaid)))}${st("Net cash movement", "Rs. " + sg(roundMoney(cin - cout - hkPaid)), cl(roundMoney(cin - cout - hkPaid)))}${st("Sales on loan (not yet received)", "Rs. " + f(o.by.Loan))}</div>
 ${accountingPayroll(AR.a, AR.b)}
 <div class="card"><h3>Expenses</h3><div class="row">${inp("xd", "Description")}${sel(
   "xc",
   "Category",
   ["Rent", "Electricity", "Transport", "Labour", "Payroll", "Other"].map(
     (c) => [c, c],
   ),
 )}${inp("xa", "Amount (Rs.)", "number")}<button class="b" ${action(
   "click",
   () => {
     return addEx();
   },
 )}>Add expense</button></div>
 ${tbl(
   ["Time", "Description", "Category", "Amount", ""],
   ee.map((e) => [
     dt(e.ts),
     E(e.d),
     E(e.cat),
     f(e.amt),
     e.staffPayment ? "" : `<button class="x" ${action("click", () => {
       return removeExpense(e.id);
     })}>×</button>`,
   ]),
 )}</div>`;
}
async function addEx() {
  const d = V("xd").trim(),
    a = N("xa");
  if (!d || !(a > 0)) return toast("Enter description and amount");
  S.ex.unshift({ id: uid(), ts: Date.now(), d, cat: V("xc"), amt: a });
  if (!(await save())) return;
  draw();
}
/* HR */
let hrD = TD(),
  hrS = "";
const wageBalance = (id) => retailWageBalance(S, id).balance;
const totalWagesOwed = () => S.st.reduce((sum, worker) => sum + Math.max(0, wageBalance(worker.id)), 0);
function staffPaymentButtons(sid, balance, emphasizeSettle = false) {
  const settle = balance > 0 ? `
    <button type="button" ${emphasizeSettle ? 'class="b"' : ''} ${action("click", () => wz("pw", {sid, a:balance, kind:"settlement"}, 1))}>Settle balance</button>
    <button type="button" ${emphasizeSettle ? 'class="g"' : ''} ${action("click", () => wz("pw", {sid, kind:"settlement"}))}>Pay part</button>` : "";
  return `${settle}<button type="button" ${emphasizeSettle ? 'class="g"' : ''} ${action("click", () => wz("pw", {sid, kind:"advance"}))}>Pay advance</button>`;
}
function vHr() {
  const tot = totalWagesOwed();
  return `<div class="grid">${st("Total owed to staff", "Rs. " + f(tot), tot > 0 ? "ls" : "")}${st("Staff", S.st.length)}</div>
 <div class="card"><div class="row">${inp(
   "hd",
   "Work date (for attendance and husking)",
   "date",
   hrD,
   `${action("change", (_, element) => {
     hrD = element.value || TD();
     draw();
   })}`,
 )}<button class="b" ${action("click", () => {
   return wz("sa");
 })}>+ Add staff</button></div></div>
 ${
   S.st.length
     ? S.st
         .map((x) => {
           const b = wageBalance(x.id),
             here = (S.at[hrD] || {})[x.id];
           return `<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${E(x.n)}</b><small class="mut" style="display:block">${E(x.r || "Worker")} · Rs. ${f(x.dw)}/day · Rs. ${f(x.hr)}/nut</small></div><div style="text-align:right"><small class="mut">${b < 0 ? "Advance paid" : "Balance owed"}</small><div class="big ${b > 0 ? "ls" : "pf"}">Rs. ${f(Math.abs(b))}</div></div></div>
 <div class="seg" style="margin-top:10px;flex-wrap:wrap"><button class="${here ? "on" : ""}" ${action(
   "click",
   () => {
     return att(x.id);
   },
 )}>${here ? "Present ✓" : "Mark present"}</button><button ${action(
   "click",
   () => {
     return wz("hk", {
       sid: x.id,
       r: x.hr || 0,
       d: hrD,
       fromStaff: 1,
       rawPid: findRoleProduct("unhusked")?.id || "",
       outPid: findRoleProduct("dehusked")?.id || "",
       huskPid: findRoleProduct("husk")?.id || "",
     });
   },
 )}>Husking</button>${staffPaymentButtons(x.id, b)}<button ${action("click", () => {
   return editSt(x.id);
 })}>Edit rates</button><button ${action("click", () => {
   hrS = hrS == x.id ? "" : x.id;
   draw();
 })}>Statement</button></div>${hrS == x.id ? stmt(x) : ""}</div>`;
         })
         .join("")
     : '<div class="card em">No staff yet. Tap Add staff to begin.</div>'
 }`;
}
function stmt(x) {
  const L = [];
  for (const d in S.at) {
    const v = S.at[d][x.id];
    if (v) L.push({ d, t: "Daily wage", a: v.w || 0 });
  }
  S.hk
    .filter((h) => h.sid == x.id)
    .forEach((h) =>
      L.push({
        d: h.d,
        t: `Husking ${q(h.n)} nuts × Rs. ${f(h.r)}${h.huskCosted ? " (in husk cost)" : ""}`,
        a: h.amt,
        k: "Hk",
        id: h.id,
      }),
    );
  S.wp
    .filter((p) => p.sid == x.id)
    .forEach((p) =>
      L.push({ d: p.d, t: p.kind === "advance" ? "Advance paid" : "Wages paid", a: -p.amt, k: "Wp", id: p.id }),
    );
  L.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  return `<div style="margin-top:12px">${tbl(
    ["Date", "Item", "Amount", ""],
    L.slice(0, 100).map((l) => [
      l.d,
      E(l.t),
      `<b class="${l.a < 0 ? "ls" : "pf"}">${sg(l.a)}</b>`,
      l.k
        ? `<button class="x" ${action("click", () => {
            (l.k === "Hk" ? delHk : delWp)(l.id);
          })}>×</button>`
        : "",
    ]),
  )}</div>`;
}
function editSt(id) {
  const x = S.st.find((s) => s.id == id);
  wz("sa", { id, n: x.n, r: x.r, dw: x.dw, hr: x.hr });
}
async function att(id) {
  const x = S.st.find((s) => s.id == id);
  S.at[hrD] = S.at[hrD] || {};
  S.at[hrD][id] = S.at[hrD][id] ? 0 : { w: x.dw };
  if (!(await save())) return;
  draw();
}
async function delHk(id) {
  const h = S.hk.find((row) => row.id == id);
  if (!h) return;
  const raw = h.rawPid ? P(h.rawPid) : null;
  const out = h.outPid ? P(h.outPid) : null;
  const husk = h.huskPid ? P(h.huskPid) : null;
  if (out && out.stock + 1e-9 < h.n) {
    return toast(`Cannot undo: only ${q(out.stock)} ${out.u} left in ${out.n}`);
  }
  if (husk && husk.stock + 1e-9 < h.n) {
    return toast(`Cannot undo: only ${q(husk.stock)} ${husk.u} left in ${husk.n}`);
  }
  if (raw) {
    const rawTotal = raw.stock * raw.cost + h.n * (h.rawCost ?? raw.cost);
    raw.stock = q(raw.stock + h.n);
    if (raw.stock > 0) raw.cost = roundCost(rawTotal / raw.stock);
  }
  if (out) {
    const rem = q(Math.max(0, out.stock - h.n));
    const remVal = Math.max(0, out.stock * out.cost - h.n * (h.rawCost ?? out.cost));
    out.stock = rem;
    if (rem > 0) out.cost = roundCost(remVal / rem);
  }
  if (husk) {
    const rem = q(Math.max(0, husk.stock - h.n));
    const remVal = Math.max(0, husk.stock * husk.cost - h.n * (h.huskCosted ? h.r : 0));
    husk.stock = rem;
    if (rem > 0) husk.cost = roundCost(remVal / rem);
  }
  S.hk = S.hk.filter((row) => row.id != id);
  if (!(await save())) return;
  draw();
  toast(raw || out || husk ? "Husking batch undone – stock restored" : "Husking entry removed");
}
async function delSr(id) {
  const sr = (S.sr || []).find((row) => row.id == id);
  if (!sr) return;
  for (const entry of sr.outputs) {
    const target = P(entry.pid);
    if (target && target.stock + 1e-9 < entry.q) {
      return toast(`Cannot undo: only ${q(target.stock)} ${target.u} left in ${target.n}`);
    }
  }
  const src = P(sr.srcPid);
  const wasteEntry = sr.waste > 0
    ? S.w.find((w) => w.ts === sr.ts && w.pid === sr.srcPid && w.m === "Sorting batch")
    : null;
  const restoredValue =
    sr.outputs.reduce((total, entry) => total + entry.q * (P(entry.pid)?.cost ?? 0), 0) +
    (wasteEntry?.v ?? (src ? sr.waste * src.cost : 0));
  for (const entry of sr.outputs) {
    const target = P(entry.pid);
    if (!target) continue;
    target.stock = q(Math.max(0, target.stock - entry.q));
  }
  if (src) {
    const nextStock = q(src.stock + sr.total);
    if (nextStock > 0) {
      src.cost = roundCost((src.stock * src.cost + restoredValue) / nextStock);
    }
    src.stock = nextStock;
  }
  if (wasteEntry) S.w = S.w.filter((w) => w !== wasteEntry);
  S.sr = (S.sr || []).filter((row) => row.id != id);
  if (!(await save())) return;
  draw();
  toast("Sorting batch undone – stock restored");
}
async function delWp(id) {
  S.wp = S.wp.filter((p) => p.id != id);
  S.ex = S.ex.filter((e) => e.id != id);
  if (!(await save())) return;
  draw();
}
/* Step-by-step wizards */
let W = null;
const wz = (k, d, i) => {
  W = { k, i: i || 0, d: d || {} };
  draw();
};
const ch = (k, o) =>
  `<div class="opts">${o
    .map(
      (a) =>
        `<button class="opt ${W.d[k] == a[0] ? "on" : ""}" ${action(
          "click",
          () => {
            W.d[k] = a[0];
            wzN();
          },
        )}>${a[3] || ""}<span><b>${E(a[1])}</b>${a[2] ? `<small>${E(a[2])}</small>` : ""}</span></button>`,
    )
    .join("")}</div>`;
const fl = (id, l, k, t, hint) =>
  inp(
    id,
    l,
    t || "number",
    W.d[k] ? W.d[k] : "",
    `${action("keydown", (event, element) => {
      if (event.key == "Enter") wzN();
    })}`,
  ) + (hint ? `<div class="em">${hint}</div>` : "");
const rv = (r) =>
  `<div>${r.map((x) => `<div class="tot"><span>${x[0]}</span><b>${x[1]}</b></div>`).join("")}</div>`;
const pch = (k) =>
  ch(
    k,
    S.p.map((p) => [p.id, p.n, "In stock: " + q(p.stock) + " " + p.u, th(p)]),
  );
const x_ = () => S.st.find((x) => x.id == W.d.sid);
function wzM() {
  const G = F[W.k],
    vs = G.s.filter((x) => !(x.sk && x.sk(W.d))),
    st_ = G.s[W.i],
    n = vs.length,
    pos = vs.indexOf(st_);
  return `<div class="ov"><div class="md"><div class="dots">${vs.map((_, j) => `<i class="${j <= pos ? "on" : ""}"></i>`).join("")}</div><small class="mut">${G.t} · Step ${pos + 1} of ${n}</small><h3 style="margin-top:4px">${st_.q()}</h3>${st_.h()}<div class="row" style="margin-top:16px"><button class="g" ${action(
    "click",
    () => {
      return wzB();
    },
  )}>${W.i ? "← Back" : "Cancel"}</button><button class="b" ${action(
    "click",
    () => {
      return wzN();
    },
  )}>${W.i == G.s.length - 1 ? G.c : "Next →"}</button></div></div></div>`;
}
async function wzN() {
  const G = F[W.k],
    st_ = G.s[W.i];
  if (st_.sv) {
    const e = st_.sv(W.d);
    if (e) return toast(e);
  }
  if (W.i == G.s.length - 1) {
    const r = G.done(W.d);
    if (!r) return;
    if (!(await save())) return;
    W = null;
    draw();
    toast(r);
    return;
  }
  W.i++;
  while (G.s[W.i].sk && G.s[W.i].sk(W.d)) W.i++;
  draw();
}
function wzB() {
  const G = F[W.k];
  if (W.i) {
    W.i--;
    while (W.i && G.s[W.i].sk && G.s[W.i].sk(W.d)) W.i--;
  } else W = null;
  draw();
}
const F = {};
F.dr = {
  t: "Cash drawer",
  c: "Confirm",
  s: [
    {
      q: () =>
        W.d.t == "in"
          ? "How much are you putting in?"
          : W.d.e === "profit" ? "How much are you taking from profit?" : "How much are you taking out?",
      h: () =>
        fl(
          "wa",
          "Amount (Rs.)",
          "amt",
          0,
          "Cash in drawer now: Rs. " + f(drawer().bal),
        ),
      sv: (d) => {
        d.amt = N("wa");
        if (!(d.amt > 0)) return "Enter an amount";
        if (d.t == "out" && d.amt > drawer().bal + 1e-9)
          return "Only Rs. " + f(drawer().bal) + " is in the drawer";
      },
    },
    {
      q: () => "What is the reason?",
      h: () => fl("wr", "Reason", "r", "text") +
        `<div class="drawer-note-field"><label for="drawerNote">Note (optional)</label>
          <textarea id="drawerNote" rows="2" maxlength="500">${E(W.d.note)}</textarea></div>`,
      sv: (d) => {
        d.r = V("wr").trim();
        d.note = V("drawerNote").trim();
        if (!d.r) return "The reason is required";
        if (d.r.length > 2048) return "The reason can have up to 2,048 characters";
      },
    },
    {
      q: () => "How should this count?",
      sk: (d) => d.t !== "in",
      h: () =>
        ch("e", [
          ["cash", "Drawer cash only", "Opening cash or money you add. Profit stays the same."],
          ["income", "Other income", "Also adds to profit."],
        ]),
      sv: (d) => (d.e ? 0 : "Choose one"),
    },
    {
      q: () => "Check and confirm",
      h: () => {
        const d = W.d;
        return rv([
          ["Action", drawerAction({t:d.t, eff:d.e})],
          ["Amount", "Rs. " + f(d.amt)],
          ["Reason", E(d.r)],
          ...(d.note ? [["Note", E(d.note)]] : []),
          [
            "Effect",
            d.e == "profit"
              ? "Reduces profit"
              : d.e == "income"
                ? "Adds to profit"
                : "Drawer only",
          ],
          [
            "Drawer after",
            "Rs. " + f(drawer().bal + (d.t == "in" ? d.amt : -d.amt)),
          ],
        ]);
      },
    },
  ],
  done: (d) => {
    if (d.t === "out" && d.amt > drawer().bal + 1e-9)
      return toast("Check available drawer cash");
    const id = uid(),
      ts = Date.now();
    S.dr.unshift({id, ts, t:d.t, amt:d.amt, r:d.r, eff:d.e, ...(d.note && {note:d.note})});
    if (d.t == "out" && d.e == "profit")
      S.ex.unshift({ id, ts, d: d.r, cat: "Drawer", amt: d.amt });
    if (d.t == "in" && d.e == "income")
      S.oi.unshift({ id, ts, d: d.r, amt: d.amt });
    return d.t == "in"
      ? "Rs. " + f(d.amt) + " put in the drawer"
      : "Rs. " +
          f(d.amt) +
          " taken out" +
          (d.e == "profit"
            ? " and deducted from profit"
            : " (profit unchanged)");
  },
};
F.wa = {
  t: "Wastage",
  c: "Record wastage",
  s: [
    {
      q: () => "Which product was wasted?",
      h: () => pch("p"),
      sv: (d) => (d.p ? 0 : "Choose a product"),
    },
    {
      q: () => "How much was wasted?",
      h: () =>
        fl(
          "wq",
          "Quantity (" + P(W.d.p).u + ")",
          "q",
          0,
          "In stock: " + q(P(W.d.p).stock) + " " + P(W.d.p).u,
        ),
      sv: (d) => {
        d.q = N("wq");
        const p = P(d.p);
        if (!(d.q > 0)) return "Enter a quantity";
        if (d.q > p.stock) return "Only " + q(p.stock) + " in stock";
      },
    },
    {
      q: () => "What happened?",
      h: () =>
        ch(
          "r",
          ["Spoiled", "Damaged", "Lost / theft", "Own use", "Other"].map(
            (c) => [c, c],
          ),
        ),
      sv: (d) => (d.r ? 0 : "Choose a reason"),
    },
    {
      q: () => "Check and confirm",
      h: () => {
        const d = W.d,
          p = P(d.p);
        return rv([
          ["Product", E(p.n)],
          ["Quantity", q(d.q) + " " + E(p.u)],
          ["Reason", E(d.r)],
          ["Loss (at cost)", "Rs. " + f(d.q * p.cost)],
          ["Stock after", q(p.stock - d.q) + " " + E(p.u)],
        ]);
      },
    },
  ],
  done: (d) => {
    const p = P(d.p);
    if (d.q > p.stock) return toast("Check available stock");
    p.stock = q(p.stock - d.q);
    S.w.unshift({
      id: uid(),
      ts: Date.now(),
      pid: p.id,
      n: p.n,
      q: d.q,
      v: roundMoney(d.q * p.cost),
      r: d.r,
      m: "",
    });
    return "Wastage recorded";
  },
};
const PP = () => P(W.d.p);
F.pc = {
  t: "Add stock",
  c: "Add to stock",
  s: [
    {
      q: () => "Which product are you adding stock to?",
      h: () =>
        ch("p", [
          ...S.p.map((p) => [
            p.id,
            p.n,
            "In stock: " + q(p.stock) + " " + p.u,
            th(p),
          ]),
        ]),
      sv: (d) => (d.p ? 0 : "Choose a product"),
    },
    {
      q: () => "How many are you adding?",
      h: () =>
        fl(
          "bq",
          "Quantity (" + PP().u + ")",
          "q",
          0,
          "In stock now: " +
            q(PP().stock) +
            " " +
            PP().u +
            ". The new quantity is added to this.",
        ),
      sv: (d) => {
        d.q = N("bq");
        return d.q > 0 ? 0 : "Enter a quantity";
      },
    },
    {
      q: () => "What did each one cost you?",
      h: () =>
        fl(
          "bc",
          "Buying price per " + PP().u + " (Rs.)",
          "c",
          0,
          "Current average cost: Rs. " + f(PP().cost),
        ),
      sv: (d) => {
        d.c = N("bc");
        return V("bc") === "" || d.c < 0 ? "Enter a valid buying price" : 0;
      },
    },
    {
      q: () => "Who did you buy from?",
      h: () =>
        ch("s", [
          ["", "No supplier", "Bought directly"],
          ...S.su.map((s) => [s.id, s.n, "We owe Rs. " + f(owe(s.id))]),
        ]),
      sv: (d) => (d.s === undefined ? "Choose one" : 0),
    },
    {
      q: () => "How was it paid?",
      h: () =>
        ch("pd", [
          ["Paid", "Paid now"],
          ["Credit", "On credit", "Pay the supplier later"],
        ]),
      sv: (d) =>
        !d.pd
          ? "Choose one"
          : d.pd == "Credit" && !d.s
            ? "Credit needs a supplier"
            : 0,
    },
    {
      q: () => "Check and confirm",
      h: () => {
        const d = W.d,
          p = PP(),
          su = SU(d.s);
        return rv([
          ["Product", E(p.n)],
          ["Adding", q(d.q) + " " + E(p.u)],
          ["Stock after", q(p.stock + d.q) + " " + E(p.u)],
          ["Buying price", "Rs. " + f(d.c) + " each"],
          ["Total", "Rs. " + f(roundMoney(d.q * d.c))],
          [
            "Average cost after",
            "Rs. " + f(roundCost((p.stock * p.cost + d.q * d.c) / (p.stock + d.q))),
          ],
          ["Supplier", su ? E(su.n) : "None"],
          ["Payment", d.pd == "Paid" ? "Paid now" : "On credit"],
        ]);
      },
    },
  ],
  done: (d) => {
    const p = P(d.p);
    p.cost = roundCost((p.stock * p.cost + d.q * d.c) / (p.stock + d.q));
    p.stock = q(p.stock + d.q);
    S.pu.unshift({
      id: uid(),
      ts: Date.now(),
      sid: d.s,
      pid: p.id,
      n: p.n,
      u: p.u,
      q: d.q,
      c: d.c,
      paid: d.pd == "Paid" || !d.s,
    });
    return p.n + " added to stock";
  },
};
F.sa = {
  t: "Staff",
  c: "Save",
  s: [
    {
      q: () => "What is the worker’s name?",
      h: () =>
        fl("hn", "Name", "n", "text") +
        fl("hrl", "Role (optional)", "r", "text"),
      sv: (d) => {
        d.n = V("hn").trim();
        d.r = V("hrl").trim();
        return d.n ? 0 : "Enter a name";
      },
    },
    {
      q: () => "What is the daily wage?",
      h: () =>
        fl(
          "hdw",
          "Rs. per day worked",
          "dw",
          0,
          "Enter 0 if this worker is paid only for husking.",
        ),
      sv: (d) => {
        d.dw = N("hdw");
        if (d.dw < 0) return "Enter a valid wage";
      },
    },
    {
      q: () => "What is the husking rate?",
      h: () =>
        fl(
          "hhr",
          "Rs. per coconut husked",
          "hr",
          0,
          "Enter 0 if this worker does no husking.",
        ),
      sv: (d) => {
        d.hr = N("hhr");
        if (d.hr < 0) return "Enter a valid rate";
      },
    },
    {
      q: () => "Check and confirm",
      h: () =>
        rv([
          ["Name", E(W.d.n)],
          ["Role", E(W.d.r || "-")],
          ["Daily wage", "Rs. " + f(W.d.dw)],
          ["Husking rate", "Rs. " + f(W.d.hr) + " per nut"],
        ]),
    },
  ],
  done: (d) => {
    if (d.id) {
      Object.assign(
        S.st.find((x) => x.id == d.id),
        { n: d.n, r: d.r, dw: d.dw, hr: d.hr },
      );
      return "Staff updated";
    }
    S.st.push({ id: uid(), n: d.n, r: d.r, dw: d.dw, hr: d.hr });
    return d.n + " added";
  },
};
F.hk = {
  t: "Husking batch",
  c: "Save husking batch",
  s: [
    {
      q: () => "Who husked the coconuts?",
      sk: (d) => Boolean(d.sid && d.fromStaff),
      h: () =>
        ch(
          "sid",
          S.st.map((w) => [w.id, w.n, `Rate: Rs. ${f(w.hr || 0)}/nut`]),
        ),
      sv: (d) => {
        if (!d.sid) return "Choose a worker";
        if (!(d.r > 0)) d.r = S.st.find((w) => w.id === d.sid)?.hr || 0;
      },
    },
    {
      q: () => "How many coconuts did " + E(x_().n) + " husk?",
      h: () =>
        fl(
          "kn",
          "Number of coconuts",
          "n",
          0,
          W.d.rawPid && P(W.d.rawPid)
            ? `Unhusked stock (${P(W.d.rawPid).n}): ${q(P(W.d.rawPid).stock)} ${P(W.d.rawPid).u}`
            : "",
        ) + inp("kd", "Work date", "date", W.d.d || hrD),
      sv: (d) => {
        d.n = q(N("kn"));
        d.d = V("kd") || hrD;
        return d.n > 0 ? 0 : "Enter the number of coconuts";
      },
    },
    {
      q: () => "What is the price per coconut?",
      h: () =>
        fl(
          "kr",
          "Rs. per coconut",
          "r",
          0,
          "Used for " +
            E(x_().n) +
            "’s earnings and as the cost per husk when husk stock is linked.",
        ),
      sv: (d) => {
        d.r = N("kr");
        return d.r > 0 ? 0 : "Enter the rate";
      },
    },
    {
      q: () => "Link stock updates (optional)",
      h: () => {
        const pcsItems = S.p.filter((p) => p.u === "pcs");
        const opts = [["", "— Don't update —"], ...pcsItems.map((p) => [p.id, `${p.n} (${q(p.stock)} pcs)`])];
        return `<div class="em" style="margin-top:0">When linked: unhusked stock goes down, dehusked stock goes up (carrying the raw nut cost), and husk stock goes up at Rs. ${f(W.d.r)}/husk (no double-counting in profit expenses).</div>
          <div class="row">
            ${sel("hkRaw", "Unhusked stock (−)", opts, W.d.rawPid || "")}
            ${sel("hkOut", "Dehusked stock (+)", opts, W.d.outPid || "")}
            ${sel("hkHusk", "Coconut husk stock (+)", opts, W.d.huskPid || "")}
          </div>`;
      },
      sv: (d) => {
        d.rawPid = V("hkRaw") || "";
        d.outPid = V("hkOut") || "";
        d.huskPid = V("hkHusk") || "";
        if (d.rawPid && (d.rawPid === d.outPid || d.rawPid === d.huskPid))
          return "Choose different products for raw, dehusked and husk";
        if (d.outPid && d.outPid === d.huskPid)
          return "Dehusked and husk stock must be different products";
        if (d.rawPid) {
          const raw = P(d.rawPid);
          if (!raw || raw.stock + 1e-9 < d.n)
            return `Only ${q(raw?.stock || 0)} pcs in ${raw?.n || "selected raw stock"}`;
        }
      },
    },
    {
      q: () => "Check and confirm",
      h: () => {
        const d = W.d,
          raw = d.rawPid ? P(d.rawPid) : null,
          out = d.outPid ? P(d.outPid) : null,
          husk = d.huskPid ? P(d.huskPid) : null,
          rawCost = raw ? raw.cost : 0,
          earned = roundMoney(d.n * d.r);
        return rv([
          ["Worker", E(x_().n)],
          ["Date", E(d.d || hrD)],
          ["Coconuts", q(d.n) + " pcs"],
          ["Husking rate", "Rs. " + f(d.r) + " / nut"],
          ["Worker earns", "Rs. " + f(earned)],
          ...(raw
            ? [[E(raw.n), `${q(raw.stock)} → ${q(raw.stock - d.n)} pcs`]]
            : []),
          ...(out
            ? [
                [
                  E(out.n),
                  `${q(out.stock)} → ${q(out.stock + d.n)} pcs${raw ? ` (raw cost Rs. ${f(rawCost)})` : ""}`,
                ],
              ]
            : []),
          ...(husk
            ? [
                [
                  E(husk.n),
                  `${q(husk.stock)} → ${q(husk.stock + d.n)} pcs (at Rs. ${f(d.r)}/husk)`,
                ],
              ]
            : []),
        ]);
      },
    },
  ],
  done: (d) => {
    const x = x_(),
      date = d.d || hrD,
      earned = roundMoney(d.n * d.r),
      raw = d.rawPid ? P(d.rawPid) : null,
      out = d.outPid ? P(d.outPid) : null,
      husk = d.huskPid ? P(d.huskPid) : null;
    if (raw && raw.stock + 1e-9 < d.n) {
      toast(`Only ${q(raw.stock)} pcs in ${raw.n}`);
      return;
    }
    const rawCost = raw ? raw.cost : 0;
    if (raw) raw.stock = q(raw.stock - d.n);
    if (out) {
      const nextStock = q(out.stock + d.n);
      if (raw && nextStock > 0) {
        out.cost = roundCost((out.stock * out.cost + d.n * rawCost) / nextStock);
      }
      out.stock = nextStock;
    }
    if (husk) {
      const nextStock = q(husk.stock + d.n);
      if (nextStock > 0) {
        husk.cost = roundCost((husk.stock * husk.cost + d.n * d.r) / nextStock);
      }
      husk.stock = nextStock;
    }
    S.hk.unshift({
      id: uid(),
      ts: Date.now(),
      d: date,
      sid: d.sid,
      n: d.n,
      r: d.r,
      amt: earned,
      ...(raw ? { rawPid: raw.id, rawCost } : {}),
      ...(out ? { outPid: out.id } : {}),
      ...(husk ? { huskPid: husk.id, huskCosted: true } : {}),
    });
    return (
      "Rs. " +
      f(earned) +
      " added to " +
      x.n +
      "’s earnings" +
      (raw || out || husk ? " · stock updated" : "")
    );
  },
};
F.sr = {
  t: "Sort dehusked batch",
  c: "Save sorting batch",
  s: [
    {
      q: () => "Which stock are you sorting?",
      h: () =>
        ch(
          "srcPid",
          S.p
            .filter((p) => p.u === "pcs")
            .map((p) => [
              p.id,
              p.n,
              `In stock: ${q(p.stock)} pcs · cost Rs. ${f(p.cost)}`,
              th(p),
            ]),
        ),
      sv: (d) => (d.srcPid ? 0 : "Choose the unsorted stock"),
    },
    {
      q: () => "Enter sorted counts & rejects",
      h: () => {
        const src = P(W.d.srcPid);
        const targets = S.p.filter(
          (p) =>
            p.id !== W.d.srcPid &&
            p.u === "pcs" &&
            (p.cat === "Coconuts" || ["large", "small", "dc"].includes(p.role)),
        );
        const fallbackTargets = targets.length
          ? targets
          : S.p.filter((p) => p.id !== W.d.srcPid && p.u === "pcs");
        W.d._targets = fallbackTargets.map((p) => p.id);
        return `<div class="em" style="margin-top:0">Available in <b>${E(src.n)}</b>: <b>${q(src.stock)} pcs</b> (avg cost Rs. ${f(src.cost)}/nut).</div>
          <div class="row">
            ${inp("srDate", "Date", "date", W.d.d || hrD)}
            ${fallbackTargets
              .map((p) =>
                inp(
                  "srOut_" + p.id,
                  p.n + " (pcs)",
                  "number",
                  W.d.outputs?.[p.id] || "",
                  action("input", () => updateSortPreview()),
                ),
              )
              .join("")}
            ${inp(
              "srWaste",
              "Spoiled / rejected (pcs)",
              "number",
              W.d.waste || "",
              action("input", () => updateSortPreview()),
            )}
            ${sel(
              "srReason",
              "Reject reason",
              ["Spoiled", "Damaged", "Cracked / rotten", "Other"].map((r) => [r, r]),
              W.d.wasteReason || "Spoiled",
            )}
          </div>
          <div class="pv" id="srPreview">Enter sorted counts</div>`;
      },
      sv: (d) => {
        const src = P(d.srcPid);
        d.d = V("srDate") || hrD;
        d.outputs = {};
        let sumOut = 0;
        for (const pid of d._targets || []) {
          const val = q(N("srOut_" + pid));
          if (val < 0) return "Quantities cannot be negative";
          if (val > 0) {
            d.outputs[pid] = val;
            sumOut = q(sumOut + val);
          }
        }
        d.waste = q(N("srWaste"));
        d.wasteReason = V("srReason") || "Spoiled";
        if (d.waste < 0) return "Reject count cannot be negative";
        d.total = q(sumOut + d.waste);
        if (!(d.total > 0)) return "Enter at least one sorted or rejected count";
        if (d.total > src.stock + 1e-9)
          return `Total (${q(d.total)}) exceeds available stock (${q(src.stock)} pcs)`;
      },
    },
    {
      q: () => "Check and confirm",
      h: () => {
        const d = W.d,
          src = P(d.srcPid),
          outRows = Object.entries(d.outputs || {}).map(([pid, qty]) => {
            const p = P(pid);
            return [E(p.n), `${q(p.stock)} → ${q(p.stock + qty)} pcs (+${q(qty)})`];
          });
        return rv([
          ["Date", E(d.d || hrD)],
          ["From " + E(src.n), `${q(src.stock)} → ${q(src.stock - d.total)} pcs (−${q(d.total)})`],
          ["Unit cost transferred", "Rs. " + f(src.cost) + " / nut"],
          ...outRows,
          ...(d.waste > 0
            ? [
                [
                  "Wastage (" + E(d.wasteReason) + ")",
                  `${q(d.waste)} pcs · loss Rs. ${f(roundMoney(d.waste * src.cost))}`,
                ],
              ]
            : []),
        ]);
      },
    },
  ],
  done: (d) => {
    const src = P(d.srcPid);
    if (!src || d.total > src.stock + 1e-9) {
      toast("Check available source stock");
      return;
    }
    const ts = Date.now(),
      srcCost = src.cost,
      outputs = Object.entries(d.outputs || {})
        .filter(([, qty]) => qty > 0)
        .map(([pid, qty]) => ({ pid, q: q(qty) }));
    src.stock = q(src.stock - d.total);
    for (const entry of outputs) {
      const target = P(entry.pid);
      if (!target) continue;
      const nextStock = q(target.stock + entry.q);
      if (nextStock > 0) {
        target.cost = roundCost((target.stock * target.cost + entry.q * srcCost) / nextStock);
      }
      target.stock = nextStock;
    }
    if (d.waste > 0) {
      S.w.unshift({
        id: uid(),
        ts,
        pid: src.id,
        n: src.n,
        q: d.waste,
        v: roundMoney(d.waste * srcCost),
        r: d.wasteReason || "Spoiled",
        m: "Sorting batch",
      });
    }
    S.sr = S.sr || [];
    S.sr.unshift({
      id: uid(),
      ts,
      d: d.d || hrD,
      srcPid: src.id,
      total: d.total,
      outputs,
      waste: d.waste || 0,
      ...(d.waste > 0 ? { wasteReason: d.wasteReason || "Spoiled" } : {}),
    });
    return `Sorted ${q(d.total)} pcs from ${src.n}`;
  },
};
function updateSortPreview() {
  const el = $("#srPreview");
  const src = P(W?.d?.srcPid);
  if (!el || !src) return;
  let total = q(N("srWaste"));
  for (const pid of W.d._targets || []) total = q(total + N("srOut_" + pid));
  const over = total > src.stock + 1e-9;
  el.className = "pv " + (over ? "l" : total > 0 ? "p" : "");
  el.textContent = over
    ? `⚠ Total ${q(total)} exceeds ${q(src.stock)} available`
    : `Total accounted: ${q(total)} / ${q(src.stock)} pcs · Remaining: ${q(Math.max(0, src.stock - total))} pcs`;
}
F.pw = {
  t: "Pay wages",
  c: "Pay now",
  s: [
    {
      q: () => "How much do you want to pay " + E(x_().n) + "?",
      h: () => {
        const cashNote = " · Cash in drawer: Rs. " + f(Math.max(0, drawer().bal));
        return fl("pa", "Amount (Rs.)", "a", 0, (W.d.kind === "advance"
          ? "Any amount above the balance owed carries forward as an advance."
          : "Balance owed: Rs. " + f(wageBalance(W.d.sid))) + cashNote);
      },
      sv: (d) => {
        d.a = Math.round(N("pa") * 100) / 100;
        return wagePaymentError(d);
      },
    },
    {
      q: () => "Check and confirm",
      h: () => {
        const balanceAfter = wageBalance(W.d.sid) - W.d.a;
        return rv([
          ["Worker", E(x_().n)],
          [W.d.kind === "advance" ? "Advance from drawer" : "Payment from drawer", "Rs. " + f(W.d.a)],
          [balanceAfter < 0 ? "Advance after payment" : "Balance after payment", "Rs. " + f(Math.abs(balanceAfter))],
          ["Cash in drawer after payment", "Rs. " + f(drawer().bal - W.d.a)],
        ]);
      },
    },
  ],
  done: (d) => {
    const error = wagePaymentError(d);
    if (error) {
      toast(error);
      return;
    }
    const x = x_(),
      id = uid(),
      ts = Date.now();
    S.wp.unshift({ id, ts, d: dk(ts), sid: x.id, amt: d.a, kind: d.kind });
    S.ex.unshift({ id, ts, d: (d.kind === "advance" ? "Advance" : "Wages") + " – " + x.n, cat: "Payroll", amt: d.a });
    return "Rs. " + f(d.a) + " paid to " + x.n;
  },
};

function wagePaymentError(payment) {
  if (!(payment.a > 0)) return "Enter an amount greater than zero.";
  if (payment.kind === "settlement" && payment.a > wageBalance(payment.sid)) return "Payment exceeds the balance owed.";
  if (payment.a > drawer().bal + 1e-7) return "Only Rs. " + f(Math.max(0, drawer().bal)) + " is in the drawer.";
  return "";
}

/* ---- Sound, motion & loading ---- */
let lastTab = null,
  lastR = null,
  hadM = false,
  NL = -1,
  navO = 0;
document.addEventListener("pointerdown", (e) => {
  if (S && navO && !e.target.closest("#sd")) {
    navO = 0;
    draw();
  }
});
function toggleSnd() {
  setSoundEnabled(!soundEnabled());
}
function renderSoundButton() {
  const button = $("#sb");
  const enabled = soundEnabled();
  button.textContent = enabled ? "🔊" : "🔇";
  button.setAttribute("aria-pressed", String(enabled));
  $("#ccSoundSetting")?.setAttribute("aria-pressed", String(enabled));
}
subscribeToSound(renderSoundButton);
document.addEventListener(
  "click",
  (event) => {
    const control = event.target.closest?.("button:not(:disabled),.cbar,.workspace-link");
    if (!control || control.matches("#ldh, #sb, #ccSoundSetting")) return;
    void soundReady();
    setTimeout(() => play("tap"), 0);
  },
  { capture: true, passive: true },
);
function pgAnim() {
  const v = $("#v");
  v.classList.remove("pg");
  void v.offsetWidth;
  v.classList.add("pg");
  clearTimeout(pgAnim.h);
  pgAnim.h = setTimeout(() => v.classList.remove("pg"), 1500);
  const b = $("#nb");
  b.classList.remove("go");
  void b.offsetWidth;
  b.classList.add("go");
}
function cu() {
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  document.querySelectorAll("#v .st b").forEach((el) => {
    const full = el.textContent,
      m = full.match(/-?[\d,]+(?:\.\d+)?/);
    if (!m) return;
    const pre = full.slice(0, m.index),
      post = full.slice(m.index + m[0].length),
      to = parseFloat(m[0].replace(/,/g, "")),
      dec = (m[0].split(".")[1] || "").length,
      t0 = performance.now();
    (function s(n) {
      const k = Math.min(1, (n - t0) / 800),
        e = 1 - Math.pow(1 - k, 3);
      el.textContent =
        k >= 1
          ? full
          : pre +
            (to * e).toLocaleString("en-US", {
              minimumFractionDigits: dec,
              maximumFractionDigits: dec,
            }) +
            post;
      if (k < 1) requestAnimationFrame(s);
    })(t0);
  });
}
function burst() {
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const cv = document.createElement("canvas"),
    W_ = innerWidth,
    H_ = innerHeight,
    r = devicePixelRatio || 1;
  cv.width = W_ * r;
  cv.height = H_ * r;
  cv.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60";
  document.body.appendChild(cv);
  const x = cv.getContext("2d");
  x.scale(r, r);
  const C = ["#1e7a58", "#f6c968", "#ffffff", "#8bd3b0", "#c98f1c", "#7a4b24"],
    P = Array.from({ length: 46 }, () => {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.7,
        s = 7 + Math.random() * 9;
      return {
        x: W_ / 2,
        y: H_ * 0.72,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        w: 5 + Math.random() * 6,
        h: 3 + Math.random() * 4,
        r: Math.random() * 6,
        vr: (Math.random() - 0.5) * 0.4,
        c: C[(Math.random() * C.length) | 0],
      };
    }),
    t0 = performance.now();
  (function f(n) {
    const k = (n - t0) / 1100;
    x.clearRect(0, 0, W_, H_);
    P.forEach((p) => {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      x.save();
      x.globalAlpha = Math.max(0, 1 - k);
      x.translate(p.x, p.y);
      x.rotate(p.r);
      x.fillStyle = p.c;
      x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      x.restore();
    });
    if (k < 1) requestAnimationFrame(f);
    else cv.remove();
  })(t0);
}
const textSizeKey = demoStorageKey("pol-text-size");
const minTextSize = 90, maxTextSize = 140, defaultTextSize = 100, textSizeStep = 10;
function readTextSize() {
  try {
    const savedSize = Number(localStorage.getItem(textSizeKey));
    if (savedSize >= minTextSize && savedSize <= maxTextSize && savedSize % textSizeStep === 0) return savedSize;
  } catch { /* Use the default when browser storage is unavailable. */ }
  return defaultTextSize;
}
let textSize = readTextSize();
function applyTextSize() {
  $("#ccWorkspace").style.setProperty("--font-scale", String(textSize / 100));
  const slider = $("#ccTextSize");
  if (!slider) return;
  slider.value = String(textSize);
  slider.setAttribute("aria-valuetext", `${textSize}%`);
  $("#ccTextSizeValue").textContent = `${textSize}%`;
  $("#ccTextSmaller").disabled = textSize === minTextSize;
  $("#ccTextLarger").disabled = textSize === maxTextSize;
}
function setTextSize(size) {
  textSize = Math.min(maxTextSize, Math.max(minTextSize, size));
  try { localStorage.setItem(textSizeKey, String(textSize)); } catch { /* Keep the active size in this tab. */ }
  applyTextSize();
}
window.addEventListener("storage", (event) => {
  if (event.key !== textSizeKey && event.key !== null) return;
  textSize = readTextSize();
  applyTextSize();
});
applyTextSize();

function vSettings() {
  return `<div class="card">
      <h3>Display and sound</h3>
      <div class="seg coconut-display-options">
        <button class="g" type="button" id="ccThemeSetting" ${action("click", theme)}>Dark theme</button>
        <button class="g" type="button" id="ccSoundSetting" ${action("click", toggleSnd)}>Button sounds</button>
      </div>
      <div class="coconut-text-size">
        <label for="ccTextSize">Text size</label>
        <div class="coconut-text-size-controls">
          <button class="g ib" type="button" id="ccTextSmaller" aria-label="Decrease text size" ${textSize === minTextSize ? "disabled" : ""} ${action("click", () => setTextSize(textSize - textSizeStep))}>−</button>
          <input id="ccTextSize" type="range" min="${minTextSize}" max="${maxTextSize}" step="${textSizeStep}" value="${textSize}" aria-valuetext="${textSize}%" ${action("input", (_, input) => setTextSize(input.valueAsNumber))}>
          <button class="g ib" type="button" id="ccTextLarger" aria-label="Increase text size" ${textSize === maxTextSize ? "disabled" : ""} ${action("click", () => setTextSize(textSize + textSizeStep))}>+</button>
        </div>
        <div class="coconut-text-size-actions">
          <output id="ccTextSizeValue" for="ccTextSize">${textSize}%</output>
          <button class="g" type="button" ${action("click", () => setTextSize(defaultTextSize))}>Reset text size</button>
        </div>
      </div>
      <div class="settings-credit"><img src="/images/coconut/forma-mark.png" alt="FORMA Software" width="44" height="50"></div>
    </div>`;
}

const VW = {
  ov: vOv,
  pos: vPos,
  sl: vSl,
  hk: vHk,
  inv: vInv,
  wa: vWa,
  pr: vPr,
  pc: vPc,
  cu: vCu,
  dr: vDr,
  ac: vAc,
  hr: vHr,
  settings: vSettings,
};
document.addEventListener("forma-opening-done", () => {
  if (S) pgAnim();
}, {once:true});

$("#sb").addEventListener("click", toggleSnd);
$("#ccTheme").addEventListener("click", theme);
renderThemeButton();
systemTheme.addEventListener("change", renderThemeButton);

const fullscreenButton = $("#ccFullscreen");
const fullscreenIcon = fullscreenButton.querySelector("path");
const expandIcon = fullscreenIcon.getAttribute("d");
const collapseIcon = "M8 3v3a2 2 0 0 1-2 2H3m13-5v3a2 2 0 0 0 2 2h3m0 8h-3a2 2 0 0 0-2 2v3m-8 0v-3a2 2 0 0 0-2-2H3";

function renderFullscreenButton() {
  const active = isFullscreen();
  const label = active ? "Exit full screen" : "Enter full screen";
  fullscreenButton.title = label;
  fullscreenButton.setAttribute("aria-label", label);
  fullscreenButton.setAttribute("aria-pressed", String(active));
  fullscreenIcon.setAttribute("d", active ? collapseIcon : expandIcon);
}

fullscreenButton.addEventListener("click", async () => {
  try {
    await toggleFullscreen();
  } catch {
    toast("Could not change full screen mode.");
  }
});
subscribeFullscreen(renderFullscreenButton);
renderFullscreenButton();
