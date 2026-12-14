// The Payments tab: how much social costs, who pays less, and who has paid. Everyone can see it.
import { TABLE, TD, TH, WRAP, button, esc, field, options, showMessage } from "./ui.js";
import { dialogForm, plural, values } from "./page.js";
import { CARD, EYEBROW, INPUT, PLAIN, PRIMARY } from "./social-style.js";
import { change, send, state } from "./social.js";

const RISK = [{ key: "", label: "No" }, { key: "past", label: "Past (pays half)" }, { key: "current", label: "Current (pays nothing)" }];
let find = "";

const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

/** Short paid or not paid text, for the People tab too. */
export function paidText(p) {
  const [text, color] = p.risk_manager === "current" ? ["Doesn't pay", "text-zinc-300"] : p.has_paid ? ["Paid", "text-emerald-400"] : ["Not paid", "text-red-400"];
  return `<span class="font-semibold ${color}">${text}</span>`;
}

const left = (p) => Math.max(0, p.owed_cents - p.paid_cents);

function rowHtml(p) {
  const { can_edit } = state.payments;
  const risk = RISK.find((r) => r.key === p.risk_manager);
  const extra = p.paid_cents - p.owed_cents;
  return `<tr data-row="${p.id}"><td class="${TD} font-medium">${esc(p.name)}${p.id === state.data.me ? ' <span class="text-zinc-400">(you)</span>' : ""}</td>
    <td class="${TD} tabular-nums">${can_edit && p.risk_manager !== "current" ? `<span class="text-zinc-400">$</span> <input type="number" inputmode="decimal" min="0" step="0.01" data-change="paid" data-person="${p.id}" value="${p.paid_cents ? p.paid_cents / 100 : ""}" placeholder="0"
      aria-label="How much ${esc(p.name)} has paid" class="${INPUT} w-18 px-2! py-1! sm:w-28" />` : money(p.paid_cents)}</td>
    <td class="${TD} tabular-nums">${extra > 0 ? `<span class="font-semibold text-amber-300">Overpaid by ${money(extra)}</span>` : left(p) ? `<span class="font-semibold text-red-400">${money(left(p))}</span>` : paidText(p)}</td>
    <td class="${TD} tabular-nums">${money(p.owed_cents)}</td>
    <td class="${TD}">${can_edit ? `<select data-change="risk" data-person="${p.id}" aria-label="Risk manager status for ${esc(p.name)}" class="${INPUT} py-1!">${options(RISK, p.risk_manager)}</select>` : risk.key ? risk.label : "—"}</td></tr>`;
}

function rowsHtml() {
  const words = find.trim().toLowerCase();
  return state.payments.people.filter((p) => p.name.toLowerCase().includes(words)).map(rowHtml).join("")
    || `<tr><td colspan="5" class="${TD} text-zinc-400">No one found.</td></tr>`;
}

function tilesHtml() {
  const { payment_cents, people } = state.payments;
  const paying = people.filter((p) => p.risk_manager !== "current");
  const sum = (amount) => people.reduce((total, p) => total + amount(p), 0);
  const tile = (value, label) => `<div class="${CARD} p-4! text-center"><p class="text-2xl font-black text-white">${value}</p><p class="${EYEBROW} mt-1 text-zinc-400">${label}</p></div>`;
  return `${tile(payment_cents ? money(payment_cents) : "Not set", "Social payment")}${tile(`${paying.filter((p) => p.has_paid).length} of ${paying.length}`, "Paid in full")}
    ${tile(money(sum((p) => p.paid_cents)), "Collected")}${tile(money(sum(left)), "Still owed")}`;
}

export const paymentsHtml = () => `<div id="payment-tiles" class="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">${tilesHtml()}</div>
  <p class="mb-6 text-center text-sm text-zinc-400">You can add party guests once you've paid in full. Past risk managers pay half, and current risk managers don't pay.</p>
  ${state.payments.can_edit ? `<div class="mb-6 flex flex-wrap justify-center gap-3">${button("Set social payment", "set-amount", PRIMARY)}${button("Start a new term", "new-term", PLAIN)}</div>
    <p class="mb-4 text-sm text-zinc-400">Under Has paid, type the total someone has paid so far. If they paid $40 and then $20 more, type 60.</p>` : ""}
  <input type="search" data-find-payment value="${esc(find)}" placeholder="Search names" aria-label="Search names" class="${INPUT} mb-4 w-full" />
  <div class="${WRAP}"><table class="${TABLE}"><thead><tr>${["Name", "Has paid", "Still owes", "Social payment", "Risk manager"].map((h) => `<th class="${TH}">${h}</th>`).join("")}</tr></thead>
    <tbody id="payment-rows">${rowsHtml()}</tbody></table></div>`;

export function searchPayments(text) {
  find = text;
  document.getElementById("payment-rows").innerHTML = rowsHtml();
}

export const paymentActions = {
  "set-amount": () => dialogForm("amount", "Set social payment", `${field("Full payment in dollars", "amount", state.payments.payment_cents ? state.payments.payment_cents / 100 : "", 'type="number" min="0" max="100000" step="0.01" required')}
    <p class="text-sm text-zinc-400">Past risk managers owe half of this. Amounts people have already paid stay the same.</p>`),
  "new-term": () => confirm("Clear what everyone has paid? Members won't be able to add guests until they pay again. This can't be undone.")
    && change(() => send("POST", "/payments/reset"), ({ count }) => `Done. Cleared what ${plural(count, "person", "people")} had paid.`),
};

/** Save one person and redraw only their row, so an amount being typed for someone else isn't lost. */
async function save(el, body) {
  const id = Number(el.dataset.person);
  const redraw = () => {
    const row = document.querySelector(`[data-row="${id}"]`);
    if (row) row.outerHTML = rowHtml(state.payments.people.find((p) => p.id === id));
  };
  try {
    await send("PUT", `/payments/${id}`, body);
  } catch (error) {
    redraw(); // Back to the amount that's saved.
    throw error;
  }
  state.payments = await send("GET", "/payments");
  redraw();
  const tiles = document.getElementById("payment-tiles");
  if (tiles) tiles.innerHTML = tilesHtml();
  showMessage("Saved.");
}

export const paymentChanges = {
  paid: (el) => save(el, { paid: el.value || "0" }),
  risk: (el) => save(el, { risk_manager: el.value }),
};

export const paymentForms = {
  amount: (form) => change(() => send("PUT", "/payments", { amount: values(form).amount }), "Social payment saved."),
};
