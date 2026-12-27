import { useEffect, useRef, useState } from 'react';
import { Mic, Send, Sparkles, X } from 'lucide-react';
import { usePOS } from '../lib/context';
import { commandId } from '../lib/format';
import { timeoutSignal } from '../lib/browser-compat';
import '../styles/ai-assistant.css';

interface ProposedAction {
  id: string;
  tool: string;
  title: string;
  summary: string;
  args: Record<string, unknown>;
  status?: 'done' | 'dismissed';
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  actions?: ProposedAction[];
}

type SpeechCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRec(): SpeechCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export default function AiAssistant() {
  const { data, branchId, mutate, notify, refresh } = usePOS();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState<'si-LK' | 'ta-LK' | 'en-US'>('si-LK');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const logRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<InstanceType<SpeechCtor> | null>(null);
  const speechAvailable = typeof window !== 'undefined' && Boolean(getSpeechRec());

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, open, busy]);

  function buildContext() {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
    const branchOrders = data.orders.filter(
      (o) => o.branchId === branchId && o.status !== 'cancelled' && o.createdAt.slice(0, 10) === today,
    );
    const todayRevenue = branchOrders.reduce((s, o) => s + (o.total - o.refunded) / 100, 0);
    const activeShift = data.shifts.find((s) => s.branchId === branchId && s.status === 'open');
    return {
      today,
      branchId,
      branchName: data.branch.name,
      drawerCashLKR: activeShift ? activeShift.expectedCash / 100 : null,
      todaySalesCount: branchOrders.length,
      todayRevenueLKR: todayRevenue,
      inventory: data.inventory
        .filter((i) => i.branchId === branchId)
        .slice(0, 60)
        .map((i) => ({ id: i.id, name: i.name, unit: i.unit, qty: i.quantity, unitCostLKR: i.unitCost / 100 })),
      customers: data.customers
        .slice(0, 50)
        .map((c) => ({ id: c.id, name: c.name, loanBalanceLKR: c.balance / 100 })),
      suppliers: data.suppliers
        .slice(0, 30)
        .map((s) => ({ id: s.id, name: s.name, balanceLKR: s.balance / 100 })),
    };
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    const history = messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: 'user', text: clean }]);
    setInput('');
    setBusy(true);
    try {
      const response = await fetch('/api/ai', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: 'shop', message: clean, history, context: buildContext() }),
        signal: timeoutSignal(25000),
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: string;
        reply?: string;
        actions?: ProposedAction[];
      };
      if (!response.ok) throw new Error(result.error || 'AI request failed.');
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: result.reply || '', actions: result.actions || [] },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: error instanceof Error ? error.message : 'AI service unavailable.' },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction(msgIndex: number, action: ProposedAction) {
    const args = action.args;
    try {
      if (action.tool === 'shop_record_expense') {
        await mutate('/expenses', {
          commandId: commandId(),
          branchId,
          description: String(args.description || '').trim(),
          category: String(args.category || 'Other'),
          amount: Math.round(Number(args.amount) * 100),
          paymentMethod: String(args.paymentMethod || 'cash'),
        });
      } else if (action.tool === 'shop_adjust_stock') {
        await mutate('/inventory/adjust', {
          commandId: commandId(),
          branchId,
          itemId: String(args.itemId),
          quantity: Number(args.quantity),
          reason: String(args.reason || 'AI adjustment'),
        });
      } else if (action.tool === 'shop_record_wastage') {
        await mutate('/inventory/wastage', {
          commandId: commandId(),
          branchId,
          itemId: String(args.itemId),
          quantity: Number(args.quantity),
          reason: String(args.reason || 'Spoiled'),
        });
      } else if (action.tool === 'shop_collect_customer_loan') {
        await mutate(`/customers/${String(args.customerId)}/collections`, {
          commandId: commandId(),
          branchId,
          amount: Math.round(Number(args.amount) * 100),
          method: String(args.method || 'cash'),
          note: String(args.note || ''),
        });
      } else {
        throw new Error('Unsupported AI action.');
      }
      await refresh();
      notify(`${action.title} saved.`);
      setMessages((prev) =>
        prev.map((m, i) =>
          i !== msgIndex
            ? m
            : { ...m, actions: m.actions?.map((a) => (a.id === action.id ? { ...a, status: 'done' } : a)) },
        ),
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save action.', 'error');
    }
  }

  function dismissAction(msgIndex: number, actionId: string) {
    setMessages((prev) =>
      prev.map((m, i) =>
        i !== msgIndex
          ? m
          : { ...m, actions: m.actions?.map((a) => (a.id === actionId ? { ...a, status: 'dismissed' } : a)) },
      ),
    );
  }

  function toggleMic() {
    const Ctor = getSpeechRec();
    if (!Ctor) return;
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {}
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recRef.current = rec;
    setListening(true);
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      setListening(false);
      if (transcript) void send(transcript);
    };
    rec.onerror = () => {
      setListening(false);
      notify('Voice input unavailable or permission denied.', 'error');
    };
    rec.onend = () => setListening(false);
    rec.start();
  }

  return (
    <>
      <button
        type="button"
        className="shop-ai-fab"
        aria-expanded={open}
        aria-label="AI Assistant"
        onClick={() => setOpen((v) => !v)}
      >
        <Sparkles size={16} />
        <span>AI</span>
      </button>
      {open && (
        <section className="shop-ai-drawer" role="dialog" aria-modal="false" aria-label="Shop AI Assistant">
          <header className="shop-ai-head">
            <div>
              <strong>✨ Shop AI</strong>
              <small>සිංහල · Singlish · தமிழ் · English</small>
            </div>
            <div className="shop-ai-head-acts">
              <select aria-label="Voice language" value={lang} onChange={(e) => setLang(e.target.value as typeof lang)}>
                <option value="si-LK">සිංහල</option>
                <option value="ta-LK">தமிழ்</option>
                <option value="en-US">English</option>
              </select>
              <button type="button" className="icon-button" aria-label="Close AI" onClick={() => setOpen(false)}>
                <X size={15} />
              </button>
            </div>
          </header>
          <div className="shop-ai-chips">
            <button type="button" className="shop-ai-chip" onClick={() => void send('අද විකුණුම් සහ ලාභ තත්ත්වය කොහොමද?')}>
              අද විකුණුම්?
            </button>
            <button type="button" className="shop-ai-chip" onClick={() => void send('ණය ගෙවන්න තියෙන customers ලා කවුද?')}>
              ණය ගණන්?
            </button>
            <button type="button" className="shop-ai-chip" onClick={() => void send('අඩුම stock තියෙන items මොනවද?')}>
              අඩු stock?
            </button>
          </div>
          <div className="shop-ai-log" ref={logRef}>
            {messages.length === 0 ? (
              <div className="shop-ai-empty">
                සිංහල, Singlish, දෙමළ හෝ English වලින් අහන්න හෝ කියන්න.
                <br />
                <small>උදා: "අද electricity bill එක රු.3500 cash වලින් දාන්න"</small>
              </div>
            ) : (
              messages.map((m, idx) => (
                <div key={idx} className={`shop-ai-msg ${m.role}`}>
                  <div className="shop-ai-bubble">{m.text}</div>
                  {m.actions?.map((a) => (
                    <div key={a.id} className="shop-ai-action">
                      <div>
                        <strong>{a.title}</strong>
                        <small>{a.summary}</small>
                      </div>
                      <div className="shop-ai-action-btns">
                        {a.status === 'done' ? (
                          <span className="text-mint">✓ Saved</span>
                        ) : a.status === 'dismissed' ? (
                          <span className="muted">Cancelled</span>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="button button-primary button-small"
                              onClick={() => void confirmAction(idx, a)}
                            >
                              Confirm &amp; Save
                            </button>
                            <button
                              type="button"
                              className="button button-ghost button-small"
                              onClick={() => dismissAction(idx, a.id)}
                            >
                              Cancel
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
            {busy && (
              <div className="shop-ai-msg assistant">
                <div className="shop-ai-bubble">සිතමින් පවතී…</div>
              </div>
            )}
          </div>
          <form
            className="shop-ai-form"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            {speechAvailable && (
              <button
                type="button"
                className={`icon-button shop-ai-mic ${listening ? 'listening' : ''}`}
                aria-label="Voice input"
                onClick={toggleMic}
              >
                <Mic size={16} />
              </button>
            )}
            <input
              className="input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Type or speak (සිංහල / Singlish / தமிழ்)…"
              disabled={busy}
            />
            <button type="submit" className="button button-primary" disabled={busy || !input.trim()}>
              <Send size={15} />
            </button>
          </form>
        </section>
      )}
    </>
  );
}
