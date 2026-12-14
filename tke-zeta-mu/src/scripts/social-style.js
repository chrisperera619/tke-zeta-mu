// The look of the Social page, matching the chapter's old social site. Guys are blue, girls are pink.
export const CARD = "rounded-xl border border-zinc-800 bg-zinc-900/80 p-6";
export const INPUT = "rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 placeholder:text-zinc-500 focus:border-red-500 focus:outline-none";
const BIG = "rounded-md px-4 py-2 text-sm font-bold uppercase tracking-wide text-white disabled:opacity-50";
export const PRIMARY = `${BIG} bg-red-600 hover:bg-red-500`;
export const PLAIN = "rounded-md border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-semibold uppercase tracking-wide text-zinc-200 hover:border-red-500 hover:bg-zinc-700 disabled:opacity-50";
export const SMALL = "rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-200 hover:border-red-500 hover:bg-zinc-700 disabled:opacity-40";
export const EYEBROW = "text-xs font-semibold uppercase tracking-[0.2em]";

export const SIDES = {
  male: { title: "Guys", one: "Guy", text: "text-blue-400", button: `${BIG} bg-blue-600 hover:bg-blue-500`, picked: "border-blue-600 bg-blue-600 text-white",
    panel: "border-blue-500/40 bg-blue-950/30", row: "border-blue-500/25" },
  female: { title: "Girls", one: "Girl", text: "text-pink-400", button: `${BIG} bg-pink-600 hover:bg-pink-500`, picked: "border-pink-600 bg-pink-600 text-white",
    panel: "border-pink-500/40 bg-pink-500/10", row: "border-pink-500/25" },
};

/** An on/off switch. It runs the change named in `attributes`. */
export const toggle = (label, on, attributes) => `<label class="flex cursor-pointer items-center gap-3 text-sm font-medium text-zinc-300">
  <input type="checkbox" role="switch" ${on ? "checked" : ""} ${attributes} class="peer sr-only" />
  <span aria-hidden="true" class="relative h-8 w-14 shrink-0 rounded-full bg-zinc-600 transition after:absolute after:left-1 after:top-1 after:h-6 after:w-6 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-red-600 peer-checked:after:translate-x-6 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white"></span>${label}</label>`;
