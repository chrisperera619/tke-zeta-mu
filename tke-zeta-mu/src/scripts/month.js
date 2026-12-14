// The month calendar that Wash/Wait On, House Jobs and Sober Duty all share, so they look the same.
import { INPUT, button } from "./ui.js";
import { SMALL as SMALL_BUTTON } from "./social-style.js";
import { WEEKDAYS, addDays, shortDay, state, weekday, weeks } from "./wash-data.js";

/** On a phone, anything you tap is at least 44px tall. */
export const TAP = "max-md:min-h-11";
const SMALL = `${SMALL_BUTTON} ${TAP} max-md:min-w-11`;

/** The box for something on a day, with a colored edge, and the small heading over the names in it. */
export const EVENT = "block w-full rounded-lg border border-l-4 border-zinc-700/70 bg-zinc-800/60 px-2 py-2 text-left text-xs text-zinc-200 wrap-anywhere max-md:p-3 max-md:text-sm";
export const EVENT_LABEL = "block text-[10px] font-semibold uppercase tracking-wide text-zinc-400 max-md:text-xs";

/** Someone who's on a spot but isn't marked yet, a spot to fill, and a spot that can't be filled from here. */
export const TAKEN = "bg-zinc-700/60 text-zinc-100";
export const openSpot = (past) => `border border-dashed font-medium hover:border-solid hover:border-white hover:bg-zinc-700 hover:text-white ${past ? "border-zinc-700 text-zinc-400" : "border-zinc-500 text-zinc-200"}`;
export const EMPTY = "text-zinc-500";

/** The button next to a day's number that makes it a day off. */
export const CORNER = `rounded-md px-1 text-[11px] hover:bg-zinc-800 hover:text-white ${TAP} max-md:border max-md:border-zinc-700 max-md:px-3 max-md:text-xs`;

// The month `n` after this one, as "2026-12".
export function addMonths(month, n) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Arrows around the month's name. They run `action` with the month to go to, between `first` and `last`. */
// The month's name with arrows and Today. `first` and `last` are as far as the arrows go.
export function monthBar({ month, today, action, first = "", last = "9999" }) {
  const [year, number] = month.split("-").map(Number);
  const go = (text, to, label) => button(text, action, SMALL, `data-month="${to}" ${label ? `aria-label="${label}"` : ""} ${to < first || to > last ? "disabled" : ""}`);
  return `${go("←", addMonths(month, -1), "Month before")}
    <h2 class="w-40 text-center text-lg max-md:w-auto max-md:grow max-md:text-base font-bold text-white">${new Date(year, number - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
    ${go("→", addMonths(month, 1), "Month after")}${go("Today", today.slice(0, 7))}`;
}

/** Picks one week of the term, for the parts that go by week. */
// The same for weeks, on phones. Uses whichever term is open.
export function weekBar() {
  const list = weeks(), at = list.indexOf(state.week), { today } = state.data;
  return `<div class="flex w-full items-center gap-2">${button("←", "week", SMALL, `data-week="${list[at - 1] ?? ""}" aria-label="Week before" ${at > 0 ? "" : "disabled"}`)}
    <select data-change="week" aria-label="Week" class="${INPUT} min-w-0 py-1! text-sm max-md:min-h-11 max-md:grow">${list.map((w, i) => `<option value="${w}" ${w === state.week ? "selected" : ""}>Week ${i + 1}: ${shortDay(w)} to ${shortDay(addDays(w, 6))}${today >= w && today <= addDays(w, 6) ? " (now)" : ""}</option>`).join("")}</select>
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
    : `<td class="h-24 border border-zinc-800 p-1.5 align-top ${day === today ? "bg-red-500/10" : ""}">
      <div class="mb-1.5 flex min-h-6 items-center justify-between"><span class="text-xs font-semibold ${day === today ? "flex h-6 min-w-6 items-center justify-center rounded-full bg-red-600 text-white" : "pl-1 text-zinc-400"}">${Number(day.slice(8))}</span>${corner(day)}</div>
      <div class="space-y-1.5">${body(day)}</div></td>`);
  const rows = Array.from({ length: shown.length / 7 }, (_, i) => `<tr>${shown.slice(i * 7, i * 7 + 7).map(cell).join("")}</tr>`).join("");
  return `<div class="hidden overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60 md:block"><table class="w-full table-fixed border-collapse">
      <thead><tr>${WEEKDAYS.map((d, i) => `<th class="bg-zinc-900 py-2.5 text-xs font-semibold text-zinc-300 ${narrow.includes(i) ? "w-11" : ""}">${d.slice(0, 3)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
    <ul class="space-y-6 md:hidden">${phoneDays.map((day) => `<li><div class="mb-2 flex min-h-11 items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-base font-bold text-white"><span>${WEEKDAYS[weekday(day)]} ${shortDay(day)}${day === today ? ' <span class="ml-1 rounded-full bg-red-600 px-2 py-0.5 text-xs">Today</span>' : ""}</span>${corner(day)}</div>
      <div class="space-y-2">${body(day)}</div></li>`).join("") || `<li class="rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 text-center text-zinc-400">${empty}</li>`}</ul>`;
}

/** The calendar for a term: the whole month, or on a phone just the week that's picked. */
// The whole calendar for a term: the bar on top, then the month, or one week on phones.
export function termCalendar({ extra = "", ...grid }) {
  const { calendar, today } = state.data;
  return `<div class="mb-4 flex flex-wrap items-center gap-2"><div class="hidden flex-wrap items-center gap-2 md:flex">${monthBar({ month: state.month, today, action: "month",
      first: calendar.starts_on.slice(0, 7), last: calendar.ends_on.slice(0, 7) })}</div><div class="w-full md:hidden">${weekBar()}</div>${extra ? `<div class="md:ml-auto">${extra}</div>` : ""}</div>
    ${monthGrid({ month: state.month, today, ...grid })}`;
}
