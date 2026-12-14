// The month calendar that Wash/Wait On, House Jobs and Sober Duty all share, so they look the same.
import { INPUT, button } from "./ui.js";
import { SMALL } from "./social-style.js";
import { WEEKDAYS, addDays, shortDay, state, weekday, weeks } from "./wash-data.js";

/** The colored box for something on a day, and the small heading over the names in it. */
export const EVENT = "block w-full rounded-md border px-2 py-1.5 text-left text-xs text-zinc-200 wrap-anywhere";
export const EVENT_LABEL = "block text-[10px] font-semibold uppercase tracking-wide text-zinc-400";

export function addMonths(month, n) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Arrows around the month's name. They run `action` with the month to go to, between `first` and `last`. */
export function monthBar({ month, today, action, first = "", last = "9999" }) {
  const [year, number] = month.split("-").map(Number);
  const go = (text, to, label) => button(text, action, SMALL, `data-month="${to}" ${label ? `aria-label="${label}"` : ""} ${to < first || to > last ? "disabled" : ""}`);
  return `${go("←", addMonths(month, -1), "Month before")}
    <h2 class="w-40 text-center text-lg font-bold text-white">${new Date(year, number - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
    ${go("→", addMonths(month, 1), "Month after")}${go("Today", today.slice(0, 7))}`;
}

/** Picks one week of the term, for the parts that go by week. */
export function weekBar() {
  const list = weeks(), at = list.indexOf(state.week), { today } = state.data;
  return `<div class="flex items-center gap-2">${button("←", "week", SMALL, `data-week="${list[at - 1] ?? ""}" aria-label="Week before" ${at > 0 ? "" : "disabled"}`)}
    <select data-change="week" aria-label="Week" class="${INPUT} min-w-0 py-1! text-sm">${list.map((w, i) => `<option value="${w}" ${w === state.week ? "selected" : ""}>Week ${i + 1}: ${shortDay(w)} to ${shortDay(addDays(w, 6))}${today >= w && today <= addDays(w, 6) ? " (now)" : ""}</option>`).join("")}</select>
    ${button("→", "week", SMALL, `data-week="${list[at + 1] ?? ""}" aria-label="Week after" ${at < list.length - 1 ? "" : "disabled"}`)}</div>`;
}

/**
 * The month itself. `corner` and `body` give what goes next to a day's number and under it.
 * On a phone, a list of `phoneDays` reads better than seven thin columns. `narrow` weekdays never have anything.
 */
export function monthGrid({ month, today, corner, body, phoneDays, empty, narrow = [] }) {
  const first = `${month}-01`;
  const start = addDays(first, -weekday(first));
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const shown = days.slice(0, days[35].startsWith(month) ? 42 : days[28].startsWith(month) ? 35 : 28);
  const cell = (day) => (!day.startsWith(month) ? '<td class="border border-zinc-800 bg-zinc-950/60"></td>'
    : `<td class="h-24 border border-zinc-800 p-1.5 align-top ${day === today ? "outline-2 -outline-offset-2 outline-red-500" : ""}">
      <div class="mb-1 flex items-center justify-between"><span class="text-xs font-semibold ${day === today ? "text-red-400" : "text-zinc-400"}">${Number(day.slice(8))}</span>${corner(day)}</div>
      <div class="space-y-1">${body(day)}</div></td>`);
  const rows = Array.from({ length: shown.length / 7 }, (_, i) => `<tr>${shown.slice(i * 7, i * 7 + 7).map(cell).join("")}</tr>`).join("");
  return `<div class="hidden rounded-xl border border-zinc-800 bg-zinc-900/80 md:block"><table class="w-full table-fixed border-collapse">
      <thead><tr>${WEEKDAYS.map((d, i) => `<th class="py-2 text-xs font-semibold text-zinc-400 ${narrow.includes(i) ? "w-11" : ""}">${d.slice(0, 3)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
    <ul class="space-y-3 md:hidden">${phoneDays.map((day) => `<li><div class="mb-1 flex items-center justify-between gap-2 text-sm font-semibold ${day === today ? "text-red-400" : "text-zinc-300"}"><span>${WEEKDAYS[weekday(day)]} ${shortDay(day)}</span>${corner(day)}</div>
      <div class="space-y-1">${body(day)}</div></li>`).join("") || `<li class="rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 text-center text-zinc-400">${empty}</li>`}</ul>`;
}

/** The calendar for a term: the whole month, or on a phone just the week that's picked. */
export function termCalendar({ extra = "", ...grid }) {
  const { calendar, today } = state.data;
  return `<div class="mb-4 flex flex-wrap items-center gap-2"><div class="hidden flex-wrap items-center gap-2 md:flex">${monthBar({ month: state.month, today, action: "month",
      first: calendar.starts_on.slice(0, 7), last: calendar.ends_on.slice(0, 7) })}</div><div class="md:hidden">${weekBar()}</div>${extra ? `<div class="md:ml-auto">${extra}</div>` : ""}</div>
    ${monthGrid({ month: state.month, today, ...grid })}`;
}
