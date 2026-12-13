interface WorkerEntry {
  id: string;
  sid: string;
  d: string;
  ts: number;
  amt: number;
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
  payrollDate?: string;
}

interface RetailSale {
  items: { q: number; pr: number; cost: number }[];
  disc: number;
  pay: 'Cash' | 'Loan';
  ret?: 1;
}

interface RetailState extends WageLedger {
  ex: RetailExpense[];
  st: { id: string; n: string }[];
  s: RetailSale[];
  rp: { a: number }[];
  dr: { t: 'in' | 'out'; amt: number; eff: 'cash' | 'profit' | 'income' }[];
  pu: { paid: boolean; q: number; c: number }[];
  sp: { a: number }[];
}

export function retailView(snapshot: Record<string, unknown>): RetailState;
export function retailWageBalance(state: WageLedger, workerId: string, asOf?: string, from?: string): { earned: number; paid: number; balance: number };
export function retailExpenses(state: Pick<RetailState, 'wp' | 'ex' | 'st'>): RetailExpense[];
export function retailDrawer(state: RetailState): Record<'cs' | 'rp' | 'di' | 'pu' | 'sp' | 'ex' | 'dc' | 'bal', number>;
