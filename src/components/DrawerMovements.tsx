import {ArrowDownToLine, ArrowUpFromLine, Banknote, Wallet} from 'lucide-react';
import {useRef, useState, type FormEvent} from 'react';
import {drawerProfitRoles, drawerProfitWithdrawal, type DrawerMovement} from '../../shared/drawer-movements';
import {usePOS} from '../lib/context';
import {commandId, dateTime, money} from '../lib/format';
import {Modal} from './ui';
import './drawer-movements.css';

type Direction = DrawerMovement['direction'];
type Purpose = DrawerMovement['purpose'];

export default function DrawerMovements({translate}: {
  translate?: (message: string) => string;
}) {
  const tr = translate ?? ((message: string) => message);
  const {data, branchId, mutate, notify} = usePOS();
  const shift = data.shifts.find(row => row.branchId === branchId && row.status === 'open');
  const history = (data.drawerMovements ?? []).filter(row => row.branchId === branchId);
  const [dialog, setDialog] = useState<{direction: Direction; shiftId: string; purpose?: Purpose} | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<{key: string; commandId: string} | null>(null);
  const submitting = useRef(false);

  function open(direction: Direction, purpose?: Purpose) {
    if (!shift) return;
    pending.current = null;
    setAmount('');
    setReason('');
    setNote('');
    setError('');
    setDialog({direction, shiftId: shift.id, purpose});
  }

  function close() {
    if (!submitting.current) setDialog(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || submitting.current) return;
    const reasonText = reason.trim();
    const noteText = note.trim();
    const amountMinor = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 1_000_000_000) {
      setError(tr('Enter an amount from Rs. 0.01 to Rs. 10,000,000.00.'));
      return;
    }
    if (!reasonText) {
      setError(tr('Enter the reason for this cash movement.'));
      return;
    }
    // Keep the same command ID when retrying the same entry after a failed request.
    const details = {
      direction: dialog.direction, amount: amountMinor, reason: reasonText,
      ...(noteText && {note: noteText}),
      ...(dialog.purpose && {purpose: dialog.purpose}),
    };
    const key = JSON.stringify([dialog.shiftId, details]);
    if (pending.current?.key !== key) pending.current = {key, commandId: commandId()};
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await mutate(`/shifts/${dialog.shiftId}/drawer-movements`, {
        commandId: pending.current.commandId, ...details,
      });
      notify(tr(dialog.purpose ? 'Profit withdrawal recorded.' : dialog.direction === 'in' ? 'Cash deposit recorded.' : 'Cash withdrawal recorded.'));
      setDialog(null);
    } catch (cause) {
      setError(tr(cause instanceof Error ? cause.message : 'Unable to save this cash movement.'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const depositing = dialog?.direction === 'in';
  const fromProfit = dialog?.purpose === drawerProfitWithdrawal;
  return (
    <section className="panel cash-drawer-movements" aria-label={tr('Cash drawer movements')}>
      <div className="cash-drawer-movement-header">
        <div className="cash-drawer-movement-title">
          <Banknote size={22} aria-hidden="true" />
          <div>
            <h2>{tr('Cash drawer movements')}</h2>
            <p>{shift ? tr('Expected drawer cash') : tr('Open a cash shift to record cash movements.')}
              {shift && <strong aria-live="polite">{money(shift.expectedCash)}</strong>}
            </p>
          </div>
        </div>
        <div className="cash-drawer-movement-actions">
          <button type="button" className="button button-ghost" onClick={() => open('out')} disabled={!shift}>
            <ArrowUpFromLine size={16} />{tr('Withdraw cash')}
          </button>
          {drawerProfitRoles.includes(data.user.role) &&
            <button type="button" className="button button-ghost" onClick={() => open('out', drawerProfitWithdrawal)} disabled={!shift}>
              <Wallet size={16} />{tr('Withdraw from profit')}
            </button>}
          <button type="button" className="button button-primary" onClick={() => open('in')} disabled={!shift}>
            <ArrowDownToLine size={16} />{tr('Deposit cash')}
          </button>
        </div>
      </div>
      {history.length > 0 && <div className="table-scroll cash-drawer-movement-history" tabIndex={0} aria-label={tr('Cash movement history')}>
        <table className="data-table">
          <thead><tr><th>{tr('Date & time')}</th><th>{tr('Cash movement')}</th><th>{tr('Reason')}</th><th>{tr('Note')}</th><th>{tr('Amount')}</th></tr></thead>
          <tbody>{history.map(row => <tr key={row.id}>
            <td>{dateTime(row.createdAt)}</td>
            <td>{tr(row.purpose ? 'Profit withdrawal' : row.direction === 'in' ? 'Deposit' : 'Withdrawal')}</td>
            <td className="cash-drawer-movement-text">{row.reason}</td>
            <td className="cash-drawer-movement-text">{row.note || '—'}</td>
            <td className={row.direction === 'in' ? 'text-mint' : 'text-amber'}>
              {row.direction === 'in' ? '+' : '−'} {money(row.amount)}
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
      {dialog && <Modal title={tr(fromProfit ? 'Withdraw from profit' : depositing ? 'Deposit cash' : 'Withdraw cash')}
        subtitle={fromProfit ? tr('Record cash taken from the drawer as an owner withdrawal.') : undefined} onClose={close}>
        <form className="cash-drawer-movement-form" onSubmit={submit} aria-busy={busy}>
          <label className="field">
            <span>{tr('Amount (LKR)')}</span>
            <input className="input" type="number" inputMode="decimal" min="0.01" max="10000000" step="0.01" required
              autoComplete="off" value={amount} onChange={event => setAmount(event.target.value)} disabled={busy} />
          </label>
          <label className="field">
            <span>{tr('Reason')}</span>
            <textarea className="input" rows={2} maxLength={500} required value={reason}
              onChange={event => setReason(event.target.value)} disabled={busy} />
          </label>
          <label className="field">
            <span>{tr('Note (optional)')}</span>
            <textarea className="input" rows={2} maxLength={500} value={note}
              onChange={event => setNote(event.target.value)} disabled={busy} />
          </label>
          {error && <div className="error-message" role="alert">{error}</div>}
          <div className="form-actions">
            <button type="button" className="button button-ghost" disabled={busy} onClick={close}>{tr('Cancel')}</button>
            <button className="button button-primary" disabled={busy}>
              {tr(busy ? 'Saving…' : fromProfit ? 'Record profit withdrawal' : depositing ? 'Record deposit' : 'Record withdrawal')}
            </button>
          </div>
        </form>
      </Modal>}
    </section>
  );
}
