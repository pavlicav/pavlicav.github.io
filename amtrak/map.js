"use strict";
/* A small map: North America on a canvas, with pan, zoom, and "what is under the pointer". */

const RAD = Math.PI / 180;
const Albers = (() => { // Equal-area, the usual one for the US.
  const p1 = 29.5 * RAD, p2 = 45.5 * RAD, p0 = 38 * RAD, l0 = -96 * RAD;
  const n = (Math.sin(p1) + Math.sin(p2)) / 2, c = Math.cos(p1) ** 2 + 2 * n * Math.sin(p1), r0 = Math.sqrt(c - 2 * n * Math.sin(p0)) / n;
  return (lat, lon) => {
    const r = Math.sqrt(c - 2 * n * Math.sin(lat * RAD)) / n, t = n * (lon * RAD - l0);
    return [r * Math.sin(t) * 1000, (r * Math.cos(t) - r0) * 1000];
  };
})();

const VIEWS = { "Whole map": [24.5, -124, 50.5, -66], "Northeast": [38.3, -78.2, 43.2, -70], "Chicago": [38.4, -92.5, 44.2, -83], "California": [32.3, -123.2, 39.6, -115.6], "Northwest": [43.4, -124.6, 49.8, -116] };

class RailMap {
  constructor(box, { draw, find, pick, tip }) {
    Object.assign(this, { box, drawMarks: draw, find, pick, tip });
    this.canvas = box.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.scale = 1; this.x = 0; this.y = 0; this.view = "Whole map"; this.pointers = new Map();
    this.controls();
    this.listen();
    new ResizeObserver(() => { this.size(); if (this.view) this.show(this.view); this.draw(); }).observe(box);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.draw());
    this.size(); this.show(this.view);
  }

  controls() {
    const bar = document.createElement("div");
    bar.className = "zoom";
    const add = (text, name, act) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.setAttribute("aria-label", name); b.onclick = act; bar.append(b); };
    add("+", "Zoom in", () => this.zoom(1.6));
    add("−", "Zoom out", () => this.zoom(1 / 1.6));
    for (const name of Object.keys(VIEWS)) add(name, `Show ${name}`, () => { this.show(name); this.draw(); });
    this.box.append(bar);
  }

  size() {
    const { width, height } = this.box.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = width; this.h = height; this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr); this.canvas.height = Math.round(height * dpr);
  }

  show(name) {
    const [s, w, n, e] = VIEWS[name], xs = [], ys = [];
    for (let i = 0; i <= 8; i++) for (const lat of [s, n]) { const [x, y] = Albers(lat, w + (e - w) * i / 8); xs.push(x); ys.push(y); }
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    this.scale = Math.min(this.w / (x1 - x0), (this.h - 60) / (y1 - y0)) * .97;
    this.x = this.w / 2 - (x0 + x1) / 2 * this.scale; this.y = this.h / 2 + 4 - (y0 + y1) / 2 * this.scale;
    this.view = name;
    if (!this.base || name === "Whole map") this.base = this.scale;
  }

  zoom(by, cx = this.w / 2, cy = this.h / 2) {
    const next = Math.min(Math.max(this.scale * by, this.base * .5), this.base * 60); by = next / this.scale;
    this.x = cx - (cx - this.x) * by; this.y = cy - (cy - this.y) * by; this.scale = next; this.view = null; this.draw();
  }

  at(p) { return [p[0] * this.scale + this.x, p[1] * this.scale + this.y]; }

  listen() {
    const c = this.canvas, spot = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let moved = 0, spread = 0;
    c.addEventListener("pointerdown", e => { c.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, spot(e)); moved = 0; spread = 0; });
    c.addEventListener("pointermove", e => {
      const now = spot(e), before = this.pointers.get(e.pointerId);
      if (!before) { const hit = this.find(now, this); c.classList.toggle("over", !!hit); return this.tip(hit, e); }
      this.pointers.set(e.pointerId, now);
      moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
      if (this.pointers.size === 1 && moved > 4) {
        c.classList.add("drag"); this.tip(null); this.x += now[0] - before[0]; this.y += now[1] - before[1]; this.view = null; this.draw();
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (spread) this.zoom(d / spread, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        spread = d;
      }
    });
    const up = e => {
      if (e.type === "pointerup" && moved <= 4) { const hit = this.find(spot(e), this); this.tip(null); if (hit) this.pick(hit); }
      this.pointers.delete(e.pointerId); spread = 0; c.classList.remove("drag");
    };
    c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
    c.addEventListener("pointerleave", () => { this.find([-999, -999], this); this.tip(null); });
    // The wheel scrolls the page until the map has been clicked, so nobody gets stuck on it.
    c.addEventListener("wheel", e => { if (document.activeElement !== c && !e.ctrlKey) return; e.preventDefault(); this.zoom(Math.exp(-e.deltaY * .0018), ...spot(e)); }, { passive: false });
    c.addEventListener("keydown", e => {
      const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
      if (step) { this.x += step[0]; this.y += step[1]; this.view = null; this.draw(); }
      else if (e.key === "+" || e.key === "=") this.zoom(1.4); else if (e.key === "-") this.zoom(1 / 1.4); else return;
      e.preventDefault();
    });
  }

  draw() { if (!this.waiting) this.waiting = requestAnimationFrame(() => { this.waiting = 0; this.paint(); }); }

  paint() {
    const g = this.ctx, css = getComputedStyle(document.documentElement), ink = name => css.getPropertyValue(name).trim();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = ink("--water"); g.fillRect(0, 0, this.w, this.h);
    if (RailMap.land) {
      g.save(); g.translate(this.x, this.y); g.scale(this.scale, this.scale);
      g.fillStyle = ink("--land"); g.fill(RailMap.land.land);
      g.fillStyle = ink("--water"); g.fill(RailMap.land.lakes);
      g.lineJoin = "round"; g.strokeStyle = ink("--states"); g.lineWidth = 1 / this.scale; g.stroke(RailMap.land.lines);
      g.strokeStyle = ink("--axis"); g.lineWidth = 1.2 / this.scale; g.stroke(RailMap.land.borders);
      g.restore();
    }
    this.drawMarks(g, this, ink);
  }

  path(line) { // [x, y, x, y, ...] already projected
    const g = this.ctx, s = this.scale;
    g.beginPath(); g.moveTo(line[0] * s + this.x, line[1] * s + this.y);
    for (let i = 2; i < line.length; i += 2) g.lineTo(line[i] * s + this.x, line[i + 1] * s + this.y);
  }

  away(line, [px, py]) { // Distance in pixels from a point to a line.
    let best = 1e9;
    for (let i = 0; i + 3 < line.length; i += 2) {
      const ax = line[i] * this.scale + this.x, ay = line[i + 1] * this.scale + this.y, dx = line[i + 2] * this.scale + this.x - ax, dy = line[i + 3] * this.scale + this.y - ay;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + t * dx - px, ay + t * dy - py));
    }
    return best;
  }
}

RailMap.load = async () => {
  const raw = await (await fetch("land.json")).json(), land = {};
  for (const [name, shapes] of Object.entries(raw)) {
    const path = land[name] = new Path2D();
    for (const s of shapes) {
      for (let i = 0; i < s.length; i += 2) { const [x, y] = Albers(s[i + 1], s[i]); i ? path.lineTo(x, y) : path.moveTo(x, y); }
      if (name === "land" || name === "lakes") path.closePath();
    }
  }
  RailMap.land = land;
};
