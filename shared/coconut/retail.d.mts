interface WorkerEntry {
  id: string;
  sid: string;
  d: string;
  ts: number;
  amt: number;
  kind?: 'advance' | 'settlement';
  rawPid?: string;
  outPid?: string;
  huskPid?: string;
  rawCost?: number;
  huskCosted?: boolean;
}

interface WageLedger {
  at: Record<string, Record<string, { w: number }>>;
  hk: WorkerEntry[];
  wp: WorkerEntry[];
}

interface RetailExpense {
  id: string;
  ts: number;
  d: string;
  cat: string;
  amt: number;
  staffPayment?: true;
  huskingSettlement?: true;
  payrollDate?: string;
}

interface RetailSaleItem {
  pid?: string;
  n?: string;
  u?: string;
  q: number;
  pr: number;
  cost: number;
  pcs?: number;
}

interface RetailSale {
  items: RetailSaleItem[];
  disc: number;
  pay?: 'Cash' | 'Loan';
  ret?: 1;
}

interface RetailProduct {
  id: string;
  n: string;
  cat: string;
  u: 'pcs' | 'kg' | 'L' | 'bundle';
  sellU?: 'pcs' | 'kg' | 'L' | 'bundle';
  role?: 'unhusked' | 'dehusked' | 'husk' | 'large' | 'small' | 'dc';
  cost: number;
  stock: number;
}

interface RetailWaste {
  id: string;
  ts: number;
  pid: string;
  n: string;
  q: number;
  v: number;
  r: string;
  m: string;
}

interface RetailSortBatch {
  id: string;
  ts: number;
  d: string;
  srcPid: string;
  total: number;
  outputs: { pid: string; q: number }[];
  waste: number;
  wasteReason?: string;
  note?: string;
}

interface RetailState extends WageLedger {
  branding: {name:string; logo:string; icon:string} | null;
  p: RetailProduct[];
  w: RetailWaste[];
  sr: RetailSortBatch[];
  ex: RetailExpense[];
  st: { id: string; n: string; dw?: number; hr?: number }[];
  s: RetailSale[];
  rp: { a: number }[];
  dr: { t: 'in' | 'out'; amt: number; eff: 'cash' | 'profit' | 'income' }[];
  pu: { paid: boolean; q: number; c: number }[];
  sp: { a: number }[];
}

export function roundMoney(value: number): number;
export function roundQuantity(value: number): number;
export function retailView(snapshot: Record<string, unknown>): RetailState;
export function retailSaleTotals(sale: Pick<RetailSale, 'items' | 'disc'>): { r: number; c: number; p: number };
export function retailSaleLines(sale: Pick<RetailSale, 'items' | 'disc'>): {
  beforeDiscount: number; discount: number; revenue: number; cost: number; grossProfit: number;
}[];
export function retailPeriod(state: RetailState, from: string, to: string, day: (timestamp: number) => string): {
  r: number; c: number; n: number; g: number; w: number; x: number; hkPaid: number; oi: number; net: number;
  by: { Cash: number; Loan: number }; expenses: RetailExpense[]; huskingPayments: RetailExpense[];
  cashIn: number; cashOut: number; cashMovement: number; discount: number; returns: number;
  lossBills: number; lossOnBills: number; zeroCostLines: number;
};
export function retailWageBalance(state: WageLedger, workerId: string, asOf?: string, from?: string): { earned: number; paid: number; balance: number };
export function retailExpenses(state: Pick<RetailState, 'wp' | 'ex' | 'st' | 'at' | 'hk'>): RetailExpense[];
export function retailHuskingPayments(state: Pick<RetailState, 'wp' | 'ex' | 'st' | 'at' | 'hk'>): RetailExpense[];
export function retailDrawer(state: RetailState): Record<'cs' | 'rp' | 'di' | 'pu' | 'sp' | 'ex' | 'dc' | 'bal', number>;
