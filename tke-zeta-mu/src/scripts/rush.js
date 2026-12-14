// The Rush page: rushees, interviews, voting rounds and bid giveouts. Live voting is in rush-live.js.
import { CARD, INPUT, PLAIN, PRIMARY, TABLE, TD, TH, WRAP, button, esc, field, options, request, showMessage, tabButton } from "./ui.js";
import { LINK, SMALL, day, dialog, dialogForm, photo, photoField, plural, readPhoto, runPage, stat, tabsEl, textArea, time, values, view } from "./page.js";
import { changeVote, isPresenting, isVoting, liveActions, liveBanner, liveHtml, startLive, stopLive, updateLive } from "./rush-live.js";

const API = "/api/rush";
export const send = (method, path, body) => request(method, API + path, body);

export const state = { data: null, tab: "rushees", open: null, detail: null, part: "info" };
let search = "";
let filter = "all";
let sort = "name";
let editingRound = null;

const FILTERS = [["all", "All"], ["interviewed", "Interviewed"], ["Bid", "Bid"], ["No Bid", "No Bid"]];
const SORTS = [["name", "A–Z"], ["rating", "Highest rated"], ["newest", "Newest added"]].map(([key, label]) => ({ key, label }));
const DECISION_COLORS = {
  Bid: "bg-emerald-950 text-emerald-300 border-emerald-800",
  "No Bid": "bg-red-950 text-red-300 border-red-800",
  Abstain: "bg-amber-950 text-amber-300 border-amber-800",
};

export const rushee = (id) => state.data.rushees.find((r) => r.id === id);
export const round = (id) => state.data.rounds.find((r) => r.id === id);

const badge = (text, style) => `<span class="inline-block border rounded-md px-2 py-0.5 text-xs font-semibold ${style}">${text}</span>`;
export const decisionBadge = (decision) => (decision ? badge(decision === "Abstain" ? "Abstained" : decision, DECISION_COLORS[decision]) : "");
const badges = (r) => `${r.interviewed ? badge("Interviewed", "bg-sky-950 text-sky-300 border-sky-800") : ""} ${decisionBadge(r.decision)}`;

// The stars to rate someone with, and their average.
export function stars(r) {
  return `<div data-stars="${r.id}" class="flex flex-wrap items-center gap-x-2 text-sm">
    <span role="group" aria-label="Your rating for ${esc(r.name)}">${[1, 2, 3, 4, 5].map((n) =>
      `<button type="button" data-action="rate" data-id="${r.id}" data-stars-value="${n}" aria-label="${n} out of 5" aria-pressed="${r.mine === n}"
        class="text-2xl leading-none px-0.5 ${n <= (r.mine ?? 0) ? "text-amber-400" : "text-zinc-600 hover:text-amber-200"}">★</button>`).join("")}</span>
    <span class="text-zinc-400">${r.ratings ? `${r.average.toFixed(1)} / 5 (${plural(r.ratings, "rating")})` : "No ratings yet"}</span></div>`;
}

// Get everything again, and the open rushee.
export async function refresh() {
  state.data = await send("GET", "");
  if (state.open) state.detail = await send("GET", `/rushees/${state.open}`);
}

// Save something, then get everything again and redraw.
async function change(task, success) {
  const result = await task();
  if (dialog.open) dialog.close();
  await refresh();
  render();
  showMessage(success ?? "");
  return result;
}

/* ---------- Rushees ---------- */

// The Rushees tab: the counts, the search and everyone's card.
function rosterHtml() {
  const { rushees, is_chair } = state.data;
  const count = (test) => rushees.filter(test).length;
  return `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
      ${stat(rushees.length, "Rushees")}${stat(count((r) => r.interviewed), "Interviewed")}
      ${stat(count((r) => r.decision === "Bid"), "Bids")}${stat(count((r) => r.decision === "No Bid"), "No bids")}</div>
    <div class="flex flex-wrap gap-3 items-center mb-4">
      <input type="search" data-search value="${esc(search)}" placeholder="Search name, year, major, hometown or dorm" aria-label="Search rushees" class="${INPUT} grow min-w-56" />
      <select data-change="sort" aria-label="Sort" class="${INPUT}">${options(SORTS, sort)}</select>
      ${button("+ Add rushee", "add-rushee", PRIMARY)}</div>
    <div class="flex flex-wrap gap-2 mb-5">
      ${FILTERS.map(([key, label]) => `<button type="button" data-action="filter" data-filter="${key}" aria-pressed="${filter === key}"
        class="px-3 py-1.5 rounded-lg text-sm font-semibold ${filter === key ? "bg-zinc-100 text-zinc-900" : "bg-zinc-900 border border-zinc-800 text-zinc-300"}">${label}</button>`).join("")}
      ${is_chair ? `<span class="ml-auto flex flex-wrap gap-3 items-center text-sm"><a class="${LINK}" href="${API}/export/all" download>Export full list</a>
        <a class="${LINK}" href="${API}/export/bids" download>Export bid list</a></span>` : ""}</div>
    <div id="roster">${cardsHtml()}</div>`;
}

// The cards that match the search and filter, in the chosen order.
function cardsHtml() {
  const words = search.trim().toLowerCase();
  const list = state.data.rushees.filter((r) =>
    (filter === "all" || (filter === "interviewed" ? r.interviewed : r.decision === filter)) &&
    (!words || [r.name, r.grad_year, r.major, r.hometown, r.dorm].some((v) => v.toLowerCase().includes(words))));
  if (sort === "rating") list.sort((a, b) => b.average - a.average || b.ratings - a.ratings);
  if (sort === "newest") list.sort((a, b) => b.id - a.id);
  if (!list.length) return `<p class="${CARD} text-zinc-400">${state.data.rushees.length ? "No one matches that." : "No rushees yet. Add the first one."}</p>`;
  return `<ul class="grid sm:grid-cols-2 gap-3">${list.map((r) => `<li class="${CARD} flex gap-4">
    ${photo(r.photo_id, r.name, "w-16 h-16")}
    <div class="min-w-0 grow space-y-1">
      <button type="button" data-action="open" data-id="${r.id}" class="text-left text-lg font-bold hover:text-red-400 wrap-anywhere">${esc(r.name)}</button>
      <p class="text-sm text-zinc-400 wrap-anywhere">${esc([r.grad_year && `Class of ${r.grad_year}`, r.major].filter(Boolean).join(" · ")) || "No details yet"}</p>
      ${stars(r)}
      <p class="text-xs text-zinc-400">${badges(r)} ${plural(r.comments, "comment")}</p></div></li>`).join("")}</ul>`;
}

const rusheeFields = (r = {}) => `
  ${field("Name", "name", r.name, 'required maxlength="100"')}
  <div class="grid grid-cols-2 gap-3">
    ${field("Graduation year", "grad_year", r.grad_year, 'maxlength="20"')}${field("Major", "major", r.major, 'maxlength="120"')}
    ${field("Hometown", "hometown", r.hometown, 'maxlength="120"')}${field("Dorm", "dorm", r.dorm, 'maxlength="120"')}
    ${field("Phone", "phone", r.phone, 'type="tel" maxlength="40"')}${field("Grades", "grades", r.grades, 'maxlength="200"')}</div>
  ${textArea("Description", "description", r.description, 'rows="4" maxlength="3000"')}
  ${photoField(r.photo_id ? "(choose one to replace it)" : "")}`;

// A rushee's details.
export function factsHtml(r) {
  return `<dl class="grid sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">${[["Graduation year", r.grad_year], ["Major", r.major], ["Hometown", r.hometown],
    ["Dorm", r.dorm], ["Phone", r.phone], ["Grades", r.grades], ["Added by", r.added_by]].map(([label, value]) =>
    `<div><dt class="text-zinc-400">${label}</dt><dd class="wrap-anywhere">${esc(value) || "—"}</dd></div>`).join("")}
    <div class="sm:col-span-2"><dt class="text-zinc-400">Description</dt><dd class="whitespace-pre-line wrap-anywhere">${esc(r.description) || "—"}</dd></div></dl>`;
}

// Comments or interview notes, with a box to add one if they can.
export function notesHtml(r, kind, canWrite) {
  const list = r.notes.filter((n) => n.kind === kind);
  return `<ul class="space-y-3 mb-3">${list.map((n) => `<li class="bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-sm">
      <p class="whitespace-pre-line wrap-anywhere">${esc(n.body)}</p>
      <p class="text-xs text-zinc-400 mt-1">${esc(n.author)}, ${time(n.created_at)} ${n.can_delete && canWrite ? button("Delete", "delete-note", `${LINK} text-xs ml-2`, `data-id="${n.id}"`) : ""}</p></li>`).join("")
      || '<li class="text-sm text-zinc-400">None yet.</li>'}</ul>
    ${canWrite ? `<form data-form="note" data-kind="${kind}" data-id="${r.id}" class="flex flex-wrap gap-2">
      <textarea name="body" required maxlength="2000" rows="2" aria-label="${kind === "comment" ? "New comment" : "New interview note"}" class="${INPUT} grow min-w-56"></textarea>
      <button class="${PLAIN} self-end">Post</button></form>` : ""}`;
}

// The interview questions. Only interviewers can type in them.
function answersHtml(r) {
  const canEdit = state.data.is_interviewer;
  return `<p id="answers-status" role="status" class="text-sm text-zinc-400 mb-4">${canEdit
    ? "Answers save as you type. Filling in at least one marks them as interviewed." : "Interviewers and rush chairs fill these in."}</p>
    <div class="space-y-4">${state.data.questions.map((q) => (canEdit
      ? textArea(esc(q.prompt), `answer-${q.id}`, r.answers[q.id], `data-answer="${q.id}" rows="3" maxlength="5000"`)
      : `<div><p class="text-sm text-zinc-400">${esc(q.prompt)}</p><p class="whitespace-pre-line wrap-anywhere">${esc(r.answers[q.id]) || "—"}</p></div>`)).join("")}</div>`;
}

// One rushee's page.
function detailHtml() {
  const r = state.detail;
  const part = (key, label) => `<button type="button" data-action="part" data-part="${key}" aria-pressed="${state.part === key}"
    class="px-3 py-1.5 rounded-lg text-sm font-semibold ${state.part === key ? "bg-zinc-100 text-zinc-900" : "bg-zinc-800 text-zinc-300"}">${label}</button>`;
  return `
    ${button("← All rushees", "close-rushee", `${LINK} mb-4`)}
    <div class="${CARD} flex flex-wrap gap-5 mb-4">
      ${r.photo_id ? `<button type="button" data-action="photo" aria-label="View larger photo">${photo(r.photo_id, r.name, "w-28 h-28")}</button>` : photo(null, r.name, "w-28 h-28 text-3xl")}
      <div class="space-y-2 grow"><h2 class="text-2xl font-bold wrap-anywhere">${esc(r.name)}</h2><p>${badges(r)}</p>${stars(r)}</div></div>
    ${state.data.is_chair ? `<div class="${CARD} mb-4"><p class="text-sm text-zinc-400 mb-2">Decision. Clearing it lets them be voted on again.</p>
      <div class="flex flex-wrap gap-2">${["", "Bid", "Abstain", "No Bid"].map((d) =>
        button(d || "No decision", "decide", r.decision === d ? PRIMARY : PLAIN, `data-id="${r.id}" data-decision="${d}" aria-pressed="${r.decision === d}"`)).join("")}</div></div>` : ""}
    <div class="flex gap-2 mb-4">${part("info", "Info")}${part("questions", "Interview questions")}</div>
    ${state.part === "questions" ? `<div class="${CARD}">${answersHtml(r)}</div>` : `
      <div class="${CARD} mb-4">${factsHtml(r)}<div class="flex gap-3 mt-5">${button("Edit info", "edit-rushee", PLAIN)}
        ${state.data.is_chair ? button("Delete rushee", "delete-rushee", LINK) : ""}</div></div>
      <div class="${CARD} mb-4"><h3 class="font-bold mb-3">Interview notes</h3>${notesHtml(r, "interview", state.data.is_interviewer)}</div>
      <div class="${CARD}"><h3 class="font-bold mb-3">Brother comments</h3>${notesHtml(r, "comment", true)}</div>`}`;
}

/* Answers save a moment after you stop typing. They're also saved before leaving the rushee. */
let waiting = {};
let saveTimer;

// Save interview answers typed since the last save. Also called before leaving, so none are lost.
async function saveAnswers() {
  clearTimeout(saveTimer);
  if (!Object.keys(waiting).length) return;
  const answers = waiting;
  const id = state.open;
  waiting = {};
  const status = () => document.getElementById("answers-status");
  if (status()) status().textContent = "Saving...";
  try {
    const { interviewed } = await send("PUT", `/rushees/${id}/answers`, { answers });
    rushee(id).interviewed = interviewed;
    if (state.detail?.id === id) {
      state.detail.interviewed = interviewed;
      Object.assign(state.detail.answers, answers);
    }
    if (status()) status().textContent = "Saved.";
  } catch (error) {
    waiting = { ...answers, ...waiting };
    if (status()) status().textContent = "Not saved. Keep this page open.";
    throw error;
  }
}

/* ---------- Voting rounds ---------- */

// The Voting tab: the way into live voting, and every round.
function roundsHtml() {
  const { rounds, is_chair } = state.data;
  return `
    <div class="${CARD} mb-6 flex flex-wrap items-center gap-4"><p class="grow min-w-56 text-sm text-zinc-300">When a rush chair starts presenting, vote from here on your phone.</p>
      ${button("Go to the voting screen", "join", PRIMARY)}</div>
    ${is_chair ? `<p class="mb-4">${button("+ New round", "add-round", PLAIN)}</p>` : ""}
    ${rounds.length ? [...rounds].reverse().map(roundHtml).join("") : `<p class="${CARD} text-zinc-400">No voting rounds yet.</p>`}`;
}

// One voting round, with its rushees in order.
function roundHtml(item) {
  const chair = state.data.is_chair;
  const editing = editingRound === item.id;
  const inRound = new Set(item.rushees.map((r) => r.id));
  const canAdd = state.data.rushees.filter((r) => !inRound.has(r.id) && r.interviewed && ["", "Abstain"].includes(r.decision));
  return `<section class="${CARD} mb-4">
    <div class="flex flex-wrap items-center gap-3 mb-3"><div class="grow"><h2 class="text-lg font-bold">Round ${esc(item.number)}</h2>
      <p class="text-sm text-zinc-400">${day(item.held_on)}. ${item.present} present, ${item.needed} votes needed.</p></div>
      ${chair ? `${button("Start presentation", "present", PRIMARY, `data-id="${item.id}" ${item.rushees.length ? "" : "disabled"}`)}
        ${button("Sort automatically", "sort-round", SMALL, `data-id="${item.id}"`)}${button(editing ? "Done" : "Change list", "edit-round-list", SMALL, `data-id="${item.id}"`)}
        ${button("Edit", "edit-round", SMALL, `data-id="${item.id}"`)}` : ""}</div>
    ${item.rushees.length ? `<ol class="divide-y divide-zinc-800">${item.rushees.map(({ id, decision }, i) => `<li class="py-2 flex items-center gap-3 text-sm">
      <span class="text-zinc-400 w-6 text-right">${i + 1}</span>${photo(rushee(id).photo_id, rushee(id).name, "w-9 h-9 text-xs")}
      <button type="button" data-action="open" data-id="${id}" class="grow text-left font-medium hover:text-red-400 wrap-anywhere">${esc(rushee(id).name)}</button>
      ${decisionBadge(decision)}${editing ? moveButtons(item.rushees.length, i, "move-in-round", `data-id="${item.id}" data-rushee="${id}"`)
        + button("Remove", "remove-from-round", LINK, `data-id="${item.id}" data-rushee="${id}"`) : ""}</li>`).join("")}</ol>`
      : `<p class="text-sm text-zinc-400">No one in this round yet.${chair ? " Use Sort automatically to add everyone who's been interviewed and still needs a vote." : ""}</p>`}
    ${editing && canAdd.length ? `<select data-change="add-to-round" data-round="${item.id}" aria-label="Add someone to this round" class="${INPUT} mt-3">
      <option value="">Add someone...</option>${options(canAdd.map((r) => ({ key: r.id, label: esc(r.name) })))}</select>` : ""}
    </section>`;
}

const moveButtons = (count, i, action, attributes) =>
  button("↑", action, SMALL, `${attributes} data-by="-1" aria-label="Move up" ${i === 0 ? "disabled" : ""}`)
  + button("↓", action, SMALL, `${attributes} data-by="1" aria-label="Move down" ${i === count - 1 ? "disabled" : ""}`);

// The list with one item moved up or down by one.
function moved(list, item, by) {
  const order = [...list];
  const at = order.indexOf(item);
  [order[at], order[at + by]] = [order[at + by], order[at]];
  return order;
}

const roundOrder = (id) => round(id).rushees.map((r) => r.id);
const saveRound = (id, rushee_ids) => change(() => send("PUT", `/rounds/${id}/rushees`, { rushee_ids }));

const roundFields = (r = { present: "", held_on: state.data.today, number: state.data.rounds.length + 1 }) => `
  ${field("Round number", "number", r.number, 'required maxlength="20"')}${field("Date", "held_on", r.held_on, 'type="date" required')}
  ${field("How many people are present", "present", r.present, 'type="number" min="1" max="500" required')}
  <p class="text-sm text-zinc-400">Two thirds of the people present have to agree for a Bid or No Bid.</p>`;

/* ---------- Bid giveouts ---------- */

// Everyone with a bid, in the order they go out.
function giveoutList() {
  const saved = new Map(state.data.giveouts.map((g) => [g.rushee_id, g]));
  return state.data.rushees.filter((r) => r.decision === "Bid")
    .map((r) => ({ ...r, car: saved.get(r.id) ?? { position: 1000, driver: "", brother2: "", brother3: "" } }))
    .sort((a, b) => a.car.position - b.car.position);
}

// The Bid Giveouts tab: who is driving to each person, and which cars are out.
function giveoutsHtml() {
  const list = giveoutList();
  const out = list.filter((r) => r.car.sent_at && !r.car.returned_at).length;
  if (!list.length) return `<p class="${CARD} text-zinc-400">No one has a bid yet. People show up here once they're marked Bid.</p>`;
  return `<p class="mb-4 font-semibold">${plural(out, "car")} out</p><ol class="space-y-3">${list.map((r, i) => `<li class="${CARD}">
    <div class="flex flex-wrap items-center gap-3 mb-3">${photo(r.photo_id, r.name, "w-12 h-12")}
      <div class="grow"><p class="font-bold wrap-anywhere">${esc(r.name)}</p><p class="text-sm text-zinc-400">${esc([r.dorm, r.phone].filter(Boolean).join(" · "))}</p></div>
      ${moveButtons(list.length, i, "move-giveout", `data-id="${r.id}"`)}</div>
    <form data-form="giveout" data-id="${r.id}" class="grid sm:grid-cols-4 gap-3 items-end mb-3">
      ${[["driver", "Driver"], ["brother2", "Brother 2"], ["brother3", "Brother 3"]].map(([key, label]) => field(label, key, r.car[key], 'maxlength="80" autocomplete="off"')).join("")}
      <button class="${PLAIN}">Save names</button></form>
    <div class="flex flex-wrap items-center gap-3 text-sm">
      ${r.car.returned_at ? `<span class="text-emerald-300">Left ${time(r.car.sent_at)}, back ${time(r.car.returned_at)}</span>`
        : r.car.sent_at ? `<span class="text-amber-300">Left ${time(r.car.sent_at)}</span>${button("Car returned", "car", PRIMARY, `data-id="${r.id}" data-step="returned"`)}`
        : button("Sent car", "car", PRIMARY, `data-id="${r.id}" data-step="sent"`)}
      ${r.car.sent_at ? button("Undo", "car", LINK, `data-id="${r.id}" data-step="undo"`) : ""}</div></li>`).join("")}</ol>`;
}

/* ---------- Questions and people ---------- */

const questionRow = (q = {}) => `<li class="flex gap-2 items-center" data-question="${q.id ?? ""}">
  <input value="${esc(q.prompt)}" maxlength="300" aria-label="Question" class="${INPUT} grow min-w-0" />
  ${button("↑", "question-up", SMALL, 'aria-label="Move up"')}${button("Remove", "question-remove", LINK)}</li>`;

const questionsHtml = () => `<form data-form="questions" class="${CARD} space-y-4">
  <p class="text-sm text-zinc-400">These are the questions interviewers fill in. Removing one hides it, but answers people already gave stay in the full export.</p>
  <ol id="questions" class="space-y-3">${state.data.questions.map(questionRow).join("")}</ol>
  <div class="flex gap-2">${button("+ Add question", "question-add", PLAIN)}<button class="${PRIMARY}">Save questions</button></div></form>`;

const RUSH_ROLES = [{ key: "", label: "Member" }, { key: "interviewer", label: "Interviewer" }, { key: "chair", label: "Rush Chair" }];

const peopleHtml = () => `
  <p class="text-sm text-zinc-400 mb-4">Interviewers can fill in interviews. Rush Chairs can do everything on this page. Website admins always can. Turn off Votes for anyone who shouldn't count, like brothers who are abroad.</p>
  <div class="${WRAP}"><table class="${TABLE}"><thead><tr>${["Name", "Rush access", "Votes"].map((h) => `<th class="${TH}">${h}</th>`).join("")}</tr></thead>
  <tbody>${state.data.people.map((p) => `<tr><td class="${TD}"><p class="font-medium">${esc(p.name)}</p><p class="text-xs text-zinc-400">${esc(p.email)}</p></td>
    <td class="${TD}">${p.role === "admin" ? "Website admin" : p.id === state.data.me ? "Rush Chair (you)"
      : `<select data-change="rush-role" data-person="${p.id}" aria-label="Rush access for ${esc(p.name)}" class="${INPUT}">${options(RUSH_ROLES, p.rush_role)}</select>`}</td>
    <td class="${TD}"><input type="checkbox" data-change="can-vote" data-person="${p.id}" aria-label="${esc(p.name)} can vote" ${p.can_vote ? "checked" : ""} class="w-5 h-5 accent-red-600" /></td></tr>`).join("")}</tbody></table></div>`;

/* ---------- Page ---------- */

// Draw the tabs and whatever is open.
export function render() {
  const { is_chair } = state.data;
  const tabs = [["rushees", "Rushees"], ["voting", "Voting"], ...(is_chair ? [["giveouts", "Bid Giveouts"], ["questions", "Questions"], ["people", "People"]] : [])];
  tabsEl.innerHTML = tabs.map(([key, label]) => tabButton(key, label, key === state.tab)).join("");
  liveBanner();
  if (state.tab === "voting" && (isVoting() || isPresenting())) view.innerHTML = liveHtml();
  else if (state.open) view.innerHTML = detailHtml();
  else view.innerHTML = { rushees: rosterHtml, voting: roundsHtml, giveouts: giveoutsHtml, questions: questionsHtml, people: peopleHtml }[state.tab]();
  if (state.tab === "voting") updateLive();
}

// Go to one rushee's page.
async function openRushee(id) {
  state.detail = await send("GET", `/rushees/${id}`);
  state.open = id;
  state.part = "info";
  if (state.tab !== "rushees") state.tab = "rushees";
  showMessage("");
  render();
  window.scrollTo(0, 0);
}

// Go to another tab, saving answers and leaving live voting first.
async function openTab(tab) {
  await saveAnswers();
  if (tab !== "voting") await stopLive();
  state.tab = tab;
  state.open = state.detail = null;
  await refresh();
  render();
}

// Save a rushee's details and photo.
async function saveRushee(form, id) {
  const image = await readPhoto(form);
  const { photo: _, ...body } = values(form);
  // The rushee is saved first, so a photo that fails doesn't lose what was typed.
  const saved = await send(id ? "PUT" : "POST", id ? `/rushees/${id}` : "/rushees", body);
  form.dataset.id = saved.id;
  if (image) await send("PUT", `/rushees/${saved.id}/photo`, image);
  return saved.id;
}

runPage({
  openTab,
  actions: {
    ...liveActions,
    open: openRushee,
    filter: (_, el) => { filter = el.dataset.filter; render(); },
    part: async (_, el) => { await saveAnswers(); state.part = el.dataset.part; render(); },
    "close-rushee": () => openTab("rushees"),
    photo: () => {
      dialog.innerHTML = `${photo(state.detail.photo_id, state.detail.name, "w-full max-h-[75vh] object-contain!", true)}<p class="mt-4">${button("Close", "close-dialog")}</p>`;
      dialog.showModal();
    },
    async rate(id, el) {
      const result = await send("PUT", `/rushees/${id}/rating`, { stars: Number(el.dataset.starsValue) });
      Object.assign(rushee(id), result);
      if (state.detail?.id === id) Object.assign(state.detail, result);
      document.querySelectorAll(`[data-stars="${id}"]`).forEach((old) => { old.outerHTML = stars(rushee(id)); });
    },
    "add-rushee": () => dialogForm("rushee", "Add a rushee", rusheeFields()),
    "edit-rushee": () => dialogForm("rushee", "Edit info", rusheeFields(state.detail), { id: state.detail.id }),
    async "delete-rushee"() {
      if (!confirm(`Delete ${state.detail.name}? Their photo, notes, ratings and votes are deleted too. This can't be undone.`)) return;
      await send("DELETE", `/rushees/${state.open}`);
      await openTab("rushees");
      showMessage("Deleted.");
    },
    "delete-note": (id) => confirm("Delete this?") && change(() => send("DELETE", `/notes/${id}`)),
    decide: (id, el) => change(() => send("PUT", `/rushees/${id}/decision`, { decision: el.dataset.decision })),
    "add-round": () => dialogForm("round", "New voting round", roundFields()),
    "edit-round": (id) => dialogForm("round", "Edit round", roundFields(round(id)), { id, remove: "delete-round" }),
    "delete-round": (id) => confirm("Delete this round? Decisions already made are kept.") && change(() => send("DELETE", `/rounds/${id}`), "Round deleted."),
    "edit-round-list": (id) => { editingRound = editingRound === id ? null : id; render(); },
    "sort-round": (id) => change(() => send("POST", `/rounds/${id}/sort`), "Added everyone who needs a vote, starting with a strong rating, then someone abstained on before, then a weaker rating."),
    "move-in-round": (id, el) => saveRound(id, moved(roundOrder(id), Number(el.dataset.rushee), Number(el.dataset.by))),
    "remove-from-round": (id, el) => saveRound(id, roundOrder(id).filter((r) => r !== Number(el.dataset.rushee))),
    "move-giveout": (id, el) => change(() => send("PUT", "/giveouts/order", { rushee_ids: moved(giveoutList().map((r) => r.id), id, Number(el.dataset.by)) })),
    car: (id, el) => change(() => send("POST", `/giveouts/${id}/${el.dataset.step}`)),
    "question-add": () => document.getElementById("questions").insertAdjacentHTML("beforeend", questionRow()),
    "question-remove": (_, el) => el.closest("li").remove(),
    "question-up": (_, el) => { const row = el.closest("li"); row.previousElementSibling?.before(row); },
  },
  changes: {
    sort: (el) => { sort = el.value; render(); },
    "add-to-round": (el) => el.value && saveRound(Number(el.dataset.round), [...roundOrder(Number(el.dataset.round)), Number(el.value)]),
    "rush-role": (el) => change(() => send("PUT", `/people/${el.dataset.person}`, { rush_role: el.value }), "Access saved."),
    "can-vote": (el) => change(() => send("PUT", `/people/${el.dataset.person}`, { can_vote: el.checked }), "Saved."),
    present: changeVote,
  },
  forms: {
    rushee: (form) => change(() => saveRushee(form, form.dataset.id), "Saved."),
    note: (form) => change(() => send("POST", `/rushees/${form.dataset.id}/notes`, { kind: form.dataset.kind, body: form.elements.namedItem("body").value })),
    round: (form) => change(() => send(form.dataset.id ? "PUT" : "POST", form.dataset.id ? `/rounds/${form.dataset.id}` : "/rounds",
      { ...values(form), present: Number(values(form).present) }), "Round saved."),
    giveout: (form) => change(() => send("PUT", `/giveouts/${form.dataset.id}`, values(form)), "Names saved."),
    questions: (form) => change(() => send("PUT", "/questions", {
      questions: [...form.querySelectorAll("[data-question]")].map((row) => ({ id: Number(row.dataset.question) || null, prompt: row.querySelector("input").value }))
        .filter((q) => q.prompt.trim()),
    }), "Questions saved."),
  },
});

view.addEventListener("input", (e) => {
  if (e.target.matches("[data-search]")) {
    search = e.target.value;
    document.getElementById("roster").innerHTML = cardsHtml();
  } else if (e.target.matches("[data-answer]")) {
    waiting[e.target.dataset.answer] = e.target.value;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveAnswers().catch((error) => showMessage(error.message, true)), 600);
  }
});
window.addEventListener("beforeunload", (e) => { if (Object.keys(waiting).length) e.preventDefault(); });

refresh().then(() => {
  render();
  startLive();
}).catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});
