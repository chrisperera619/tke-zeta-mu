// The Payments tab: how much social costs, who pays less, and who has paid. Everyone can see it.
import { TABLE, TD, TH, WRAP, button, esc, field, options } from "./ui.js";
import { dialogForm, plural, values } from "./page.js";
import { CARD, EYEBROW, INPUT, PLAIN, PRIMARY } from "./social-style.js";
import { change, send, state } from "./social.js";

const RISK = [{ key: "", label: "No" }, { key: "past", label: "Past (pays half)" }, { key: "current", label: "Current (pays nothing)" }];
let find = "";

const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });

function status(p) {
  if (p.risk_manager === "current") return ["Doesn't pay", "text-zinc-300"];
  return p.paid ? ["Paid", "text-emerald-400"] : ["Not paid", "text-red-400"];
}

const paidBox = (id, name, paid) =>
  `<input type="checkbox" data-change="paid" data-person="${id}" aria-label="${esc(name)} has paid social" ${paid ? "checked" : ""} class="h-5 w-5 accent-emerald-600" />`;

/** The same tick box, for the People tab. */
export const peoplePaidBox = (p) => (p.risk_manager === "current" ? '<span class="text-zinc-300">Doesn\'t pay</span>' : paidBox(p.id, p.name, p.paid_social));

function paymentRows() {
  const { people, can_edit } = state.payments;
  const words = find.trim().toLowerCase();
  return people.filter((p) => p.name.toLowerCase().includes(words)).map((p) => {
    const [text, color] = status(p);
    const risk = RISK.find((r) => r.key === p.risk_manager);
    return `<tr><td class="${TD} font-medium">${esc(p.name)}${p.id === state.data.me ? ' <span class="text-zinc-400">(you)</span>' : ""}</td>
      <td class="${TD}">${can_edit ? `<select data-change="risk" data-person="${p.id}" aria-label="Risk manager status for ${esc(p.name)}" class="${INPUT} py-1!">${options(RISK, p.risk_manager)}</select>` : risk.key ? risk.label : "—"}</td>
      <td class="${TD} tabular-nums">${money(p.owed_cents)}</td>
      <td class="${TD}"><div class="flex items-center gap-3">${can_edit && p.risk_manager !== "current" ? paidBox(p.id, p.name, p.paid) : ""}<span class="font-semibold ${color}">${text}</span></div></td></tr>`;
  }).join("") || `<tr><td colspan="4" class="${TD} text-zinc-400">No one found.</td></tr>`;
}

export function paymentsHtml() {
  const { payment_cents, can_edit, people } = state.payments;
  const paying = people.filter((p) => p.risk_manager !== "current");
  const paid = paying.filter((p) => p.paid);
  const sum = (list) => list.reduce((total, p) => total + p.owed_cents, 0);
  const tile = (value, label) => `<div class="${CARD} text-center"><p class="text-2xl font-black text-white">${value}</p><p class="${EYEBROW} mt-1 text-zinc-400">${label}</p></div>`;
  return `<div class="mb-6 grid gap-3 sm:grid-cols-3">${tile(payment_cents ? money(payment_cents) : "Not set", "Social payment")}
      ${tile(`${paid.length} of ${paying.length}`, "Have paid")}${tile(`${money(sum(paid))} of ${money(sum(paying))}`, "Collected")}</div>
    <p class="mb-6 text-center text-sm text-zinc-400">You can add party guests once you've paid social. Past risk managers pay half, and current risk managers don't pay.</p>
    ${can_edit ? `<div class="mb-6 flex flex-wrap justify-center gap-3">${button("Set social payment", "set-amount", PRIMARY)}${button("Start a new term", "new-term", PLAIN)}</div>` : ""}
    <input type="search" data-find-payment value="${esc(find)}" placeholder="Search names" aria-label="Search names" class="${INPUT} mb-4 w-full" />
    <div class="${WRAP}"><table class="${TABLE}"><thead><tr>${["Name", "Risk manager", "Owes", "Has paid social"].map((h) => `<th class="${TH}">${h}</th>`).join("")}</tr></thead>
      <tbody id="payment-rows">${paymentRows()}</tbody></table></div>`;
}

export function searchPayments(text) {
  find = text;
  document.getElementById("payment-rows").innerHTML = paymentRows();
}

export const paymentActions = {
  "set-amount": () => dialogForm("amount", "Set social payment", `${field("Full payment in dollars", "amount", state.payments.payment_cents ? state.payments.payment_cents / 100 : "", 'type="number" min="0" max="100000" step="0.01" required')}
    <p class="text-sm text-zinc-400">Past risk managers owe half of this. Anyone already marked as paid stays paid.</p>`),
  "new-term": () => confirm("Mark everyone as not paid? Members won't be able to add guests until they pay again. This can't be undone.")
    && change(() => send("POST", "/payments/reset"), ({ count }) => `Done. ${plural(count, "person", "people")} changed to not paid.`),
};

const save = (el, body) => change(() => send("PUT", `/payments/${el.dataset.person}`, body), "Saved.");

export const paymentChanges = {
  paid: (el) => save(el, { paid: el.checked }),
  risk: (el) => save(el, { risk_manager: el.value }),
};

export const paymentForms = {
  amount: (form) => change(() => send("PUT", "/payments", { amount: values(form).amount }), "Social payment saved."),
};
