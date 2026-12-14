// Asking to take a job someone else has, on Wash/Wait On and House Jobs. An admin has to approve it.
import { LINK } from "./page.js";
import { CARD, PRIMARY, button, esc } from "./ui.js";
import { isAway, isOff, nameOf, person, spotById, state } from "./wash-data.js";

export const requests = () => state.data.requests ?? [];
const asked = (s) => requests().some((r) => r.spot_id === s.id && r.brother_id === state.data.me);

/** Each page gives its own way to save and to name a job, and any extra rule for who can take one. */
// The parts of switching both pages use. Each page says how to send, redraw and name its own jobs.
export function switching({ send, change, label, allowed }) {
  const path = (id) => `/spots/${id}/request`;
  const name = (id) => person(id)?.last_name ?? "Someone";

  /** Admins don't have to ask. They can already put anyone on a job. */
  function canAsk(s) {
    const { me, can_edit, calendar, today } = state.data;
    return !can_edit && !state.data.view_only && me && s.brother_id !== me && !person(me).new_member && !isAway(me) && !calendar.closed
      && s.status === "planned" && s.day >= today && !isOff(s.day) && allowed(s, me);
  }

  return {
    /** The person's name as a button, if it's one this member can ask for. */
    askButton: (s, text, style, title) => (canAsk(s) ? button(text, asked(s) ? "unask" : "ask", `${style} cursor-pointer hover:bg-zinc-600`,
      `data-id="${s.id}" ${title.replace(/"$/, asked(s) ? '. Click to cancel your request"' : '. Click to ask for this one"')}`) : ""),

    /** A small line under the name when somebody wants the job. */
    noteHtml: (s) => requests().filter((r) => r.spot_id === s.id).map((r) =>
      `<span class="block text-[11px] font-normal text-amber-300 no-underline">${r.brother_id === state.data.me ? "You asked for this" : `${nameOf(r.brother_id)} wants this`}</span>`).join(""),

    /** What this member is still waiting on, and how to ask for a job. */
    waitingHtml() {
      const mine = requests().filter((r) => r.brother_id === state.data.me);
      const { can_edit, calendar, me } = state.data;
      const hint = can_edit || state.data.view_only || calendar.closed || !me || person(me).new_member || isAway(me) ? "" : '<p class="mb-4 text-sm text-zinc-400">Want a job someone else has? Click their name to ask for it. An admin has to approve it.</p>';
      return can_edit || !mine.length ? hint : `<section class="${CARD} mb-6 text-sm"><h2 class="font-bold">Waiting for an admin to approve</h2>
        <ul class="mt-2">${mine.map((r) => { const s = spotById(r.spot_id); return `<li class="flex flex-wrap items-center gap-2 border-t border-zinc-800 py-2"><span class="grow">${esc(label(s))}, from ${nameOf(s.brother_id)}</span>${button("Cancel request", "unask", LINK, `data-id="${s.id}"`)}</li>`; }).join("")}</ul></section>${hint}`;
    },

    approveHtml() {
      const list = requests();
      return !list.length ? "" : `<h2 class="mb-3 text-lg font-bold">Switch requests (${list.length})</h2>
        <ul class="mb-8 space-y-3">${list.map((r) => {
          const s = spotById(r.spot_id);
          const who = `data-id="${s.id}" data-person="${r.brother_id}"`;
          return `<li class="${CARD} flex flex-wrap items-center gap-2 text-sm"><div class="grow"><p class="text-zinc-300">${esc(label(s))}</p>
            <p><b class="text-zinc-100">${nameOf(r.brother_id)}</b> wants to take this from <b class="text-zinc-100">${nameOf(s.brother_id)}</b></p></div>
            ${button("Approve", "approve-switch", PRIMARY, who)}${button("Deny", "deny-switch", undefined, who)}</li>`;
        }).join("")}</ul>`;
    },

    actions: {
      async ask(id) {
        const s = spotById(id);
        if (confirm(`Ask to take ${label(s)} from ${name(s.brother_id)}? An admin has to approve it. If they do, it's your job, and you lose points if you don't do it.`)) await change(() => send("POST", path(id)), "Request sent. Nothing changes until an admin approves it.");
      },
      async unask(id) {
        if (confirm(`Cancel your request for ${label(spotById(id))}?`)) await change(() => send("DELETE", path(id)), "Request canceled.");
      },
      "approve-switch": (id, el) => change(() => send("PUT", `${path(id)}/${el.dataset.person}`, { approve: true }), `Switched. It's ${name(Number(el.dataset.person))}'s job now.`),
      "deny-switch": (id, el) => change(() => send("PUT", `${path(id)}/${el.dataset.person}`, { approve: false }), "Denied. Nothing changed."),
    },
  };
}
