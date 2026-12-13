import { useState } from 'react';
import { businessDate } from '../../shared/costing';
import { payrollPaid } from '../../shared/staff';
import type { Snapshot } from '../../shared/types';
import { money } from '../lib/format';

export default function PayrollAccounting({ data }: { data: Snapshot }) {
  const currentMonth = businessDate(data.serverTime).slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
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

  return <section className="panel management-table-panel" aria-label="Employee wages">
    <div className="management-table-toolbar">
      <h2>Employee wages</h2>
      <label className="field">
        <span>Payroll month</span>
        <input className="input" type="month" value={month} onChange={event => setMonth(event.target.value || currentMonth)} />
      </label>
    </div>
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
  </section>;
}
