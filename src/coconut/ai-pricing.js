import { roundMoney, roundQuantity, retailSaleTotals } from "../../shared/coconut/retail.mjs";

export const percent = (part, base) => base > 0 ? roundMoney(part * 100 / base) : null;
const average = (total, qty) => qty > 0 ? roundMoney(total / qty) : null;

// Use the price and cost saved on each receipt, even if today's catalogue changed.
// Rows are newest first (the same order the POS uses for "last sold").
export function productReport(tables, {pid, from, to, rankBy = "grossProfit", ascending, offset = 0, limit = 20}) {
  const groups = new Map();
  for (const p of tables.products) {
    if (pid && pid !== p.id) continue;
    groups.set(p.id, {
      pid:p.id, name:p.name, currentStock:p.stock, stockUnit:p.unit, currentUnitCost:p.unitCost,
      stockValue:p.stockValue, sellUnit:p.sellUnit,
      boughtQty:0, purchased:0, lastBuy:null, lastSale:null, lastHuskCost:null,
      soldQty:0, stockUsed:0, discount:0, revenue:0, cost:0, wastageLoss:0, zeroCostLines:0,
    });
  }
  if (pid && !groups.size) return {error:"Unknown product. Check the directory."};
  const within = row => (!from || row.date >= from) && (!to || row.date <= to);
  for (const row of tables.purchases) {
    const g = groups.get(row.pid);
    if (!g || !within(row)) continue;
    g.lastBuy ??= {date:row.date, unitPrice:row.unitCost, unit:row.unit, supplier:row.supplier};
    g.purchased = roundMoney(g.purchased + row.total);
    g.boughtQty = row.unit === g.stockUnit && g.boughtQty !== null ? roundQuantity(g.boughtQty + row.qty) : null;
  }
  for (const row of tables.husking) {
    const g = groups.get(row.huskPid);
    if (!g || !row.costed || !within(row)) continue;
    if (!g.lastHuskCost || row.date > g.lastHuskCost.date)
      g.lastHuskCost = {date:row.date, perHusk:row.rate, count:row.count};
  }
  for (const row of tables.saleItems) {
    const g = groups.get(row.pid);
    if (!g || row.returned || !within(row)) continue;
    g.lastSale ??= {date:row.date, bill:row.number, unitPrice:row.unitPrice, unit:row.unit};
    // Never combine counts and kg when a product's selling unit has changed.
    g.soldQty = row.unit === g.sellUnit && g.soldQty !== null ? roundQuantity(g.soldQty + row.qty) : null;
    g.stockUsed = row.stockUnit === g.stockUnit && g.stockUsed !== null ? roundQuantity(g.stockUsed + row.stockUsed) : null;
    g.revenue = roundMoney(g.revenue + row.revenue);
    g.discount = roundMoney(g.discount + row.discount);
    g.cost = roundMoney(g.cost + row.cost);
    if (!row.unitCost) g.zeroCostLines++;
  }
  for (const row of tables.wastage) {
    const g = groups.get(row.pid);
    if (g && within(row)) g.wastageLoss = roundMoney(g.wastageLoss + row.loss);
  }
  const rows = Array.from(groups.values());
  for (const g of rows) {
    g.averageBuy = average(g.purchased, g.boughtQty);
    g.averageNetSale = average(g.revenue, g.soldQty);
    g.grossProfit = roundMoney(g.revenue - g.cost);
    g.profitPerSaleUnit = average(g.grossProfit, g.soldQty);
    g.marginPct = percent(g.grossProfit, g.revenue);
    g.afterWastage = roundMoney(g.grossProfit - g.wastageLoss);
  }
  rows.sort((a,b) => {
    if (a[rankBy] === null || b[rankBy] === null) return Number(a[rankBy] === null) - Number(b[rankBy] === null);
    return (ascending ? 1 : -1) * (a[rankBy] - b[rankBy]);
  });
  return {from, to, totalRows:rows.length, offset, rows:rows.slice(offset,offset+limit), more:offset+limit < rows.length};
}

export function estimatePrice(products, args) {
  const {pid, qty, pcs, unitPrice, discount = 0, extraCost = 0, targetProfit, marginPct, markupPct} = args;
  const p = products.find(row => row.id === pid);
  if (pid && !p) return {error:"Unknown product. Look up the correct ID."};
  const sellUnit = p?.sellUnit ?? args.unit;
  const stockUnit = p?.unit ?? (pcs ? "pcs" : sellUnit);
  const unitCost = args.unitCost ?? p?.unitCost;
  if (!sellUnit || (args.unit && args.unit !== sellUnit)) return {error:"Confirm the selling unit.", sellUnit};
  if (unitCost == null || (args.unitCost == null && unitCost === 0))
    return {error:"No confirmed cost. Ask for cost per stock unit, even if zero.", stockUnit};
  const byWeight = stockUnit === "pcs" && sellUnit === "kg";
  if (byWeight !== (pcs != null)) return {error:byWeight ? "Need both kg sold and the number of coconuts used." : "Use pcs only for piece stock sold by kg."};
  if (sellUnit === "pcs" && !Number.isInteger(qty)) return {error:"Use a whole number of pieces."};
  if ([targetProfit,marginPct,markupPct].filter(v => v != null).length > 1)
    return {error:"Use separate estimates for different profit targets."};
  const used = pcs ?? qty;
  const item = {q:qty, pcs, cost:unitCost, pr:unitPrice ?? 0};
  const {r:revenue, c:goodsCost, p:gross} = retailSaleTotals({items:[item],disc:discount});
  if (unitPrice != null && revenue < 0) return {error:"Discount exceeds the sale value."};
  const totalCost = roundMoney(goodsCost + extraCost);
  const result = {
    estimate:true, name:p?.name, qty, sellUnit, stockUsed:used, stockUnit, unitCost,
    costSource:args.unitCost == null ? "current average" : "given",
    goodsCost, extraCost, totalCost, discount,
    shortBy:p ? Math.max(0,roundQuantity(used - p.stock)) : undefined,
  };
  // Round target prices UP so the rounded quote still covers the requested profit.
  const priceFor = amount => Math.ceil((amount + discount) * 100 / qty - 1e-9) / 100;
  result.breakEvenUnitPrice = priceFor(totalCost);
  if (unitPrice != null) {
    const profit = roundMoney(gross - extraCost);
    Object.assign(result, {unitPrice, revenue, grossProfit:gross, profit, profitPerSaleUnit:roundMoney(profit/qty),
      marginPct:percent(profit,revenue), markupPct:percent(profit,totalCost)});
  }
  if (marginPct != null || markupPct != null || targetProfit != null) {
    if (totalCost === 0 && targetProfit == null) return {error:"Use a rupee profit target for zero cost."};
    const target = marginPct != null ? totalCost / (1 - marginPct/100) :
      markupPct != null ? totalCost * (1 + markupPct/100) : totalCost + targetProfit;
    const targetUnitPrice = priceFor(target);
    if (!Number.isSafeInteger(Math.round(targetUnitPrice * qty * 100)))
      return {error:"Target is outside the supported price range."};
    const targetRevenue = roundMoney(roundMoney(targetUnitPrice * qty) - discount);
    Object.assign(result, {targetUnitPrice, targetRevenue, profitAtTarget:roundMoney(targetRevenue - totalCost)});
  }
  return result;
}
