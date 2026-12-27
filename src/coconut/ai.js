import { timeoutSignal } from "../lib/browser-compat";

const esc = (s) =>
  String(s == null ? "" : s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const SpeechRec =
  typeof window !== "undefined"
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null;

export function createCoconutAi({ getContext, onConfirmAction, onToast }) {
  let open = false;
  let busy = false;
  let listening = false;
  let lang = "si-LK";
  let recognition = null;
  const messages = [];

  const root = document.createElement("div");
  root.id = "ccAiRoot";
  document.body.appendChild(root);

  function render() {
    root.innerHTML = `
      <button type="button" id="ccAiFab" class="cc-ai-fab" aria-expanded="${open}" aria-label="AI Assistant" title="AI Assistant (සිංහල / தமிழ் / English)">
        <span aria-hidden="true">✨</span><span>AI</span>
      </button>
      ${
        open
          ? `<section class="cc-ai-drawer" role="dialog" aria-modal="false" aria-label="Coconut AI Assistant">
              <header class="cc-ai-head">
                <div>
                  <strong>✨ Coconut AI</strong>
                  <small>සිංහල · Singlish · தமிழ் · English</small>
                </div>
                <div class="cc-ai-head-acts">
                  <select id="ccAiLang" aria-label="Voice language">
                    <option value="si-LK"${lang === "si-LK" ? " selected" : ""}>සිංහල</option>
                    <option value="ta-LK"${lang === "ta-LK" ? " selected" : ""}>தமிழ்</option>
                    <option value="en-US"${lang === "en-US" ? " selected" : ""}>English</option>
                  </select>
                  <button type="button" id="ccAiClose" class="x" aria-label="Close AI">×</button>
                </div>
              </header>
              <div class="cc-ai-chips">
                <button type="button" class="cc-ai-chip" data-q="අද ලාභය සහ ආදායම කීයද?">අද ලාභය?</button>
                <button type="button" class="cc-ai-chip" data-q="සේවකයින්ට ගෙවන්න ඉතිරි පඩි කීයද?">පඩි ඉතිරි?</button>
                <button type="button" class="cc-ai-chip" data-q="දැනට තියෙන පොල් තොගය කොච්චරද?">පොල් තොග?</button>
              </div>
              <div class="cc-ai-log" id="ccAiLog">
                ${
                  messages.length === 0
                    ? `<div class="cc-ai-empty">ඕනෑම දෙයක් සිංහලෙන්, Singlish, දෙමළෙන් හෝ English වලින් අහන්න හෝ කියන්න.<br><small>උදා: "අද කමල් පොල් 500ක් ලෙලි ගැහුවා, රු.200ක් දුන්නා"</small></div>`
                    : messages
                        .map((m, idx) => {
                          const acts = (m.actions || [])
                            .map(
                              (a) => `<div class="cc-ai-action ${a.status || ""}">
                                <div><strong>${esc(a.title)}</strong><small>${esc(a.summary)}</small></div>
                                <div class="cc-ai-action-btns">
                                  ${
                                    a.status === "done"
                                      ? `<span class="cc-ai-badge ok">✓ Saved</span>`
                                      : a.status === "dismissed"
                                        ? `<span class="cc-ai-badge">Cancelled</span>`
                                        : `<button type="button" class="b cc-ai-confirm" data-midx="${idx}" data-aid="${esc(a.id)}">Confirm &amp; Save</button>
                                           <button type="button" class="g cc-ai-dismiss" data-midx="${idx}" data-aid="${esc(a.id)}">Cancel</button>`
                                  }
                                </div>
                              </div>`,
                            )
                            .join("");
                          return `<div class="cc-ai-msg ${m.role}">
                            <div class="cc-ai-bubble">${esc(m.text).replace(/\n/g, "<br>")}</div>
                            ${acts}
                          </div>`;
                        })
                        .join("")
                }
                ${busy ? `<div class="cc-ai-msg assistant"><div class="cc-ai-bubble cc-ai-typing">සිතමින් පවතී…</div></div>` : ""}
              </div>
              <form class="cc-ai-form" id="ccAiForm">
                ${
                  SpeechRec
                    ? `<button type="button" id="ccAiMic" class="g cc-ai-mic ${listening ? "listening" : ""}" aria-label="Voice input" title="Speak">🎤</button>`
                    : ""
                }
                <input id="ccAiInput" type="text" placeholder="Type or speak (සිංහල / Singlish / தமிழ்)…" autocomplete="off" ${busy ? "disabled" : ""}>
                <button type="submit" class="b" ${busy ? "disabled" : ""}>Send</button>
              </form>
            </section>`
          : ""
      }
    `;

    root.querySelector("#ccAiFab")?.addEventListener("click", () => {
      open = !open;
      render();
      if (open) root.querySelector("#ccAiInput")?.focus();
    });
    root.querySelector("#ccAiClose")?.addEventListener("click", () => {
      open = false;
      stopMic();
      render();
    });
    root.querySelector("#ccAiLang")?.addEventListener("change", (e) => {
      lang = e.target.value;
    });
    root.querySelectorAll(".cc-ai-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        void send(btn.getAttribute("data-q"));
      });
    });
    root.querySelector("#ccAiForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = root.querySelector("#ccAiInput");
      const text = input?.value?.trim();
      if (text) void send(text);
    });
    root.querySelector("#ccAiMic")?.addEventListener("click", toggleMic);
    root.querySelectorAll(".cc-ai-confirm").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const midx = Number(btn.getAttribute("data-midx"));
        const aid = btn.getAttribute("data-aid");
        const act = messages[midx]?.actions?.find((a) => a.id === aid);
        if (!act || act.status) return;
        btn.disabled = true;
        try {
          await onConfirmAction(act);
          act.status = "done";
        } catch (err) {
          onToast?.(err.message || "Could not save action");
        }
        render();
      });
    });
    root.querySelectorAll(".cc-ai-dismiss").forEach((btn) => {
      btn.addEventListener("click", () => {
        const midx = Number(btn.getAttribute("data-midx"));
        const aid = btn.getAttribute("data-aid");
        const act = messages[midx]?.actions?.find((a) => a.id === aid);
        if (act) act.status = "dismissed";
        render();
      });
    });

    const log = root.querySelector("#ccAiLog");
    if (log) log.scrollTop = log.scrollHeight;
  }

  function stopMic() {
    if (recognition) {
      try {
        recognition.stop();
      } catch {}
      recognition = null;
    }
    listening = false;
  }

  function toggleMic() {
    if (!SpeechRec) return;
    if (listening) {
      stopMic();
      render();
      return;
    }
    const rec = new SpeechRec();
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    listening = true;
    recognition = rec;
    render();
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      stopMic();
      if (transcript) void send(transcript);
      else render();
    };
    rec.onerror = () => {
      stopMic();
      onToast?.("Voice input unavailable or permission denied.");
      render();
    };
    rec.onend = () => {
      if (listening) {
        stopMic();
        render();
      }
    };
    rec.start();
  }

  async function send(text) {
    if (busy || !text) return;
    const history = messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));
    messages.push({ role: "user", text });
    busy = true;
    render();
    try {
      const response = await fetch("/api/ai", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace: "coconut",
          message: text,
          history,
          context: getContext(),
        }),
        signal: timeoutSignal(25000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "AI request failed.");
      messages.push({
        role: "assistant",
        text: data.reply || "",
        actions: Array.isArray(data.actions) ? data.actions : [],
      });
    } catch (error) {
      messages.push({
        role: "assistant",
        text: error.message || "AI service is unavailable right now.",
        actions: [],
      });
    } finally {
      busy = false;
      render();
    }
  }

  render();
  return { refresh: () => { if (open) render(); } };
}
