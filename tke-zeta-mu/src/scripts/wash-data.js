// What the parts of the Wash/Wait On page share: its data, dates, names and colors.
import { dialog, plural } from "./page.js";
import { esc, request, showMessage } from "./ui.js";

export const state = { data: null, tab: "calendar", week: null, month: null };

export const MEALS = [["lunch", "Lunch"], ["dinner", "Dinner"]];
export const JOBS = [["waiton", "Wait On"], ["wash", "Wash"]];
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Softer versions of the old spreadsheet's colors, plus yellow for jobs that need approval.
export const STATUS = {
  planned: ["Signed up", "bg-zinc-700/60 border-zinc-600 text-zinc-100"],
  autofilled: ["Autofilled", "bg-orange-500/20 border-orange-500/60 text-orange-200"],
  claimed: ["Needs approval", "bg-yellow-500/20 border-yellow-500/60 text-yellow-200"],
  done: ["Done", "bg-green-500/20 border-green-500/60 text-green-200"],
  solo: ["Solo", "bg-blue-500/25 border-blue-400/60 text-blue-200"],
  missed: ["Missed", "bg-red-500/25 border-red-500/60 text-red-200"],
  excused: ["Excused", "bg-purple-500/25 border-purple-400/60 text-purple-200"],
};

/* ---------- Dates, kept as "2026-12-14" text ---------- */

const toDate = (text) => new Date(`${text}T00:00:00Z`);
export const addDays = (text, n) => new Date(toDate(text).getTime() + n * 86400000).toISOString().slice(0, 10);
export const weekday = (text) => toDate(text).getUTCDay();
export const sunday = (text) => addDays(text, -weekday(text));
export const shortDay = (text) => `${Number(text.slice(5, 7))}/${Number(text.slice(8))}`;

// The Sunday of every week in the term.
export function weeks() {
  const { starts_on, ends_on } = state.data.calendar;
  const list = [];
  for (let week = sunday(starts_on); week <= ends_on; week = addDays(week, 7)) list.push(week);
  return list;
}

/* ---------- People and spots ---------- */

export const person = (id) => state.data.brothers.find((b) => b.id === id);
export const nameOf = (id) => esc(person(id)?.last_name ?? "Someone");
/** Away on IQP for the term being shown. */
export const isAway = (id) => Boolean(state.data.calendar) && person(id)?.iqp_term === state.data.calendar.term;
/** The new members who go along with this brother. */
export const littles = (id) => state.data.brothers.filter((b) => b.new_member && b.big_id === id && !isAway(b.id));
export const spotById = (id) => state.data.spots.find((s) => s.id === id);
export const isOff = (day) => state.data.days_off.includes(day);
export const inWeek = (s, week) => s.day >= week && s.day <= addDays(week, 6);
export const jobLabel = (s) => `${MEALS.find(([k]) => k === s.meal)[1]} ${JOBS.find(([k]) => k === s.job)[1]}`;
export const spotLabel = (s) => `${WEEKDAYS[weekday(s.day)]} ${shortDay(s.day)}, ${jobLabel(s)}`;

/** What to show for a spot. Autofilled people stay orange until they've been marked. */
export const look = (s) => (s.little && s.status === "missed" && !isOff(s.day) ? ["Didn't go", STATUS.planned[1]] : STATUS[isOff(s.day) ? "excused" : s.status === "planned" && s.autofilled ? "autofilled" : s.status]);

/** Everyone on a spot: whoever signed up, then the new members with them, each with their own mark. */
// Everyone on a job: whoever has it, then any new members who go along.
export function onSpot(s) {
  const marks = state.data.little_marks.filter((m) => m.spot_id === s.id);
  const ids = new Set([...littles(s.brother_id).map((b) => b.id), ...marks.map((m) => m.brother_id)]);
  return [s, ...[...ids].map((id) => ({ ...s, little: true, autofilled: false, claimed_solo: false, status: "planned", points: 0, ...marks.find((m) => m.brother_id === id), brother_id: id }))];
}

export const everyone = () => state.data.spots.flatMap(onSpot);

// Jobs where anyone on them needs approval, and past ones that aren't marked. New members can't lose
// points, so it's fine if they haven't been.
export const toApprove = () => state.data.spots.filter((s) => !isOff(s.day) && onSpot(s).some((p) => p.status === "claimed"));
export const notMarked = () => state.data.spots.filter((s) => s.day < state.data.today && !isOff(s.day)
  && s.status === "planned" && !onSpot(s).some((p) => p.status === "claimed"));

export const people = (list) => [...list].sort((a, b) => a.last_name.localeCompare(b.last_name))
  .map((b) => ({ key: b.id, label: esc(b.first_name ? `${b.last_name}, ${b.first_name}` : b.last_name) }));

/** People on the meal plan who still need to sign up that week. */
// People on the meal plan who haven't signed up for enough that week.
export function stillNeed(week) {
  const { calendar, meal_plan, week_excusals, spots } = state.data;
  return meal_plan.filter((id) => !person(id)?.new_member && !isAway(id) && !week_excusals.some((e) => e.week === week && e.brother_id === id)
    && spots.filter((s) => s.brother_id === id && inWeek(s, week)).length < calendar.per_week)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
}

/* ---------- Talking to the server ---------- */

export const send = (method, path, body) => request(method, `/api/wash${path}`, body);
export const here = (path = "") => `/calendars/${state.data.calendar.id}${path}`;

// Get a term again, staying on the same week if it's in it.
export async function refresh(id = state.data?.calendar?.id) {
  state.data = await send("GET", id ? `?calendar=${id}` : "");
  pickWeek();
}

const firstDay = (a, b) => (a > b ? a : b);

/** Go to a week, and the month it's in. */
// Go to a week, and the month it's in.
export function setWeek(week) {
  const { calendar, today } = state.data;
  state.week = week;
  state.month = (sunday(today) === week ? today : firstDay(week, calendar.starts_on)).slice(0, 7);
}

/** Go to a month, and its first week. This month goes to this week. */
// Go to a month, and a week in it, so phones and computers stay together.
export function setMonth(month) {
  const { calendar, today } = state.data;
  const list = weeks();
  const week = sunday(today.startsWith(month) ? today : firstDay(`${month}-01`, calendar.starts_on));
  state.week = list.includes(week) ? week : week < list[0] ? list[0] : list.at(-1);
  state.month = month;
}

/** Stay on the same week and month if this term has them. Otherwise go to this week, or the closest one. */
// Start on this week, or the closest one in the term. Leaves it alone if it's already fine.
export function pickWeek() {
  const { calendar, today } = state.data;
  if (!calendar) return;
  const list = weeks();
  const inTerm = state.month >= calendar.starts_on.slice(0, 7) && state.month <= calendar.ends_on.slice(0, 7);
  if (list.includes(state.week) && inTerm) return;
  setWeek(list.includes(sunday(today)) ? sunday(today) : today < list[0] ? list[0] : list.at(-1));
}

let draw;
export const setDraw = (fn) => { draw = fn; };

/** Save something, then show the page as it is now. */
// Save something, then get everything again and redraw. `message` can be made from the result.
export async function change(task, message = "Saved.", id) {
  const result = await task();
  await refresh(id ?? undefined);
  dialog.close();
  draw();
  showMessage(typeof message === "function" ? message(result) : message);
  return result;
}

export const spotsText = (n) => plural(n, "spot");
