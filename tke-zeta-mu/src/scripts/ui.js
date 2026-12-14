// Shared by the points and attendance pages.
export const INPUT = "bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 focus:outline-none focus:border-red-500";
export const PRIMARY = "bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-lg px-4 py-2 text-sm font-semibold text-white";
export const PLAIN = "bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 rounded-lg px-4 py-2 text-sm font-semibold text-zinc-100";
export const CARD = "bg-zinc-900 border border-zinc-800 rounded-xl p-5";
export const TABLE = "w-full text-sm whitespace-nowrap";
export const WRAP = "overflow-x-auto border border-zinc-800 rounded-xl";
export const TH = "px-3 py-2 text-left font-semibold text-zinc-400 bg-zinc-900";
export const TD = "px-3 py-2 border-t border-zinc-800";

export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

export function showMessage(text, isError = false) {
  const el = document.getElementById("points-message");
  el.textContent = text;
  el.className = !text ? "hidden" : isError
    ? "mb-4 text-sm rounded-lg p-3 bg-red-950/60 border border-red-800 text-red-300"
    : "mb-4 text-sm rounded-lg p-3 bg-emerald-950/60 border border-emerald-800 text-emerald-300";
  if (isError) el.scrollIntoView({ block: "nearest" });
}

export async function request(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Could not reach the server. If it was asleep, wait a minute and try again.");
  }
  const result = await res.json().catch(() => ({}));
  if (res.ok) return result;
  if (res.status === 401) throw new Error("You've been logged out. Log in and try again.");
  throw new Error(
    typeof result.detail === "string" ? result.detail : "Some of those values aren't valid. Check them and try again.");
}

export function tabButton(key, label, selected) {
  return `<button type="button" role="tab" aria-selected="${selected}" data-tab="${key}"
    class="px-3 py-1.5 rounded-lg text-sm font-semibold ${selected ? "bg-red-600 text-white" : "bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"}">${label}</button>`;
}

/** At the end of a page's tabs, for people who can change its settings. */
export const adminLink = (href) =>
  `<a href="${href}" class="ml-auto self-center text-sm font-semibold text-red-400 hover:text-red-300">Admin settings</a>`;

export function button(text, action, style = PLAIN, attributes = "") {
  return `<button type="button" data-action="${action}" class="${style}" ${attributes}>${text}</button>`;
}

export function field(label, name, value, attributes = "") {
  return `<label class="block text-sm text-zinc-400">${label}<input name="${name}" value="${esc(value)}" ${attributes} class="${INPUT} block mt-1 w-full" /></label>`;
}

export const options = (list, selected) => list.map((o) =>
  `<option value="${o.key}" ${o.key === selected ? "selected" : ""}>${o.label}</option>`).join("");

export function choice(label, name, list, selected) {
  return `<label class="block text-sm text-zinc-400">${label}<select name="${name}" class="${INPUT} block mt-1 w-full">${options(list, selected)}</select></label>`;
}

export function dialogButtons(deleteAction, id) {
  return `<p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
    <div class="flex gap-2"><button class="${PRIMARY}">Save</button>${button("Cancel", "close-dialog")}
    ${deleteAction ? `<span class="ml-auto">${button("Remove", deleteAction, "text-red-400 hover:text-red-300 text-sm font-semibold px-2 py-2", `data-id="${id}"`)}</span>` : ""}</div>`;
}

export function dialogError(form, message) {
  const el = form.querySelector("[data-dialog-error]");
  el.textContent = message;
  el.classList.remove("hidden");
}
