// The Social page: parties, guest lists and the front door. What chairs set up is in social-setup.js.
import { CARD, INPUT, PLAIN, PRIMARY, button, choice, esc, field, request, showMessage, tabButton } from "./ui.js";
import { LINK, SMALL, day, dialog, dialogForm, openDialog, photo, photoField, plural, readNames, readPhoto, runPage, tabsEl, textArea, time, values, view } from "./page.js";
import { clockRange, setupActions, setupChanges, setupForms, setupTabs, unsavedShifts } from "./social-setup.js";

const API = "/api/social";
export const send = (method, path, body) => request(method, API + path, body);

export const state = { data: null, setup: null, tab: "parties", party: null, guests: [] };
let search = "";
let door = false;
let pasted = null; // names waiting for guy or girl: { names: [{name, gender, about...}], groupId }

const PARTY_TYPES = ["Party", "Social", "Other"];
const isFuture = (p) => !p.past;

export async function refresh() {
  state.data = await send("GET", "");
  if (state.data.is_staff && !["parties", "groups"].includes(state.tab)) state.setup = await send("GET", "/setup");
  if (state.party) await loadGuests();
}

async function loadGuests() {
  const { party, guests } = await send("GET", `/parties/${state.party.id}`);
  Object.assign(state, { party, guests });
  if (party.is_open || !state.data.can_work_door) door = false;
}

export async function change(task, success) {
  const result = await task();
  if (dialog.open) dialog.close();
  await refresh();
  render();
  showMessage(typeof success === "function" ? success(result) : success ?? "");
  return result;
}

/* ---------- Home ---------- */

function partyCard(p) {
  const total = p.girls + p.guys;
  const mine = p.my_girls.length + p.my_guys.length;
  return `<li class="${CARD} relative overflow-hidden">
    ${p.photo_id ? `<img src="/api/photos/${esc(p.photo_id)}" alt="" class="absolute inset-0 w-full h-full object-cover opacity-20" />` : ""}
    <div class="relative space-y-3">
      <div class="flex flex-wrap items-start gap-3"><div class="grow min-w-0">
        ${p.now ? '<p class="text-xs font-bold text-red-400">HAPPENING NOW</p>' : ""}
        <button type="button" data-action="open-party" data-id="${p.id}" class="text-left text-xl font-bold hover:text-red-400 wrap-anywhere">${esc(p.name)}</button>
        <p class="text-sm text-zinc-300">${day(p.held_on, true)} · ${esc(p.type)}${p.past ? "" : ` · List ${p.is_open ? "open" : "closed"}`}</p></div>
        ${button("Guest list", "open-party", p.past ? SMALL : PRIMARY, `data-id="${p.id}"`)}</div>
      <p class="text-sm"><strong class="text-lg">${total}</strong> ${total === 1 ? "guest" : "guests"}: ${plural(p.girls, "girl")}, ${plural(p.guys, "guy")}. You added ${mine}.</p>
      ${p.past && mine ? `<p class="text-sm text-zinc-300 wrap-anywhere">Your guests: ${esc([...p.my_girls, ...p.my_guys].join(", "))}</p>` : ""}
      ${p.jobs.length ? `<div class="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 text-sm"><p class="font-semibold mb-1">Your party jobs</p>
        <ul>${p.jobs.map((j) => `<li>${esc(j.title)}${j.start_time ? `, ${clockRange(j)}` : ", all night"}</li>`).join("")}</ul></div>` : ""}
      <div class="flex flex-wrap gap-2 items-center">
        ${/^https?:\/\//i.test(p.jobs_url) ? `<a href="${esc(p.jobs_url)}" target="_blank" rel="noopener noreferrer" class="${LINK}">Party jobs sheet</a>` : ""}
        ${state.data.is_chair ? `${p.past ? "" : button(p.is_open ? "Close list" : "Open list", "toggle-open", SMALL, `data-id="${p.id}"`)}
          ${button("Edit", "edit-party", SMALL, `data-id="${p.id}"`)}${button(p.archived ? "Unarchive" : "Archive", "toggle-archive", SMALL, `data-id="${p.id}"`)}` : ""}</div></div></li>`;
}

function homeHtml() {
  const active = state.data.parties.filter((p) => !p.archived);
  const archived = state.data.parties.filter((p) => p.archived).reverse();
  const section = (title, list, empty = "") => (list.length || empty
    ? `<h2 class="text-lg font-bold mb-3 mt-8">${title}</h2>${list.length ? `<ul class="space-y-3">${list.map(partyCard).join("")}</ul>` : `<p class="${CARD} text-zinc-400">${empty}</p>`}` : "");
  return `${state.data.is_chair ? button("+ Add party", "add-party", PRIMARY) : ""}
    ${section("Coming up", active.filter(isFuture), "No parties coming up.")}
    ${section("Past parties", active.filter((p) => p.past).reverse())}${section("Archived", archived)}`;
}

const partyFields = (p = { type: "Party", max_males: 0, max_females: 5, max_guests: 5 }) => `
  ${field("Party name", "name", p.name, 'required maxlength="100"')}
  <div class="grid grid-cols-2 gap-3">${field("Date", "held_on", p.held_on, 'type="date" required')}
    ${choice("Type", "type", [...new Set([...PARTY_TYPES, p.type])].map((t) => ({ key: esc(t), label: esc(t) })), esc(p.type))}</div>
  <div class="grid grid-cols-3 gap-3">${field("Girls per brother", "max_females", p.max_females, 'type="number" min="0" max="1000" required')}
    ${field("Guys per brother", "max_males", p.max_males, 'type="number" min="0" max="1000" required')}
    ${field("Max per brother", "max_guests", p.max_guests, 'type="number" min="1" max="2000" required')}</div>
  <p class="text-sm text-zinc-400">Guests past a brother's limit go on the waitlist.</p>
  ${field("Party jobs link (optional)", "jobs_url", p.jobs_url, 'maxlength="500"')}
  ${photoField("to show behind it (optional)")}`;

async function saveParty(form) {
  const image = await readPhoto(form);
  const { photo: _, ...body } = values(form);
  for (const key of ["max_males", "max_females", "max_guests"]) body[key] = Number(body[key]);
  const id = form.dataset.id;
  const saved = await send(id ? "PUT" : "POST", id ? `/parties/${id}` : "/parties", body);
  form.dataset.id = saved.id;
  if (image) await send("PUT", `/parties/${saved.id}/photo`, image);
}

/* ---------- Guest list ---------- */

const counts = (list) => [list.length, list.filter((g) => g.gender === "female").length, list.filter((g) => g.gender === "male").length];
const countCard = (title, [total, girls, guys], note = "") => `<div class="${CARD} text-center"><p class="text-xs text-zinc-400">${title}</p>
  <p class="text-2xl font-bold">${total}</p><p class="text-xs text-zinc-400">${plural(girls, "girl")}, ${plural(guys, "guy")}${note}</p></div>`;

function totalsHtml() {
  const on = state.guests.filter((g) => !g.waitlisted);
  return [["On the list", counts(on)], ["Your guests", counts(on.filter((g) => g.mine)), `. Max ${state.party.max_guests}`],
    ["Checked in", counts(on.filter((g) => g.checked_in))], ["With the waitlist", counts(state.guests)]].map((c) => countCard(...c)).join("");
}

const flag = (text, style) => `<span class="inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${style}">${text}</span>`;

function guestHtml(g) {
  const { is_chair, can_add, can_approve } = state.data;
  return `<li class="py-3 flex flex-wrap items-center gap-x-3 gap-y-2 ${g.freshman ? "border-l-4 border-red-500 pl-3" : ""}">
    ${g.blacklisted?.photo_id ? photo(g.blacklisted.photo_id, g.name, "w-12 h-12") : ""}
    <div class="grow min-w-0 text-sm"><p class="font-semibold text-base wrap-anywhere">${esc(g.name)}</p>
      <p class="space-x-1">${g.blacklisted ? flag("Blacklisted", "bg-red-600 text-white") : ""}${g.freshman ? flag("Possible freshman", "bg-red-950 text-red-300") : ""}${g.duplicate ? flag("Duplicate", "bg-amber-950 text-amber-300") : ""}</p>
      ${g.blacklisted?.reason ? `<p class="text-red-300">${esc(g.blacklisted.reason)}</p>` : ""}
      ${g.about ? `<p class="text-zinc-300">${esc(g.about)}</p>` : ""}
      <p class="text-xs text-zinc-400">Added by <span class="${g.no_job ? "text-red-400 font-semibold" : ""}">${esc(g.added_by)}${g.no_job ? " (no party job)" : ""}</span>${g.history ? `. Came to ${g.history[0]} of ${g.history[1]} past parties` : ""}</p></div>
    <div class="flex gap-2 items-center">
      ${g.waitlisted && can_approve ? button("Approve", "approve-guest", SMALL, `data-id="${g.id}"`) : ""}
      ${g.checked_in ? (is_chair ? button(`In at ${time(g.checked_in)}`, "undo-check-in", "text-emerald-300 hover:text-emerald-200 text-xs font-semibold", `data-id="${g.id}" title="Undo check-in"`)
        : `<span class="text-emerald-300 text-xs font-semibold">In at ${time(g.checked_in)}</span>`)
        : door && !g.waitlisted ? button("Check in", "check-in", "bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 rounded-lg px-4 py-2.5 text-sm font-semibold text-white", `data-id="${g.id}"`) : ""}
      ${is_chair || (can_add && g.mine && !g.checked_in) ? button("Remove", "remove-guest", `${LINK} text-xs`, `data-id="${g.id}"`) : ""}</div></li>`;
}

function listsHtml() {
  const words = search.trim().toLowerCase();
  const found = state.guests.filter((g) => !words || g.name.toLowerCase().includes(words) || g.added_by.toLowerCase().includes(words))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const column = (title, test) => {
    const list = found.filter(test);
    return `<section class="${CARD}"><h3 class="font-bold">${title} (${list.length})</h3>
      ${list.length ? `<ul class="divide-y divide-zinc-800">${list.map(guestHtml).join("")}</ul>` : `<p class="text-sm text-zinc-400 mt-2">${words ? "No one found." : "No one yet."}</p>`}</section>`;
  };
  return `${column("Girls", (g) => g.gender === "female" && !g.waitlisted)}${column("Guys", (g) => g.gender === "male" && !g.waitlisted)}
    ${column("Girls on the waitlist", (g) => g.gender === "female" && g.waitlisted)}${column("Guys on the waitlist", (g) => g.gender === "male" && g.waitlisted)}`;
}

function partyHtml() {
  const { party: p, data } = state;
  const adding = data.can_add && (p.is_open || data.is_chair);
  return `${button("← All parties", "close-party", `${LINK} mb-4`)}
    <div class="flex flex-wrap items-start gap-3 mb-5"><div class="grow"><h2 class="text-2xl font-bold wrap-anywhere">${esc(p.name)}</h2>
      <p class="text-sm text-zinc-400">${day(p.held_on, true)} · ${esc(p.type)} · <span class="${p.is_open ? "text-emerald-300" : "text-amber-300"}">List ${p.is_open ? "open" : "closed"}</span></p></div>
      ${data.is_chair ? button(p.is_open ? "Close list" : "Open list", "toggle-open", PLAIN, `data-id="${p.id}"`) : ""}
      ${data.can_work_door ? button(door ? "Leave front door mode" : "Front door mode", "toggle-door", door ? PRIMARY : PLAIN) : ""}</div>
    ${door ? `<div class="${CARD} border-red-600! mb-5 flex flex-wrap items-center gap-3"><p class="grow text-sm">Front door mode is on. Tap Check in as people arrive.${data.is_chair ? " Anyone you add is checked in too." : ""}</p>
      ${button("Vouch for someone", "vouch", PLAIN)}${data.is_chair ? button(p.has_code ? "Change vouch code" : "Set vouch code", "set-code", PLAIN) : ""}</div>` : ""}
    <div id="totals" class="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">${totalsHtml()}</div>
    <form data-form="add-guest" class="${CARD} mb-5 space-y-3">
      <label class="block text-sm text-zinc-400">${adding ? "Add or search guests" : "Search guests"}
        <input name="name" data-search value="${esc(search)}" autocomplete="off" maxlength="100" class="${INPUT} block mt-1 w-full text-lg" /></label>
      <div id="name-warning" aria-live="polite"></div>
      ${adding ? `<div class="flex flex-wrap gap-2"><button name="gender" value="female" class="${PRIMARY}">${door && data.is_chair ? "Add and check in girl" : "Add girl"}</button>
        <button name="gender" value="male" class="${PRIMARY}">${door && data.is_chair ? "Add and check in guy" : "Add guy"}</button>${button("Paste a list", "paste-guests", PLAIN)}</div>`
        : `<p class="text-sm text-zinc-400">${data.can_add ? "The list is closed, so you can't add anyone." : "You can look at the list. Ask a social chair if you need to add guests."}</p>`}</form>
    <div id="lists" class="grid lg:grid-cols-2 gap-4 items-start">${listsHtml()}</div>
    ${adding && data.groups.length ? `<section class="${CARD} mt-5"><h3 class="font-bold mb-2">Add one of your groups</h3><div class="flex flex-wrap gap-2">${data.groups.map((g) =>
      button(`${esc(g.name)} (${g.members.length})`, "add-group-guests", PLAIN, `data-id="${g.id}" ${g.members.length ? "" : "disabled"}`)).join("")}</div></section>` : ""}
    <p class="mt-5"><a class="${LINK}" href="${API}/parties/${p.id}/export" download>Download guest list</a></p>`;
}

/** Redraw the guests without touching the box someone might be typing in. */
function updateLists() {
  const lists = document.getElementById("lists");
  if (!lists) return;
  lists.innerHTML = listsHtml();
  document.getElementById("totals").innerHTML = totalsHtml();
}

async function afterGuests(task, message = "") {
  const result = await task();
  if (dialog.open) dialog.close();
  await loadGuests();
  updateLists();
  showMessage(message);
  return result;
}

async function addGuests(guests) {
  const { added, waitlisted, blocked, arrived } = await send("POST", `/parties/${state.party.id}/guests`, { guests, door: door && state.data.is_chair });
  if (dialog.open) dialog.close();
  search = "";
  await loadGuests();
  render();
  showMessage([added.length && `Added ${added.join(", ")}.`, arrived.length && `Already on the list, so checked in: ${arrived.join(", ")}.`,
    waitlisted.length && `You're at your limit, so these went on the waitlist: ${waitlisted.join(", ")}.`,
    blocked.length && `BLACKLISTED, not added: ${blocked.join(", ")}.`].filter(Boolean).join(" "), blocked.length > 0);
  document.querySelector("[data-search]")?.focus({ preventScroll: true });
}

let lookupTimer;
function warnAbout(name) {
  clearTimeout(lookupTimer);
  const box = document.getElementById("name-warning");
  box.innerHTML = "";
  if (name.trim().length < 3) return;
  lookupTimer = setTimeout(async () => {
    const [about] = await send("POST", "/lookup", { names: [name] }).catch(() => [null]);
    if (!about || search !== name) return;
    const same = state.guests.some((g) => g.name.toLowerCase() === name.trim().toLowerCase());
    box.innerHTML = about.blacklisted
      ? `<div class="flex items-center gap-3 text-red-300">${about.blacklisted.photo_id ? photo(about.blacklisted.photo_id, name, "w-14 h-14") : ""}<p><strong>Blacklisted.</strong> ${esc(about.blacklisted.reason)}</p></div>`
      : `<p class="text-sm text-amber-300">${[about.freshman && "Possible freshman.", same && state.data.is_staff && "Already on the list."].filter(Boolean).join(" ")}</p>`;
  }, 300);
}

/* ---------- Pasting names and picking guy or girl ---------- */

function pasteDialog(groupId = null) {
  pasted = { names: [], groupId };
  dialogForm("read-names", "Paste names", `<p class="text-sm text-zinc-400">One name per line, or separated by commas. You'll pick guy or girl next.</p>
    ${textArea("Names", "names", "", 'required rows="8"')}`, { save: "Next" });
}

function genderDialog() {
  const left = pasted.names.filter((n) => !n.gender).length;
  openDialog(`<form data-form="add-names" class="space-y-4"><h2 class="text-xl font-bold">Guy or girl?</h2>
    <div class="flex gap-2">${button("All girls", "all-gender", SMALL, 'data-gender="female"')}${button("All guys", "all-gender", SMALL, 'data-gender="male"')}</div>
    <ul class="divide-y divide-zinc-800 max-h-[50vh] overflow-y-auto">${pasted.names.map((n, i) => `<li class="py-2 flex items-center gap-2 text-sm">
      <div class="grow min-w-0"><p class="font-medium wrap-anywhere">${esc(n.name)}</p><p class="text-xs text-zinc-400">${esc(n.about)} ${n.blacklisted ? '<span class="text-red-400">Blacklisted</span>' : ""}${n.freshman ? '<span class="text-red-300">Possible freshman</span>' : ""}</p></div>
      ${[["female", "Girl"], ["male", "Guy"]].map(([key, label]) => `<button type="button" data-action="one-gender" data-id="${i}" data-gender="${key}" aria-pressed="${n.gender === key}"
        class="rounded-lg px-3 py-1.5 text-xs font-semibold ${n.gender === key ? "bg-zinc-100 text-zinc-900" : "bg-zinc-800 text-zinc-300"}">${label}</button>`).join("")}
      ${button("×", "drop-name", "text-zinc-400 hover:text-white px-2", `data-id="${i}" aria-label="Leave out ${esc(n.name)}"`)}</li>`).join("")}</ul>
    <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
    <div class="flex gap-2 items-center"><button class="${PRIMARY}" ${left || !pasted.names.length ? "disabled" : ""}>Add ${pasted.names.length}</button>${button("Cancel", "close-dialog")}
      ${left ? `<span class="text-sm text-zinc-400">${left} left to pick</span>` : ""}</div></form>`);
}

/* ---------- Your groups ---------- */

const groupsHtml = () => `<p class="text-sm text-zinc-400 mb-4">Save people you often bring, then add them all to a party at once. Only you can see these.</p>
  ${button("+ New group", "new-group", PRIMARY)}
  <ul class="space-y-3 mt-5">${state.data.groups.map((g) => `<li class="${CARD}"><div class="flex flex-wrap gap-2 items-center mb-2">
    <h2 class="font-bold grow wrap-anywhere">${esc(g.name)}</h2>${button("Add people", "add-to-group", SMALL, `data-id="${g.id}"`)}${button("Rename", "rename-group", SMALL, `data-id="${g.id}"`)}</div>
    ${g.members.length ? `<ul class="text-sm divide-y divide-zinc-800">${g.members.map((m) => `<li class="py-1.5 flex gap-3"><span class="grow wrap-anywhere">${esc(m.name)}</span>
      <span class="text-zinc-400">${m.gender === "male" ? "Guy" : "Girl"}</span>${button("Remove", "remove-member", `${LINK} text-xs`, `data-id="${m.id}"`)}</li>`).join("")}</ul>`
      : '<p class="text-sm text-zinc-400">No one in it yet.</p>'}</li>`).join("") || `<li class="${CARD} text-zinc-400">No groups yet.</li>`}</ul>`;

/* ---------- Page ---------- */

export function render() {
  const { data } = state;
  const tabs = [["parties", "Parties"], ...(data.can_add ? [["groups", "Your Groups"]] : []), ...setupTabs(data)];
  if (!tabs.some(([key]) => key === state.tab)) state.tab = "parties";
  tabsEl.innerHTML = tabs.map(([key, label]) => tabButton(key, label, key === state.tab)).join("");
  // The address remembers the party, so reloading at the door comes back to it.
  history.replaceState(null, "", state.party ? `#party-${state.party.id}${door ? "-door" : ""}` : location.pathname);
  if (state.party) view.innerHTML = partyHtml();
  else view.innerHTML = { parties: homeHtml, groups: groupsHtml, ...Object.fromEntries(setupTabs(data).map(([key, , html]) => [key, html])) }[state.tab]();
}

async function openTab(tab) {
  if (unsavedShifts() && !confirm("Leave without saving the shifts?")) return;
  state.tab = tab;
  state.party = null;
  door = false;
  await refresh();
  await setupActions.start(tab);
  render();
}

const toggle = (id, path, on, success) => change(() => send("PUT", `/parties/${id}/${path}`, { on }), success);
const party = (id) => state.data.parties.find((p) => p.id === id);
const guest = (id) => state.guests.find((g) => g.id === id);

runPage({
  openTab,
  actions: {
    ...setupActions,
    async "open-party"(id) {
      state.party = { id };
      search = "";
      door = false;
      try {
        await loadGuests();
      } catch (error) {
        state.party = null;
        throw error;
      }
      state.tab = "parties";
      showMessage("");
      render();
      window.scrollTo(0, 0);
    },
    "close-party": () => openTab("parties"),
    "add-party": () => dialogForm("party", "Add party", partyFields()),
    "edit-party": (id) => dialogForm("party", "Edit party", partyFields(party(id)), { id, remove: "delete-party" }),
    "delete-party": (id) => confirm(`Delete ${party(id).name}? Its guest list, check-ins and shifts are deleted too. This can't be undone. You can archive it instead.`)
      && change(() => send("DELETE", `/parties/${id}`), "Party deleted."),
    "toggle-open": (id) => {
      const open = !(state.party ?? party(id)).is_open;
      return toggle(id, "open", open, open ? "The list is open." : "The list is closed.");
    },
    "toggle-archive": (id) => toggle(id, "archived", !party(id).archived),
    "toggle-door"() {
      if (state.party.is_open) throw new Error("Close the guest list before using front door mode.");
      door = !door;
      render();
    },
    "check-in": (id) => afterGuests(() => send("POST", `/guests/${id}/check-in`), `Checked in ${guest(id).name}.`),
    "undo-check-in": (id) => confirm(`Undo the check-in for ${guest(id).name}?`) && afterGuests(() => send("POST", `/guests/${id}/undo-check-in`)),
    "approve-guest": (id) => afterGuests(() => send("POST", `/guests/${id}/approve`), `Approved ${guest(id).name}.`),
    "remove-guest": (id) => confirm(`Remove ${guest(id).name} from this party?`) && afterGuests(() => send("DELETE", `/guests/${id}`), "Removed."),
    vouch: () => dialogForm("vouch", "Vouch for someone", `${field("Guest's name", "name", "", 'required maxlength="100" autocomplete="off"')}
      ${field("4-digit vouch code", "code", "", 'required inputmode="numeric" maxlength="4" pattern="[0-9]{4}" type="password" autocomplete="off"')}
      ${choice("Guy or girl", "gender", [{ key: "female", label: "Girl" }, { key: "male", label: "Guy" }])}`, { save: "Let them in" }),
    "set-code": () => dialogForm("code", "Set vouch code", `<p class="text-sm text-zinc-400">The front door needs this code to let in someone who isn't on the list.</p>
      ${field("4-digit code", "code", "", 'required inputmode="numeric" maxlength="4" pattern="[0-9]{4}" autocomplete="off"')}`),
    "paste-guests": () => pasteDialog(),
    "all-gender": (_, el) => { pasted.names.forEach((n) => { n.gender = el.dataset.gender; }); genderDialog(); },
    "one-gender": (id, el) => { pasted.names[id].gender = el.dataset.gender; genderDialog(); },
    "drop-name": (id) => { pasted.names.splice(id, 1); genderDialog(); },
    async "add-group-guests"(id) {
      const group = state.data.groups.find((g) => g.id === id);
      const on = new Set(state.guests.map((g) => g.name.toLowerCase()));
      const fresh = group.members.filter((m) => !on.has(m.name.toLowerCase()));
      if (!fresh.length) throw new Error(`Everyone in ${group.name} is already on the list.`);
      await addGuests(fresh.map(({ name, gender }) => ({ name, gender })));
    },
    "new-group": () => dialogForm("my-group", "New group", field("Group name", "name", "", 'required maxlength="60"')),
    "rename-group": (id) => dialogForm("my-group", "Rename group", field("Group name", "name", state.data.groups.find((g) => g.id === id).name, 'required maxlength="60"'), { id, remove: "delete-group" }),
    "delete-group": (id) => confirm("Delete this group?") && change(() => send("DELETE", `/groups/${id}`), "Group deleted."),
    "add-to-group": (id) => pasteDialog(id),
    "remove-member": (id) => change(() => send("DELETE", `/groups/members/${id}`)),
  },
  changes: setupChanges,
  forms: {
    ...setupForms,
    party: (form) => change(() => saveParty(form), "Party saved."),
    "add-guest": (form, submitter) => {
      const name = form.elements.namedItem("name").value.trim();
      if (!submitter?.value || !state.data.can_add) return; // Pressing Enter just searches.
      if (!name) throw new Error("Type the guest's name first.");
      return addGuests([{ name, gender: submitter.value }]);
    },
    async "read-names"(form) {
      const names = readNames(values(form).names);
      if (!names.length) throw new Error("Paste at least one name.");
      if (names.length > 300) throw new Error("Paste up to 300 names at a time.");
      const found = await send("POST", "/lookup", { names });
      pasted.names = names.map((name, i) => ({ ...found[i], name }));
      genderDialog();
    },
    async "add-names"() {
      const people = pasted.names.map(({ name, gender }) => ({ name, gender }));
      if (!pasted.groupId) return addGuests(people);
      await change(() => send("POST", `/groups/${pasted.groupId}/members`, { members: people }), ({ added }) => `Added ${plural(added, "person", "people")}.`);
    },
    vouch: (form) => afterGuests(() => send("POST", `/parties/${state.party.id}/vouch`, values(form)), `${values(form).name} is checked in.`),
    code: (form) => change(() => send("PUT", `/parties/${state.party.id}/vouch-code`, values(form)), "Vouch code saved."),
    "my-group": (form) => change(() => send(form.dataset.id ? "PUT" : "POST", `/groups${form.dataset.id ? `/${form.dataset.id}` : ""}`, values(form)), "Group saved."),
  },
});

// Enter in the search box shouldn't add anyone by accident.
view.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-search]")) e.preventDefault(); });
view.addEventListener("input", (e) => {
  if (!e.target.matches("[data-search]") || !state.party) return;
  search = e.target.value;
  updateLists();
  warnAbout(search);
});

// Several people can work the door at once, so keep the list up to date.
setInterval(async () => {
  if (!door || document.hidden || dialog.open) return;
  const id = state.party.id;
  await loadGuests().catch(() => {});
  if (state.party?.id === id) updateLists();
}, 8000);

async function start() {
  await refresh();
  const [, id, atDoor] = location.hash.match(/^#party-(\d+)(-door)?$/) ?? [];
  if (id && party(Number(id))) {
    state.party = { id: Number(id) };
    await loadGuests();
    door = Boolean(atDoor) && !state.party.is_open && state.data.can_work_door;
  }
  render();
}

start().catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});

