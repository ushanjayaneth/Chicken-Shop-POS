import { z } from "zod";

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const clone = (value) =>
  typeof globalThis.structuredClone === "function"
    ? globalThis.structuredClone(value)
    : JSON.parse(JSON.stringify(value));
export const roundMoney = (value) =>
  Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
export const roundQuantity = (value) =>
  Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;

const categories = [
  "Coconuts",
  "Shells & Husk",
  "Broom Sticks",
  "Copra",
  "Oil",
];
const catalog = [
  ["Coconut – Large", 0, "pcs", "🥥"],
  ["Coconut – Small", 0, "pcs", "🥥"],
  ["Coconut Shells", 1, "kg", "🟤"],
  ["Coconut Husk", 1, "pcs", "🌾"],
  ["Husk Chips (Cut)", 1, "kg", "🧱"],
  ["Broom Sticks", 2, "bundle", "🌿"],
  ["Copra", 3, "kg", "⚪"],
  ["Coconut Oil", 4, "L", "🛢️"],
  ["Dehusked Coconut", 0, "pcs", "🥥"],
];

const number = z.number().min(0).max(1e12);
const positive = number.refine((value) => value > 0);
const text = z.string().max(2048);
const nonempty = z.string().trim().min(1).max(2048);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const optionalId = id.or(z.literal(""));
const pay = z.enum(["Cash", "Loan"]);
const timestamp = z.number().int().min(0).max(8_640_000_000_000_000);
const units = z.enum(["pcs", "kg", "L", "bundle"]);
const productRoles = z.enum(["unhusked", "dehusked", "husk", "large", "small", "dc"]);
const productPhoto = z
  .string()
  .max(100000)
  .regex(
    /^(?:|\/images\/coconut\/p[0-8]\.jpg|data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2})$/,
  );
const brandPicture = z.string().max(130000).regex(/^(?:|data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2})$/);
const branding = z.strictObject({
  name: z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f\u007f]+$/),
  logo: brandPicture,
  icon: brandPicture,
});
const row = (shape) => z.strictObject({ id, ...shape });
const entry = (shape) => row({ ts: timestamp, ...shape });
const cartLine = z.strictObject({
  pid: id,
  q: positive,
  pr: number,
  pcs: positive.optional(),
});
const billLine = cartLine.extend({ n: nonempty, u: units, cost: number });
const schemas = {
  p: row({
    n: nonempty,
    cat: z.enum(categories),
    u: units,
    sellU: units.optional(),
    role: productRoles.optional(),
    ic: text,
    pr: number,
    wp: number,
    cost: number,
    min: number,
    stock: number,
    img: productPhoto,
  }),
  cu: row({ n: nonempty, ph: text }),
  su: row({ n: nonempty, ph: text }),
  s: entry({
    no: number.int().positive(),
    items: z.array(billLine).min(1).max(100),
    disc: number,
    pay,
    cid: optionalId,
    mode: z.literal("Retail"),
    ret: z.literal(1).optional(),
  }).refine(
    (bill) =>
      bill.disc <=
        bill.items.reduce((sum, item) => sum + roundMoney(item.q * item.pr), 0) + 1e-6 &&
      (bill.pay !== "Loan" || bill.cid !== ""),
  ),
  pu: entry({
    sid: optionalId,
    pid: id,
    n: nonempty,
    u: units,
    q: positive,
    c: number,
    paid: z.boolean(),
  }),
  ex: entry({ d: nonempty, cat: text, amt: positive }),
  st: row({ n: nonempty, r: text, dw: number, hr: number }),
  h: entry({
    cart: z.array(cartLine).min(1).max(100),
    mode: z.literal("Retail"),
    cust: optionalId,
    disc: number,
    pay,
  }),
  w: entry({ pid: id, n: nonempty, q: positive, v: number, r: text, m: text }),
  rp: entry({ cid: id, a: positive }),
  sp: entry({ sid: id, a: positive }),
  dr: entry({
    t: z.enum(["in", "out"]),
    amt: positive,
    r: nonempty,
    eff: z.enum(["cash", "profit", "income"]),
    note: z.string().trim().max(500).optional(),
  }),
  oi: entry({ d: nonempty, amt: positive }),
  hk: entry({
    d: date,
    sid: id,
    n: positive,
    r: positive,
    amt: positive,
    rawPid: optionalId.optional(),
    outPid: optionalId.optional(),
    huskPid: optionalId.optional(),
    rawCost: number.optional(),
    huskCosted: z.boolean().optional(),
  }),
  sr: entry({
    d: date,
    srcPid: id,
    total: positive,
    outputs: z.array(z.strictObject({ pid: id, q: positive })).max(20),
    waste: number,
    wasteReason: text.optional(),
    note: text.optional(),
  }),
  wp: entry({ d: date, sid: id, amt: positive, kind: z.enum(["advance", "settlement"]).optional() }),
  at: z.strictObject({ d: date, sid: id, w: number }),
};
const collections = Object.keys(schemas).filter((name) => name !== "at");
const counter = number.int();

const defaults = Object.fromEntries(
  catalog.map(([n, category, u, ic], index) => {
    const id = "p" + index;
    return [
      id,
      {
        id,
        n,
        cat: categories[category],
        u,
        ic,
        pr: 0,
        wp: 0,
        cost: 0,
        min: 0,
        stock: 0,
        img: "/images/coconut/" + id + ".jpg",
      },
    ];
  }),
);

export const retailPath = (parts, validId) =>
  parts.length === 3 &&
  parts[0] === "retail" &&
  ((hasOwn(schemas, parts[1]) && validId(parts[2])) ||
    (parts[1] === "meta" && ["no", "branding"].includes(parts[2])));

export function retailValue([, collection, key], value) {
  if (collection === "meta" && key === "branding") return value === null || branding.safeParse(value).success;
  if (value === null)
    return collection !== "meta" && collection !== "p" && collection !== "s";
  if (collection === "meta") return counter.safeParse(value).success;
  if (!schemas[collection].safeParse(value).success) return false;
  return collection === "at"
    ? key === value.d + "_" + value.sid
    : key === value.id;
}

export function withRetailDefaults(snapshot) {
  const retail = snapshot.retail;
  return {
    ...snapshot,
    retail: {
      ...retail,
      p: { ...(retail?.catalogInitialized ? {} : defaults), ...retail?.p },
      meta: { no: 0, ...retail?.meta },
    },
  };
}

export function retailView(snapshot) {
  const { retail } = withRetailDefaults(snapshot);
  const state = { cat: [...categories], no: retail.meta.no, at: {}, branding:retail.meta.branding ?? null };
  for (const name of collections) {
    state[name] = Object.values(retail[name] ?? {}).sort(
      (a, b) => (b.ts ?? 0) - (a.ts ?? 0),
    );
  }
  for (const { d, sid, w } of Object.values(retail.at ?? {})) {
    (state.at[d] ??= {})[sid] = { w };
  }
  return clone(state);
}

export function retailSaleTotals(sale) {
  const gross = sale.items.reduce(
    (sum, item) => sum + roundMoney(item.q * item.pr),
    0,
  );
  const revenue = roundMoney(gross - sale.disc);
  const cost = roundMoney(
    sale.items.reduce(
      (sum, item) => sum + roundMoney((item.pcs ?? item.q) * item.cost),
      0,
    ),
  );
  return { r: revenue, c: cost, p: roundMoney(revenue - cost) };
}

// The POS stores one discount per bill. Allocate it in cents in proportion
// to line values, giving the remaining cents to the largest remainders.
export function retailSaleLines(sale) {
  const gross = sale.items.map(i => Math.round(roundMoney(i.q * i.pr) * 100));
  const total = gross.reduce((sum, n) => sum + n, 0);
  const discount = total - Math.round(retailSaleTotals(sale).r * 100);
  const shares = gross.map(n => total ? discount * (n / total) : 0);
  const cents = shares.map(Math.floor);
  const remaining = discount - cents.reduce((sum, n) => sum + n, 0);
  const order = shares.map((share, i) => ({i, remainder:share - cents[i]}))
    .sort((a, b) => b.remainder - a.remainder);
  for (let k = 0; k < remaining; k++) cents[order[k].i]++;
  return sale.items.map((item, i) => {
    const revenue = (gross[i] - cents[i]) / 100;
    const cost = roundMoney((item.pcs ?? item.q) * item.cost);
    return {
      beforeDiscount:gross[i] / 100, discount:cents[i] / 100, revenue, cost,
      grossProfit:roundMoney(revenue - cost),
    };
  });
}

export function retailWageBalance(state, workerId, asOf, from) {
  const inRange = (date) => (!asOf || date <= asOf) && (!from || date >= from);
  const minor = (amount) => Math.round((amount + Number.EPSILON * amount) * 100);
  let earned = 0;
  for (const [date, workers] of Object.entries(state.at)) {
    if (inRange(date)) earned += workers[workerId]?.w ?? 0;
  }
  for (const record of state.hk) {
    if (record.sid === workerId && inRange(record.d)) earned += record.amt;
  }
  let paid = 0;
  for (const payment of state.wp) {
    if (payment.sid === workerId && inRange(payment.d)) paid += payment.amt;
  }
  const earnedMinor = minor(earned), paidMinor = minor(paid);
  return { earned: earnedMinor / 100, paid: paidMinor / 100, balance: (earnedMinor - paidMinor) / 100 };
}

function splitWorkerPayments(state) {
  const expensesById = new Map(state.ex.map((expense) => [expense.id, expense]));
  const staffById = new Map(state.st.map((person) => [person.id, person]));
  const operatingEarnedByStaff = new Map();
  const huskingEarnedByStaff = new Map();
  for (const workers of Object.values(state.at ?? {})) {
    for (const [sid, entry] of Object.entries(workers ?? {})) {
      if (entry?.w) {
        operatingEarnedByStaff.set(
          sid,
          roundMoney((operatingEarnedByStaff.get(sid) ?? 0) + entry.w),
        );
      }
    }
  }
  for (const record of state.hk ?? []) {
    const target = record.huskCosted ? huskingEarnedByStaff : operatingEarnedByStaff;
    target.set(record.sid, roundMoney((target.get(record.sid) ?? 0) + record.amt));
  }
  const paymentsByStaff = new Map();
  for (const payment of state.wp ?? []) {
    const list = paymentsByStaff.get(payment.sid) ?? [];
    list.push(payment);
    paymentsByStaff.set(payment.sid, list);
  }
  const operating = [];
  const husking = [];
  for (const [sid, payments] of paymentsByStaff) {
    const person = staffById.get(sid);
    const name = person?.n ?? sid;
    let remainingOperating = operatingEarnedByStaff.get(sid) ?? 0;
    const huskEarned = huskingEarnedByStaff.get(sid) ?? 0;
    const huskerOnly =
      Boolean(person && (person.dw ?? 0) === 0 && (person.hr ?? 0) > 0) ||
      (huskEarned > 0 && remainingOperating === 0);
    const sorted = [...payments].sort(
      (a, b) => (a.ts ?? 0) - (b.ts ?? 0) || (a.d < b.d ? -1 : a.d > b.d ? 1 : 0),
    );
    for (const payment of sorted) {
      const label =
        payment.kind === "advance"
          ? expensesById.get(payment.id)?.d.replace(/^Wages – /, "Advance – ") ??
            `Advance – ${name}`
          : expensesById.get(payment.id)?.d ?? `Wages – ${name}`;
      let opAmt = 0;
      let hkAmt = 0;
      if (!huskerOnly && huskEarned === 0) {
        opAmt = payment.amt;
      } else if (remainingOperating > 0) {
        opAmt = Math.min(payment.amt, remainingOperating);
        remainingOperating = roundMoney(remainingOperating - opAmt);
        hkAmt = roundMoney(payment.amt - opAmt);
      } else {
        hkAmt = payment.amt;
      }
      if (opAmt > 0) {
        operating.push({
          id: payment.id,
          ts: payment.ts,
          payrollDate: payment.d,
          d: label,
          cat: "Payroll",
          amt: opAmt,
          staffPayment: true,
        });
      }
      if (hkAmt > 0) {
        husking.push({
          id: payment.id,
          ts: payment.ts,
          payrollDate: payment.d,
          d: label,
          cat: "Husking wages (in Husk stock)",
          amt: hkAmt,
          staffPayment: true,
          huskingSettlement: true,
        });
      }
    }
  }
  const byNewest = (a, b) => (b.ts ?? 0) - (a.ts ?? 0);
  return { operating: operating.sort(byNewest), husking: husking.sort(byNewest) };
}

export function retailHuskingPayments(state) {
  return splitWorkerPayments(state).husking;
}

export function retailExpenses(state) {
  const paymentIds = new Set(state.wp.map((payment) => payment.id));
  const { operating } = splitWorkerPayments(state);
  return [
    ...state.ex.filter((expense) => !paymentIds.has(expense.id)),
    ...operating,
  ];
}

// Both Accounting and the assistant use this same period and payment basis.
export function retailPeriod(state, from, to, day) {
  const inRange = date => date >= from && date <= to;
  const within = row => inRange(row.payrollDate ?? day(row.ts));
  const sum = (rows, amount) => roundMoney(rows.reduce((n, row) => n + amount(row), 0));
  const o = { r:0, c:0, n:0, by:{Cash:0, Loan:0}, discount:0, returns:0, lossBills:0, lossOnBills:0, zeroCostLines:0 };
  for (const sale of state.s.filter(within)) {
    if (sale.ret) { o.returns++; continue; }
    const t = retailSaleTotals(sale);
    o.r = roundMoney(o.r + t.r);
    o.c = roundMoney(o.c + t.c);
    o.n++;
    o.by[sale.pay] = roundMoney(o.by[sale.pay] + t.r);
    o.discount = roundMoney(o.discount + sale.disc);
    o.zeroCostLines += sale.items.filter(i => !i.cost).length;
    if (t.p < 0) {
      o.lossBills++;
      o.lossOnBills = roundMoney(o.lossOnBills - t.p);
    }
  }
  o.w = sum(state.w.filter(within), row => row.v);
  o.expenses = retailExpenses(state).filter(within);
  o.huskingPayments = retailHuskingPayments(state).filter(within);
  o.x = sum(o.expenses, row => row.amt);
  o.hkPaid = sum(o.huskingPayments, row => row.amt);
  o.oi = sum(state.oi.filter(within), row => row.amt);
  o.g = roundMoney(o.r - o.c);
  o.net = roundMoney(o.g - o.w - o.x + o.oi);
  const drawer = state.dr.filter(within);
  o.cashIn = roundMoney(o.by.Cash + sum(state.rp.filter(within), row => row.a) +
    sum(drawer.filter(row => row.t === "in"), row => row.amt));
  o.cashOut = roundMoney(o.x + o.hkPaid +
    sum(state.pu.filter(row => row.paid && within(row)), row => roundMoney(row.q * row.c)) +
    sum(state.sp.filter(within), row => row.a) +
    sum(drawer.filter(row => row.t === "out" && row.eff === "cash"), row => row.amt));
  o.cashMovement = roundMoney(o.cashIn - o.cashOut);
  return o;
}

export function retailDrawer(state) {
  const sum = (rows, amount) =>
    rows.reduce((total, row) => total + amount(row), 0);
  const paymentIds = new Set(state.wp.map((payment) => payment.id));
  const cashSales = sum(state.s, (sale) =>
    sale.pay === "Cash" && !sale.ret ? retailSaleTotals(sale).r : 0,
  );
  const repayments = sum(state.rp, (payment) => payment.a);
  const deposits = sum(state.dr, (movement) =>
    movement.t === "in" ? movement.amt : 0,
  );
  const purchases = sum(state.pu, (purchase) =>
    purchase.paid ? roundMoney(purchase.q * purchase.c) : 0,
  );
  const supplierPayments = sum(state.sp, (payment) => payment.a);
  const otherExpenses = sum(
    state.ex.filter((expense) => !paymentIds.has(expense.id)),
    (expense) => expense.amt,
  );
  const wagesPaid = sum(state.wp, (payment) => payment.amt);
  const expenses = roundMoney(otherExpenses + wagesPaid);
  const cashWithdrawals = sum(state.dr, (movement) =>
    movement.t === "out" && movement.eff === "cash" ? movement.amt : 0,
  );
  return {
    cs: roundMoney(cashSales),
    rp: roundMoney(repayments),
    di: roundMoney(deposits),
    pu: roundMoney(purchases),
    sp: roundMoney(supplierPayments),
    ex: expenses,
    dc: roundMoney(cashWithdrawals),
    bal: roundMoney(
      cashSales +
        repayments +
        deposits -
        purchases -
        supplierPayments -
        expenses -
        cashWithdrawals,
    ),
  };
}

export function retailOperations(before, after) {
  const operations = [];
  const indexed = (rows) =>
    Object.fromEntries(rows.map((row) => [row.id, row]));
  const attendance = (state) =>
    Object.fromEntries(
      Object.entries(state.at).flatMap(([d, workers]) =>
        Object.entries(workers)
          .filter(([, entry]) => entry)
          .map(([sid, { w }]) => [d + "_" + sid, { d, sid, w }]),
      ),
    );

  const compare = (name, oldRows, newRows) => {
    for (const key of new Set([
      ...Object.keys(oldRows),
      ...Object.keys(newRows),
    ])) {
      if (JSON.stringify(oldRows[key]) === JSON.stringify(newRows[key]))
        continue;
      const value = newRows[key];
      operations.push({
        path: "retail/" + name + "/" + key,
        type: value === undefined ? "del" : "set",
        data: value,
      });
    }
  };
  for (const name of collections)
    compare(name, indexed(before[name]), indexed(after[name]));
  compare("at", attendance(before), attendance(after));
  compare("meta", { no: before.no }, { no: after.no });
  if (JSON.stringify(before.branding ?? null) !== JSON.stringify(after.branding ?? null)) {
    operations.push({path:"retail/meta/branding", type:after.branding ? "set" : "del", data:after.branding});
  }
  return operations;
}
