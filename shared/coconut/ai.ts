import { z } from 'zod';

// Shared by the Gemini declarations and the on-device validator. No model-supplied
// URL, database path, script or field name is used to perform a write.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const name = z.string().trim().min(1).max(120);
const note = z.string().trim().min(1).max(500);
const date = z.iso.date();
const cost = z.number().min(0).max(1e9);
const money = cost.multipleOf(0.01);
const amount = money.positive();
const quantity = cost.positive().multipleOf(0.001);
const count = z.number().int().positive().max(1e9);
const stockLink = z.string().regex(/^[a-zA-Z0-9_-]{0,160}$/).optional();
const person = {name, phone: z.string().trim().max(30).optional()};
const productRole = z.enum(['unhusked','dehusked','husk','large','small','dc']);
const unit = z.enum(['pcs','kg','L','bundle']);
const field = z.string().max(50);
const direction = z.enum(['in','out']);

function tool<T extends z.ZodRawShape>(description: string, shape: T) {
  return {description, schema: z.strictObject(shape)};
}

export const coconutTools = {
  read_records: tool('Query one table listed in context.tables. All filters are AND. Dates inclusive. Use raw rows or aggregate all matching rows before pagination. groupBy groups an aggregate. Sort on a column, or value for aggregates.', {
    table: field, from: date.optional(), to: date.optional(),
    filters: z.array(z.strictObject({
      field, op: z.enum(['eq','ne','contains','gt','gte','lt','lte']), value: z.string().max(160),
    })).max(8).optional(),
    aggregate: z.enum(['sum','count','average','min','max']).optional(), field: field.optional(),
    groupBy: field.optional(), sortBy: field.optional(), descending: z.boolean().optional(),
    offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(50).optional(),
  }),
  get_report: tool('Actual business P&L, margin, expenses, discounts, cash movement, returns and loss-making bills for an inclusive period. Call once per period for comparisons. Optional workerId for earnings, payments and closing balance.', {
    from: date, to: date, workerId: id.optional(),
  }),
  product_report: tool('Read prices, quantity sold, real gross profit/loss, wastage and cost by product. Optional pid, else rank all products. Omit dates for all history. Includes latest and weighted average buying/selling prices, not a fixed tariff. Default largest first.', {
    pid: id.optional(), from: date.optional(), to: date.optional(),
    rankBy: z.enum(['grossProfit','revenue','soldQty','wastageLoss','afterWastage','stockValue','boughtQty','marginPct']).optional(),
    ascending:z.boolean().optional(), offset:z.number().int().nonnegative().optional(),
    limit:z.number().int().min(1).max(30).optional(),
  }),
  estimate_price: tool('Read-only what-if, break-even or target selling price. Never creates a sale. Use pid for current stock cost; override unitCost only when given. Without pid supply unitCost and unit. qty is selling units; pcs required if sold by weight from piece stock. discount, extraCost and targetProfit are totals for the entire batch. Percent values e.g. 20, not 0.2. Margin is % of net sales, markup is % of cost.', {
    pid:id.optional(), unit:unit.optional(), qty:quantity, pcs:count.optional(),
    unitCost:cost.optional(), unitPrice:cost.optional(), discount:money.optional(), extraCost:money.optional(),
    targetProfit:money.optional(), marginPct:z.number().min(0).lt(100).optional(), markupPct:cost.optional(),
  }),
  open_screen: tool('Teach a beginner how to use a screen using short ordered steps in the user language. This renders the steps plus a clickable shortcut. One call per screen in order. Omit steps only for simple navigation. For sl, optionally show a receipt by saleId.', {
    screen: z.enum(['ov','pos','sl','hk','inv','wa','pr','pc','cu','dr','ac','hr','settings']), saleId: id.optional(),
    steps:z.array(z.string().trim().min(1).max(400)).min(1).max(12).optional(),
  }),
  coconut_preferences: tool('Change display or sound on this device. Only include requested fields. Text size is a percentage in steps of 10. Use separately from business entries.', {
    darkTheme: z.boolean().optional(), sound: z.boolean().optional(),
    textSize: z.number().int().min(90).max(140).multipleOf(10).optional(),
  }),
  coconut_add_customer: tool('Register a new customer. Subsequent actions in this plan may refer to lastCustomer.', person),
  coconut_add_supplier: tool('Register a new supplier. Subsequent actions may refer to lastSupplier.', person),
  coconut_add_worker: tool('Register a worker. Zero for a pay type only when not applicable. May refer to lastWorker.', {
    name, role: name.optional(), dailyWage: money, huskingRate: cost,
  }),
  coconut_add_product: tool('Create a new product with zero stock. Follow with add_stock for purchases. May refer to lastProduct.', {
    name, category: z.enum(['Coconuts','Shells & Husk','Broom Sticks','Copra','Oil']),
    unit, sellByKg: z.boolean().optional(),
    role: productRole.optional(), minimum: cost.optional(),
  }),
  coconut_record_attendance: tool('Mark one day present, earning the daily wage once. Husking alone does not imply daily attendance.', {
    workerId: id, date: date.optional(),
  }),
  coconut_record_husking: tool('Record work, wages owed and husks costed at ratePerNut. Ask who worked and rate for this batch. Use lastWorker for a person created in this plan. Identify rawPid from source. Resolve outPid from the grade specified by the user. Ask if ambiguous. Never infer grade from source or order.', {
    workerId: id, date: date.optional(), count, ratePerNut: cost.positive(),
    rawPid: stockLink, outPid: stockLink, huskPid: stockLink,
  }),
  coconut_record_sorting: tool('Transfer a batch into distinct grades and optional rejects. Source deduction equals output plus rejects.', {
    srcPid: id, date: date.optional(), outputs: z.array(z.strictObject({pid: id, qty: count})).max(20),
    wasteQty: z.number().int().min(0).max(1e9).optional(), wasteReason: name.optional(),
  }),
  coconut_add_stock: tool('Receive a purchase. Unit cost per stock unit. Paid means cash now. Credit requires supplierId.', {
    pid: id, qty: quantity, unitCost: cost, supplierId: id.optional(), paid: z.boolean(),
  }),
  coconut_pay_worker: tool('Only for an explicit actual payout. Quote the user statement of payment in paymentInstruction. A rate or earned wage alone never authorizes payment.', {
    workerId: id, amount, kind: z.enum(['advance','settlement']).describe('settlement for wages paid in full OR in part. advance only for an explicit advance.'),
    paymentInstruction: note.describe('Copy the user wording confirming money was actually paid, verbatim in the original language. Do not paraphrase or translate.'),
  }),
  coconut_pay_supplier: tool('Pay existing supplier debt from drawer.', {supplierId: id, amount}),
  coconut_collect_loan: tool('Receive an existing customer loan repayment into the drawer.', {customerId: id, amount}),
  coconut_record_expense: tool('Record cash operating expense once. Wages, purchases and supplier payments have their own tools.', {
    description: note, category: z.enum(['Rent','Electricity','Transport','Labour','Other']), amount,
  }),
  coconut_record_wastage: tool('Deduct wasted stock and record loss at cost.', {
    pid: id, qty: quantity, reason: name,
  }),
  coconut_drawer_movement: tool('Deposit or withdrawal. cash for transfer only, profit for profit withdrawal, income for other income deposit.', {
    direction, amount, reason: note, effect: z.enum(['cash','profit','income']), note: note.optional(),
  }),
  coconut_sale: tool('Record a separate retail sale or hold a new bill. Ask selling price per sale unit. For pieces sold by kg, qty is kg and pcs is also required. Does not change the current cart.', {
    items: z.array(z.strictObject({pid:id, qty:quantity, unitPrice:amount, pcs:count.optional()})).min(1).max(50),
    payment: z.enum(['Cash','Loan']), customerId:id.optional(), discount:money.optional(), hold:z.boolean().optional(),
  }),
  coconut_current_bill: tool('Charge or hold the existing cart exactly once. Use the existing quantities and selling prices. Only override payment, customer or discount when explicitly requested.', {
    action: z.enum(['charge','hold']), payment: z.enum(['Cash','Loan']).optional(), customerId:id.optional(), discount:money.optional(),
  }),
  coconut_return_sale: tool('Return an existing entire bill, restoring stock and reversing its revenue. Only for explicit full returns.', {saleId:id}),
};

export const coconutQueries = new Set(['read_records','get_report','product_report','estimate_price']);

export function parseCoconutCall(input: unknown) {
  const {tool, args} = z.object({tool:z.string(), args:z.unknown()}).parse(input);
  if (!Object.prototype.hasOwnProperty.call(coconutTools, tool)) throw new Error('Unsupported Coconut action.');
  const key = tool as keyof typeof coconutTools;
  return {tool:key, args:coconutTools[key].schema.parse(args)};
}
