import { cloneData, randomId, timeoutSignal } from "../lib/browser-compat";
import Dexie from "dexie";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/noto-sans-sinhala/600.css";
import { activateWaitingAppUpdate, watchAppUpdates } from "../lib/app-worker";
import {
  applyCoconutCommand,
  buildCoconutCommand,
  coconutSnapshot,
  ledgerCollections,
  publicSnapshot,
} from "../../shared/coconut/workspace.mjs";
import { retailOperations, retailView } from "../../shared/coconut/retail.mjs";
import {coconutGeneration} from "../../shared/chicken-live-generation";
import {demoMode,demoCoconutDbName} from "../lib/demo-mode";
import {retirePreviousStorage} from "../lib/handover";
import { createLocalCredential, verifyLocalPin } from "../lib/local/auth";
import { getOfflineAccess, offlineAccessAllowed, subscribeOfflineAccess, verifyOfflineAccess } from "../lib/offline-access";
import {
  installInstructions,
  isAppInstalled,
  requestAppInstall,
  subscribeToAppInstall,
} from "../lib/app-install";
import { refreshRetail, renderRetail, retailUpdateBlocker } from "./retail.js";
import {loadGateIdentity} from "./branding.js";
import "./workspace.css";
import "./login.css";
import "../styles/offline-access.css";

void retirePreviousStorage();
const db = new Dexie(demoMode ? demoCoconutDbName : "chicken-house-coconut-" + coconutGeneration);
db.version(1).stores({ workspace: "" });
const load = () => db.workspace.get("current");
const put = (state) => db.workspace.put(state, "current");
let writing = 0;
async function transact(task) {
  writing++;
  try {
    return await db.transaction("rw", db.workspace, task);
  } finally {
    writing--;
  }
}
const el = (id) => document.getElementById(id);
const gate = el("ccGate");
const gateStatus = el("ccGateStatus");
const form = el("ccLogin");
const pinInput = el("ccPin");
const loginError = el("ccLoginError");
const loginSubmit = el("ccLoginSubmit");
const install = el("ccInstall");
const workspace = el("ccWorkspace");
const reconnect = el("ccReconnect");
const signOut = el("ccSignOut");
const status = el("ccConnection");
const history = el("ccHistory");
const pendingExport = el("ccPending");
const accessScreen = el("ccOfflineAccess");
const accessStatus = el("ccOfflineAccessStatus");
const accessRetry = el("ccOfflineAccessRetry");
const lockedMessage = "Connect to the internet to unlock the workspace.";

let signedIn = false;
let syncing;
let refreshRequested = false;
let connectionState = "offline";
let channel;

function setStatus(state, message, pending = 0) {
  connectionState = state;
  status.dataset.state = state;
  status.textContent = message;
  reconnect.hidden = state !== "reauthenticate";
  pendingExport.hidden = !pending;
}

function openModalDialog(dlg) {
  if (!dlg) return;
  if (typeof dlg.showModal === "function") {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute("open", "");
  }
}

function showLogin(message) {
  gate.classList.toggle("reconnect", signedIn);
  if ("inert" in workspace) workspace.inert = signedIn;
  el("ccCancelLogin").hidden = !signedIn;
  form.hidden = false;
  gateStatus.textContent = message;
  setLoginError("");
  gate.hidden = false;
}

function setLoginError(message) {
  loginError.textContent = message;
  loginError.hidden = !message;
  if (message) pinInput.setAttribute("aria-invalid", "true");
  else pinInput.removeAttribute("aria-invalid");
}

function hideLogin() {
  gate.hidden = true;
  form.hidden = true;
  if ("inert" in workspace) workspace.inert = false;
}

async function cloud(action, body) {
  if (demoMode) throw new Error("Cloud connections are unavailable in demo mode.");
  if (!offlineAccessAllowed()) throw new Error(lockedMessage);
  const response = await fetch("/api/coconut?" + new URLSearchParams({action, generation:coconutGeneration}), {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: timeoutSignal(30000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Object.assign(
      new Error(result.error ?? "Coconut cloud is unavailable."),
      { status: response.status },
    );
  return result;
}

function effectiveSnapshot(state) {
  try {
    return state.pending.reduce(
      (snapshot, command) => applyCoconutCommand(snapshot, command).snapshot,
      state.snapshot,
    );
  } catch (error) {
    if (error.code === "SYNC_CONFLICT" && state.optimistic)
      return state.optimistic;
    throw error;
  }
}

function previousLedger(snapshot) {
  return Object.fromEntries([
    ...ledgerCollections.map((collection) => [
      collection,
      snapshot[collection] ?? {},
    ]),
    ["openingFloats", snapshot.settings?.main?.coconutOpeningFloats ?? {}],
  ]);
}

function refreshDisplay(state) {
  if (!signedIn || !state?.trusted || !offlineAccessAllowed()) return;
  const snapshot = effectiveSnapshot(state);
  history.hidden = !Object.values(previousLedger(snapshot)).some(
    (rows) => Object.keys(rows).length,
  );
  pendingExport.hidden = !state.pending.length;
  refreshRetail(retailView(snapshot));
}

async function persistRetail(before, after, {requireUnchanged = false} = {}) {
  if (!signedIn) throw new Error("Sign in before saving an entry.");
  if (!offlineAccessAllowed()) throw new Error(lockedMessage);
  const operations = retailOperations(before, after);
  if (!operations.length) return before;
  const view = await transact(async () => {
    const state = await load();
    if (!state?.trusted || !signedIn)
      throw new Error("Sign in before saving an entry.");
    if (!offlineAccessAllowed()) throw new Error(lockedMessage);
    const snapshot = effectiveSnapshot(state);
    const current = retailView(snapshot);
    const changed = new Set(
      retailOperations(before, current).map((operation) => operation.path),
    );
    if ((requireUnchanged && changed.size) || operations.some((operation) => changed.has(operation.path))) {
      throw new Error(
        "This record changed on another device. Reopen the screen and review the latest data.",
      );
    }
    const command = buildCoconutCommand(
      snapshot,
      operations,
      randomId(),
    );
    const next = applyCoconutCommand(snapshot, command).snapshot;
    await put(demoMode ? {...state,snapshot:next,pending:[]} : {
      ...state,
      pending: [...state.pending, command],
      optimistic: next,
    });
    return retailView(next);
  });
  channel?.postMessage("saved");
  void requestSync();
  return view;
}

async function sync() {
  if (!signedIn || !offlineAccessAllowed()) return;
  let state = await load();
  if (!state?.trusted) return;
  const pending = state.pending.length;
  if (!navigator.onLine) {
    setStatus(
      "offline",
      pending
        ? "Offline · " + pending + " saved entries waiting to sync"
        : "Offline · saved data available",
      pending,
    );
    return;
  }
  try {
    setStatus("syncing", "Syncing with Firebase…", pending);
    while (signedIn && state?.trusted && state.pending.length) {
      const [head] = state.pending;
      const snapshot = await cloud("snapshot", head);
      if ("retail/meta/branding" in head.updates) void loadGateIdentity();
      await transact(async () => {
        const latest = await load();
        if (latest?.pending[0]?.id === head.id) {
          const pending = latest.pending.slice(1);
          const { optimistic, ...stored } = latest;
          await put(
            pending.length
              ? { ...stored, snapshot, pending, optimistic }
              : { ...stored, snapshot, pending },
          );
        }
      });
      state = await load();
    }
    if (!signedIn || !state?.trusted) return;
    const snapshot = await cloud("snapshot");
    state = await transact(async () => {
      const latest = await load();
      if (!latest?.trusted || latest.pending.length) return latest;
      const next = { ...latest, snapshot };
      await put(next);
      return next;
    });
    refreshDisplay(state);
    if (signedIn)
      setStatus(
        "online",
        state?.pending.length
          ? "Changes saved · waiting to sync"
          : "Firebase connected · available offline",
        state?.pending.length,
      );
  } catch (error) {
    if (!signedIn) return;
    const count = (await load())?.pending.length ?? 0;
    if (error.status === 401) {
      setStatus(
        "reauthenticate",
        "Sign in to sync. Saved data is available on this device.",
        count,
      );
    } else if (error.status === 409 || error.status === 400) {
      setStatus(
        "conflict",
        error.message + " Pending entries: " + count,
        count,
      );
    } else {
      setStatus(
        "offline",
        count
          ? "Cloud unavailable · " + count + " saved entries waiting to sync"
          : "Cloud unavailable · showing saved data",
        count,
      );
    }
  }
}

function requestSync() {
  if (demoMode) return;
  refreshRequested = true;
  if (syncing) return syncing;
  const run = async () => {
    while (refreshRequested) {
      refreshRequested = false;
      await sync();
    }
  };
  const task = navigator.locks
    ? navigator.locks.request("chicken-coconut-sync", run)
    : run();
  syncing = task
    .catch(() => setStatus("offline", "Could not open device storage."))
    .finally(() => {
      syncing = undefined;
    });
  return syncing;
}

async function openWorkspace(state) {
  if (!offlineAccessAllowed()) return;
  const snapshot = effectiveSnapshot(state);
  if (!signedIn) {
    renderRetail(retailView(snapshot), persistRetail);
    signedIn = true;
    workspace.hidden = false;
  }
  hideLogin();
  refreshDisplay(state);
  void requestSync();
}

async function logIn(event) {
  event.preventDefault();
  if (!offlineAccessAllowed() || loginSubmit.disabled || !form.reportValidity()) return;
  loginSubmit.disabled = true;
  loginSubmit.setAttribute("aria-busy", "true");
  loginSubmit.querySelector("span").textContent = "Opening workspace…";
  setLoginError("");
  const pin = pinInput.value;
  try {
    let verifiedOnline = false;
    if (navigator.onLine) {
      try {
        await cloud("pos-login", { pin });
        verifiedOnline = true;
      } catch (error) {
        if (error.status && error.status < 500) throw error;
      }
    }

    if (verifiedOnline) {
      const state = await load();
      const [credential, snapshot] = await Promise.all([
        createLocalCredential("coconut", pin, 16),
        state?.pending.length ? state.snapshot : cloud("snapshot"),
      ]);
      await transact(async () => {
        const latest = await load();
        await put({
          ...latest,
          snapshot: latest?.pending.length ? latest.snapshot : snapshot,
          pending: latest?.pending ?? [],
          credential,
          trusted: true,
          signedOut: false,
          failures: 0,
          retryAfter: 0,
        });
      });
      void navigator.storage?.persist?.().catch(() => {});
    } else {
      const state = await load();
      if (!state?.credential || !state.snapshot)
        throw new Error(
          "Connect to the internet before signing in on this device.",
        );
      if ((state.retryAfter ?? 0) > Date.now())
        throw new Error("Too many PIN attempts. Try again in 15 minutes.");
      const correct = await verifyLocalPin(pin, state.credential, 16);
      await transact(async () => {
        const latest = await load();
        if (latest?.credential?.hash !== state.credential.hash)
          throw new Error("Your PIN changed. Sign in again.");
        if ((latest.retryAfter ?? 0) > Date.now())
          throw new Error("Too many PIN attempts. Try again in 15 minutes.");
        const failures = correct ? 0 : (latest.failures ?? 0) + 1;
        await put({
          ...latest,
          trusted: correct || latest.trusted,
          failures: failures >= 8 ? 0 : failures,
          retryAfter: failures >= 8 ? Date.now() + 900000 : 0,
        });
      });
      if (!correct) throw new Error("The Coconut PIN is incorrect.");
    }
    await openWorkspace(await load());
  } catch (error) {
    setLoginError(error.message);
  } finally {
    pinInput.value = "";
    loginSubmit.disabled = false;
    loginSubmit.removeAttribute("aria-busy");
    loginSubmit.querySelector("span").textContent = "Open workspace";
    if (!form.hidden && !loginError.hidden) pinInput.focus();
  }
}

async function boot() {
  void loadGateIdentity();
  if (demoMode) {
    try {
      const state = await transact(async () => {
        const saved = await load();
        if (saved?.snapshot) return saved;
        const snapshot = cloneData(publicSnapshot(coconutSnapshot({}, {
          shopName:"Mr. Chicken House · Demo", currency:"Rs.",
        })));
        for (const [index, product] of Object.values(snapshot.retail.p).entries()) {
          product.stock = 12 + 3 * index;
          product.cost = 60 + 15 * index;
          product.pr = 110 + 25 * index;
        }
        const initial = {snapshot,pending:[],trusted:true};
        await put(initial);
        return initial;
      });
      await openWorkspace(state);
      el("ccRefresh").hidden = true;
      signOut.hidden = true;
      status.hidden = true;
      setStatus("offline","Demo · Sample data saved offline on this device");
    } catch {
      gateStatus.textContent = "Demo storage is unavailable on this device.";
    }
    return;
  }
  try {
    const state = await load();
    if (state?.trusted && state.snapshot) return await openWorkspace(state);
    if (navigator.onLine && !state?.signedOut) {
      const session = await cloud("pos-session");
      if (session.authenticated) {
        const snapshot = state?.pending.length
          ? state.snapshot
          : await cloud("snapshot");
        const next = await transact(async () => {
          const latest = await load();
          const next = {
            ...latest,
            snapshot: latest?.pending.length ? latest.snapshot : snapshot,
            pending: latest?.pending ?? [],
            trusted: true,
          };
          await put(next);
          return next;
        });
        return await openWorkspace(next);
      }
      showLogin("Cloud ready · sign in to continue");
    } else showLogin("Sign in to open the workspace");
  } catch {
    showLogin("Cloud unavailable · connect to sign in on a new device.");
  }
}

function downloadJSON(filename, data) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function prepareAppUpdates(isOpening) {
  const buttons = [el("ccWorkspaceUpdate"), el("ccGateUpdate")];
  const dialog = el("ccUpdateDialog");
  const error = el("ccUpdateError");
  const updateNow = el("ccUpdateNow");
  const later = el("ccUpdateLater");
  let lastWaitingWorker = null;
  let updateOffered = false;
  const showError = (message) => {
    error.textContent = message;
    error.hidden = !message;
  };
  const blocker = () => {
    if (getOfflineAccess().locked) return lockedMessage;
    if (isOpening() || loginSubmit.disabled || signOut.disabled)
      return "Wait for the workspace to finish opening or signing out, then try again.";
    if (writing) return "Wait for the current save to finish, then try again.";
    if (!form.hidden && pinInput.value)
      return "Finish signing in or clear the PIN field before updating.";
    return retailUpdateBlocker();
  };
  const openUpdateDialog = () => {
    if (getOfflineAccess().locked) return;
    updateOffered = true;
    if (dialog.open || dialog.hasAttribute("open")) return;
    showError("");
    openModalDialog(dialog);
  };
  const announce = (worker) => {
    buttons.forEach(button => { button.hidden = false; });
    if (worker && worker !== lastWaitingWorker) {
      lastWaitingWorker = worker;
      updateOffered = false;
    }
    if (!updateOffered && document.visibilityState === "visible" && !blocker()) {
      openUpdateDialog();
    }
  };
  watchAppUpdates(announce, () => announce());
  for (const button of buttons) button.addEventListener("click", openUpdateDialog);
  dialog.addEventListener("cancel", (event) => {
    if (updateNow.disabled) event.preventDefault();
  });
  updateNow.addEventListener("click", async () => {
    if (updateNow.disabled) return;
    try {
      showError("");
      const before = blocker();
      if (before) throw new Error(before);
      updateNow.disabled = later.disabled = true;
      updateNow.textContent = "Updating…";
      await activateWaitingAppUpdate();
      const after = blocker();
      if (after) throw new Error(after);
      location.reload();
    } catch (issue) {
      showError(issue.message);
      updateNow.disabled = later.disabled = false;
      updateNow.textContent = "Update now";
    }
  });
}

form.addEventListener("submit", logIn);
pinInput.addEventListener("input", () => {
  pinInput.value = pinInput.value.replace(/\D/g, "");
  if (!loginError.hidden) setLoginError("");
});
function updateInstallButton() {
  install.hidden = isAppInstalled();
}
updateInstallButton();
subscribeToAppInstall(updateInstallButton);
install.addEventListener("click", async () => {
  install.disabled = true;
  try {
    if ((await requestAppInstall()) !== "instructions") return;
    el("ccInstallInstructions").textContent = installInstructions();
    openModalDialog(el("ccInstallHelp"));
  } finally {
    install.disabled = false;
  }
});
reconnect.addEventListener("click", () =>
  showLogin("Enter the Coconut PIN to reconnect to Firebase."),
);
el("ccCancelLogin").addEventListener("click", hideLogin);
el("ccRefresh").addEventListener("click", requestSync);
history.addEventListener("click", async () => {
  const state = await load();
  if (signedIn && state?.trusted && offlineAccessAllowed())
    downloadJSON(
      "coconut-previous-ledger.json",
      previousLedger(effectiveSnapshot(state)),
    );
});
pendingExport.addEventListener("click", async () => {
  const state = await load();
  if (signedIn && state?.trusted && state.pending.length && offlineAccessAllowed())
    downloadJSON("coconut-pending-entries.json", state.pending);
});

signOut.addEventListener("click", async () => {
  if (!offlineAccessAllowed()) return;
  if (demoMode) { location.assign("/coconut.html"); return; }
  signOut.disabled = true;
  signedIn = false;
  workspace.hidden = true;
  try {
    await transact(async () => {
      const state = await load();
      if (state) await put({ ...state, trusted: false, signedOut: true });
    });
    channel?.postMessage("signed-out");
    if (navigator.onLine) await cloud("pos-logout", {}).catch(() => {});
    location.reload();
  } catch {
    showLogin(
      "Could not sign out of device storage. Close this tab and try again.",
    );
  } finally {
    signOut.disabled = false;
  }
});

if ("BroadcastChannel" in window) {
  channel = new BroadcastChannel(demoMode ? demoCoconutDbName : "chicken-coconut-retail-" + coconutGeneration);
  channel.onmessage = async (event) => {
    if (!signedIn) return;
    if (event.data === "signed-out") {
      signedIn = false;
      workspace.hidden = true;
      location.reload();
    } else if (event.data === "saved") {
      refreshDisplay(await load());
      void requestSync();
    }
  };
}
window.addEventListener("online", requestSync);
window.addEventListener("offline", requestSync);
window.addEventListener("focus", () => {
  if (connectionState !== "conflict") void requestSync();
});
setInterval(() => {
  if (
    document.visibilityState === "visible" &&
    navigator.onLine &&
    connectionState !== "conflict"
  )
    void requestSync();
}, 15000);
let opening = false;
let bootStarted = false;
function renderOfflineAccess() {
  const {locked, checking, online} = getOfflineAccess();
  const wasLocked = !accessScreen.hidden;
  document.body.toggleAttribute("data-coconut-locked", locked);
  accessScreen.hidden = !locked;
  accessRetry.disabled = checking;
  accessStatus.textContent = checking ? "Checking connection…" : online ? "Online verification required" : "Offline";
  if (locked) {
    if (!wasLocked) {
      document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
      el("ccOfflineAccessTitle").focus({preventScroll: true});
    }
    return;
  }
  if (!bootStarted) {
    bootStarted = true;
    opening = true;
    void boot().finally(() => { opening = false; });
  } else if (wasLocked && signedIn) {
    void requestSync();
  }
}

accessRetry.addEventListener("click", () => void verifyOfflineAccess());
prepareAppUpdates(() => opening);
subscribeOfflineAccess(renderOfflineAccess);
renderOfflineAccess();
