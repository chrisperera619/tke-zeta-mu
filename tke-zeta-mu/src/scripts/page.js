// What the Rush, Social, Wash/Wait On and House Jobs pages share: running buttons and forms, photos, and small helpers.
import { CARD, INPUT, PLAIN, button, dialogError, esc, showMessage } from "./ui.js";

export const view = document.getElementById("app-view");
export const tabsEl = document.getElementById("app-tabs");
export const dialog = document.getElementById("app-dialog");

export const LINK = "text-red-400 hover:text-red-300 text-sm font-semibold";
export const SMALL = "bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-100";
const LABEL = "block text-sm text-zinc-400";

// "2026-12-14" as Dec 14, 2026, or with the weekday.
export function day(text, long = false) {
  const [y, m, d] = text.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US",
    long ? { weekday: "short", month: "long", day: "numeric", year: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

export const time = (text) => new Date(text).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const initials = (name) => esc(name.trim().split(/\s+/).slice(0, 2).map((w) => w[0].toUpperCase()).join(""));
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A labeled box for longer text.
export function textArea(label, name, value = "", attributes = "") {
  return `<label class="${LABEL}">${label}<textarea name="${name}" ${attributes} class="${INPUT} block mt-1 w-full">${esc(value)}</textarea></label>`;
}

// A photo, or the person's initials if there isn't one. Small unless `full`.
export function photo(id, name, size, full = false) {
  return id
    ? `<img src="/api/photos/${esc(id)}${full ? "" : "?thumb=1"}" alt="${esc(name)}" loading="lazy" class="${size} object-cover rounded-xl bg-zinc-800 shrink-0" />`
    : `<div aria-hidden="true" class="${size} rounded-xl bg-zinc-800 text-zinc-400 font-bold flex items-center justify-center shrink-0">${initials(name)}</div>`;
}

export const photoField = (note = "") =>
  `<label class="${LABEL}">Photo ${note}<input type="file" name="photo" accept="image/*" class="block mt-1 w-full text-sm" /></label>`;

// Make a photo smaller, as a JPEG in base64.
async function shrink(image, longest, quality) {
  const scale = Math.min(1, longest / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality).split(",")[1];
}

/** The chosen photo, shrunk and ready to send, or null if there isn't one. */
// The photo picked in a form, at both sizes the server keeps. null if they didn't pick one.
export async function readPhoto(form) {
  const file = form.elements.namedItem("photo").files[0];
  if (!file) return null;
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error("That photo couldn't be opened. Try a JPG or PNG, or a screenshot of it.");
  }
  return { full: await shrink(image, 1200, 0.8), thumb: await shrink(image, 320, 0.75) };
}

/** One name per line, or separated by commas. Repeats are dropped. */
// Names from pasted text, split by lines, commas or tabs, without repeats.
export function readNames(text) {
  const names = new Map();
  for (const part of text.split(/[\n\r,;\t]+/)) {
    const name = part.replace(/\s+/g, " ").trim();
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()];
}

export const values = (form) => Object.fromEntries([...new FormData(form)].filter(([, v]) => typeof v === "string"));

// Show something in the pop-up box.
export function openDialog(html) {
  dialog.innerHTML = html;
  if (!dialog.open) dialog.showModal();
}

// A form in the pop-up box. `name` is its entry in runPage's forms, and `remove` is the Delete button's action.
export function dialogForm(name, title, body, { id = "", save = "Save", remove = "" } = {}) {
  openDialog(`<form data-form="${name}" data-id="${id}" class="space-y-4">
    <h2 class="text-xl font-bold">${title}</h2>${body}
    <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
    <div class="flex gap-2 items-center"><button class="bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-lg px-4 py-2 text-sm font-semibold text-white">${save}</button>
    ${button("Cancel", "close-dialog", PLAIN)}
    ${remove ? `<span class="ml-auto">${button("Delete", remove, LINK, `data-id="${id}"`)}</span>` : ""}</div></form>`);
}

export const stat = (value, label) =>
  `<div class="${CARD} text-center"><p class="text-2xl font-bold">${value}</p><p class="text-xs text-zinc-400">${label}</p></div>`;

/** Run buttons ([data-action]), dropdowns and checkboxes ([data-change]) and forms ([data-form]). */
// Make a page work: each button, drop-down, form and tab runs its named entry here, and errors are shown.
export function runPage({ actions, changes = {}, forms = {}, openTab }) {
  actions = { "close-dialog": () => dialog.close(), ...actions };

  async function run(task, target, form) {
    target.disabled = true;
    try {
      await task();
    } catch (error) {
      const inDialog = (form ?? target.closest("form"))?.querySelector("[data-dialog-error]");
      if (inDialog) dialogError(inDialog.closest("form"), error.message);
      else {
        dialog.close();
        showMessage(error.message, true);
      }
    } finally {
      target.disabled = false;
    }
  }

  tabsEl.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-tab]");
    if (tab) {
      showMessage("");
      run(() => openTab(tab.dataset.tab), tab);
    }
  });
  for (const root of [view, dialog, document.getElementById("app-banner")].filter(Boolean)) {
    root.addEventListener("click", (e) => {
      const target = e.target.closest("[data-action]");
      if (target) run(() => actions[target.dataset.action](target.dataset.id ? Number(target.dataset.id) : undefined, target), target);
    });
    root.addEventListener("change", (e) => {
      const task = changes[e.target.dataset.change];
      if (task) run(() => task(e.target), e.target);
    });
    root.addEventListener("submit", (e) => {
      const task = forms[e.target.dataset.form];
      if (!task) return;
      e.preventDefault();
      run(() => task(e.target, e.submitter), e.submitter ?? e.target.querySelector("button:not([type])"), e.target);
    });
  }
}
