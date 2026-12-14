// The Excusal Form and Approve Excusals tabs on the House Meeting and Work Party pages.
import { CARD, INPUT, PLAIN, PRIMARY, TABLE, TD, TH, WRAP, button, esc, field, options } from "./ui.js";

const STATUS = {
  pending: ["Waiting for approval", "text-amber-300"],
  approved: ["Approved", "text-emerald-400"],
  denied: ["Denied", "text-red-400"],
};
const DANGER = "text-red-400 hover:text-red-300 text-sm font-semibold px-2 py-2";
const CHANGE = "text-zinc-300 hover:text-white text-sm font-semibold px-2 py-2";

const deleteButton = (e) => button("Delete", "delete-excusal", DANGER, `data-id="${e.id}"`);
const statusText = (e) => `<span class="${STATUS[e.status][1]}">${STATUS[e.status][0]}</span>`;
const fullName = (e) => esc(`${e.first_name} ${e.last_name}`.trim());

// The form for sending an excusal, and the ones this person already sent.
export function excusalFormHtml({ brothers, rules, excusals, isParty, day }) {
  const label = (type) => esc(rules.find((r) => r.type === type).label);
  const people = [...brothers]
    .sort((a, b) => a.last_name.localeCompare(b.last_name))
    .map((b) => ({ key: b.id, label: esc(b.first_name ? `${b.last_name}, ${b.first_name}` : b.last_name) }));
  const rituals = rules.some((r) => r.type === "R"); // New members don't see them.
  const select = (text, name, placeholder, list, selected) => `<label class="block text-sm text-zinc-400">${text}
    <select name="${name}" required class="${INPUT} block mt-1 w-full"><option value="">${placeholder}</option>${options(list, selected)}</select></label>`;
  return `
    <form data-form="excusal" class="${CARD} space-y-4 mb-6 max-w-xl">
      <h2 class="text-lg font-bold">Excuse yourself from a ${isParty ? "work party" : rituals ? "house meeting or ritual" : "house meeting"}</h2>
      <p class="text-sm text-zinc-400">An admin has to approve it. You can send this before the ${isParty ? "work party" : "event"} is on the website, as long as the date is right.</p>
      ${select("Your name", "brother_id", "Choose your name...", people, excusals.me)}
      ${isParty ? "" : select("What are you missing?", "type", "Choose one...", (rituals ? ["HM", "R"] : ["HM"]).map((key) => ({ key, label: label(key) })))}
      ${field(`Date of the ${isParty ? "work party" : "event"}`, "held_on", "", 'type="date" required')}
      <label class="block text-sm text-zinc-400">Reason<textarea name="reason" required minlength="3" maxlength="1000" rows="3" class="${INPUT} block mt-1 w-full"></textarea></label>
      <p class="text-xs text-zinc-400">Only you and the admins can see your reason.</p>
      <button class="${PRIMARY}">Send excusal</button>
    </form>
    <h2 class="text-lg font-bold mb-3">Excusals you've sent</h2>
    ${excusals.mine.length ? `<ul class="space-y-3">${excusals.mine.map((e) => `<li class="${CARD} flex flex-wrap items-start gap-3 text-sm">
      <div class="grow min-w-0"><p class="font-medium text-zinc-100">${label(e.type)}, ${day(e.held_on, true)}</p>
        <p class="text-zinc-400">${fullName(e)}</p>
        <p class="text-zinc-400 whitespace-pre-line wrap-anywhere">${esc(e.reason)}</p></div>
      <div class="text-right">${statusText(e)}<div>${deleteButton(e)}</div></div></li>`).join("")}</ul>`
      : `<p class="${CARD} text-zinc-400">None yet.</p>`}`;
}

// Excusals waiting for a decision, then the ones already decided.
export function approvalsHtml({ rules, excusals, isParty, day }) {
  const label = (type) => esc(rules.find((r) => r.type === type).label);
  return `
    <h2 class="text-lg font-bold mb-3">Waiting for approval (${excusals.waiting.length})</h2>
    ${excusals.waiting.length ? `<ul class="space-y-3 mb-8">${excusals.waiting.map((e) => `<li class="${CARD} flex flex-wrap items-start gap-4 text-sm">
      <div class="grow min-w-0 basis-64"><p class="font-semibold text-base text-zinc-100">${fullName(e)}</p>
        <p>${label(e.type)}, ${day(e.held_on, true)}</p>
        <p class="text-zinc-400 my-1 whitespace-pre-line wrap-anywhere">${esc(e.reason)}</p>
        <p class="text-xs text-zinc-400">Sent by ${esc(e.submitted_by)}.${e.on_site ? "" : ` There's no ${isParty ? "work party" : label(e.type).toLowerCase()} on the website for this date yet. If you approve, they'll be excused when you add it.`}</p></div>
      <div class="flex gap-2">${button("Approve", "approve-excusal", PRIMARY, `data-id="${e.id}"`)}${button("Deny", "deny-excusal", PLAIN, `data-id="${e.id}"`)}${deleteButton(e)}</div></li>`).join("")}</ul>`
      : `<p class="${CARD} text-zinc-400 mb-8">Nothing to approve.</p>`}
    ${excusals.decided.length ? `<h2 class="text-lg font-bold mb-3">Already decided</h2>
      <div class="${WRAP}"><table class="${TABLE}">
        <thead><tr>${["Brother", ...(isParty ? [] : ["Type"]), "Date", "Reason", "Decision", "By", ""].map((h) => `<th class="${TH}">${h || '<span class="sr-only">Change</span>'}</th>`).join("")}</tr></thead>
        <tbody>${excusals.decided.map((e) => `<tr><td class="${TD} font-medium">${fullName(e)}</td>
          ${isParty ? "" : `<td class="${TD}">${label(e.type)}</td>`}<td class="${TD}">${day(e.held_on)}</td>
          <td class="${TD} whitespace-normal min-w-48 wrap-anywhere text-zinc-400">${esc(e.reason)}</td>
          <td class="${TD}">${statusText(e)}</td><td class="${TD}">${esc(e.decided_by)}</td>
          <td class="${TD}">${e.status === "approved"
            ? button("Deny instead", "deny-excusal", CHANGE, `data-id="${e.id}"`)
            : button("Approve instead", "approve-excusal", CHANGE, `data-id="${e.id}"`)}${deleteButton(e)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
}
