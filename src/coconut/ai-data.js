import {
  retailDrawer, retailExpenses, retailPeriod, retailSaleLines, retailSaleTotals, retailWageBalance, roundMoney,
} from "../../shared/coconut/retail.mjs";
import { estimatePrice, percent, productReport } from "./ai-pricing.js";

// Only these projections can be read by the model. Photos, phone numbers,
// account credentials and the underlying database stay out of the tool API.
export function coconutBooks(state, {today, day, screen, pages, cart, settings, links, balance, owed}) {
  const names = rows => new Map(rows.map(row => [row.id, row.n]));
  const staff = names(state.st), customers = names(state.cu), suppliers = names(state.su);
  const period = (from, to) => {
    const s = retailPeriod(state, from, to, day);
    return {
      from, to, bills: s.n, revenue: s.r, cashSales: s.by.Cash, loanSales: s.by.Loan,
      costOfGoods: s.c, grossProfit: s.g, wastage: s.w, expenses: s.x,
      huskingPayInHuskCost: s.hkPaid, otherIncome: s.oi, netProfit: s.net,
      grossMarginPct:percent(s.g,s.r), netMarginPct:percent(s.net,s.r),
      discounts:s.discount, returnedBillsExcluded:s.returns, zeroCostLines:s.zeroCostLines,
      lossMakingBills:s.lossBills, lossOnThoseBills:s.lossOnBills,
      cashIn:s.cashIn, cashOut:s.cashOut, cashMovement:s.cashMovement,
    };
  };
  const bill = s => ({
    id: s.id, number: s.no, date: day(s.ts), customerId: s.cid, customer: customers.get(s.cid) || "",
    payment: s.pay, returned: !!s.ret,
  });
  const tables = {
    products: state.p.map(p => ({
      id: p.id, name: p.n, category: p.cat, role: p.role || "", stock: p.stock, unit: p.u,
      sellUnit: p.sellU || p.u, minimum: p.min, low: p.stock <= p.min,
      unitCost: p.cost, stockValue: roundMoney(p.stock * p.cost),
    })),
    staff: state.st.map(w => ({
      id:w.id, name:w.n, role:w.r, dailyWage:w.dw, huskingRate:w.hr, balanceOwed:retailWageBalance(state,w.id).balance,
    })),
    customers: state.cu.map(c => ({id:c.id, name:c.n, loanBalance:balance(c.id)})),
    suppliers: state.su.map(s => ({id:s.id, name:s.n, weOwe:owed(s.id)})),
    sales: state.s.map(s => {
      const {r,c,p} = retailSaleTotals(s);
      return {...bill(s), discount:s.disc, revenue:s.ret ? 0 : r, cost:s.ret ? 0 : c, grossProfit:s.ret ? 0 : p, originalTotal:r};
    }),
    saleItems: state.s.flatMap(s => {
      const lines = retailSaleLines(s);
      return s.items.map((i,k) => ({
        ...bill(s), pid:i.pid, name:i.n, unit:i.u, qty:i.q, stockUsed:i.pcs ?? i.q,
        stockUnit:i.pcs != null ? "pcs" : i.u, unitCost:i.cost, unitPrice:i.pr,
        ...lines[k], ...(s.ret && {discount:0, revenue:0, cost:0, grossProfit:0}),
      }));
    }),
    heldItems: state.h.flatMap(h => h.cart.map(i => ({
      id:h.id, date:day(h.ts), customerId:h.cust, payment:h.pay, pid:i.pid, qty:i.q, unitPrice:i.pr, stockUsed:i.pcs ?? i.q,
    }))),
    purchases: state.pu.map(p => ({
      id:p.id, date:day(p.ts), pid:p.pid, name:p.n, qty:p.q, unit:p.u, unitCost:p.c,
      total:roundMoney(p.q*p.c), paid:p.paid, supplierId:p.sid, supplier:suppliers.get(p.sid) || "",
    })),
    supplierPayments: state.sp.map(e => ({date:day(e.ts), supplierId:e.sid, supplier:suppliers.get(e.sid), amount:e.a})),
    loanRepayments: state.rp.map(e => ({date:day(e.ts), customerId:e.cid, customer:customers.get(e.cid), amount:e.a})),
    attendance: Object.entries(state.at).flatMap(([date, rows]) =>
      Object.entries(rows).filter(([,entry]) => entry).map(([workerId,entry]) => ({
        date, workerId, worker:staff.get(workerId), wage:entry.w,
      }))),
    husking: state.hk.map(h => ({
      date:h.d, workerId:h.sid, worker:staff.get(h.sid), count:h.n, rate:h.r, earned:h.amt,
      rawPid:h.rawPid || "", outPid:h.outPid || "", huskPid:h.huskPid || "", costed:!!h.huskCosted,
    })),
    sorting: state.sr.map(r => ({id:r.id, date:r.d, srcPid:r.srcPid, total:r.total, waste:r.waste, reason:r.wasteReason || ""})),
    grades: state.sr.flatMap(r => r.outputs.map(o => ({batchId:r.id, date:r.d, srcPid:r.srcPid, pid:o.pid, qty:o.q}))),
    workerPayments: state.wp.map(p => ({
      date:p.d, workerId:p.sid, worker:staff.get(p.sid), amount:p.amt, kind:p.kind || "payment",
    })),
    expenses: retailExpenses(state).map(e => ({
      date:e.payrollDate || day(e.ts), description:e.d, category:e.cat, amount:e.amt,
    })),
    wastage: state.w.map(w => ({date:day(w.ts), pid:w.pid, name:w.n, qty:w.q, loss:w.v, reason:w.r, note:w.m})),
    drawer: state.dr.map(d => ({date:day(d.ts), direction:d.t, effect:d.eff, amount:d.amt, reason:d.r, note:d.note || ""})),
    otherIncome: state.oi.map(e => ({date:day(e.ts), description:e.d, amount:e.amt})),
  };
  const context = {
    today, screen, pages, settings, stockLinks:links, drawerCash:retailDrawer(state).bal,
    currentCart:cart, categories:state.cat,
    tables:Object.fromEntries(Object.entries(tables).map(([k,v]) => [k,{count:v.length, fields:Object.keys(v[0] || {})}])),
    // Small directories enable one-turn plans. Larger ones are searchable in full.
    directory:Object.fromEntries(["products","staff","suppliers","customers"].filter(k => tables[k].length <= 40).map(k => [k,tables[k]])),
  };
  function query({tool, args}) {
    const {from, to, workerId} = args;
    if (from && to && from > to) return {error:"Start date is after end date"};
    if (tool === "product_report") return productReport(tables,args);
    if (tool === "estimate_price") return estimatePrice(tables.products,args);
    if (tool === "get_report") {
      if (workerId && !staff.has(workerId)) return {error:"Unknown worker"};
      const result = period(from,to);
      if (workerId) {
        const {earned,paid} = retailWageBalance(state,workerId,to,from);
        result.worker = {name:staff.get(workerId), earned, paid, closingBalance:retailWageBalance(state,workerId,to).balance};
      }
      return result;
    }
    if (tool !== "read_records" || !Object.prototype.hasOwnProperty.call(tables,args.table)) return {error:"Unknown table"};
    return selectRows(tables[args.table],args);
  }
  return {context,query};
}

function matches(value, op, input) {
  const left = typeof value === "number" ? value : String(value ?? "").toLowerCase();
  const right = typeof value === "number" ? Number(input) : input.toLowerCase();
  switch (op) {
    case "eq": return left === right;
    case "ne": return left !== right;
    case "contains": return String(left).includes(input.toLowerCase());
    case "gt": return left > right;
    case "gte": return left >= right;
    case "lt": return left < right;
    case "lte": return left <= right;
  }
}

function selectRows(rows, {from, to, filters=[], aggregate, field, groupBy, sortBy, descending, offset=0, limit=20}) {
  if (!rows.length) return {matched:0, rows:[]};
  const keys = Object.keys(rows[0]);
  const required = filters.map(f => f.field);
  if (from || to) required.push("date");
  if (groupBy) required.push(groupBy);
  if (aggregate && aggregate !== "count") required.push(field);
  if (required.some(k => !keys.includes(k))) return {error:"Check field names", fields:keys};
  if (aggregate && aggregate !== "count" && typeof rows[0][field] !== "number") return {error:"Choose a numeric column"};
  if (groupBy && !aggregate) return {error:"Grouping requires an aggregate"};
  const selected = rows.filter(row =>
    (!from || row.date >= from) && (!to || row.date <= to) && filters.every(f => matches(row[f.field], f.op, f.value)));
  let output = selected;
  if (aggregate) {
    const groups = new Map();
    for (const row of selected) {
      const key = groupBy ? row[groupBy] : "";
      const g = groups.get(key) || {count:0, sum:0, min:Infinity, max:-Infinity};
      const n = aggregate === "count" ? 1 : row[field];
      g.count++;
      g.sum += n;
      g.min = Math.min(g.min,n);
      g.max = Math.max(g.max,n);
      groups.set(key,g);
    }
    output = Array.from(groups, ([key,g]) => ({
      ...(groupBy ? {[groupBy]:key} : {}),
      value:Number((aggregate === "average" ? g.sum/g.count : g[aggregate]).toFixed(6)),
    }));
  }
  if (sortBy) {
    if (output.length && !Object.prototype.hasOwnProperty.call(output[0],sortBy)) return {error:"Unknown sort field"};
    output.sort((a,b) => (descending ? -1 : 1) * (a[sortBy] > b[sortBy] ? 1 : a[sortBy] < b[sortBy] ? -1 : 0));
  }
  const page = output.slice(offset,offset+limit);
  return {matched:selected.length, totalRows:output.length, offset, rows:page, more:offset+page.length < output.length};
}
