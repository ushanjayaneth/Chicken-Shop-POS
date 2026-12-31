import { timeoutSignal, anySignal } from "../lib/browser-compat";
import { parseCoconutCall } from "../../shared/coconut/ai";

const escapeText = value => String(value ?? "").replace(/[&<>"]/g, c =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;"})[c]);
const bubbleText = message => {
  const text = escapeText(message.text);
  return message.role === "assistant" ? text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>") : text;
};

// Show the original figures alongside the model's explanation. The model never
// supplies the displayed totals or markup for these expandable calculations.
function calculationCards(observations) {
  const cards = [];
  const rs = value => "Rs. " + value.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4});
  const result = value => (value < 0 ? "loss " : "profit ") + rs(Math.abs(value));
  for (const {call, result:r} of observations) {
    if (!r || r.error) continue;
    const dates = r.from === r.to ? r.from : (r.from || "…")+" – "+(r.to || "…");
    if (call.tool === "get_report") {
      cards.push({title:dates+" · Net "+result(r.netProfit), lines:[
        "Sales "+rs(r.revenue), "Cost of goods "+rs(r.costOfGoods),
        "Gross "+result(r.grossProfit), "Wastage "+rs(r.wastage), "Expenses "+rs(r.expenses),
        "Other income "+rs(r.otherIncome), "Cash movement "+rs(r.cashMovement),
        r.zeroCostLines > 0 && "Items with zero recorded cost "+r.zeroCostLines,
      ]});
    } else if (call.tool === "estimate_price") {
      cards.push({title:["Estimate",r.name,r.qty+" "+r.sellUnit,r.profit != null && result(r.profit)].filter(Boolean).join(" · "),lines:[
        "Cost "+r.stockUsed+" "+r.stockUnit+" × "+rs(r.unitCost)+" = "+rs(r.goodsCost),
        r.extraCost > 0 && "Extra costs "+rs(r.extraCost),
        r.discount > 0 && "Discount "+rs(r.discount),
        r.unitPrice != null && "Sale price "+rs(r.unitPrice)+"/"+r.sellUnit,
        r.revenue != null && "Revenue "+rs(r.revenue),
        "Break-even "+rs(r.breakEvenUnitPrice)+"/"+r.sellUnit,
        r.targetUnitPrice != null && "Target price "+rs(r.targetUnitPrice)+"/"+r.sellUnit+" · "+result(r.profitAtTarget),
        r.shortBy > 0 && "Stock shortfall "+r.shortBy+" "+r.stockUnit,
      ]});
    } else if (call.tool === "product_report" && r.rows.length) {
      cards.push({title:[dates,"Product prices and profit", r.more && "More records available"].filter(Boolean).join(" · "),
        lines:r.rows.map(p => [
          p.name, "Current cost "+rs(p.currentUnitCost)+"/"+p.stockUnit,
          p.lastBuy && "Last purchase "+rs(p.lastBuy.unitPrice)+"/"+p.lastBuy.unit,
          p.lastSale && "Last sale "+rs(p.lastSale.unitPrice)+"/"+p.lastSale.unit,
          p.averageNetSale != null && "Average after discounts "+rs(p.averageNetSale)+"/"+p.sellUnit,
          p.lastSale && "Gross "+result(p.grossProfit), p.wastageLoss > 0 && "Wastage "+rs(p.wastageLoss),
          p.zeroCostLines > 0 && "Items with zero recorded cost "+p.zeroCostLines,
        ].filter(Boolean).join(" · "))});
    }
  }
  return cards;
}

function historyFor(messages) {
  return messages.slice(-16).map(m => {
    const details = m.plan ? "\n[" + m.plan.status + "] " +
      m.plan.steps.map(step => step.title + " " + step.detail).join(" | ") : "";
    const guides = (m.links || []).map(link => [link.label,...link.steps].join(" → ")).join("\n");
    return {role:m.role, text:[m.text, details, guides].filter(Boolean).join("\n").slice(0,6000)};
  });
}

const orderedSteps = steps => steps.length
  ? `<ol>${steps.map(step => `<li>${escapeText(step)}</li>`).join("")}</ol>` : "";

export function createCoconutAi({getBooks, shortcut}) {
  const toggle = document.querySelector("#ccAiToggle");
  const root = document.querySelector("#ccAiPanel");
  root.innerHTML = `
    <header class="cc-ai-head">
      <strong>Forma AI</strong>
      <div class="cc-ai-head-acts">
        <button type="button" class="g" id="ccAiClear" title="New conversation" aria-label="New conversation">＋</button>
        <button type="button" id="ccAiClose" class="g" aria-label="Close Forma AI"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
      </div>
    </header>
    <div class="cc-ai-log" id="ccAiLog" role="log" aria-live="polite"></div>
    <form class="cc-ai-form" id="ccAiForm">
      <textarea id="ccAiInput" maxlength="4000" rows="1" aria-label="Message" placeholder="Send message"></textarea>
      <button type="submit" class="b" id="ccAiSend" aria-label="Send message">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>
      </button>
    </form>`;
  const find = selector => root.querySelector(selector);
  const log = find("#ccAiLog"), input = find("#ccAiInput");
  const messages = [];
  let busy = "";
  let request = null;
  let guide = null;

  function renderGuide(screen) {
    const view = document.querySelector("#v");
    const modal = view.querySelector(".md");
    if (modal && !modal.querySelector(".cc-ai-help")) {
      const help = document.createElement("button");
      help.type = "button";
      help.className = "g cc-ai-help";
      help.textContent = "Forma AI";
      help.addEventListener("click", () => show(true));
      modal.prepend(help);
    }
    if (!guide) return;
    const link = guide.links.find(item => item.screen === screen && item.steps.length);
    if (!link) {
      guide.element.remove();
      guide = null;
      return;
    }
    const el = guide.element;
    if (guide.current !== link) {
      guide.current = link;
      el.innerHTML = `<details open><summary>Forma AI · ${escapeText(link.label)}</summary>
        ${orderedSteps(link.steps)}</details><button type="button" class="x" aria-label="Dismiss guide">×</button>`;
      el.querySelector("button").onclick = () => { el.remove(); guide = null; };
      const next = guide.links[guide.links.indexOf(link)+1];
      if (next) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "g";
        btn.textContent = "→ "+next.label;
        btn.onclick = () => next.open();
        el.querySelector("details").append(btn);
      }
    }
    (modal || view).prepend(el);
  }

  function render() {
    root.classList.toggle("cc-ai-start", messages.length === 0);
    if (!root.hidden) resizeInput();
    input.disabled = !!busy;
    find("#ccAiSend").disabled = !!busy;
    find("#ccAiClear").disabled = !!busy;
    log.innerHTML = messages.length ? messages.map((message,index) => {
      const plan = message.plan;
      return `<div class="cc-ai-msg ${message.role}" data-index="${index}">
        ${message.text ? `<div class="cc-ai-bubble" dir="auto">${bubbleText(message)}</div>` : ""}
        ${(message.cards || []).map(card => `<details class="cc-ai-numbers">
          <summary>${escapeText(card.title)}</summary>
          ${card.lines.filter(Boolean).map(line => `<div>${escapeText(line)}</div>`).join("")}
        </details>`).join("")}
        ${plan ? `<div class="cc-ai-action">
          <ol>${plan.steps.map(step => `<li><strong>${escapeText(step.title)}</strong><small>${escapeText(step.detail)}</small></li>`).join("")}</ol>
          ${plan.cashChange ? `<small>Drawer · ${escapeText(plan.cashChange)}</small>` : ""}
          ${plan.status === "pending" ? `<div class="cc-ai-action-btns">
            <button type="button" class="b cc-ai-confirm" ${busy ? "disabled" : ""}>Confirm &amp; Save</button>
            <button type="button" class="g cc-ai-dismiss" ${busy ? "disabled" : ""}>Cancel</button>
          </div>` : `<strong class="cc-ai-status">${escapeText(plan.status)}</strong>`}
        </div>` : ""}
        ${(message.links || []).map((link,i) => `<div class="cc-ai-instructions">
          <button type="button" data-link="${i}" class="g cc-ai-link">↗ ${escapeText(link.label)}</button>
          ${orderedSteps(link.steps)}
        </div>`).join("")}
      </div>`;
    }).join("") : "";
    if (busy) log.insertAdjacentHTML("beforeend", `<div class="cc-ai-typing" role="status">${escapeText(busy)}</div>`);
    const last = log.lastElementChild;
    log.scrollTop = last && last.offsetHeight > log.clientHeight
      ? log.scrollHeight - last.offsetHeight - 20 : log.scrollHeight;
  }

  function show(open) {
    toggle.setAttribute("aria-expanded", String(open));
    root.hidden = !open;
    if (open) {
      render();
      input.focus({preventScroll:true});
    } else {
      request?.abort();
      (document.querySelector("#v .md .cc-ai-help") || toggle).focus({preventScroll:true});
    }
  }
  function finish(plan,status) {
    plan.status = status;
    // Release the private copy of the workspace, keeping only the visible result.
    delete plan.commit;
  }

  log.addEventListener("click", async event => {
    if (busy) return;
    const row = event.target.closest("[data-index]");
    const message = row && messages[Number(row.dataset.index)];
    if (!message) return;
    const shortcutButton = event.target.closest(".cc-ai-link");
    if (shortcutButton) {
      const link = message.links[Number(shortcutButton.dataset.link)];
      if (!link.open()) return;
      show(false);
      guide?.element.remove();
      guide = null;
      if (link.steps.length) {
        const element = document.createElement("aside");
        element.className = "cc-ai-guide";
        guide = {element, links:message.links};
        renderGuide(link.screen);
        element.scrollIntoView({block:"nearest"});
      }
      return;
    }
    const {plan} = message;
    if (plan?.status !== "pending") return;
    if (event.target.closest(".cc-ai-dismiss")) {
      finish(plan,"Cancelled");
      render();
      input.focus();
    } else if (event.target.closest(".cc-ai-confirm")) {
      busy = "Saving…";
      render();
      try {
        await plan.commit();
        finish(plan,"✓ Saved");
      } catch (error) {
        finish(plan,"Not saved · " + error.message);
      } finally {
        busy = "";
        render();
      }
    }
  });

  async function ask(text, history, signal) {
    const {context,query,prepare} = getBooks();
    const observations = [];
    const seen = new Set();
    function calculatedAnswer() {
      const cards = calculationCards(observations);
      if (cards.length) return {
        text:"The full reply was unavailable. Review the partial results below. No changes were saved.",
        cards,
      };
    }
    for (let round = 0; round < 5; round++) {
      const body = JSON.stringify({workspace:"coconut", message:text, history, context, observations});
      if (new Blob([body]).size > 680000)
        throw new Error("Too many records. Try a shorter date range.");
      let data;
      try {
        const response = await fetch("/api/ai", {
          method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"},
          body, signal:anySignal([signal,timeoutSignal(45000)]),
        });
        data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error || "Forma AI is unavailable.");
      } catch (error) {
        if (signal.aborted) return;
        const partial = calculatedAnswer();
        if (partial) return partial;
        throw error;
      }
      if (signal.aborted) return;
      if (data.queries?.length) {
        busy = "Checking records…";
        render();
        const requests = data.queries.map(parseCoconutCall);
        const key = JSON.stringify(requests);
        if (seen.has(key)) break;
        seen.add(key);
        for (const call of requests) observations.push({call, result:query(call)});
        continue;
      }
      const calls = (data.actions || []).map(parseCoconutCall);
      const writes = calls.filter(call => call.tool !== "open_screen");
      try {
        const links = calls.filter(call => call.tool === "open_screen").map(call => shortcut(call.args));
        if (writes.length) {
          const userMessages = [];
          for (const m of messages.slice(-17).reverse()) {
            if (m.plan && !m.plan.status.startsWith("Replaced")) break;
            if (m.role === "user") userMessages.push(m.text);
          }
          const plan = {...prepare(writes, userMessages), status:"pending"};
          return {text:data.reply || "Save these changes? You can edit the request before confirming.", plan};
        }
        if (data.reply || links.length) return {text:data.reply, links, cards:calculationCards(observations)};
        break;
      } catch (error) {
        // Let the model explain a business rule or ask for missing facts, without writing anything.
        if (round >= 3) throw error;
        observations.push({rejectedPlan:calls, reason:error.message, saved:false});
        busy = "Checking details…";
        render();
      }
    }
    const partial = calculatedAnswer();
    if (partial) return partial;
    throw new Error("I couldn't verify the answer. Please add a little more detail.");
  }

  async function send() {
    const text = input.value.trim();
    if (busy || !text) return;
    const history = historyFor(messages);
    const previous = messages[messages.length - 1]?.plan;
    if (previous?.status === "pending") finish(previous,"Replaced · Not saved");
    messages.push({role:"user", text});
    input.value = "";
    busy = "Thinking…";
    render();
    request = new AbortController();
    try {
      const result = await ask(text,history,request.signal);
      if (result) messages.push({role:"assistant", ...result});
      else throw new Error("Cancelled");
    } catch (error) {
      const stopped = request.signal.aborted;
      const offline = navigator.onLine === false;
      const reason = stopped ? "Cancelled" : offline ? "Connect to the internet to use Forma AI." :
        error.name === "TimeoutError" ? "The request timed out. Please try again." : error.message;
      messages.push({role:"assistant", text:reason});
      input.value = text;
    } finally {
      request = null;
      busy = "";
      render();
      if (!root.hidden) input.focus({preventScroll:true});
    }
  }

  function resizeInput() {
    input.style.height = "auto";
    input.style.height = Math.min(120, input.scrollHeight + 2) + "px";
  }
  input.addEventListener("input", resizeInput);
  toggle.hidden = false;
  toggle.addEventListener("click", () => show(root.hidden));
  find("#ccAiClose").addEventListener("click", () => show(false));
  find("#ccAiClear").addEventListener("click", () => {
    messages.length = 0;
    guide?.element.remove();
    guide = null;
    input.value = "";
    render();
    input.focus();
  });
  find("#ccAiForm").addEventListener("submit", event => { event.preventDefault(); void send(); });
  root.addEventListener("keydown", event => {
    if (event.key === "Escape") show(false);
    if (event.target === input && event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  });
  return {close:() => show(false), renderGuide};
}
