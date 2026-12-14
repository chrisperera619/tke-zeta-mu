// What the parts of the Jobs page share. Its data has the same shape as Wash/Wait On, so the dates,
// names and new member rules come from there.
import { dialog } from "./page.js";
import { request, showMessage } from "./ui.js";
import { WEEKDAYS, pickWeek, shortDay, state, weekday } from "./wash-data.js";

export const jobById = (id) => state.data.jobs.find((j) => j.id === id);
export const spotAt = (job, day) => state.data.spots.find((s) => s.job_id === job && s.day === day);
export const spotName = (s) => `${WEEKDAYS[weekday(s.day)]} ${shortDay(s.day)}, ${jobById(s.job_id).name}`;
export const houseLabel = (key = state.data.house) => state.data.houses.find((h) => h.key === key).label;

export const send = (method, path, body) => request(method, `/api/jobs${path}`, body);
export const here = (path = "") => `/calendars/${state.data.calendar.id}${path}`;

/** Load a house. Without one, the server picks the house this person has jobs in. */
// Get a house's jobs again. Stays on the same calendar unless the house changes.
export async function refresh(house = state.data?.house, calendar = house === state.data?.house ? state.data?.calendar?.id : null) {
  const query = new URLSearchParams({ ...(house && { house }), ...(calendar && { calendar }) });
  state.data = await send("GET", `?${query}`);
  pickWeek();
}

let draw;
export const setDraw = (fn) => { draw = fn; };

/** Save something, then show the page as it is now. */
// Save something, then get everything again and redraw. `message` can be made from the result.
export async function change(task, message = "Saved.", calendar) {
  const result = await task();
  await refresh(state.data.house, calendar ?? state.data.calendar?.id);
  dialog.close();
  draw();
  showMessage(typeof message === "function" ? message(result) : message);
  return result;
}
