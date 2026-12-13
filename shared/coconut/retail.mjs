import { z } from "zod";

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
const productPhoto = z
  .string()
  .max(100000)
  .regex(
    /^(?:|\/images\/coconut\/p[0-8]\.jpg|data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2})$/,
  );
const row = (shape) => z.strictObject({ id, ...shape });
const entry = (shape) => row({ ts: timestamp, ...shape });
const cartLine = z.strictObject({ pid: id, q: positive, pr: number });
const billLine = cartLine.extend({ n: nonempty, u: units, cost: number });
const schemas = {
  p: row({
    n: nonempty,
    cat: z.enum(categories),
    u: units,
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
        bill.items.reduce((sum, item) => sum + item.q * item.pr, 0) &&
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
  hk: entry({ d: date, sid: id, n: positive, r: positive, amt: positive }),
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
  ((Object.hasOwn(schemas, parts[1]) && validId(parts[2])) ||
    (parts[1] === "meta" && parts[2] === "no"));

export function retailValue([, collection, key], value) {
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
  const state = { cat: [...categories], no: retail.meta.no, at: {} };
  for (const name of collections) {
    state[name] = Object.values(retail[name] ?? {}).sort(
      (a, b) => (b.ts ?? 0) - (a.ts ?? 0),
    );
  }
  for (const { d, sid, w } of Object.values(retail.at ?? {})) {
    (state.at[d] ??= {})[sid] = { w };
  }
  return structuredClone(state);
}

export function retailSaleTotals(sale) {
  const revenue =
    sale.items.reduce((sum, item) => sum + item.q * item.pr, 0) - sale.disc;
  const cost = sale.items.reduce((sum, item) => sum + item.q * item.cost, 0);
  return { r: revenue, c: cost, p: revenue - cost };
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

export function retailExpenses(state) {
  const paymentIds = new Set(state.wp.map(payment => payment.id));
  const expensesById = new Map(state.ex.map(expense => [expense.id, expense]));
  const staffById = new Map(state.st.map(person => [person.id, person.n]));
  return [
    ...state.ex.filter(expense => !paymentIds.has(expense.id)),
    ...state.wp.map(payment => ({
      id: payment.id,
      ts: payment.ts,
      payrollDate: payment.d,
      d: payment.kind === "advance"
        ? expensesById.get(payment.id)?.d.replace(/^Wages – /, "Advance – ") ?? `Advance – ${staffById.get(payment.sid) ?? payment.sid}`
        : expensesById.get(payment.id)?.d ?? `Wages – ${staffById.get(payment.sid) ?? payment.sid}`,
      cat: "Payroll",
      amt: payment.amt,
      staffPayment: true,
    })),
  ];
}

export function retailDrawer(state) {
  const sum = (rows, amount) =>
    rows.reduce((total, row) => total + amount(row), 0);
  const cashSales = sum(state.s, (sale) =>
    sale.pay === "Cash" && !sale.ret ? retailSaleTotals(sale).r : 0,
  );
  const repayments = sum(state.rp, (payment) => payment.a);
  const deposits = sum(state.dr, (movement) =>
    movement.t === "in" ? movement.amt : 0,
  );
  const purchases = sum(state.pu, (purchase) =>
    purchase.paid ? purchase.q * purchase.c : 0,
  );
  const supplierPayments = sum(state.sp, (payment) => payment.a);
  const expenses = sum(retailExpenses(state), (expense) => expense.amt);
  const cashWithdrawals = sum(state.dr, (movement) =>
    movement.t === "out" && movement.eff === "cash" ? movement.amt : 0,
  );
  return {
    cs: cashSales,
    rp: repayments,
    di: deposits,
    pu: purchases,
    sp: supplierPayments,
    ex: expenses,
    dc: cashWithdrawals,
    bal:
      cashSales +
      repayments +
      deposits -
      purchases -
      supplierPayments -
      expenses -
      cashWithdrawals,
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
  return operations;
}
