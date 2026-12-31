import {cloneData, randomId} from "../lib/browser-compat";
import {retailDrawer, retailOperations, retailSaleTotals, retailValue, retailWageBalance, roundMoney} from "../../shared/coconut/retail.mjs";

const rs = amount => "Rs. " + amount.toLocaleString("en-US", {minimumFractionDigits:2, maximumFractionDigits:2});
function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Run on a private draft so a later step sees the earlier stock, wages and IDs.
// A failed step discards the whole draft. Only the confirmation handler can persist it.
export function prepareEntries(before, calls, {
  today, forms, links, createBill, returnBill, owed, balance, wagePaymentError, currentCart,
  dehuskedOptions = [], userMessages = [],
}) {
  const state = cloneData(before);
  const aliases = new Map();
  const steps = [];
  const row = (list, id, kind) => {
    const item = list.find(item => item.id === (aliases.get(id) ?? id));
    check(item, "Unknown " + kind + ". Look up its exact ID.");
    return item;
  };
  const product = id => row(state.p, id, "product");
  const worker = id => row(state.st, id, "worker");
  const supplier = id => row(state.su, id, "supplier");
  const customer = id => row(state.cu, id, "customer");
  const add = (alias, list, values) => {
    check(!list.some(item => item.n.trim().toLowerCase() === values.n.toLowerCase()), values.n + " already exists.");
    const id = randomId();
    aliases.set(alias,id);
    list.push({id, ...values});
  };
  const apply = (form, fields) => check(forms[form].done(fields, state), "Check this entry before saving.");
  const cash = () => retailDrawer(state).bal;
  const suppliedByUser = quote => !!quote && userMessages.some(text =>
    text.normalize().toLowerCase().includes(quote.normalize().toLowerCase()));
  const inStock = (p,n) => check(n <= p.stock + 1e-9, p.n + " has only " + p.stock + " " + p.u + " available.");
  const pieces = p => check(p.u === "pcs", p.n + " must be tracked in pieces.");
  const step = (title, ...parts) => steps.push({title, detail:parts.filter(Boolean).join(" · ")});
  const startingCash = cash();
  let consumesCart = false;
  for (const {tool,args} of calls) {
    let a = args;
    const date = a.date ?? today;
    check(date <= today, "Use a work date up to today.");
    switch (tool) {
      case "coconut_add_customer":
      case "coconut_add_supplier": {
        const isCustomer = tool === "coconut_add_customer";
        add(isCustomer ? "lastCustomer" : "lastSupplier", isCustomer ? state.cu : state.su, {n:a.name, ph:a.phone || ""});
        step(isCustomer ? "Customer" : "Supplier", a.name, a.phone);
        break;
      }
      case "coconut_add_worker":
        check(suppliedByUser(a.name), "Copy the new worker's exact name from the user in the original script. Ask for the spelling if unclear.");
        add("lastWorker",state.st,{n:a.name, r:a.role || "", dw:a.dailyWage, hr:a.huskingRate});
        step("Add worker", a.name, a.role, rs(a.dailyWage)+"/day", rs(a.huskingRate)+"/nut");
        break;
      case "coconut_add_product":
        check(!a.sellByKg || a.unit === "pcs", "Only piece stock can be sold by weight.");
        if (a.role) {
          check(a.unit === "pcs", "Use pcs for a processing link.");
          check(!state.p.some(p => p.role === a.role), "There is already a product for this role.");
        }
        add("lastProduct",state.p,{
          n:a.name, cat:a.category, u:a.unit, ...(a.sellByKg && {sellU:"kg"}), ...(a.role && {role:a.role}),
          ic:"🥥", pr:0, wp:0, cost:0, stock:0, min:a.minimum || 0, img:"",
        });
        if (a.role) links[a.role] = aliases.get("lastProduct");
        step("Product", a.name, a.category, a.unit, a.sellByKg && "sell by kg", a.role, "Minimum " + (a.minimum || 0));
        break;
      case "coconut_record_attendance": {
        const w = worker(a.workerId);
        const attendance = state.at[date] ??= {};
        check(!attendance[w.id], w.n + " is already marked present on " + date);
        attendance[w.id] = {w:w.dw};
        step("Present", date, w.n, rs(w.dw));
        break;
      }
      case "coconut_record_husking": {
        const w = worker(a.workerId);
        const rate = a.ratePerNut;
        const missing = [];
        if (!(rate > 0 && roundMoney(rate * a.count) > 0)) missing.push("rate per nut for " + w.n);
        if (!a.rawPid && !links.unhusked) missing.push("source product ID (match the named stock in products)");
        if (!a.huskPid && !links.husk) missing.push("husk stock product");
        if (dehuskedOptions.length > 1) {
          const selected = dehuskedOptions.some(p => p.id === a.outPid);
          if (!selected) missing.push("user's choice of output or split among " + dehuskedOptions.map(p => p.name).join(", "));
        } else if (!a.outPid && !links.dehusked) {
          missing.push("peeled nut product");
        }
        check(!missing.length, "Missing husking details: " + missing.join("; ") + ". Ask for missing facts together.");
        const linked = (id, role) => {
          const selected = id || links[role];
          const p = product(selected);
          pieces(p);
          check(!p.role || p.role === role, p.n + " has a different processing role.");
          return p;
        };
        const raw = linked(a.rawPid,"unhusked"), out = linked(a.outPid,"dehusked"), husk = linked(a.huskPid,"husk");
        const targets = [raw,out,husk];
        check(new Set(targets).size === targets.length, "Stock links must be distinct.");
        if (links.husk) check(husk.id === links.husk,"Use the linked husk stock.");
        inStock(raw,a.count);
        const beforeStock = targets.map(p => p.stock);
        apply("hk",{sid:w.id, d:date, n:a.count, r:rate, rawPid:raw.id, outPid:out.id, huskPid:husk.id});
        const earned = roundMoney(rate*a.count);
        step("Husking", date, w.n,
          ...targets.map((p,i) => p.n+" "+beforeStock[i]+" → "+p.stock),
          "Cost per husk "+rs(rate),
          "Wages earned "+a.count+" × "+rs(rate)+" = "+rs(earned),
          !calls.some(c => c.tool === "coconut_pay_worker") && "No wages paid");
        break;
      }
      case "coconut_record_sorting": {
        const src = product(a.srcPid);
        pieces(src);
        const outputs = new Map();
        const details = [];
        const waste = a.wasteQty || 0;
        let total = waste;
        for (const item of a.outputs) {
          const p = product(item.pid);
          pieces(p);
          check(p !== src && !outputs.has(p.id), "Use distinct source and grade products.");
          outputs.set(p.id,item.qty);
          total += item.qty;
          details.push(p.n+" +"+item.qty);
        }
        check(total > 0, "Specify output or reject counts.");
        inStock(src,total);
        apply("sr",{srcPid:src.id, d:date, outputs:Object.fromEntries(outputs), total, waste, wasteReason:a.wasteReason});
        step("Sorting", date, src.n+" −"+total, ...details, waste && "Rejects "+waste+" ("+(a.wasteReason || "Spoiled")+")");
        break;
      }
      case "coconut_add_stock": {
        const p = product(a.pid), s = a.supplierId ? supplier(a.supplierId) : null;
        check(s || a.paid, "Credit purchases need a supplier.");
        apply("pc",{p:p.id, q:a.qty, c:a.unitCost, s:s?.id || "", pd:a.paid ? "Paid" : "Credit"});
        step("Purchase", p.n, a.qty+" "+p.u+" × Rs. "+a.unitCost, rs(roundMoney(a.qty*a.unitCost)), s?.n, a.paid ? "Cash" : "Credit");
        break;
      }
      case "coconut_pay_worker": {
        check(suppliedByUser(a.paymentInstruction), "A wage rate does not confirm a payout. Remove the payment unless the user explicitly reported one.");
        const w = worker(a.workerId);
        const fields = {sid:w.id, a:a.amount, kind:a.kind};
        const reason = wagePaymentError(fields,state);
        check(!reason,reason);
        apply("pw",fields);
        const remaining = retailWageBalance(state,w.id).balance;
        step(a.kind === "advance" ? "Advance" : "Wages", w.n, rs(a.amount),
          (remaining < 0 ? "Advance " : "Due ")+rs(Math.abs(remaining)));
        break;
      }
      case "coconut_pay_supplier": {
        const s = supplier(a.supplierId);
        check(a.amount <= roundMoney(owed(s.id,state)), "Payment exceeds supplier balance.");
        state.sp.unshift({id:randomId(), ts:Date.now(), sid:s.id, a:a.amount});
        step("Pay supplier", s.n, rs(a.amount));
        break;
      }
      case "coconut_collect_loan": {
        const c = customer(a.customerId);
        check(a.amount <= roundMoney(balance(c.id,state)), "Repayment exceeds the customer's loan.");
        state.rp.unshift({id:randomId(), ts:Date.now(), cid:c.id, a:a.amount});
        step("Loan repayment", c.n, rs(a.amount));
        break;
      }
      case "coconut_record_expense":
        state.ex.unshift({id:randomId(), ts:Date.now(), d:a.description, cat:a.category, amt:a.amount});
        step("Expense", a.description, a.category, rs(a.amount));
        break;
      case "coconut_record_wastage": {
        const p = product(a.pid);
        inStock(p,a.qty);
        apply("wa",{p:p.id, q:a.qty, r:a.reason});
        step("Wastage", p.n, "−"+a.qty+" "+p.u, a.reason, rs(roundMoney(a.qty*p.cost)));
        break;
      }
      case "coconut_drawer_movement":
        check(a.effect === "cash" || a.effect === (a.direction === "in" ? "income" : "profit"), "Invalid cash movement effect.");
        if (a.direction === "out") check(a.amount <= cash(), "Not enough cash in the drawer.");
        apply("dr",{t:a.direction, amt:a.amount, r:a.reason, e:a.effect, note:a.note});
        step(a.direction === "in" ? "Cash in" : "Cash out", rs(a.amount), a.reason, a.effect, a.note);
        break;
      case "coconut_current_bill":
      case "coconut_sale": {
        if (tool === "coconut_current_bill") {
          check(currentCart.items.length, "The current cart is empty.");
          check(!consumesCart && !calls.some(c => c.tool === "coconut_sale"), "Use only one action for the current bill.");
          consumesCart = true;
          a = {
            payment:a.payment ?? currentCart.payment, customerId:a.customerId ?? currentCart.customerId,
            discount:a.discount ?? currentCart.discount, hold:a.action === "hold",
            items:currentCart.items.map(i => ({pid:i.pid, qty:i.q, unitPrice:i.pr, pcs:i.pcs})),
          };
        }
        const c = a.customerId ? customer(a.customerId) : null;
        check(a.payment !== "Loan" || c, "Loan sale requires a customer.");
        const lines = [];
        let gross = 0;
        const cart = a.items.map(item => {
          const p = product(item.pid);
          check(item.qty > 0 && item.unitPrice >= 0 && Number.isFinite(item.qty * item.unitPrice), "Check the quantity and price for " + p.n);
          const dual = p.u === "pcs" && p.sellU === "kg";
          check(dual === !!item.pcs, dual ? "Specify kg and piece count for " + p.n : "Unexpected piece count for " + p.n);
          if (!dual && p.u === "pcs") check(Number.isInteger(item.qty),"Specify a whole piece count.");
          gross += roundMoney(item.qty*item.unitPrice);
          lines.push(p.n+" "+item.qty+" "+(p.sellU || p.u)+(dual ? " ("+item.pcs+" pcs)" : "")+" × "+rs(item.unitPrice));
          return {pid:p.id, q:item.qty, pr:item.unitPrice, ...(dual && {pcs:item.pcs})};
        });
        const bill = {cart, mode:"Retail", cust:c?.id || "", disc:a.discount || 0, pay:a.payment};
        check(bill.disc >= 0 && bill.disc <= roundMoney(gross), "Check the bill discount.");
        if (!consumesCart && currentCart.items.length) {
          const sameLines = cart.length === currentCart.items.length && cart.every((line,i) => {
            const existing = currentCart.items[i];
            return line.pid === existing.pid && line.q === existing.q && line.pr === existing.pr && line.pcs === existing.pcs;
          });
          check(!sameLines, "This appears to repeat the open bill. Clarify whether to use the current cart.");
        }
        if (a.hold) state.h.unshift({id:randomId(), ts:Date.now(), ...bill});
        else createBill(state,bill);
        const totals = retailSaleTotals({disc:bill.disc, items:cart.map(line => ({...line,cost:product(line.pid).cost}))});
        step(a.hold ? "Hold bill" : "Bill #"+state.no, consumesCart ? "Current cart" : "New bill", ...lines,
          bill.disc && "Discount "+rs(bill.disc), rs(totals.r), a.payment, c?.n, "Cost "+rs(totals.c),
          (totals.p < 0 ? "Gross loss " : "Gross profit ")+rs(Math.abs(totals.p)),
          cart.some(line => !product(line.pid).cost) && "Some items have zero recorded cost");
        break;
      }
      case "coconut_return_sale": {
        const s = returnBill(state,a.saleId);
        check(s,"Bill unavailable or already returned.");
        step("Full return", "#"+s.no, s.pay, "−"+rs(retailSaleTotals(s).r), ...s.items.map(i => i.n+" +"+(i.pcs ?? i.q)));
        break;
      }
      default: throw new Error("Unsupported Coconut action.");
    }
  }
  const closingCash = cash();
  const changes = retailOperations(before,state);
  check(changes.length && changes.length <= 100, "Reduce the number of entries in this request.");
  check(changes.every(change => retailValue(change.path.split("/"), change.data)), "Check quantities, units and amounts.");
  return {state, steps, consumesCart, cashChange:startingCash === closingCash ? "" : rs(startingCash)+" → "+rs(closingCash)};
}
