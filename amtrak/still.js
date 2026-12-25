"use strict";
/* For the copy of this page that is only files, on a site without the recorder (made by convert/publish.py): answers what
   web.py would, from data/, one file a month. The same questions, the same answers; the tests compare them. */
window.STILL = (() => {
  const file = async name => { const a = await fetch(`data/${name}.json`); if (!a.ok) throw new Error(`${name} did not load`); return a.json(); };
  const near = (x, digits) => { // Rounds as Python does: an exact half goes to the even side.
    const by = 10 ** digits, half = Number.isInteger(x * 4) && Math.abs(x * by % 1) === .5;
    return half ? 2 * Math.round(x * by / 2) / by : +x.toFixed(digits);
  };
  let loading = null;
  const load = () => loading ||= (async () => {
    const network = await file("network");
    return { network, months: await Promise.all(network.months.map(async m => ({ month: m, ...await file(m) }))) };
  })();
  const chosen = ({ months }, { start, end, season }) => {
    const of = season && new Set(season.split(",").map(Number));
    return months.filter(({ month: m }) => (!start || m >= start) && (!end || m <= end) && (!of || of.has(+m.slice(5))));
  };
  const picker = ({ network }, { route, provider }) => { // Which route numbers count.
    const on = new Set(network.routes.filter(r => route ? r[0] === +route : !provider || r[2] === provider).map(r => r[0]));
    return r => on.has(r);
  };
  function each(all, f, act) { // Every row of the delay map that the filters let through.
    const wanted = picker(all, f), band = f.band ? +f.band : null;
    for (const { month, delay: [piece, way, when, route, trains, minutes, often, lost, took] } of chosen(all, f))
      for (let i = 0; i < piece.length; i++) if ((band === null || when[i] === band) && wanted(route[i])) act(piece[i], way[i], when[i], route[i], trains[i], minutes[i], often[i], lost[i], took[i], month);
  }
  function runs(all, f, act) { // Finished runs, added up by train number and month.
    const { network } = all, name = f.route && network.routes.find(r => r[0] === +f.route);
    for (const { month, run } of chosen(all, f)) for (const row of run) {
      const [number, who, route] = row;
      if (name ? (route || "") === name[1] && who === name[2] : !f.provider || who === f.provider) act(row, month);
    }
  }
  const add = (map, key, ...v) => { const r = map.get(key); if (r) v.forEach((x, i) => { r[i] += x; }); else map.set(key, v); };
  const byText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const answers = {
    network: all => all.network,
    owners: () => file("owners"),
    delays(all, f) {
      const sums = new Map();
      each(all, f, (piece, way, when, route, n, m, o, l, t) => add(sums, piece * 3 + way + 1, n, m, o, l, t));
      return [...sums].sort((a, b) => a[0] - b[0]).map(([k, [n, m, o, l, t]]) => [Math.floor(k / 3), k % 3 - 1, n, m / 10, o, l / 10, t]);
    },
    place(all, f) {
      const id = +(f.station || f.piece), names = new Map(all.network.routes.map(r => [r[0], r[1]])), out = [];
      for (const side of f.station ? [0] : [1, -1]) {
        const months = new Map(), bands = new Map(), routes = new Map();
        each(all, f, (piece, way, when, route, n, m, o, l, t, month) => { if (piece === id && way === side) { add(months, month, n, m, o, t); add(bands, when, n, m, o, t); add(routes, names.get(route), n, m, o, t); } });
        const list = (map, order) => [...map].sort((a, b) => order(a[0], b[0])).map(([k, [n, m, o, t]]) => [k, n, m / 10, o, t]);
        out.push({ way: side, months: list(months, byText), bands: list(bands, (a, b) => a - b), routes: list(routes, byText).sort((a, b) => b[1] - a[1]).slice(0, 12) });
      }
      return out;
    },
    async owner(all, f) {
      const { main, miles } = await file("owners"), names = new Map(all.network.routes.map(r => [r[0], r[1]])), months = new Map(), routes = new Map();
      each(all, f, (piece, way, when, route, n, m, o, l, t, month) => {
        if (!way || main[piece] === null) return;
        const here = main[piece] === f.owner, run = n * miles[piece];
        if (here) add(months, month, run, l);
        add(routes, names.get(route), here ? run : 0, here ? l : 0, here ? 0 : run, here ? 0 : l);
      });
      const tidy = map => [...map].filter(r => r[1][0]).sort((a, b) => byText(a[0], b[0])).map(([k, v]) => [k, ...v.map((x, i) => near(i % 2 ? x / 10 : x, 0))]);
      return { months: tidy(months), routes: tidy(routes).sort((a, b) => b[1] - a[1]) };
    },
    board(all, f) {
      const numbers = new Map(); let trains = 0, sum = 0, good = 0;
      runs(all, f, ([number, who, route, n, late, fine, newest, from, to]) => {
        const key = `${number}|${who}`, r = numbers.get(key) || numbers.set(key, { number, who, n: 0, late: 0, fine: 0, newest: -1 }).get(key);
        r.n += n; r.late += late; r.fine += fine; trains += n; sum += late; good += fine;
        if (newest > r.newest) Object.assign(r, { newest, route, from, to });
      });
      const least = Math.max(3, Math.min(60, near(Math.max(0, ...[...numbers.values()].map(r => r.n)) * .15, 0)));
      const out = [...numbers.values()].filter(r => r.n >= least).sort((a, b) => byText(a.number, b.number) || byText(a.who, b.who))
        .map(r => [r.number, r.who, r.n, near(r.late / r.n, 1), near(100 * r.fine / r.n, 0), null, r.newest, r.route, all.network.names[r.from], all.network.names[r.to]]).sort((a, b) => b[3] - a[3]);
      const worst = out.slice(0, 12), best = [...out].sort((a, b) => a[3] - b[3] || b[4] - a[4] || b[2] - a[2]).filter(r => !worst.includes(r)).slice(0, 12);
      return { least, worst, best, numbers: out.length, trains, average: trains ? near(sum / trains, 1) : null, good: trains ? near(100 * good / trains, 1) : null };
    },
    trend(all, f) {
      const months = new Map();
      runs(all, f, ([, , , n, late, fine], month) => add(months, month, n, late, fine));
      return [...months].filter(r => r[1][0] >= 5).sort((a, b) => byText(a[0], b[0])).map(([m, [n, late, fine]]) => [m, n, +(late / n).toFixed(1), +(100 * fine / n).toFixed(1)]); // SQLite rounds these: a half goes up.
    },
  };
  return { get: async (what, given) => answers[what](await load(), given) };
})();
