import { chickenBranch, chickenShop } from "../../shared/chicken-shop";
import { getReceiptDimensions, receiptMarkup } from "../../shared/receipt";
import { receiptLayoutCss, receiptStyles } from "../../shared/receipt-styles";
import { getDevicePreferences, keyboardCombination } from "../lib/preferences";
import {demoMode} from "../lib/demo-mode";

const dialog = document.querySelector("#ccReceipt");
const preview = document.querySelector("#ccReceiptPreview");
const sheet = document.querySelector("#ccPrintSheet");
const button = document.querySelector("#ccPrint");
const status = document.querySelector("#ccPrintStatus");
const styles = document.createElement("style");
document.head.append(styles);

let printInProgress = false;
let printFeedback;

export function showCoconutReceipt(sale, customer, autoPrint, onPrintClosed) {
  const minor = (value) => Math.round(value * 100);
  let runningSubtotal = 0;
  const lines = sale.items.map((item) => {
    const before = minor(runningSubtotal);
    runningSubtotal += item.pr * item.q;
    return {
      name: item.pcs ? `${item.n} (${item.pcs} pcs)` : item.n,
      quantity: item.q,
      saleUnit: item.u,
      lineTotal: minor(runningSubtotal) - before,
    };
  });
  const subtotal = minor(runningSubtotal);
  const total = minor(runningSubtotal - sale.disc);
  const discount = subtotal - total;
  const order = {
    number: "#" + sale.no,
    type: "takeaway",
    priceMode: "retail",
    createdAt: new Date(sale.ts).toISOString(),
    paymentStatus: sale.ret ? "refunded" : "paid",
    subtotal,
    discount,
    total,
    paid: total,
    tax: 0,
    serviceCharge: 0,
    refunded: sale.ret ? total : 0,
    lines,
    payments: [
      {
        method: sale.pay === "Loan" ? "credit" : "cash",
        amount: total,
        change: 0,
      },
    ],
  };
  const settings = {
    ...getDevicePreferences().receipt,
    businessName: chickenShop.name,
  };
  styles.textContent =
    receiptStyles + receiptLayoutCss(getReceiptDimensions(settings));
  const markup = receiptMarkup(order, chickenBranch, settings, {
    demo:demoMode,
    orderDetail: customer ? ["Customer", customer] : undefined,
  });
  preview.innerHTML = markup;
  sheet.innerHTML = markup;
  status.textContent = "";
  dialog.classList.remove("receipt-returned");
  printFeedback = onPrintClosed;
  if (!dialog.open && !dialog.hasAttribute("open")) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  if (autoPrint) void print();
}

function afterPrint() {
  if (!printInProgress) return;
  printInProgress = false;
  button.disabled = false;
  status.textContent = "Print dialog closed";
  dialog.classList.add("receipt-returned");
  printFeedback?.();
}

async function print() {
  if (printInProgress || !dialog.open) return;
  printInProgress = true;
  button.disabled = true;
  dialog.classList.remove("receipt-returned");
  status.textContent = "Opening print dialog…";
  try {
    await document.fonts?.ready;
    window.print();
  } catch {
    printInProgress = false;
    button.disabled = false;
    status.textContent = "Could not open the print dialog. Try again.";
  }
}

window.addEventListener("afterprint", afterPrint);
dialog.addEventListener("keydown", (event) => {
  if (
    event.repeat ||
    keyboardCombination(event) !== getDevicePreferences().shortcuts.print
  )
    return;
  event.preventDefault();
  void print();
});
button.addEventListener("click", print);
document
  .querySelector("#ccReceiptClose")
  .addEventListener("click", () => {
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  });
dialog.addEventListener("close", () => {
  if (dialog.open) return;
  printInProgress = false;
  button.disabled = false;
  sheet.replaceChildren();
  styles.textContent = "";
});
