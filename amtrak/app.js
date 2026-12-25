"use strict";
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const [k, v] of Object.entries(props)) if (k.includes("-")) node.setAttribute(k, v);
  node.append(...kids.filter(k => k !== null && k !== undefined));
  return node;
};
const svg = (tag, props = {}, ...kids) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
};
const STILL = window.STILL; // Only on the copy without a recorder behind it: no live map, no single runs (see still.js).
const get = STILL ? (what, given = {}) => STILL.get(what, given) : async (what, given = {}) => {
  const answer = await fetch(`api/${what}?${new URLSearchParams(Object.entries(given).filter(([, v]) => v))}`);
  const body = await answer.json();
  if (!answer.ok) throw new Error(body?.error || answer.statusText);
  return body;
};
const count = (n, one, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const COMPANY = { Via: "VIA Rail", Amtrak: "Amtrak", Brightline: "Brightline" };
const number = (n, provider) => provider === "Amtrak" ? n : n.replace(/^[a-z]+/i, "");
const monthName = (m, style = "short") => new Date(m + "-15T12:00").toLocaleDateString("en-US", { month: style, year: "numeric" });
const clock = (seconds, tz) => new Date(seconds * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz || undefined });

function lateness(m) { // "2 h 5 min late"
  if (m === null || m === undefined) return "no report";
  const size = Math.abs(m), text = size < 60 ? `${size} min` : size % 60 ? `${Math.floor(size / 60)} h ${size % 60} min` : `${size / 60} h`;
  return size < 1 ? "on time" : m > 0 ? `${text} late` : `${text} early`;
}
const signed = (v, digits = 1) => (Math.abs(v) < .05 ? "0" : (v > 0 ? "+" : "−") + Math.abs(v).toFixed(digits));

function tip(e, title, ...lines) {
  const box = $("tip");
  if (!e) { box.hidden = true; return; }
  box.replaceChildren(el("b", { textContent: title }), ...lines.filter(Boolean).map(t => el("span", { textContent: t })));
  box.hidden = false;
  const { width, height } = box.getBoundingClientRect();
  box.style.left = Math.min(innerWidth - width - 8, Math.max(8, e.clientX + 14)) + "px";
  box.style.top = (e.clientY + 18 + height > innerHeight ? e.clientY - height - 12 : e.clientY + 18) + "px";
}

function tabs(id, act) {
  $(id).addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    for (const other of $(id).children) other.setAttribute("aria-selected", other === b);
    act(b.dataset.list);
  });
}

/* ---------------------------------------------------------------- the rails, shared by both maps */

let net = null;
async function loadNetwork() {
  const raw = await get("network");
  net = { ...raw, place: {}, name: {}, tracks: [], piece: new Map() };
  for (const [id, [code, name, lat, lon]] of Object.entries(raw.stations)) { if (lat !== null) net.place[id] = Albers(lat, lon); net.name[id] = name || code; }
  for (const [id, from, to, miles, line] of raw.pieces) {
    const points = [];
    for (let i = 0; i < line.length; i += 2) points.push(...Albers(line[i], line[i + 1]));
    const piece = { id, from, to, miles, line: points };
    net.tracks.push(piece); net.piece.set(id, piece);
  }
}

/* -------------------------------------------------------------------------------------- right now */

let live = { trains: [] }, liveList = "late", hovered = null;
const LATE = [[10, "--gain-2", "Under 10 min late"], [30, "--lose-1", "10 to 30"], [60, "--lose-2", "30 to 60"], [1e9, "--lose-3", "Over an hour"]];
const lateStep = m => m === null || m === undefined ? null : LATE.findIndex(([below]) => m < below);
const lateInk = m => { const s = lateStep(m); return s === null ? "--axis" : LATE[s][1]; };
const moving = t => t.state !== "waiting" && t.state !== "arrived";

const liveMap = STILL ? null : new RailMap($("live-map"), {
  draw(g, map, ink) {
    if (net) { g.lineJoin = "round"; g.strokeStyle = ink("--rail"); g.lineWidth = 1.2; for (const t of net.tracks) { map.path(t.line); g.stroke(); } }
    const order = [...live.trains].sort((a, b) => (a.late ?? -99) - (b.late ?? -99));
    const surface = ink("--surface"), taken = [];
    for (const t of order) if (moving(t) && t.late >= 60) { const [x, y] = map.at(t.xy); taken.push([x - 7, y - 7, x + 7, y + 7]); }
    for (const t of order) {
      const [x, y] = map.at(t.xy), r = moving(t) ? 4.5 + Math.max(0, lateStep(t.late) ?? 0) * .9 : 4;
      g.beginPath(); g.arc(x, y, r, 0, 7);
      if (moving(t)) { g.fillStyle = ink(lateInk(t.late)); g.fill(); g.strokeStyle = surface; g.lineWidth = 1.6; g.stroke(); }
      else { g.fillStyle = surface; g.fill(); g.strokeStyle = ink(lateInk(t.late)); g.lineWidth = 2; g.stroke(); }
      if (t === hovered) { g.beginPath(); g.arc(x, y, r + 4, 0, 7); g.strokeStyle = ink("--ink"); g.lineWidth = 2; g.stroke(); }
    }
    // Names for the latest trains; for all of them once there is room.
    const close = map.scale > map.base * 3.2;
    g.font = "600 12px Archivo, system-ui, sans-serif"; g.textBaseline = "middle"; g.lineJoin = "round";
    for (const t of order.reverse()) {
      if (!moving(t) || !close && !(t.late >= 60)) continue;
      const [x, y] = map.at(t.xy), text = `${number(t.number, t.provider)} ${close ? "" : t.route}`.trim(), w = g.measureText(text).width;
      const spots = [[x + 11, y], [x - 11 - w, y], [x - w / 2, y - 17], [x - w / 2, y + 17], [x + 9, y - 13], [x + 9, y + 13], [x - 9 - w, y - 13], [x - 9 - w, y + 13]];
      const spot = spots.find(([a, b]) => a > 4 && a + w < map.w - 4 && b > 52 && b < map.h - 60 && !taken.some(k => a < k[2] && a + w > k[0] && b - 7 < k[3] && b + 7 > k[1]));
      if (!spot) continue;
      taken.push([spot[0] - 4, spot[1] - 8, spot[0] + w + 4, spot[1] + 8]);
      g.strokeStyle = ink("--land"); g.lineWidth = 3.5; g.strokeText(text, ...spot); g.fillStyle = ink("--ink"); g.fillText(text, ...spot);
    }
  },
  find([px, py], map) {
    let best = null, far = 18;
    for (const t of live.trains) { const [x, y] = map.at(t.xy), d = Math.hypot(x - px, y - py); if (d < far) { far = d; best = t; } }
    if (best !== hovered) { hovered = best; map.draw(); }
    return best;
  },
  pick: t => openTrain(t.id, t),
  tip: (t, e) => t ? tip(e, `${number(t.number, t.provider)} ${t.route}`, `To ${t.to}`, standing(t), t.mph ? `${t.mph} mph` : null) : tip(null),
});

function standing(t) {
  if (t.state === "waiting") return t.late > 0 ? `At ${t.next}, leaving ${lateness(t.late)}` : `At ${t.next}, not left yet`;
  if (t.state === "arrived") return `Arrived, ${lateness(t.late)}`;
  if (t.state === "station") return `At ${t.next}, ${lateness(t.late)}`;
  return `${lateness(t.late).replace(/^./, c => c.toUpperCase())}, next stop ${t.next}`;
}

function showLive() {
  const known = live.trains.filter(t => moving(t) && t.late !== null && t.provider === "Amtrak");
  const late = known.filter(t => t.late >= 10).length, hour = known.filter(t => t.late >= 60).length;
  $("now-lead").textContent = known.length ? `${count(known.length, "Amtrak train")} running. ${late} ${late === 1 ? "is" : "are"} more than 10 minutes late, ${hour} more than an hour. The map also has VIA Rail and Brightline.` : "No Amtrak trains heard from.";
  const rows = known.sort((a, b) => liveList === "late" ? b.late - a.late : a.late - b.late).slice(0, 40);
  $("now-rows").replaceChildren(...rows.map(t => {
    const key = el("i"); key.style.background = `var(${lateInk(t.late)})`;
    const b = el("button", { type: "button", onclick: () => openTrain(t.id, t), onpointerenter: () => { hovered = t; liveMap.draw(); }, onpointerleave: () => { hovered = null; liveMap.draw(); } },
      el("span", { className: "a", textContent: `${t.number} ${t.route}` }), el("span", { className: "n" }, key, lateness(t.late)),
      el("span", { className: "b", textContent: `To ${t.to}. ${t.state === "station" ? "At" : "Next stop"} ${t.next}` }));
    return el("li", {}, b);
  }));
  if (!rows.length) $("now-rows").replaceChildren(el("li", { className: "empty", textContent: "No trains to show." }));
  liveMap.draw();
}

function showHealth(h, at) {
  const box = $("state");
  box.className = "state " + h.status;
  box.lastElementChild.textContent = at ? `${h.status === "online" ? "Recording" : h.why}. Positions from ${clock(at)}` : h.why || "No positions yet";
  $("trouble").hidden = h.status === "online" || !h.why;
  $("trouble").textContent = h.why + (h.status === "offline" ? ". The map shows the last positions heard." : ".");
  if (h.days) {
    const size = b => b >= 1e9 ? `${(b / 1e9).toFixed(b >= 1e10 ? 0 : 1)} GB` : `${Math.round(b / 1e6)} MB`;
    $("foot").textContent = `The recorder holds ${count(h.snapshots, "snapshot")} of the feed from ${count(h.days, "day")} since ${new Date(h.since + "T12:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}, `
      + `${count(h.trains, "train run")} in all. That is ${size(h.json_bytes)} of data kept word for word in ${size(h.archive_bytes)}. `
      + (h.missed_today ? `${count(h.missed_today, "snapshot")} from the last 24 hours lack${h.missed_today === 1 ? "s" : ""} a railroad that did not answer. ` : "") + "Positions come from Amtrak, VIA Rail and Brightline; track lines and owners from the US Bureau of Transportation Statistics; town names from GeoNames.";
  }
}

async function refresh() {
  try {
    const fresh = await get("live");
    for (const t of fresh.trains) t.xy = Albers(t.lat, t.lon);
    live = fresh; showLive(); showHealth(fresh.health, fresh.at);
  } catch (error) { showHealth({ status: "offline", why: "The Amtrak service is not answering" }, live.at); }
}

/* ------------------------------------------------------------------------- where trains lose time */

const STEPS = ["--gain-3", "--gain-2", "--gain-1", "--even", "--lose-1", "--lose-2", "--lose-3"];
const MEASURES = {
  each: { cuts: [-5, -2, -.5, .5, 2, 5], of: r => r.minutes / r.trains, text: v => `${signed(v)} min`, unit: "minutes per train" },
  miles: { cuts: [-15, -6, -1.5, 1.5, 6, 15], of: r => r.minutes / r.trains / Math.max(r.miles, 3) * 100, text: v => `${signed(v)} min`, unit: "minutes per train, per 100 miles" },
  often: { cuts: [5, 15, 30], from: 3, of: r => 100 * r.often / r.trains, text: v => `${Math.round(v)}%`, unit: "% of trains losing 5 minutes or more" },
};
const SPEED = { cuts: [20, 35, 50, 70], steps: ["--slow-5", "--slow-4", "--slow-3", "--slow-2", "--slow-1"], of: r => r.miles * r.trains * 60 / Math.max(r.took, 1), text: v => `${Math.round(v)} mph`, unit: "miles per hour" };
/* A row is about a piece of track in one direction (way 1 or -1) or about standing at a station (way 0). */
let delays = [], pairs = new Map(), waits = new Map(), delayList = "lose", over = null, picked = null, few = 5;
const LISTED = 8; // Miles. Shorter pieces, where lines meet, have no fair number per 100 miles.
const heading = (id, way) => { const { from, to } = net.piece.get(id); return way > 0 ? [from, to] : [to, from]; };
const inWords = (id, way) => { const [a, b] = heading(id, way); return a === b ? `At ${a}` : `${a} → ${b}`; };
const measure = () => delayList === "slow" ? SPEED : MEASURES[$("measure").value];
const color = v => { const m = measure(); return (m.steps || STEPS)[(m.from || 0) + m.cuts.filter(c => v >= c).length]; };

const delayMap = new RailMap($("delay-map"), {
  draw(g, map, ink) {
    if (!net) return;
    const m = measure(), strong = [], quiet = delayList === "stand";
    g.lineJoin = g.lineCap = "round";
    for (const t of net.tracks) {
      const p = pairs.get(t.id);
      if (!p || p.trains < few || quiet) { if (p) { g.strokeStyle = ink(quiet ? "--rail" : "--states"); g.lineWidth = 1.5; map.path(t.line); g.stroke(); } continue; }
      strong.push([m.of(p), t]);
    }
    strong.sort((x, y) => m === SPEED ? y[0] - x[0] : Math.abs(x[0]) - Math.abs(y[0]));
    for (const [v, t] of strong) { map.path(t.line); g.strokeStyle = ink(color(v)); g.lineWidth = 3.2; g.stroke(); }
    for (const t of net.tracks) if (isPiece(t, over) || isPiece(t, picked)) { map.path(t.line); g.strokeStyle = ink("--ink"); g.lineWidth = 7; g.stroke(); const p = pairs.get(t.id); g.strokeStyle = ink(p ? color(m.of(p)) : "--states"); g.lineWidth = 3.4; map.path(t.line); g.stroke(); }
    const near = map.scale > map.base * 2.4;
    for (const [id, w] of waits) {
      const v = w.minutes / w.trains, spot = [over, picked].some(k => k && !k.way && k.id === id);
      if (!net.place[id] || w.trains < few || !(near || spot || delayList === "stand" && v >= 5)) continue;
      const [x, y] = map.at(net.place[id]);
      g.beginPath(); g.arc(x, y, delayList === "stand" ? 3.5 + Math.min(5, Math.max(0, v) / 4) : 3.2, 0, 7);
      g.fillStyle = delayList === "stand" ? ink(waitColor(v)) : ink("--surface"); g.fill();
      g.strokeStyle = delayList === "stand" ? ink("--surface") : ink("--ink-2"); g.lineWidth = 1.4; g.stroke();
      if (spot) { g.beginPath(); g.arc(x, y, 12, 0, 7); g.strokeStyle = ink("--ink"); g.lineWidth = 2; g.stroke(); }
    }
    if (map.scale > map.base * 4.5) {
      g.font = "500 12px Archivo, system-ui, sans-serif"; g.textBaseline = "middle"; const taken = [], rails = [];
      for (const t of net.tracks) for (let i = 0; i + 3 < t.line.length; i += 2) { // Dots along the lines, for names to keep off.
        const [ax, ay] = map.at([t.line[i], t.line[i + 1]]), [bx, by] = map.at([t.line[i + 2], t.line[i + 3]]), n = Math.ceil(Math.hypot(bx - ax, by - ay) / 8);
        if (n < 400 && pairs.has(t.id)) for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n; if (x > 0 && y > 0 && x < map.w && y < map.h) rails.push([x, y]); }
      }
      for (const [id, w] of [...waits].sort((a, b) => b[1].trains - a[1].trains)) {
        if (!net.place[id] || w.trains < few) continue;
        const [x, y] = map.at(net.place[id]), tw = g.measureText(net.name[id]).width;
        let best = null, least = 3;
        for (const [lx, ly] of [[x + 9, y], [x - 9 - tw, y], [x + 7, y - 12], [x + 7, y + 12], [x - 7 - tw, y - 12], [x - 7 - tw, y + 12]]) {
          if (lx < 4 || lx + tw > map.w - 4 || ly < 52 || ly > map.h - 12 || taken.some(k => lx < k[2] && lx + tw > k[0] && ly - 8 < k[3] && ly + 8 > k[1])) continue;
          const over = rails.reduce((n, [rx, ry]) => n + (rx > lx - 2 && rx < lx + tw + 2 && ry > ly - 7 && ry < ly + 7), 0);
          if (over < least) { least = over; best = [lx, ly]; if (!over) break; }
        }
        if (!best) continue;
        taken.push([best[0] - 4, best[1] - 8, best[0] + tw + 4, best[1] + 8]);
        g.strokeStyle = ink("--land"); g.lineWidth = 3; g.strokeText(net.name[id], ...best); g.fillStyle = ink("--ink"); g.fillText(net.name[id], ...best);
      }
    }
  },
  find(at, map) {
    let best = null, far = 11;
    if (delayList === "stand" || map.scale > map.base * 2.4) for (const [id, w] of waits) {
      if (!net?.place[id] || w.trains < few) continue;
      const [x, y] = map.at(net.place[id]), d = Math.hypot(x - at[0], y - at[1]);
      if (d < 9 && d < far) { far = d; best = { id, way: 0 }; }
    }
    if (!best && net) for (const t of net.tracks) { if (!pairs.has(t.id)) continue; const d = map.away(t.line, at); if (d < far) { far = d; best = { id: t.id, way: 1 }; } }
    if (!same(best, over)) { over = best; map.draw(); }
    return best;
  },
  pick: hit => pick(hit),
  tip(hit, e) {
    if (!hit) return tip(null);
    if (!hit.way) return tip(e, net.name[hit.id], waitText(waits.get(hit.id)));
    const { from, to, miles } = net.piece.get(hit.id);
    const line = way => { const r = delays.find(r => r.id === hit.id && r.way === way); return r ? `Toward ${heading(hit.id, way)[1]}: ${measure().text(measure().of(r))}, ${count(r.trains, "train")}` : null; };
    tip(e, `${from === to ? from : `${from} to ${to}`}, ${miles < 1 ? "under a mile" : count(Math.round(miles), "mile")}`, whoHas(hit.id), line(1), line(-1));
  },
});
const same = (x, y) => !!x && !!y && x.id === y.id && !x.way === !y.way;
const isPiece = (t, hit) => !!hit?.way && hit.id === t.id;
const waitColor = v => v >= 10 ? "--lose-3" : v >= 4 ? "--lose-2" : v >= 1 ? "--lose-1" : "--even";
const waitText = w => `${signed(w.minutes / w.trains)} min per train against the timetable, ${count(w.trains, "train")}`;

function filters(form = "filters") {
  const f = Object.fromEntries(new FormData($(form))), out = { season: f.season };
  const [kind, value] = [f.period[0], f.period.slice(2)];
  if (kind === "d") out.days = value;
  if (kind === "m") [out.start, out.end] = value.split(",");
  if (f.who[0] === "p") out.provider = f.who.slice(2);
  if (f.who[0] === "r") out.route = f.who.slice(2);
  return out;
}

function fillFilters(form) {
  const f = $(form), option = (text, value) => el("option", { textContent: text, value }), months = net.months, last = months.at(-1);
  const years = [...new Set(months.map(m => m.slice(0, 4)))].reverse();
  const back = new Date(last + "-15T12:00"); back.setMonth(back.getMonth() - 11);
  f.period.replaceChildren(option(`Everything since ${monthName(months[0], "long")}`, "a"), ...(STILL ? [] : [option("Last 7 days", "d:7"), option("Last 30 days", "d:30"), option("Last 90 days", "d:90")]),
    option("Last 12 months", `m:${back.toISOString().slice(0, 7)},`), el("optgroup", { label: "Year" }, ...years.map(y => option(y, `m:${y}-01,${y}-12`))),
    el("optgroup", { label: "Month" }, ...[...months].reverse().map(m => option(monthName(m, "long"), `m:${m},${m}`))));
  const companies = [...new Set(net.routes.map(r => r[2]))];
  f.who.replaceChildren(option("All Amtrak", "p:Amtrak"), option("Everyone", "a"), ...companies.filter(c => c !== "Amtrak").map(c => option(`All ${COMPANY[c] || c}`, `p:${c}`)),
    ...companies.map(c => el("optgroup", { label: COMPANY[c] || c }, ...net.routes.filter(r => r[2] === c && r[1] && r[3] >= 30).map(r => option(r[1], `r:${r[0]}`)))));
}
const whose = form => { const name = $(form).who.selectedOptions[0]?.textContent; return name === "Everyone" ? "all trains" : name === "All Amtrak" ? "Amtrak trains" : name.replace(/^All /, "") + " trains"; };

let asked = 0;
async function loadDelays() {
  const mine = ++asked, f = filters();
  $("delay-map").classList.add("busy"); $("delay-rows").classList.add("busy");
  try {
    const rows = await get("delays", { ...f, band: $("band").value });
    if (mine !== asked) return;
    delays = []; pairs = new Map(); waits = new Map();
    for (const [id, way, trains, minutes, often, , took] of rows) {
      const r = { id, way, trains, minutes, often, took };
      if (!way) { waits.set(id, r); continue; }
      if (!net.piece.has(id)) continue;
      r.miles = net.piece.get(id).miles; delays.push(r);
      const p = pairs.get(id);
      if (p) { p.trains += trains; p.minutes += minutes; p.often += often; p.took += took; } else pairs.set(id, { ...r });
    }
    few = f.days ? 3 : 10;
    showDelays();
    if (!own) loadTrack().then(showDelays, () => {}); // Whose track it is can come a moment later.
    if (picked) pick(picked, true);
  } catch (error) { $("history-lead").textContent = "The archive could not be read: " + error.message; }
  $("delay-map").classList.remove("busy"); $("delay-rows").classList.remove("busy");
}

function showDelays() {
  const m = measure();
  const slowest = delayList === "slow";
  $("measure").disabled = slowest || delayList === "stand";
  $("history-lead").textContent = slowest ? `How fast ${whose("filters")} really go on each piece of track, mostly 20 to 30 miles long, by their GPS positions, without the time they stand at stations.` : `Minutes ${whose("filters")} fall behind or make up on each piece of track, mostly 20 to 30 miles long, by their GPS positions. Divided by how many trains ran it, so a line with one train a day counts the same as the busy Northeast.`;
  const legend = $("delay-legend"), steps = (m.steps || STEPS).slice(m.from || 0);
  const scale = el("div", { className: "scale" }, ...steps.map(s => { const b = el("b"); b.style.background = `var(${s})`; return b; }));
  const ticks = el("div", { className: "ticks" }, ...steps.map((_, i) => el("span", { textContent: i < m.cuts.length ? String(m.cuts[i]).replace("-", "−").replace("0.5", "½") : "" })));
  const ends = el("div", { className: "ends" }, el("span", { textContent: "Make up time" }), el("span", { textContent: "Lose time" }));
  legend.replaceChildren(...(delayList === "stand"
    ? [el("div", { className: "keys" }, ...[["--even", "Under 1 min"], ["--lose-1", "1 to 4"], ["--lose-2", "4 to 10"], ["--lose-3", "Over 10"]].map(([c, t]) => { const d = el("i", { className: "dot" }); d.style.background = `var(${c})`; return el("span", {}, d, t); })), el("div", { textContent: "Minutes longer than planned at the station, per train" })]
    : [scale, ticks, el("div", { textContent: m.unit.replace(/^./, c => c.toUpperCase()) }), m.from || slowest ? "" : ends]));
  const most = Math.max(...delays.map(r => r.trains), 0), least = Math.max(few, Math.min(50, Math.round(most * .01)));
  let rows;
  if (delayList === "stand") rows = [...waits.values()].filter(r => r.trains >= least).sort((x, y) => y.minutes / y.trains - x.minutes / x.trains);
  else if (slowest) rows = delays.filter(r => r.trains >= least && r.miles >= SPOT).sort((x, y) => m.of(x) - m.of(y));
  else rows = delays.filter(r => r.trains >= least && (r.miles >= LISTED || $("measure").value !== "miles")).sort((x, y) => (delayList === "lose" ? 1 : -1) * (m.of(y) - m.of(x)));
  if (delayList === "gain" && m.from) rows = delays.filter(r => r.trains >= least && (r.miles >= LISTED || $("measure").value !== "miles")).sort((x, y) => MEASURES.each.of(x) - MEASURES.each.of(y));
  $("delay-rows").replaceChildren(...rows.slice(0, 40).map(r => {
    const stand = !r.way, v = stand ? r.minutes / r.trains : m.of(r), key = el("i");
    key.style.background = `var(${stand ? waitColor(v) : color(v)})`;
    const b = el("button", { type: "button", className: same(r, picked) && (stand || r.way === picked.way) ? "picked" : "", onclick: () => pick(r), onpointerenter: () => { over = r; delayMap.draw(); }, onpointerleave: () => { over = null; delayMap.draw(); } },
      el("span", { className: "a", textContent: stand ? net.name[r.id] : inWords(r.id, r.way) }), el("span", { className: "n" }, key, stand ? `${signed(v)} min` : m.text(v)),
      stand ? null : el("span", { className: "b", textContent: whoHas(r.id) }),
      el("span", { className: "b", textContent: stand ? count(r.trains, "train") : slowest ? `${count(r.trains, "train")}, ${long(r.miles)} in ${count(Math.round(r.took / r.trains), "minute")}` : `${count(r.trains, "train")}, ${Math.round(100 * r.often / r.trains)}% lost 5 min or more` }));
    return el("li", {}, b);
  }));
  if (!rows.length) $("delay-rows").replaceChildren(el("li", { className: "empty", textContent: "No trains match these filters." }));
  $("delay-note").textContent = delayList === "stand" ? "A long wait at a station is often a late connection, a crew change or a train let past. At a first station it is time lost before leaving at all. A train that is in early and leaves on time has lost nothing."
    : slowest ? "Delays are counted against the timetable, so a crawl that the timetable allows for only shows here. A border check between two stations counts as time on the track. Pieces under 5 miles, mostly station approaches, are on the map but not in the list."
    : "Much of the time made up comes from the timetable: it allows extra minutes before big stations, and late trains use them. Early counts as on time, so an early train neither loses nor makes up anything. Every train counts on the track it ran over, whether or not it stopped there. Time spent standing at a station is under Waits. No train counts for more than two hours in one place.";
  delayMap.draw();
}

/* One piece of track or one station, opened up. Both directions stay apart. */
async function pick({ id, way }, quiet) {
  const chosen = picked = { id, way }; delayMap.draw();
  for (const row of $("delay-rows").querySelectorAll(".picked")) row.classList.remove("picked");
  const box = $("stretch"), { days, ...rest } = filters();
  try {
    const ways = (await get("place", { [way ? "piece" : "station"]: String(id), ...rest, band: $("band").value })).filter(w => w.months.length);
    if (picked !== chosen) return;
    const { from, to, miles } = net.piece.get(id) || {}, title = !way ? `Waiting at ${net.name[id]}` : from === to ? from : `${from} to ${to}, ${Math.round(miles)} miles`;
    const each = ways.flatMap(w => w.months.filter(m => m[1] >= 3).map(m => m[2] / m[1])), range = [Math.min(0, ...each), Math.max(0, ...each)];
    box.replaceChildren(el("header", {}, el("h3", { textContent: title }), el("button", { className: "plain", type: "button", textContent: "Close", onclick: () => { picked = null; box.hidden = true; delayMap.draw(); } })),
      ...(way && whoHas(id) ? [el("p", { className: "lead", textContent: whoHas(id) })] : []),
      el("div", { className: "ways" }, ...ways.map(w => {
        const trains = w.months.reduce((s, m) => s + m[1], 0), minutes = w.months.reduce((s, m) => s + m[2], 0), often = w.months.reduce((s, m) => s + m[3], 0);
        const table = el("table", {}, el("tr", {}, el("th", { textContent: "Route" }), el("th", { className: "r", textContent: "Trains" }), el("th", { className: "r", textContent: "Minutes each" })),
          ...w.routes.slice(0, 6).map(r => el("tr", {}, el("td", { textContent: r[0] || "Unnamed" }), el("td", { className: "r", textContent: r[1].toLocaleString("en-US") }), el("td", { className: "r", textContent: signed(r[2] / r[1]) }))));
        const bands = el("table", {}, el("tr", {}, el("th", { textContent: "Time of day" }), el("th", { className: "r", textContent: "Trains" }), el("th", { className: "r", textContent: "Minutes each" })),
          ...w.bands.map(r => el("tr", {}, el("td", { textContent: net.bands[r[0]] }), el("td", { className: "r", textContent: r[1].toLocaleString("en-US") }), el("td", { className: "r", textContent: signed(r[2] / r[1]) }))));
        return el("div", {}, el("h4", { textContent: way ? `Toward ${heading(id, w.way)[1]}` : net.name[id] }),
          el("p", { textContent: `${signed(minutes / trains)} minutes per train over ${count(trains, "train")}. ${Math.round(100 * often / trains)}% lost 5 minutes or more.` + (way ? ` Average speed ${SPEED.text(SPEED.of({ miles, trains, took: w.months.reduce((s, m) => s + m[4], 0) }))}.` : "") + (days ? " The whole record, not only the days chosen above." : "") }),
          columns(w.months.filter(m => m[1] >= 3).map(m => ({ key: m[0], value: m[2] / m[1], lines: [`${signed(m[2] / m[1])} minutes per train`, count(m[1], "train")] })), range), table, bands);
      })));
    box.hidden = false;
    if (!quiet) box.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  } catch (error) { box.replaceChildren(el("p", { textContent: "This place could not be read: " + error.message })); box.hidden = false; }
}

const allMonths = () => { const out = []; let [y, m] = net.months[0].split("-").map(Number); const end = net.months.at(-1); for (;;) { const k = `${y}-${String(m).padStart(2, "0")}`; out.push(k); if (k >= end) return out; if (++m > 12) { m = 1; y++; } } };

function nice(top) { for (const s of [1, 2, 3, 5, 10, 15, 20, 30, 40, 50, 60, 90, 120, 180, 240, 360, 480, 720, 960]) if (top <= s) return s; return top; }

/* Minutes gained or lost by month: columns either side of zero. Months without data stay empty. */
function columns(points, [least, most], plus = "+") {
  const w = 460, h = 130, left = 34, months = allMonths(), step = (w - left) / months.length, max = most > .5 || least >= -.5 ? nice(Math.max(most, 1)) : 0, low = least < -.5 ? -nice(-least) : 0, y = v => 8 + (h - 30) * (max - v) / (max - low);
  const g = svg("svg", { viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": "Minutes per train by month" });
  for (const v of new Set([max, 0, low])) g.append(svg("line", { x1: left, x2: w, y1: y(v), y2: y(v), stroke: v ? "var(--grid)" : "var(--axis)" }), svg("text", { x: left - 7, y: y(v) + 4, "text-anchor": "end" }, v > 0 ? plus + v : String(v).replace("-", "−")));
  months.forEach((m, i) => { if (m.endsWith("-01") || !i) g.append(svg("text", { x: left + i * step, y: h - 3 }, i && m.endsWith("-01") ? m.slice(0, 4) : months.findIndex(k => k.endsWith("-01")) > 5 ? monthName(m) : "")); });
  for (const p of points) {
    const i = months.indexOf(p.key), v = Math.max(low, Math.min(max, p.value)), x = left + i * step + 1, bw = Math.max(1.5, step - 2), tall = Math.max(1, Math.abs(y(v) - y(0))), r = Math.min(3, tall, bw / 2), up = v >= 0;
    const base = y(0), end = up ? base - tall : base + tall, s = up ? 1 : -1;
    const bar = svg("path", { d: `M${x} ${base}V${end + s * r}Q${x} ${end} ${x + r} ${end}H${x + bw - r}Q${x + bw} ${end} ${x + bw} ${end + s * r}V${base}Z`, fill: Math.abs(p.value) < .5 ? "var(--even)" : up ? "var(--lose-2)" : "var(--gain-2)" });
    const hit = svg("rect", { x: x - 1, y: 0, width: step, height: h - 18, fill: "transparent" });
    hit.addEventListener("pointermove", e => tip(e, monthName(p.key, "long"), ...p.lines)); hit.addEventListener("pointerleave", () => tip(null));
    g.append(bar, hit);
  }
  return el("div", { className: "chart" }, g);
}

/* -------------------------------------------------------------------------- who owns the track */

/* What each owner's track costs a train: minutes lost per 100 miles. Made-up minutes are left out here, see delays.py. */
let own = null, held = new Map(), active = new Set(), ownOver = null, ownPicked = null, ownAsked = 0, ownList = "large", ownPart = null, ways = new Map(), divisions = [];
const SPOT = 5;   // Miles. A subdivision shorter than this has no number per 100 miles: it is all station.
const SHORT = 15; // Miles of track. Shorter ones, mostly station approaches, are on the map but not in the list. Amtrak draws the same line.
const ownInk = key => { const kind = own.owners[key]?.kind; return kind === "amtrak" ? "--ink" : kind === "freight" ? `--own-${key}` : kind === "public" ? "--own-public" : "--own-other"; };
const ownName = key => own.owners[key]?.name || key;
let owning = null;
const loadTrack = () => owning ||= get("owners").then(raw => {
  own = { ...raw, lines: raw.lines.map(([key, piece, line]) => { const points = []; for (let i = 0; i < line.length; i += 2) points.push(...Albers(line[i], line[i + 1])); return { key, piece, line: points }; }) };
}).catch(error => { owning = null; throw error; });
function whoHas(id) { // "Union Pacific, Glidden Subdivision"
  if (!own) return "";
  const key = own.main[id], part = own.subs[own.sub[id]];
  return key ? ownName(key) + (part && part[0] === key && part[1] ? `, ${part[1]}` : "") : [...new Set(own.lines.filter(s => s.piece === id).map(s => ownName(s.key)))].join(" and ");
}
const per100 = h => h.lost / h.run * 100;
const run = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e4 ? `${Math.round(n / 1e3)},000` : Math.round(n).toLocaleString("en-US");

/* Owner and delay on one map. Color says who, because owners have no order. Thickness says how much, because it has one,
   and starts at nothing. The two can be read apart, which shades of the owner's color could not.
   Thickness is minutes per mile and the band is as long as the track, so its area is the minutes a train loses there:
   the ink adds up (but for the shortest and the very worst pieces). Rounding the bends and easing from one piece into
   the next keep it so. */
let chains = [], slow = new Map();
const THICK = .5, MOST = 45, BRIEF = 20; // Pixels for a minute per 100 miles; the minutes where it stops growing; miles a short piece counts as, so that a slow station approach is no spike.
const zoomed = map => Math.min(2.2, Math.max(1, (map.scale / map.base) ** .5));
const thick = (v, map) => Math.min(MOST, v) * THICK * zoomed(map);

function chain() { // Pieces one after the other become one line, from junction to junction.
  const ends = new Map(), parts = new Map(), at = p => p.map(v => v.toFixed(2)).join();
  for (const s of own.lines) if (active.has(s.piece)) { if (!parts.has(s.piece)) parts.set(s.piece, []); parts.get(s.piece).push(s); }
  const pieces = [...parts].map(([id, list]) => {
    const points = []; for (const s of list) for (let i = points.length ? 2 : 0; i < s.line.length; i += 2) points.push([s.line[i], s.line[i + 1], s.key]);
    return { id, points, a: at(points[0].slice(0, 2)), b: at(points.at(-1).slice(0, 2)) };
  });
  for (const p of pieces) for (const e of [p.a, p.b]) { if (!ends.has(e)) ends.set(e, []); ends.get(e).push(p); }
  const used = new Set(); chains = [];
  const walk = (p, from) => {
    const points = [];
    while (p && !used.has(p)) {
      used.add(p);
      const back = p.a !== from, own = back ? p.points.map(([x, y], i, all) => [x, y, all[Math.min(i + 1, all.length - 1)][2]]).reverse() : p.points;
      for (const [x, y, key] of points.length ? own.slice(1) : own) points.push({ x, y, key, id: p.id });
      from = back ? p.a : p.b;
      const next = ends.get(from); p = next.length === 2 ? next.find(q => q !== p) : null;
    }
    if (points.length > 1) chains.push(points);
  };
  for (const [e, list] of ends) if (list.length !== 2) for (const p of list) walk(p, e);
  for (const p of pieces) walk(p, p.a); // What is left runs in circles.
  for (const c of chains) { const xs = c.map(p => p.x), ys = c.map(p => p.y); c.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
}

const even = (list, r) => { // A running average over r places either side.
  const sum = [0]; for (const v of list) sum.push(sum.at(-1) + v);
  return list.map((_, i) => { const n = Math.min(r, i, list.length - 1 - i); return (sum[i + n + 1] - sum[i - n]) / (2 * n + 1); });
};
const wide = (list, r) => { // The same, but the ends count too, so nothing is lost there.
  const pad = [...Array(r).fill(list[0]), ...list, ...Array(r).fill(list.at(-1))], sum = [0]; for (const v of pad) sum.push(sum.at(-1) + v);
  return list.map((_, i) => (sum[i + 2 * r + 1] - sum[i]) / (2 * r + 1));
};

function bands(map) { // [{x, y, r, key, id}, ...] for each chain in sight: a dot every few pixels, r is half the thickness there.
  const out = [];
  for (const c of chains) {
    const [x0, y0] = map.at([c.box[0], c.box[1]]), [x1, y1] = map.at([c.box[2], c.box[3]]);
    if (x1 < -40 || y1 < -40 || x0 > map.w + 40 || y0 > map.h + 40) continue;
    const pts = c.map(p => map.at([p.x, p.y])), run = [0]; for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const long = run.at(-1); if (long < 1) continue;
    const n = Math.max(2, Math.min(6000, Math.ceil(long / 2))), step = long / n, xs = [], ys = [], rs = [], keys = [], ids = [];
    for (let k = 0, i = 1; k <= n; k++) {
      const s = k * step; while (i < run.length - 1 && run[i] < s) i++;
      const t = (s - run[i - 1]) / (run[i] - run[i - 1] || 1);
      xs.push(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t); ys.push(pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t);
      keys.push(c[i].key); ids.push(c[i].id); rs.push(Math.min(thick(slow.get(c[i].id) || 0, map), long * .5) / 2); // Never thicker than half its length: it would read as a bar across.
    }
    const r = Math.max(1, Math.round(4 / step)), bend = Math.max(1, Math.round(Math.max(4, Math.max(...rs) * .6) / step));
    const w = wide(wide(rs, r), r), sx = even(even(xs, bend), bend), sy = even(even(ys, bend), bend);
    out.push(sx.map((x, i) => ({ x, y: sy[i], r: w[i], key: keys[i], id: ids[i], tx: xs[i], ty: ys[i] })));
  }
  return out;
}

function band(g, dots, from, to) { // One owner's part of a chain, as an outline.
  const left = [], right = [];
  for (let i = from; i <= to; i++) {
    const a = dots[Math.max(0, i - 1)], b = dots[Math.min(dots.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l, d = dots[i];
    left.push([d.x + nx * d.r, d.y + ny * d.r]); right.push([d.x - nx * d.r, d.y - ny * d.r]);
  }
  g.beginPath(); for (const [x, y] of left) g.lineTo(x, y); for (const [x, y] of right.reverse()) g.lineTo(x, y); g.closePath();
}
const byOwner = (dots, act, of = d => d.key) => { for (let i = 1, from = 0; i <= dots.length; i++) if (i === dots.length || of(dots[i]) !== of(dots[from])) { act(dots[from].key, from, Math.min(i, dots.length - 1)); from = i; } };

const mixed = (a, b, k) => { const [p, q] = [a, b].map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))); return `rgb(${p.map((v, i) => Math.round(v * k + q[i] * (1 - k)))})`; };

function names(g, map, ink, dots, lit, near) { // Each owner's name beside its line, where that runs alone.
  const spots = new Map(), floor = map.h - ($("owner-legend").offsetHeight + 16), wall = $("owner-legend").offsetWidth + 16;
  dots.forEach((d, i) => {
    if (i % 4 || lit && d.key !== lit || ownPart && !ownPart.has(d.id) || d.x < 20 || d.y < 60 || d.x > map.w - 20 || d.y > map.h - 20) return;
    if (!spots.has(d.key)) spots.set(d.key, []);
    spots.get(d.key).push(d);
  });
  g.font = "600 12.5px Archivo, system-ui, sans-serif"; g.textBaseline = "middle";
  const taken = [[0, floor, wall, map.h]];
  const beside = (x, y) => { let best = null, far = 1e9; for (const d of dots) { const m = Math.hypot(d.x - x, (d.y - y) * 1.6) - d.r; if (m < far) { far = m; best = d.key; } } return best; };
  for (const [key, all] of [...spots].sort((a, b) => a[1].length - b[1].length)) {
    if (!near && !lit && !ownPart && !["freight", "amtrak"].includes(own.owners[key]?.kind) || own.owners[key].miles < 5) continue;
    const text = ownName(key), w = g.measureText(text).width, put = [];
    const rated = all.filter(s => dots.reduce((n, d) => n + (d.key === key && Math.abs(d.x - s.x) < 45 && Math.abs(d.y - s.y) < 45), 0) > 5)
      .map(s => [dots.reduce((n, d) => n + (d.key !== key && Math.abs(d.x - s.x) < 70 && Math.abs(d.y - s.y) < 40), 0), s]).sort((a, b) => a[0] - b[0]);
    for (const [, { x, y, r }] of rated) {
      if (put.length >= 4) break;
      if (put.some(p => Math.hypot(p[0] - x, p[1] - y) < 260)) continue;
      for (const [lx, ly] of [[x + r + 8, y - r - 8], [x + r + 8, y + r + 8], [x - r - 8 - w, y - r - 8], [x - r - 8 - w, y + r + 8], [x - w / 2, y - r - 13], [x - w / 2, y + r + 13]]) {
        if (lx < 6 || lx + w > map.w - 6 || ly < 58 || ly > map.h - 10 || taken.some(k => lx < k[2] && lx + w > k[0] && ly - 9 < k[3] && ly + 9 > k[1])) continue;
        if (dots.some(d => d.x > lx - 3 - d.r && d.x < lx + w + 3 + d.r && d.y > ly - 8 - d.r && d.y < ly + 8 + d.r)) continue;
        if (beside(lx + w / 2, ly) !== key || beside(lx + 8, ly) !== key || beside(lx + w - 8, ly) !== key) continue; // Only its own line may be the nearest.
        taken.push([lx - 6, ly - 10, lx + w + 6, ly + 10]); put.push([x, y]);
        g.strokeStyle = ink("--land"); g.lineWidth = 3.5; g.strokeText(text, lx, ly); g.fillStyle = ink("--ink"); g.fillText(text, lx, ly);
        break;
      }
    }
  }
}

const ownerMap = new RailMap($("owner-map"), {
  draw(g, map, ink) {
    if (!own) return;
    const lit = ownPart ? null : ownOver?.key || ownPicked, near = map.scale > map.base * 2.4, land = ink("--land"), all = bands(map), quiet = mixed(ink("--rail"), land, .45);
    g.lineJoin = g.lineCap = "round"; g.strokeStyle = ink("--states"); g.lineWidth = 1.5;
    for (const s of own.lines) if (!active.has(s.piece)) { map.path(s.line); g.stroke(); }
    const paint = (dots, key, from, to, color) => { band(g, dots, from, to); g.fillStyle = color; g.fill(); g.beginPath(); for (let i = from; i <= to; i++) g.lineTo(dots[i].x, dots[i].y); g.strokeStyle = color; g.lineWidth = 1.8; g.stroke(); };
    // The slow ones first, so that a thin line crossing a thick one stays in sight.
    const parts = []; for (const dots of all) byOwner(dots, (key, from, to) => parts.push({ dots, key, from, to, most: Math.max(...dots.slice(from, to + 1).map(d => d.r)), on: ownPart ? ownPart.has(dots[from].id) : !lit || key === lit }), ownPart ? d => d.key + ownPart.has(d.id) : undefined);
    parts.sort((a, b) => a.on - b.on || b.most - a.most);
    for (const p of parts) paint(p.dots, p.key, p.from, p.to, p.on ? ink(ownInk(p.key)) : quiet);
    if (ownPart) { // Pointed at in the list. A ring around it if it is too short to see.
      const here = all.flat().filter(d => ownPart.has(d.id)), xs = here.map(d => d.x), ys = here.map(d => d.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], size = Math.hypot(x1 - x0, y1 - y0);
      if (here.length && size < 36) for (const [color, width] of [[land, 6], [ink("--ink"), 2.5]]) { g.beginPath(); g.arc((x0 + x1) / 2, (y0 + y1) / 2, Math.max(15, size / 2 + Math.max(...here.map(d => d.r)) + 5), 0, 7); g.strokeStyle = color; g.lineWidth = width; g.stroke(); }
    }
    names(g, map, ink, all.flatMap(dots => { const every = Math.max(1, Math.round(8 / (Math.hypot(dots[1].tx - dots[0].tx, dots[1].ty - dots[0].ty) || 2))); return dots.filter((_, i) => i % every === 0); }).filter(d => d.x > -60 && d.y > -60 && d.x < map.w + 60 && d.y < map.h + 60), lit, near);
    thickness(map);
  },
  find(at, map) {
    let best = null, far = 1e9;
    if (own) for (const s of own.lines) { if (!active.has(s.piece)) continue; const d = map.away(s.line, at) - thick(slow.get(s.piece) || 0, map) / 2; if (d < Math.min(far, 9)) { far = d; best = s; } }
    if (best?.key !== ownOver?.key) { ownOver = best; map.draw(); }
    return best;
  },
  pick: s => pickOwner(s.key === ownPicked ? null : s.key),
  tip(s, e) {
    if (!s) return tip(null);
    const { from, to, miles } = net.piece.get(s.piece), h = held.get(s.key), both = [1, -1].map(way => ways.get(s.piece + " " + way)), n = both.reduce((t, w) => t + (w?.n || 0), 0), lost = both.reduce((t, w) => t + (w?.lost || 0), 0);
    const value = (lost, n) => miles < LISTED ? `${(lost / n).toFixed(1)} min per train` : (lost / n / miles * 100).toFixed(1);
    tip(e, ownName(s.key), from === to ? from : `${from} to ${to}`, miles < LISTED ? `${value(lost, n)} lost here` : `${value(lost, n)} min lost per 100 miles here`,
      from !== to && both[0]?.n && both[1]?.n ? `Toward ${to} ${value(both[0].lost, both[0].n)}, toward ${from} ${value(both[1].lost, both[1].n)}` : null,
      ...(() => { const d = divisions.find(d => d.ids.has(s.piece)); return d && d.key === s.key && d.name ? [`All of the ${d.name}: ${d.minutes.toFixed(1)} min per train` + (d.miles < SPOT ? "" : `, ${d.rate.toFixed(1)} per 100 miles, ${SPEED.text(d.mph)}`)] : []; })(), h ? `All of ${ownName(s.key)}: ${per100(h).toFixed(1)} per 100 miles` : null, own.main[s.piece] === null ? "Two owners meet on this piece, so it counts for neither" : null);
  },
});

let shown = "";
function thickness(map) { // The key to the thickness, drawn at the size the map has now.
  const sizes = [5, 10, 20, 40].map(v => thick(v, map)), now = sizes.map(v => v.toFixed(1)).join();
  if (now === shown) return;
  shown = now;
  const tall = Math.ceil(sizes[3]) + 2;
  $("owner-legend").replaceChildren(el("div", { textContent: "Minutes lost per 100 miles" }), el("div", { className: "sizes" }, ...sizes.map((v, i) => {
    const bar = el("i"); bar.style.height = v.toFixed(1) + "px";
    const box = el("span", {}, bar); box.style.height = tall + "px";
    return el("div", {}, box, String([5, 10, 20, 40][i]));
  })));
}

async function loadOwners() {
  const mine = ++ownAsked, f = filters("owner-filters");
  $("owner-map").classList.add("busy"); $("owner-rows").classList.add("busy");
  try {
    const [rows] = await Promise.all([get("delays", f), loadTrack()]);
    if (mine !== ownAsked) return;
    held = new Map(); active = new Set(); ways = new Map(); slow = new Map(); ownPart = null;
    const seen = new Set(), least = f.days ? 3 : 10, trains = new Map();
    for (const [id, way, n] of rows) if (way) trains.set(id, (trains.get(id) || 0) + n);
    for (const [id, way, n, , , lost, took] of rows) {
      if (!way || !net.piece.has(id) || trains.get(id) < least) continue;
      active.add(id); ways.set(`${id} ${way}`, { id, way, n, lost, took });
      const key = own.main[id], { miles } = net.piece.get(id);
      if (!key) continue;
      if (!held.has(key)) held.set(key, { key, miles: 0, run: 0, lost: 0, places: [] });
      const h = held.get(key);
      if (!seen.has(id)) { seen.add(id); h.miles += miles; }
      h.run += n * miles; h.lost += lost; h.places.push({ id, way, n, lost, miles });
    }
    for (const id of active) { const both = [1, -1].map(way => ways.get(`${id} ${way}`)).filter(Boolean); slow.set(id, both.reduce((t, w) => t + w.lost, 0) / trains.get(id) / Math.max(BRIEF, net.piece.get(id).miles) * 100); }
    divide(least); chain(); showOwners();
    if (ownPicked) held.has(ownPicked) ? pickOwner(ownPicked, true) : pickOwner(null);
  } catch (error) { $("owner-lead").textContent = "The owners could not be read: " + error.message; }
  $("owner-map").classList.remove("busy"); $("owner-rows").classList.remove("busy");
}

/* Subdivisions: what a train running all of one loses, per 100 miles. Every piece counts by its length, not by its trains,
   or the last busy mile into a terminal would speak for the whole line. */
function divide(least) {
  const by = new Map();
  for (const id of active) {
    const number = own.sub[id], { miles, line, from, to } = net.piece.get(id);
    if (number === null) continue;
    if (!by.has(number)) by.set(number, { key: own.subs[number][0], name: own.subs[number][1], miles: 0, sum: 0, time: 0, run: 0, ids: new Set(), ends: [] });
    const d = by.get(number), both = [1, -1].map(way => ways.get(`${id} ${way}`)).filter(Boolean), n = both.reduce((t, w) => t + w.n, 0);
    d.miles += miles; d.sum += both.reduce((t, w) => t + w.lost, 0) / n; d.time += both.reduce((t, w) => t + w.took, 0) / n; d.run += n * miles; d.ids.add(id); d.ends.push([line[0], line[1], from], [line.at(-2), line.at(-1), to]);
  }
  divisions = [...by.values()].map(d => {
    let far = -1, ends; for (const a of d.ends) for (const b of d.ends) { const m = Math.hypot(a[0] - b[0], a[1] - b[1]); if (m > far) { far = m; ends = [a[2], b[2]]; } }
    return { ...d, minutes: d.sum, rate: d.sum / d.miles * 100, mph: d.miles / Math.max(d.time, .1) * 60, trains: Math.round(d.run / d.miles), place: ends[0] === ends[1] ? ends[0] : ends.join(" to ") };
  });
  const enough = Math.max(least, Math.min(50, Math.max(0, ...divisions.map(d => d.trains)) * .01));
  divisions = divisions.filter(d => d.trains >= enough);
}
const ranked = by => divisions.filter(d => by === "minutes" || d.miles >= SPOT).sort((a, b) => by === "mph" ? a.mph - b.mph : b[by] - a[by]);
const ownBy = () => $("owner-measure").value;
const long = miles => miles < 1 ? "under a mile" : count(Math.round(miles), "mile");
const short = d => d.name ? d.name.replace(/ Subdivision$/, "") : d.place;
const whole = d => d.name ? `the ${d.name} (${d.place})` : d.place;

function apart(keys) { // How far a railroad's own lines differ, beside how far railroads do: {share, key, best, worst}.
  const all = ranked("rate").filter(d => keys.has(d.key)), mean = list => list.reduce((t, d) => t + d.rate * d.miles, 0) / list.reduce((t, d) => t + d.miles, 0), off = (list, from) => list.reduce((t, d) => t + d.miles * (d.rate - from) ** 2, 0);
  const groups = [...keys].map(key => ({ key, list: all.filter(d => d.key === key) })).filter(g => g.list.length > 2);
  if (all.length < 12 || groups.length < 3) return null;
  const within = [...keys].reduce((t, key) => { const list = all.filter(d => d.key === key); return list.length ? t + off(list, mean(list)) : t; }, 0);
  const most = groups.sort((a, b) => off(b.list, mean(b.list)) / b.list.reduce((t, d) => t + d.miles, 0) - off(a.list, mean(a.list)) / a.list.reduce((t, d) => t + d.miles, 0))[0];
  return { share: 1 - within / off(all, mean(all)), key: most.key, worst: most.list[0], best: most.list.at(-1) };
}

function showOwners() {
  const sum = kind => { const all = [...held.values()].filter(h => own.owners[h.key].kind === kind), run = all.reduce((n, h) => n + h.run, 0); return run ? all.reduce((n, h) => n + h.lost, 0) / run * 100 : null; };
  const parts = [["the big freight railroads' track", sum("freight")], ["Amtrak's own", sum("amtrak")], ["lines run by states and commuter agencies", sum("public")]].filter(p => p[1] !== null).map(([on, v]) => `${v.toFixed(1)} on ${on}`);
  const said = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0];
  const listed = [...held.values()].filter(h => h.miles >= SHORT).sort((x, y) => y.miles - x.miles), large = listed.slice(0, 7), lines = apart(new Set(large.map(h => h.key)));
  $("owner-lead").textContent = (said ? `For every 100 miles, ${whose("owner-filters")} lose ${said.replace(/^(\S+)/, "$1 minutes")}.` : held.size ? "" : "No trains match these filters.")
    + (lines && lines.share < .4 ? ` But the line matters more than the railroad: ${ownName(lines.key)} alone goes from ${lines.best.rate.toFixed(1)} on ${whole(lines.best)} to ${lines.worst.rate.toFixed(1)} on ${whole(lines.worst)}.` : "");
  const rows = (ownList === "large" ? large : listed).sort((x, y) => per100(y) - per100(x)), theirs = new Map(rows.map(h => [h.key, ranked("rate").filter(d => d.key === h.key)]));
  $("owner-show").hidden = ownList !== "worst";
  $("owner-unit").textContent = ownList === "worst" ? { minutes: "Minutes a train loses, running all of it", rate: "Minutes lost per 100 miles, running all of it", mph: "Average speed, without the time at stations" }[ownBy()] : "Minutes lost per 100 miles. Each dot is a subdivision, the line the average over all trains.";
  const top = Math.max(1, ...rows.map(per100), ...[...theirs.values()].flat().map(d => d.rate)), at = v => `${v / top * 100}%`;
  if (ownList === "worst") listWorst(); else $("owner-rows").replaceChildren(...rows.map(h => {
    const mine = theirs.get(h.key), strip = el("span", { className: "spread" }), light = on => { ownOver = on ? { key: h.key } : null; ownerMap.draw(); };
    for (const d of [...mine].sort((a, b) => b.miles - a.miles)) { const dot = el("i"), size = 5 + Math.sqrt(d.miles) * .45; Object.assign(dot.style, { left: at(d.rate), width: size + "px", height: size + "px", background: `var(${ownInk(h.key)})` }); strip.append(dot); }
    const mark = el("b"); mark.style.left = at(per100(h)); strip.append(mark);
    return el("li", {}, el("button", { type: "button", className: h.key === ownPicked ? "picked" : "", "data-key": h.key, onclick: () => pickOwner(h.key === ownPicked ? null : h.key), onpointerenter: () => light(true), onpointerleave: () => light(false) },
      el("span", { className: "a", textContent: ownName(h.key) }), el("span", { className: "n", textContent: per100(h).toFixed(1) }), strip,
      el("span", { className: "b", textContent: mine.length > 1 && per100(h) >= mine.at(-1).rate && per100(h) <= mine[0].rate ? `From ${mine.at(-1).rate.toFixed(1)} (${short(mine.at(-1))}) to ${mine[0].rate.toFixed(1)} (${short(mine[0])})` : `${count(Math.round(h.miles), "mile")} of track` })));
  }));
  if (!rows.length && ownList !== "worst") $("owner-rows").replaceChildren(el("li", { className: "empty", textContent: "No trains match these filters." }));
  $("owner-note").textContent = "This counts only the minutes lost, not those made up: what trains make up is mostly slack in the timetable, which sits near the big stations no matter who owns the track there. Waits at stations are left out. The minutes are against the timetable, so slow running it already allows for doesn't show. "
    + (lines ? `Among the seven largest owners, who owns the track accounts for ${Math.round(lines.share * 100)}% of the differences between subdivisions. ` : "")
    + `Track counts for the owner it had in ${new Date(own.made * 1000).toLocaleDateString("en-US", { month: "long", year: "numeric" })}, by the US Bureau of Transportation Statistics, even if it was someone else's before.`;
  ownerMap.draw();
}

function listWorst() {
  const by = ownBy(), rows = ranked(by), top = Math.max(1, ...rows.map(d => d[by]));
  $("owner-rows").replaceChildren(...rows.map(d => {
    const bar = el("span", { className: "bar" }), light = on => { ownPart = on ? d.ids : null; ownerMap.draw(); };
    bar.style.background = `var(${ownInk(d.key)})`; bar.style.width = `${Math.max(1, d[by] / top * 100)}%`;
    return el("li", {}, el("button", { type: "button", onclick: () => pickOwner(d.key), onpointerenter: () => light(true), onpointerleave: () => light(false) },
      el("span", { className: "a", textContent: d.name || d.place }), el("span", { className: "n", textContent: by === "mph" ? SPEED.text(d.mph) : d[by].toFixed(1) + (by === "minutes" ? " min" : "") }), bar,
      el("span", { className: "b", textContent: `${ownName(d.key)}, ${long(d.miles)}${d.name ? ", " + d.place : ""}` })));
  }));
  if (!rows.length) $("owner-rows").replaceChildren(el("li", { className: "empty", textContent: "No trains match these filters." }));
}

/* One owner, opened up: month by month, the same routes here and on everyone else's track, and its subdivisions. */
async function pickOwner(key, quiet) {
  ownPicked = key; ownerMap.draw();
  for (const b of $("owner-rows").querySelectorAll("button")) b.classList.toggle("picked", b.dataset.key === key);
  const box = $("owner-stretch");
  if (!key) { box.hidden = true; return; }
  const { days, ...rest } = filters("owner-filters"), h = held.get(key);
  try {
    const { months, routes } = await get("owner", { ...rest, owner: key });
    if (ownPicked !== key) return;
    const points = months.filter(m => m[1] >= 300).map(m => ({ key: m[0], value: m[2] / m[1] * 100, lines: [`${(m[2] / m[1] * 100).toFixed(1)} minutes lost per 100 miles`, `${run(m[1])} miles run`] }));
    const table = (heads, rows) => el("table", {}, el("tr", {}, ...heads.map((t, i) => el("th", { className: i ? "r" : "", textContent: t }))), ...rows.map(r => el("tr", {}, ...r.map((t, i) => el("td", { className: i ? "r" : "" }, t)))));
    const each = (lost, run, all) => run >= 300 && run >= all * .01 ? (lost / run * 100).toFixed(1) : "";
    const mine = ranked(ownBy()).filter(d => d.key === key), some = mine.length > 14 ? 12 : 14, others = mine.slice(some);
    const lines = table(["Subdivision", "Trains", "Minutes lost", "Per 100 miles", "Mph"], mine.slice(0, some).map(d => [el("span", {}, d.name || d.place, ...(d.name ? [el("small", { textContent: `${d.place}, ${long(d.miles)}` })] : [])), d.trains.toLocaleString("en-US"), d.minutes.toFixed(1), d.miles < SPOT ? "" : d.rate.toFixed(1), d.miles < SPOT ? "" : Math.round(d.mph)]));
    if (others.length) lines.append(el("tr", {}, el("td", { textContent: `${others.length} others` }), el("td"), ...["minutes", "rate", "mph"].map(k => { const v = others.filter(d => k === "minutes" || d.miles >= SPOT).map(d => d[k]); return el("td", { className: "r", textContent: v.length ? `${Math.min(...v).toFixed(k === "mph" ? 0 : 1)} to ${Math.max(...v).toFixed(k === "mph" ? 0 : 1)}` : "" }); })));
    box.replaceChildren(el("header", {}, el("h3", { textContent: ownName(key) }), el("button", { className: "plain", type: "button", textContent: "Close", onclick: () => pickOwner(null) })),
      ...(own.owners[key].note ? [el("p", { className: "lead", textContent: own.owners[key].note })] : []),
      el("div", { className: "ways" },
        el("div", {}, el("h4", { textContent: "Minutes lost per 100 miles, by month" + (days ? ", whole record" : "") }), columns(points, [0, Math.max(1, ...points.map(p => p.value))], ""),
          ...(mine.length ? [el("h4", { textContent: "Its subdivisions" }), lines] : [])),
        el("div", {}, el("h4", { textContent: "The same routes on other owners' track" + (days ? ", whole record" : "") }), table(["Route", "Per 100 miles here", "Elsewhere"], routes.map(r => [r[0] || "Unnamed", each(r[2], r[1], r[1] + r[3]), each(r[4], r[3], r[1] + r[3])]).filter(r => r[1]).slice(0, 14)))));
    box.hidden = false;
    if (!quiet) box.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  } catch (error) { box.replaceChildren(el("p", { textContent: "This owner could not be read: " + error.message })); box.hidden = false; }
}

/* ------------------------------------------------------------------------------------ the regulars */

async function loadBoards() {
  const f = filters();
  try {
    const [board, trend] = await Promise.all([get("board", f), get("trend", f)]);
    $("board-lead").textContent = board.trains ? `${count(board.trains, "finished run")} in the period chosen above, ${lateness(Math.round(board.average))} at the last stop on average. ${Math.round(board.good)}% got there less than 15 minutes late. Trains with fewer than ${board.least} runs are left out here.` : "No finished runs match the filters above.";
    const table = (id, rows) => $(id).replaceChildren(el("tr", {}, el("th", { textContent: "Train" }), el("th", { className: "r", textContent: "Average" }), el("th", { className: "r", textContent: "Under 15 min late" }), el("th", { className: "r", textContent: "Runs" })),
      ...rows.map(([n, who, runs, late, good, , newest, route, from, to]) => el("tr", {}, el("td", {}, STILL ? el("b", { textContent: `${number(n, who)} ${route || COMPANY[who]}` }) : el("button", { className: "link", type: "button", textContent: `${number(n, who)} ${route || COMPANY[who]}`, onclick: () => openTrain(newest) }), el("small", { textContent: `${from} to ${to}` })),
        el("td", { className: "r" }, el("b", { textContent: lateness(Math.round(late)) })), el("td", { className: "r", textContent: good + "%" }), el("td", { className: "r", textContent: runs.toLocaleString("en-US") }))));
    table("board-worst", board.worst); table("board-best", board.best);
    showTrend(trend);
  } catch (error) { $("board-lead").textContent = "The archive could not be read: " + error.message; }
}

function showTrend(rows) {
  const box = $("trend"), w = Math.max(320, box.clientWidth), h = 210, left = 40, months = allMonths(), step = (w - left - 10) / Math.max(1, months.length - 1);
  const by = new Map(rows.map(r => [r[0], r])), max = nice(Math.max(5, ...rows.map(r => r[2]))), low = Math.min(0, ...rows.map(r => r[2])) < 0 ? -max / 4 : 0;
  const x = i => left + i * step, y = v => 10 + (h - 38) * (max - v) / (max - low), g = svg("svg", { viewBox: `0 0 ${w} ${h}`, height: h, role: "img", "aria-label": "Average minutes late by month" });
  const parts = max % 4 === 0 ? 4 : max % 3 === 0 ? 3 : 5;
  for (let k = 0; k <= parts; k++) { const v = max * k / parts; g.append(svg("line", { x1: left, x2: w, y1: y(v), y2: y(v), stroke: v ? "var(--grid)" : "var(--axis)" }), svg("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, String(+v.toFixed(1)))); }
  const every = Math.ceil(70 / step / 3) * 3 || 3;
  months.forEach((m, i) => { if (i % every === 0 && x(i) < w - 40) g.append(svg("text", { x: x(i), y: h - 6, "text-anchor": i ? "middle" : "start" }, monthName(m))); });
  let d = "", pen = false; const lone = [];
  months.forEach((m, i) => { const r = by.get(m); if (r) { d += `${pen ? "L" : "M"}${x(i)} ${y(r[2])}`; if (!pen && !by.has(months[i + 1])) lone.push(i); } pen = !!r; });
  g.append(svg("path", { d, fill: "none", stroke: "var(--ink)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }), ...lone.map(i => svg("circle", { cx: x(i), cy: y(by.get(months[i])[2]), r: 3.5, fill: "var(--ink)" })));
  const hair = svg("line", { y1: 10, y2: h - 28, stroke: "var(--axis)", visibility: "hidden" }), dot = svg("circle", { r: 4.5, fill: "var(--ink)", stroke: "var(--page)", "stroke-width": 2, visibility: "hidden" });
  g.append(hair, dot);
  g.onpointermove = e => {
    const px = (e.clientX - g.getBoundingClientRect().left) / g.getBoundingClientRect().width * w, i = months.reduce((b, m, k) => by.has(m) && (b < 0 || Math.abs(x(k) - px) < Math.abs(x(b) - px)) ? k : b, -1);
    if (i < 0) return;
    const r = by.get(months[i]); for (const [k, v] of Object.entries({ x1: x(i), x2: x(i), visibility: "visible" })) hair.setAttribute(k, v);
    for (const [k, v] of Object.entries({ cx: x(i), cy: y(r[2]), visibility: "visible" })) dot.setAttribute(k, v);
    tip(e, `${r[2]} minutes late on average`, monthName(r[0], "long"), `${Math.round(r[3])}% under 15 minutes late`, count(r[1], "finished run"));
  };
  g.onpointerleave = () => { hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip(null); };
  box.replaceChildren(rows.length ? g : el("p", { className: "empty", textContent: "No finished runs match the filters above." }));
}

/* --------------------------------------------------------------------------------------- one train */

async function openTrain(id, now) {
  const sheet = $("sheet"), body = $("sheet-body");
  body.replaceChildren(el("h2", { id: "sheet-title", textContent: "Loading" }));
  if (!sheet.open) sheet.showModal();
  let t;
  try { if (!id) throw new Error("it is not in the archive yet"); t = await get("train", { id }); }
  catch (error) { body.replaceChildren(el("h2", { id: "sheet-title", textContent: now ? `${number(now.number, now.provider)} ${now.route}` : "Train" }), el("p", { textContent: now ? standing(now) + "." : "" }), el("p", { className: "lead", textContent: "The run can't be shown: " + error.message + "." })); return; }
  const day = new Date(t.date + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const seen = t.stops.map(([code, name, pa, pd, la, ld, ea, ed, tz]) => {
    const plan = pa ?? pd, real = la ?? ld, guess = ea !== null && plan !== null ? ea - plan : ed !== null && pd !== null ? ed - pd : null;
    return { name: name || code, plan, late: real ?? guess, sure: real !== null, tz };
  });
  body.replaceChildren(
    el("h2", { id: "sheet-title", textContent: `${number(t.number, t.provider)} ${t.route || ""}` }),
    el("p", { className: "lead", textContent: `${t.from} to ${t.to}, left ${day}. ` + (now ? standing(now) + "." : t.late === null ? "" : t.done ? `Reached the end ${lateness(t.late)}.` : `Last heard from ${lateness(t.late)}.`) }),
    el("h3", { textContent: "Minutes late along the way" }), profile(seen),
    el("table", {}, el("tr", {}, el("th", { textContent: "Stop" }), el("th", { className: "r", textContent: "Timetable" }), el("th", { className: "r", textContent: "Actual" }), el("th", { className: "r", textContent: "" })),
      ...seen.map(s => el("tr", { className: s.sure ? "" : "ahead" }, el("td", { textContent: s.name }), el("td", { className: "r", textContent: s.plan === null ? "" : clock(s.plan * 60, s.tz) }),
        el("td", { className: "r", textContent: s.late === null || s.plan === null ? "" : (s.sure ? "" : "about ") + clock((s.plan + s.late) * 60, s.tz) }), el("td", { className: "r", textContent: s.late === null ? "no report" : lateness(s.late) })))),
    ...(t.past.length > 2 ? [el("h3", { textContent: `The last ${t.past.length} runs of this train` }), pastRuns(t.past, t.id)] : []));
  sheet.scrollTop = 0;
}

function frame(values, h, w = 700, left = 44) {
  const top = nice(Math.max(10, ...values)), low = Math.min(0, ...values), floor = low < -top * .08 ? -nice(-low) : 0, y = v => 10 + (h - 34) * (top - Math.max(floor, Math.min(top, v))) / (top - floor);
  const g = svg("svg", { viewBox: `0 0 ${w} ${h}` });
  for (const v of new Set([top, top / 2, 0, floor])) g.append(svg("line", { x1: left, x2: w, y1: y(v), y2: y(v), stroke: v ? "var(--grid)" : "var(--axis)" }), svg("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, String(v).replace("-", "−")));
  return { g, y, w, left, h };
}

function profile(stops) {
  const known = stops.map((s, i) => ({ ...s, i })).filter(s => s.late !== null);
  if (known.length < 2) return el("p", { className: "lead", textContent: "Too few reports to draw." });
  const { g, y, w, left, h } = frame(known.map(s => s.late), 190), x = i => left + 8 + i * (w - left - 16) / Math.max(1, stops.length - 1);
  for (let k = 1; k < known.length; k++) g.append(svg("line", { x1: x(known[k - 1].i), y1: y(known[k - 1].late), x2: x(known[k].i), y2: y(known[k].late), stroke: "var(--ink)", "stroke-width": 2, "stroke-linecap": "round", ...(known[k].sure ? {} : { "stroke-dasharray": "2 6" }) }));
  const ends = [[0, "start"], [stops.length - 1, "end"]]; for (const [i, side] of ends) g.append(svg("text", { x: x(i), y: h - 4, "text-anchor": side }, stops[i].name));
  if (known.some(s => !s.sure)) g.append(svg("text", { x: (left + w) / 2, y: h - 4, "text-anchor": "middle" }, "Dotted: still expected"));
  for (const s of known) {
    const wide = (w - left - 16) / Math.max(1, stops.length - 1), hit = svg("rect", { x: x(s.i) - wide / 2, y: 0, width: wide, height: h - 20, fill: "transparent" }), dot = svg("circle", { cx: x(s.i), cy: y(s.late), r: 4, fill: s.sure ? "var(--ink)" : "var(--surface)", stroke: s.sure ? "var(--surface)" : "var(--ink)", "stroke-width": 1.5 });
    hit.addEventListener("pointermove", e => { dot.setAttribute("r", 6); tip(e, lateness(s.late), s.name, s.sure ? null : "Expected"); }); hit.addEventListener("pointerleave", () => { dot.setAttribute("r", 4); tip(null); });
    g.append(dot, hit);
  }
  return el("div", { className: "chart" }, g);
}

function pastRuns(past, id) {
  const { g, y, w, left, h } = frame(past.map(p => p[1]), 150), step = (w - left) / past.length;
  past.forEach(([date, late, done, run], i) => {
    const x = left + i * step + 1, bw = Math.max(2, Math.min(24, step - 2)), a = Math.min(y(0), y(late)), tall = Math.max(1.5, Math.abs(y(late) - y(0)));
    const hit = svg("rect", { x: x - 1, y: 0, width: step, height: h - 20, fill: "transparent", style: "cursor:pointer" });
    hit.addEventListener("pointermove", e => tip(e, lateness(late), new Date(date + "T12:00").toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric" }), done ? null : "Not at its last stop"));
    hit.addEventListener("pointerleave", () => tip(null)); hit.addEventListener("click", () => { tip(null); openTrain(run); });
    g.append(svg("rect", { x, y: a, width: bw, height: tall, rx: Math.min(2, tall / 2), fill: `var(${lateInk(late)})`, opacity: run === id ? 1 : .8 }), hit);
  });
  const label = d => new Date(d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  g.append(svg("text", { x: left, y: h - 4 }, label(past[0][0])), svg("text", { x: w, y: h - 4, "text-anchor": "end" }, label(past.at(-1)[0])));
  return el("div", { className: "chart" }, g);
}

/* ------------------------------------------------------------------------------------------- start */

if (!STILL) {
  $("live-legend").append(el("div", { className: "keys" }, ...LATE.map(([, c, text]) => { const d = el("i", { className: "dot" }); d.style.background = `var(${c})`; return el("span", {}, d, text); }), el("span", {}, el("i", { className: "dot ring" }), "Not left yet, or arrived")));
  $("sheet").addEventListener("click", e => { if (e.target === $("sheet") || e.target.closest(".close")) $("sheet").close(); });
  tabs("now-tabs", list => { liveList = list; showLive(); });
  refresh(); setInterval(() => { if (!document.hidden) refresh(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
} else $("foot").textContent = "From the positions Amtrak, VIA Rail and Brightline trains report. Track lines and owners from the US Bureau of Transportation Statistics; town names from GeoNames.";
tabs("owner-tabs", list => { ownList = list; showOwners(); });
$("owner-measure").addEventListener("change", () => { showOwners(); if (ownPicked) pickOwner(ownPicked, true); });
tabs("delay-tabs", list => { delayList = list; showDelays(); });
$("filters").addEventListener("change", () => { loadDelays(); loadBoards(); });
$("owner-filters").addEventListener("change", loadOwners);
$("band").addEventListener("change", loadDelays);
$("measure").addEventListener("change", showDelays);
let resized; addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => { if (net) get("trend", filters()).then(showTrend, () => {}); }, 300); });

RailMap.load().then(() => { liveMap?.draw(); delayMap.draw(); ownerMap.draw(); });
loadNetwork().then(() => {
  liveMap?.draw(); fillFilters("filters"); fillFilters("owner-filters"); $("band").append(...net.bands.map((b, i) => el("option", { textContent: b, value: String(i) })));
  loadDelays(); loadBoards(); loadOwners();
}).catch(error => { $("history-lead").textContent = "The archive could not be read: " + error.message; $("board-lead").textContent = ""; });
