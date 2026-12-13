import { useState } from 'react';
import { businessDate } from '../../shared/costing';
import { payrollPaid, staffBalance } from '../../shared/staff';
import type { Snapshot } from '../../shared/types';
import { money } from '../lib/format';
import StaffPaymentDialog, {type StaffPayment} from './StaffPaymentDialog';

export default function PayrollAccounting({ data, cashActions = false }: { data: Snapshot; cashActions?: boolean }) {
  const currentMonth = businessDate(data.serverTime).slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [employeeId, setEmployeeId] = useState('');
  const [payment, setPayment] = useState<StaffPayment | null>(null);
  if (!['owner', 'manager', 'accountant'].includes(data.user.role)) return null;

  const rows = (data.payroll ?? [])
    .filter(payroll => payroll.branchId === data.branch.id && payroll.period === month)
    .map(payroll => {
      const paid = payrollPaid(payroll, data.payrollPayments ?? []);
      return { payroll, paid, remaining: payroll.net - paid };
    })
    .sort((a, b) => a.payroll.employeeName.localeCompare(b.payroll.employeeName));
  const totals = rows.reduce((total, { payroll, paid, remaining }) => ({
    gross: total.gross + payroll.gross,
    deductions: total.deductions + payroll.gross - payroll.net,
    paid: total.paid + paid,
    remaining: total.remaining + remaining,
  }), { gross: 0, deductions: 0, paid: 0, remaining: 0 });
  const employees = (data.employees ?? [])
    .filter(employee => employee.branchId === data.branch.id && (employee.active || rows.some(row => row.payroll.employeeId === employee.id && row.remaining > 0)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const employee = employees.find(row => row.id === employeeId) ?? employees[0];
  const salary = rows.find(row => row.payroll.employeeId === employee?.id);
  const advance = employee ? Math.max(0, staffBalance(data.staffTransactions ?? [], employee.id, 'advance')) : 0;
  const branchCash = data.shifts.find(shift => shift.branchId === data.branch.id && shift.status === 'open')?.expectedCash;

  return <section className="panel management-table-panel" aria-label="Employee wages">
    <div className="management-table-toolbar">
      <h2>Employee wages</h2>
      <label className="field">
        <span>Payroll month</span>
        <input className="input" type="month" value={month} onChange={event => setMonth(event.target.value || currentMonth)} />
      </label>
    </div>
    {cashActions && <div className="management-table-toolbar" role="group" aria-label="Staff cash payments">
      {employee ? <>
        <label className="field">
          <span>Employee</span>
          <select className="select" value={employee.id} onChange={event => setEmployeeId(event.target.value)}>
            {employees.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <div>
          <p className="cloud-note">{branchCash === undefined ? 'Open a cash shift to make a payment.' : `Cash in drawer ${money(branchCash)}`}</p>
          <p className="cloud-note">Advance to recover {money(advance)}{salary && ` · Salary due ${money(salary.remaining)}`}</p>
        </div>
        <div className="staff-actions">
          {employee.active && <button className="button button-small" onClick={() => setPayment({kind:'advance',employee})}>Give advance</button>}
          {!salary && employee.active && <button className="button button-small button-primary" onClick={() => setPayment({kind:'payroll',employee,period:month})}>Pay salary</button>}
          {salary && salary.remaining > 0 && <>
            <button className="button button-small" onClick={() => setPayment({kind:'salary-payment',payroll:salary.payroll,partial:true})}>Pay part</button>
            <button className="button button-small button-primary" onClick={() => setPayment({kind:'salary-payment',payroll:salary.payroll})}>Settle balance</button>
          </>}
        </div>
      </> : <p className="cloud-note">Add an employee in Staff & payroll to make a payment.</p>}
    </div>}
    <div className="table-scroll">
      <table className="data-table">
        <thead><tr><th>Employee</th><th>Gross salary</th><th>Deductions</th><th>Total paid</th><th>Remaining to pay</th></tr></thead>
        <tbody>
          {rows.map(({ payroll, paid, remaining }) => <tr key={payroll.id}>
            <td><strong>{payroll.employeeName}</strong></td>
            <td>{money(payroll.gross)}</td>
            <td>{money(payroll.gross - payroll.net)}</td>
            <td>{money(paid)}</td>
            <td className={remaining > 0 ? 'text-amber' : undefined}>{money(remaining)}</td>
          </tr>)}
          {rows.length === 0 && <tr><td colSpan={5}>No salaries recorded for this month.</td></tr>}
        </tbody>
        {rows.length > 0 && <tfoot><tr>
          <th scope="row">Total</th>
          <td>{money(totals.gross)}</td>
          <td>{money(totals.deductions)}</td>
          <td>{money(totals.paid)}</td>
          <td>{money(totals.remaining)}</td>
        </tr></tfoot>}
      </table>
    </div>
    {payment && <StaffPaymentDialog payment={payment} cashOnly onClose={() => setPayment(null)} onSaved={setMonth}/>}
  </section>;
}
