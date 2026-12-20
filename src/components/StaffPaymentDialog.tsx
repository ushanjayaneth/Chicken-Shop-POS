import {useState, type FormEvent} from 'react';
import {payrollPaid, staffBalance, type Employee, type Payroll} from '../../shared/staff';
import {usePOS} from '../lib/context';
import {commandId, dateTime, money} from '../lib/format';
import {Modal} from './ui';

export type StaffPayment =
  | {kind: 'account' | 'advance'; employee: Employee}
  | {kind: 'payroll'; employee: Employee; period: string}
  | {kind: 'salary-payment'; payroll: Payroll; partial?: boolean};

export default function StaffPaymentDialog({payment, cashOnly = false, onClose, onSaved}: {
  payment: StaffPayment;
  cashOnly?: boolean;
  onClose: () => void;
  onSaved?: (period: string) => void;
}) {
  const {data, branchId, mutate, notify} = usePOS();
  const entries = data.staffTransactions ?? [];
  const salary = payment.kind === 'salary-payment'
    ? (data.payroll ?? []).find(row => row.id === payment.payroll.id)
    : undefined;
  const employee = payment.kind === 'salary-payment' ? undefined : payment.employee;
  const advance = employee ? Math.max(0, staffBalance(entries, employee.id, 'advance')) : 0;
  const loan = employee ? Math.max(0, staffBalance(entries, employee.id, 'loan')) : 0;
  const outstanding = salary ? Math.max(0, salary.net - payrollPaid(salary, data.payrollPayments ?? [])) : 0;
  const availableCash = data.shifts.find(row => row.branchId === branchId && row.status === 'open')?.expectedCash;
  const [form, setForm] = useState<Record<string, string>>(() => {
    const base = {method:'cash', reference:'', note:''};
    if (payment.kind === 'payroll') return {
      ...base, period:payment.period, baseSalary:String(payment.employee.monthlySalary / 100),
      bonus:'0', otherDeduction:'0', advanceDeduction:'0', loanDeduction:'0', initialPayment:'',
    };
    if (payment.kind === 'salary-payment') return {...base, amount:payment.partial ? '' : String(outstanding / 100)};
    return {...base, account:'advance', direction:'issued', amount:''};
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(commandId);
  const set = (key: string, value: string) => {
    if (error) {
      setError('');
      setRequestId(commandId());
    }
    setForm(previous => ({...previous, [key]:value}));
  };
  const amount = (key: string) => Math.round(Number(form[key] || 0) * 100);
  const field = (label: string, key: string, type = 'text', extra: Record<string, unknown> = {}) =>
    <label className="field"><span>{label}</span><input className="input" aria-label={label} type={type} value={form[key] ?? ''}
      onChange={event => set(key, event.target.value)} {...extra}/></label>;
  const gross = amount('baseSalary') + amount('bonus');
  const net = gross - amount('otherDeduction') - amount('advanceDeduction') - amount('loanDeduction');
  const initialPayment = form.initialPayment === '' ? net : amount('initialPayment');
  const method = cashOnly ? 'cash' : form.method;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || payment.kind === 'salary-payment' && outstanding <= 0) return;
    if (payment.kind === 'payroll') {
      if (!form.period) return setError('Choose a salary period.');
      if (amount('baseSalary') < 0 || amount('bonus') < 0 || amount('otherDeduction') < 0 || amount('advanceDeduction') < 0 || amount('loanDeduction') < 0)
        return setError('Amounts cannot be negative.');
      if (amount('advanceDeduction') > advance) return setError(`Advance recovery exceeds the advance owed (${money(advance)}).`);
      if (amount('loanDeduction') > loan) return setError(`Loan recovery exceeds the loan owed (${money(loan)}).`);
      if (form.initialPayment !== '' && (initialPayment < 0 || initialPayment > Math.max(0, net)))
        return setError(`Pay now must be between ${money(0)} and ${money(Math.max(0, net))}.`);
    } else if (payment.kind === 'salary-payment') {
      if (!(amount('amount') > 0)) return setError('Enter a payment amount greater than zero.');
      if (amount('amount') > outstanding) return setError(`Payment exceeds the outstanding salary balance (${money(outstanding)}).`);
    } else if (!(amount('amount') > 0)) {
      return setError('Enter an amount greater than zero.');
    }
    setBusy(true);
    setError('');
    const entry = {commandId:requestId, branchId, method, reference:form.reference, note:form.note};
    try {
      if (payment.kind === 'payroll') {
        await mutate('/hr/payroll', {
          ...entry, employeeId:payment.employee.id, period:form.period, baseSalary:amount('baseSalary'), bonus:amount('bonus'),
          otherDeduction:amount('otherDeduction'), advanceDeduction:amount('advanceDeduction'), loanDeduction:amount('loanDeduction'),
          initialPayment:form.initialPayment === '' ? undefined : amount('initialPayment'),
        });
        onSaved?.(form.period);
      } else if (payment.kind === 'salary-payment') {
        await mutate(`/hr/payroll/${payment.payroll.id}/payments`, {...entry, amount:amount('amount')});
      } else {
        await mutate('/hr/transactions', {
          ...entry, employeeId:payment.employee.id, amount:amount('amount'),
          account:payment.kind === 'advance' ? 'advance' : form.account,
          direction:payment.kind === 'advance' ? 'issued' : form.direction,
        });
      }
      notify('Staff record saved');
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = payment.kind === 'payroll' ? 'Pay monthly salary' : payment.kind === 'salary-payment'
    ? payment.partial ? 'Pay part of salary' : 'Settle salary balance'
    : payment.kind === 'advance' ? 'Give salary advance' : 'Employee advance / loan';
  const action = payment.kind === 'payroll' ? 'Confirm salary payment' : payment.kind === 'salary-payment'
    ? 'Record payment' : 'Record account entry';
  const subtitle = payment.kind === 'salary-payment' ? `${payment.payroll.employeeName} · ${payment.payroll.period}` : payment.employee.name;

  return <Modal title={title} subtitle={subtitle} onClose={() => busy ? false : onClose()}>
    <form className="staff-form" onSubmit={save} noValidate>
      {cashOnly && <div className="retail-account-balance staff-full"><span>Cash in drawer</span>
        <strong>{availableCash === undefined ? 'No open cash shift' : money(availableCash)}</strong></div>}
      {(payment.kind === 'account' || payment.kind === 'advance') && <>
        <div className="retail-account-balance staff-full"><span>Advance {money(advance)}</span><strong>Loan {money(loan)}</strong></div>
        {payment.kind === 'account' && <>
          <label className="field"><span>Account</span><select className="select" aria-label="Employee account" value={form.account} onChange={event => set('account', event.target.value)}>
            <option value="advance">Salary advance</option><option value="loan">Employee loan</option>
          </select></label>
          <label className="field"><span>Entry</span><select className="select" aria-label="Employee entry" value={form.direction} onChange={event => set('direction', event.target.value)}>
            <option value="issued">Give money to employee</option><option value="repaid">Receive part / full repayment</option>
          </select></label>
        </>}
        {field('Amount (LKR)', 'amount', 'number', {required:true,min:.01,step:.01})}
      </>}
      {payment.kind === 'payroll' && <>
        {field('Salary period', 'period', 'month', {required:true})}
        {field('Base salary (LKR)', 'baseSalary', 'number', {required:true,min:0,step:.01})}
        {field('Bonus / overtime (LKR)', 'bonus', 'number', {required:true,min:0,step:.01})}
        {field(`Advance recovery (LKR) - owing ${(advance / 100).toFixed(2)}`, 'advanceDeduction', 'number', {required:true,min:0,max:advance/100,step:.01})}
        {field(`Loan recovery (LKR) - owing ${(loan / 100).toFixed(2)}`, 'loanDeduction', 'number', {required:true,min:0,max:loan/100,step:.01})}
        {field('Other agreed deduction (LKR)', 'otherDeduction', 'number', {required:true,min:0,step:.01})}
        {field('Pay now (LKR)', 'initialPayment', 'number', {min:0,max:Math.max(0,net)/100,step:.01,placeholder:(Math.max(0,net)/100).toFixed(2)})}
      </>}
      {payment.kind === 'salary-payment' && <>
        <div className="retail-account-balance staff-full"><span>Outstanding salary</span><strong>{money(outstanding)}</strong></div>
        {field('Payment amount (LKR)', 'amount', 'number', {required:true,min:.01,max:outstanding/100,step:.01})}
      </>}
      {!cashOnly && <label className="field"><span>Payment method</span><select className="select" aria-label="Staff payment method" value={form.method} onChange={event => set('method', event.target.value)}>
        <option value="cash">Cash from drawer</option><option value="card">Card</option><option value="qr">QR / Bank</option>
      </select></label>}
      {field('Reference', 'reference', 'text', {maxLength:160})}
      {field('Note', 'note', 'text', {maxLength:500})}
      {payment.kind === 'payroll' && <>
        <div className="retail-account-balance staff-full"><span>Net salary {money(net)}</span><strong>Balance after payment {money(Math.max(0, net-initialPayment))}</strong></div>
        <p className="retail-note staff-full">Leave Pay now blank to pay the net salary in full, or enter 0 to record it for later payment.</p>
      </>}
      {payment.kind === 'salary-payment' && <div className="retail-account-balance staff-full"><span>Balance after payment</span><strong>{money(Math.max(0, outstanding-amount('amount')))}</strong></div>}
      {error && <div className="error-message staff-full" role="alert">{error}</div>}
      <div className="form-actions staff-full"><button className="button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="button button-primary" disabled={busy || payment.kind === 'salary-payment' && outstanding <= 0}>{busy ? 'Saving...' : action}</button></div>
    </form>
    {payment.kind === 'account' && <>
      <h3 className="retail-ledger-title">Employee account history</h3>
      <div className="table-scroll"><table className="data-table"><thead><tr><th>Date</th><th>Entry</th><th>Amount</th></tr></thead><tbody>
        {entries.filter(row => row.employeeId === payment.employee.id).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).map(row => <tr key={row.id}>
          <td>{dateTime(row.createdAt)}</td><td>{row.account} / {row.direction}<small className="staff-subline">{row.method} / {row.note || row.reference}</small></td>
          <td>{row.direction === 'issued' ? '+' : '-'} {money(row.amount)}</td>
        </tr>)}
      </tbody></table></div>
    </>}
  </Modal>;
}
