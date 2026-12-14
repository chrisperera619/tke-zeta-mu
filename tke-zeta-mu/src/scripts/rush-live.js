// Live bid voting: the screen brothers vote on, and the one a rush chair presents from.
import { CARD, INPUT, PLAIN, PRIMARY, button, esc, showMessage } from "./ui.js";
import { photo, plural } from "./page.js";
import { decisionBadge, factsHtml, notesHtml, refresh, render, round, rushee, send, stars, state } from "./rush.js";

let live = { active: false };
let voting = false;       // on the voting screen
let presenting = null;    // the round this rush chair is presenting
let shown = null;         // everything about the rushee being presented
let seconds = 10;
let endsAt = 0;
let asking = null;

export const isVoting = () => voting;
export const isPresenting = () => presenting !== null;

const secondsLeft = () => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));

/* ---------- Keeping up to date ---------- */

// The server answers as soon as something changes, so everyone's screen moves together.
export async function startLive() {
  for (;;) {
    asking = new AbortController();
    try {
      const res = await fetch(`/api/rush/live?since=${live.version ?? ""}&voting=${voting}`, { credentials: "include", signal: asking.signal });
      if (res.status === 401) {
        showMessage("You've been logged out. Log in and try again.", true);
        return;
      }
      if (!res.ok) throw new Error();
      await update(await res.json());
    } catch (error) {
      if (error.name !== "AbortError") await new Promise((done) => setTimeout(done, 2000));
    }
  }
}

// Take in news from the server, and only redraw what changed.
async function update(next) {
  const before = live;
  live = next;
  if (live.open) endsAt = Date.now() + live.seconds_left * 1000;
  const result = live.result && rushee(live.rushee_id);
  if (result) result.decision = live.result;
  let redraw = before.active !== live.active;
  if (isPresenting()) {
    if (!live.active || live.round_id !== presenting) {
      // Another rush chair ended this or started a different round.
      presenting = null;
      redraw = true;
    } else if (live.rushee_id !== shown.id) {
      shown = await send("GET", `/rushees/${live.rushee_id}`);
      redraw = true;
    }
    // Only the presenter reloads everything, so a room full of phones doesn't do it at once.
    if (redraw || (before.open && !live.open)) await refresh();
  }
  if (redraw) render();
  else {
    liveBanner();
    updateLive();
  }
}

/** Ask again now, for example so the server knows this person just opened the voting screen. */
const askAgain = () => {
  live = { ...live, version: "" };
  asking?.abort();
};

/** Change the live session. Drops the request that was waiting, so old news can't overwrite this. */
// Tell the server what the rush chair did, and stop waiting for older news.
async function post(path, body) {
  const result = await send("POST", `/live/${path}`, body);
  asking?.abort();
  return result;
}

// The banner on every tab while a vote is going on.
export function liveBanner() {
  const el = document.getElementById("app-banner");
  const show = live.active && !voting && !isPresenting();
  el.className = show ? `${CARD} border-red-600! mb-6 flex flex-wrap items-center gap-4` : "hidden";
  el.innerHTML = show ? `<p class="grow"><strong class="text-red-400">Live voting now.</strong> Round ${esc(live.number)}: ${esc(live.name)}</p>
    ${button("Join live voting", "join", PRIMARY)}${state.data.is_chair ? button("Run the presentation", "resume", PLAIN) : ""}` : "";
}

/* ---------- Screens ---------- */

// The voting screen, or the one the rush chair presents from.
export function liveHtml() {
  return isPresenting() ? presenterHtml() : `${button("← Leave voting", "leave", `${PLAIN} mb-4`)}<div id="vote-panel" aria-live="polite"></div>`;
}

const VOTES = [["Bid", "bg-emerald-700 hover:bg-emerald-600"], ["Abstain", "bg-zinc-700 hover:bg-zinc-600"], ["No Bid", "bg-red-700 hover:bg-red-600"]];

// What a brother votes on: the rushee, and the buttons while voting is open.
function voterHtml() {
  if (!live.active) return `<div class="${CARD} text-center py-16"><p class="text-xl font-bold mb-2">Waiting for the presentation</p><p class="text-zinc-400">Keep this open. It'll change by itself when a rush chair starts.</p></div>`;
  const vote = live.my_vote ?? "Abstain";
  return `<div class="${CARD} text-center space-y-4">
    <p class="text-sm text-zinc-400">Round ${esc(live.number)}</p>
    <div class="flex justify-center">${photo(live.photo_id, live.name, "w-48 h-48 text-5xl", true)}</div>
    <h2 class="text-3xl font-bold wrap-anywhere">${esc(live.name)}</h2>
    ${live.grad_year ? `<p class="text-zinc-400">Class of ${esc(live.grad_year)}</p>` : ""}
    ${rushee(live.rushee_id) ? `<div class="flex justify-center">${stars(rushee(live.rushee_id))}</div>` : ""}
    ${live.open ? `<p class="text-4xl font-bold tabular-nums" data-countdown role="timer">${secondsLeft()}</p>
      ${live.can_vote ? `<div class="grid grid-cols-3 gap-3 max-w-lg mx-auto">${VOTES.map(([key, color]) =>
        `<button type="button" data-action="vote" data-vote="${key}" aria-pressed="${vote === key}" class="rounded-xl py-5 text-lg font-bold text-white ${color} ${vote === key ? "ring-4 ring-white" : "opacity-70"}">${key}</button>`).join("")}</div>
        <p class="text-sm text-zinc-400">Your vote: <strong class="text-zinc-100">${vote}</strong>. You can change it until time runs out.</p>`
        : '<p class="text-zinc-400">You\'re marked as not voting, so you can only follow along.</p>'}`
      : `<p class="text-lg">${live.result ? `Voting closed. Result: ${decisionBadge(live.result)}` : "Voting hasn't started yet."}</p>`}</div>`;
}

const order = () => round(presenting).rushees;
const place = () => order().findIndex((r) => r.id === live.rushee_id);

// The big screen: the rushee with everything about them, and arrows to the next one.
function presenterHtml() {
  const r = shown;
  const answers = state.data.questions.filter((q) => r.answers[q.id]);
  return `
    <div class="flex flex-wrap items-center gap-3 mb-4">
      ${button("← Previous", "step", PLAIN, `data-by="-1" ${place() <= 0 ? "disabled" : ""}`)}
      <p class="grow text-center text-sm text-zinc-400">Round ${esc(round(presenting).number)}: ${place() + 1} of ${order().length}</p>
      ${button("Next →", "step", PLAIN, `data-by="1" ${place() >= order().length - 1 ? "disabled" : ""}`)}
      ${button("End presentation", "end", "text-red-400 hover:text-red-300 text-sm font-semibold")}</div>
    <div class="grid lg:grid-cols-[1fr_20rem] gap-4 items-start">
      <div class="space-y-4 min-w-0">
        <div class="${CARD} flex flex-wrap gap-5">${photo(r.photo_id, r.name, "w-56 h-56 text-5xl", true)}
          <div class="grow space-y-3"><h2 class="text-3xl font-bold wrap-anywhere">${esc(r.name)}</h2>${stars(r)}</div></div>
        <div class="${CARD}">${factsHtml(r)}</div>
        <div class="${CARD}"><h3 class="font-bold mb-3">Interview answers</h3><div class="space-y-3 text-sm">${answers.map((q) =>
          `<div><p class="text-zinc-400">${esc(q.prompt)}</p><p class="whitespace-pre-line wrap-anywhere">${esc(r.answers[q.id])}</p></div>`).join("") || '<p class="text-zinc-400">None.</p>'}</div></div>
        <div class="${CARD}"><h3 class="font-bold mb-3">Interview notes</h3>${notesHtml(r, "interview", false)}</div>
        <div class="${CARD}"><h3 class="font-bold mb-3">Brother comments</h3>${notesHtml(r, "comment", false)}</div></div>
      <aside class="${CARD} lg:sticky lg:top-4 space-y-4">
        <div class="grid grid-cols-2 gap-3">
          <label class="block text-sm text-zinc-400">Present<input type="number" min="1" max="500" data-change="present" data-what="present" value="${round(presenting).present}" class="${INPUT} mt-1 w-full" /></label>
          <label class="block text-sm text-zinc-400">Timer (sec)<input type="number" min="1" max="600" data-change="present" data-what="seconds" value="${seconds}" class="${INPUT} mt-1 w-full" /></label></div>
        <div id="vote-panel"></div></aside></div>`;
}

// The rush chair's side of it: the timer, the votes so far and the result.
function controlsHtml() {
  const counts = live.counts ?? { Bid: 0, "No Bid": 0, Abstain: 0 };
  const decision = order()[place()]?.decision;
  const total = counts.Bid + counts["No Bid"] + counts.Abstain;
  return `<div class="space-y-4">
    ${live.open ? `<p class="text-5xl font-bold text-center tabular-nums" data-countdown role="timer">${secondsLeft()}</p>${button("Close voting now", "close-vote", `${PRIMARY} w-full`)}`
      : button(`Start voting (${seconds}s)`, "open-vote", `${PRIMARY} w-full py-3!`)}
    <p class="text-sm text-zinc-400">${plural(live.people ?? 0, "person is", "people are")} on the voting screen. ${round(presenting).needed} votes needed.</p>
    <dl class="grid grid-cols-3 gap-2 text-center">${["Bid", "No Bid", "Abstain"].map((key) =>
      `<div class="bg-zinc-950 rounded-lg p-2"><dd class="text-2xl font-bold tabular-nums">${counts[key]}</dd><dt class="text-xs text-zinc-400">${key}</dt></div>`).join("")}</dl>
    <p class="text-sm text-zinc-400">${plural(total, "vote")} in total</p>
    ${live.open ? "" : `<div><p class="text-sm text-zinc-400 mb-2">Decision: ${decisionBadge(decision) || "none yet"}</p>
      <div class="flex flex-wrap gap-2">${["Bid", "Abstain", "No Bid"].map((d) => button(d, "decide-live", "bg-zinc-800 hover:bg-zinc-700 rounded-lg px-3 py-1.5 text-xs font-semibold", `data-decision="${d}"`)).join("")}
      ${button("Reset votes", "reset-vote", "text-red-400 hover:text-red-300 text-xs font-semibold")}</div></div>`}</div>`;
}

// Redraw only the voting part, so typing and scrolling aren't lost.
export function updateLive() {
  const panel = document.getElementById("vote-panel");
  if (panel) panel.innerHTML = isPresenting() ? controlsHtml() : voterHtml();
}

setInterval(() => {
  const el = live.open && document.querySelector("[data-countdown]");
  if (el) el.textContent = secondsLeft();
}, 250);

/* ---------- Buttons ---------- */

// Put a rushee on everyone's screen.
async function showOnScreen(id) {
  shown = await send("GET", `/rushees/${id}`);
  live = await post("show", { round_id: presenting, rushee_id: id });
  state.tab = "voting";
  render();
  window.scrollTo(0, 0);
}

/** Leave whichever live screen is open. */
// Leave the voting screen. If they're presenting, that ends it for everyone.
export async function stopLive() {
  if (isPresenting()) {
    presenting = null;
    live = await post("end");
  }
  if (voting) {
    voting = false;
    askAgain();
  }
}

// Change how long voting lasts, or how many people are there.
export async function changeVote(el) {
  const value = Math.round(Number(el.value));
  if (el.dataset.what === "seconds") seconds = Math.min(600, Math.max(1, value || 10));
  else {
    const { number, held_on } = round(presenting);
    await send("PUT", `/rounds/${presenting}`, { number, held_on, present: value });
    await refresh();
  }
  updateLive();
}

// Do something that changes the result, then get the decisions again.
async function settle(task) {
  live = await task();
  if (live.open) endsAt = Date.now() + live.seconds_left * 1000;
  await refresh();
  updateLive();
}

export const liveActions = {
  async join() {
    state.open = state.detail = null;
    state.tab = "voting";
    voting = true;
    showMessage("");
    askAgain();
    render();
  },
  async leave() {
    await stopLive();
    await refresh();
    render();
  },
  async present(id) {
    const list = round(id).rushees;
    if (live.active && !confirm(`${live.name} is already being presented. Take over?`)) return;
    voting = false;
    presenting = id;
    try {
      await showOnScreen((list.find((r) => !r.decision) ?? list[0]).id);
    } catch (error) {
      presenting = null;
      throw error;
    }
  },
  async resume() {
    await refresh();
    state.open = state.detail = null;
    shown = await send("GET", `/rushees/${live.rushee_id}`);
    presenting = live.round_id;
    state.tab = "voting";
    render();
  },
  step: (_, el) => showOnScreen(order()[place() + Number(el.dataset.by)].id),
  async end() {
    await stopLive();
    await refresh();
    render();
  },
  "open-vote": () => settle(() => post("open", { round_id: presenting, rushee_id: live.rushee_id, seconds })),
  "close-vote": () => settle(() => post("close")),
  "reset-vote": () => settle(() => post("reset")),
  async "decide-live"(_, el) {
    await send("PUT", `/rushees/${live.rushee_id}/decision`, { decision: el.dataset.decision });
    await refresh();
    updateLive();
  },
  async vote(_, el) {
    const result = await send("POST", "/live/vote", { rushee_id: live.rushee_id, vote: el.dataset.vote });
    live.my_vote = result.vote;
    updateLive();
  },
};
