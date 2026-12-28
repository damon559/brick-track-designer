// Wooden and plastic toy track (geom/toytrack.ts) into printed parts: where tracks share ground (a switch, a crossing) one
// part of all of them, the rest cut into lengths that fit the print bed, a peg and a socket at every joint. Runs beside
// the LEGO train track's build and the monorail's (build.ts).
import { arena, type Wasm } from '../geom/kernel';
import { stlBytes } from '../geom/stl';
import { Scad } from '../geom/scad';
import { type ToyEnd, toyHalf, toyMargin, toyOutline, type ToyPart, toyPiece, toyProblem, type ToySpec, type ToySystem } from '../geom/toytrack';
import { type Pose, poseToWorld, type Route, routeLength, routePose } from '../route/route';
import type { Piece } from './build';
import { type DRoute, OPTION_DEFAULTS, type PieceOptions } from './design';
import { fitAngle } from './monobuild';
import { whereSet } from './settingsgroups';
import { SolidCache } from './solidcache';

/** The measurements of a system's track, from the piece options. */
export function toySpec(system: ToySystem, opts: Partial<PieceOptions> = {}): ToySpec {
  const o = { ...OPTION_DEFAULTS, ...opts };
  return system === 'wood'
    ? { system, width: o.woodWidth, height: o.woodHeight, grooveW: o.woodGrooveW, grooveD: o.woodGrooveD, grooveApart: o.woodGrooveApart,
      pegD: o.woodPegD, neckW: o.woodNeckW, reach: o.woodPegReach, socketD: o.woodSocketD, throatW: o.woodThroatW }
    : { system, gauge: o.plasticGauge, railW: o.plasticRailW, railH: o.plasticRailH, tieL: o.plasticTieL, tieW: o.plasticTieW, tieT: o.plasticTieT, tiePitch: o.plasticTiePitch, flangeway: o.plasticFlangeway,
      pegD: o.plasticPegD, neckW: o.plasticNeckW, reach: o.plasticPegReach, socketD: o.plasticPegD + 2 * o.plasticFit, throatW: o.plasticNeckW + 2 * o.plasticFit };
}

/** What a route's ends are, as asked (left out: a socket at its start, a peg at its end). */
export type ToyEndKind = 'peg' | 'socket' | 'plain';
export interface ToyRoute { route: Route; start?: ToyEndKind; end?: ToyEndKind }
export const toyRoute = (r: DRoute, route: Route): ToyRoute => ({ route, start: r.toyStart, end: r.toyEnd });

/** A part to print, as planned. */
export interface ToyPlan { parts: ToyPart[]; ends: ToyEnd[]; junction: boolean; weld: Pose[]; fits: boolean; /** tracks part in it at a shallow angle: points, not a crossing */ points: boolean }

/** (mm) How close together the routes are looked at. */
const STEP = 2;
const turned = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const lies = (a: number, b: number) => { const d = turned(a, b); return Math.min(d, 180 - d); };

/** How the routes are cut into parts, and what's at each part's ends. maxLen: no plain part longer than this (mm; 0: as long as fits). cut: false: only where routes end. */
export function planToy(o: ToySpec, routes: ToyRoute[], X: number, Y: number, maxLen = 0, cut = true): { plans: ToyPlan[]; short: string[] } {
  const rts = routes.map((r) => r.route), Ls = rts.map(routeLength), half = toyHalf(o), m = toyMargin(o), cell = 2 * half;
  type Spot = { r: number; s: number; p: Pose };
  const grid = new Map<string, Spot[]>(), steps = Ls.map((L) => L / Math.max(1, Math.ceil(L / STEP)));
  const spots = rts.map((rt, r) => Array.from({ length: Math.round(Ls[r] / steps[r]) + 1 }, (_, k): Spot => ({ r, s: k * steps[r], p: routePose(rt, k * steps[r]) })));
  for (const q of spots.flat()) { const k = `${Math.floor(q.p[0] / cell)},${Math.floor(q.p[1] / cell)}`, l = grid.get(k); if (l) l.push(q); else grid.set(k, [q]); }
  const shut = rts.map((rt, r) => { const e = routePose(rt, Ls[r]); return Math.hypot(e[0] - rt.start[0], e[1] - rt.start[1]) < 0.1 && turned(e[2], rt.start[2]) < 0.5; });
  /** The other places whose track covers a point (not the ends' own faces, nor the same track just before or after). */
  const over = (at: [number, number], r: number, s: number): Spot[] => {
    const out: Spot[] = [], i = Math.floor(at[0] / cell), j = Math.floor(at[1] / cell);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const q of grid.get(`${a},${b}`) ?? []) {
      if (q.s < 1e-6 || q.s > Ls[q.r] - 1e-6) continue;
      if (q.r === r) { const d = Math.abs(q.s - s); if ((shut[r] ? Math.min(d, Ls[r] - d) : d) < 4 * half) continue; }
      const dx = at[0] - q.p[0], dy = at[1] - q.p[1], c = Math.cos((q.p[2] * Math.PI) / 180), n = Math.sin((q.p[2] * Math.PI) / 180);
      if (Math.abs(-dx * n + dy * c) <= steps[q.r] / 2 + 0.01 && Math.abs(dx * c + dy * n) < half - 0.1) out.push(q);
    }
    return out;
  };
  // ---- the ground tracks share ----
  const links: [Spot, Spot][] = [], hits: Set<number>[] = rts.map(() => new Set());
  for (const q of spots.flat()) for (const x of [-half - 0.5, -half / 2, 0, half / 2, half + 0.5]) for (const h of over(poseToWorld(q.p, [x, 0]), q.r, q.s)) { links.push([q, h]); hits[q.r].add(q.s); hits[h.r].add(h.s); }
  interface Zone { r: number; a: number; b: number; id: number }
  const zones: Zone[] = [];
  hits.forEach((hs, r) => {
    const L = Ls[r], own: Zone[] = [];
    for (const s of [...hs].sort((a, b) => a - b)) {
      const last = own[own.length - 1];
      // (too little left between two for a part with a joint at each end: one)
      if (last && s - last.b < 4 * m + 10) last.b = s; else own.push({ r, a: s, b: s, id: 0 });
    }
    for (const z of own) {
      z.a = z.a < 2 * m + 5 ? 0 : z.a - m; z.b = L - z.b < 2 * m + 5 ? L : z.b + m;
      z.id = zones.length; zones.push(z);
    }
  });
  const up = zones.map((_, i) => i), root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
  const zoneAt = (r: number, s: number) => zones.find((z) => z.r === r && s >= z.a - 1e-6 && s <= z.b + 1e-6);
  const pointy = new Set<number>();
  for (const [p, q] of links) { const a = zoneAt(p.r, p.s), b = zoneAt(q.r, q.s); if (a && b) up[root(a.id)] = root(b.id); }
  for (const [p, q] of links) if (p.r !== q.r && lies(p.p[2], q.p[2]) < 10) { const a = zoneAt(p.r, p.s); if (a) pointy.add(root(a.id)); }
  // ---- what's at each route's ends ----
  type RouteEnd = { r: number; e: 0 | 1; P: Pose };
  const all: RouteEnd[] = rts.flatMap((rt, r) => ([0, 1] as const).map((e): RouteEnd => { const p = routePose(rt, e ? Ls[r] : 0); return { r, e, P: e ? p : [p[0], p[1], p[2] + 180] }; }));
  const kinds = new Map<string, ToyEndKind | 'weld' | 'inside'>(), key = (q: RouteEnd) => `${q.r}:${q.e}`, welds: { P: Pose; id: number }[] = [];
  const asked = (q: RouteEnd) => (q.e ? routes[q.r].end : routes[q.r].start);
  for (const q of all) {
    if (kinds.has(key(q))) continue;
    const here = all.filter((w) => Math.hypot(w.P[0] - q.P[0], w.P[1] - q.P[1]) < 0.1 && lies(w.P[2], q.P[2]) < 0.5);
    const mine = here.filter((w) => turned(w.P[2], q.P[2]) < 90), theirs = here.filter((w) => turned(w.P[2], q.P[2]) >= 90);
    const idOf = (w: RouteEnd) => { const z = zoneAt(w.r, w.e ? Ls[w.r] : 0); return z && root(z.id); };
    if (theirs.length) {
      const ids = new Set(here.map(idOf)), one = [...ids][0];
      if (ids.size === 1 && one !== undefined) { for (const w of here) kinds.set(key(w), 'weld'); welds.push({ P: q.P, id: one }); continue; }
      // (a joint: what either side asks for, else as this route's end is by itself; the other side its match)
      const flip = (k: ToyEndKind): ToyEndKind => (k === 'peg' ? 'socket' : k === 'socket' ? 'peg' : 'plain');
      const m0 = mine.map(asked).find(Boolean), t0 = theirs.map(asked).find(Boolean), k = m0 ?? (t0 ? flip(t0) : q.e ? 'peg' : 'socket');
      for (const w of mine) kinds.set(key(w), k);
      for (const w of theirs) kinds.set(key(w), flip(k));
    } else {
      const inside = over(poseToWorld(q.P, [0, 1]), q.r, q.e ? Ls[q.r] : 0).length > 0;
      for (const w of mine) kinds.set(key(w), inside ? 'inside' : mine.map(asked).find(Boolean) ?? (q.e ? 'peg' : 'socket'));
    }
  }
  const endsOf = (parts: ToyPart[], rs: number[]): ToyEnd[] => {
    const out: ToyEnd[] = [];
    const add = (P: Pose, kind: ToyEndKind) => { if (!out.some((e) => Math.hypot(e.P[0] - P[0], e.P[1] - P[1]) < 0.1 && turned(e.P[2], P[2]) < 1)) out.push({ P, kind }); };
    parts.forEach((p, i) => {
      const r = rs[i];
      for (const e of [0, 1] as const) {
        const s = e ? p.b : p.a, q = routePose(p.route, s), P: Pose = e ? q : [q[0], q[1], q[2] + 180], atEnd = e ? s > Ls[r] - 1e-6 : s < 1e-6;
        const k = atEnd ? kinds.get(`${r}:${e}`)! : e ? 'peg' : 'socket';
        if (k === 'peg' || k === 'socket' || k === 'plain') add(P, k);
      }
    });
    return out;
  };
  const fitsBed = (parts: ToyPart[], ends: ToyEnd[]) => fitAngle(toyOutline(o, parts, ends), X, Y) !== undefined;
  // ---- the shared parts: what's shared, and the track on from it as far as it all fits ----
  const plans: ToyPlan[] = [], gaps: { r: number; a: number; b: number; ids: number[]; used?: boolean }[] = [], short: string[] = [];
  rts.forEach((_, r) => {
    const own = zones.filter((z) => z.r === r).sort((a, b) => a.a - b.a);
    let at = 0; const ids: number[] = [];
    for (const z of own) { if (z.a > at + 1e-6) gaps.push({ r, a: at, b: z.a, ids: [...ids.splice(0), root(z.id)] }); else ids.length = 0; at = z.b; ids[0] = root(z.id); }
    if (Ls[r] > at + 1e-6) gaps.push({ r, a: at, b: Ls[r], ids });
  });
  for (const id of new Set(zones.map((z) => root(z.id)))) {
    let ps = zones.filter((z) => root(z.id) === id).map((z) => ({ r: z.r, a: z.a, b: z.b }));
    // (stretches of one route that touch: one)
    const tidy = (list: typeof ps) => { const out: typeof ps = []; for (const p of [...list].sort((x, y) => x.r - y.r || x.a - y.a)) { const l = out[out.length - 1]; if (l && l.r === p.r && p.a <= l.b + 1e-6) l.b = Math.max(l.b, p.b); else out.push({ ...p }); } return out; };
    const made = (list: typeof ps) => { const parts = list.map((p): ToyPart => ({ route: rts[p.r], a: p.a, b: p.b })); return { parts, ends: endsOf(parts, list.map((p) => p.r)) }; };
    ps = tidy(ps);
    for (const g of gaps.filter((q) => q.ids.length && q.ids.every((x) => x === id)).sort((a, b) => a.b - a.a - (b.b - b.a))) {
      const more = tidy([...ps, g]), t = made(more);
      if (!cut || fitsBed(t.parts, t.ends)) { ps = more; g.used = true; }
    }
    const t = made(ps);
    plans.push({ ...t, junction: true, weld: welds.filter((w) => root(w.id) === id).map((w) => w.P), fits: fitsBed(t.parts, t.ends), points: [...pointy].some((p) => root(p) === id) });
  }
  // ---- the rest: even lengths, as few as fit ----
  for (const g of gaps) {
    if (g.used) continue;
    const L = g.b - g.a, most = Math.max(1, Math.floor(L / (m + 10)));
    let n = Math.min(most, cut && maxLen > 0 ? Math.ceil(L / maxLen - 1e-6) : 1), list: ToyPlan[] = [];
    for (; n <= most; n++) {
      list = Array.from({ length: n }, (_, k) => {
        const parts = [{ route: rts[g.r], a: g.a + (L * k) / n, b: g.a + (L * (k + 1)) / n }], ends = endsOf(parts, [g.r]);
        return { parts, ends, junction: false, weld: [], fits: fitsBed(parts, ends), points: false };
      });
      if (!cut || list.every((p) => p.fits)) break;
    }
    // (too short to hold a socket: its ends plain)
    for (const p of list) if (p.parts[0].b - p.parts[0].a < m) { short.push(rts[g.r].id); for (const e of p.ends) if (e.kind === 'socket') e.kind = 'plain'; }
    plans.push(...list);
  }
  return { plans, short };
}

const solids = new SolidCache(400);
export const COLOURS: Record<ToySystem, number> = { wood: 0xd2a86a, plastic: 0x7a5238 };
const NAME: Record<ToySystem, string> = { wood: 'wooden', plastic: 'plastic' };

export interface ToyResult { pieces: Piece[]; volume: number; warnings: string[]; issues: { at: [number, number]; r: number; text: string }[] }
/** Build the wooden and plastic tracks (routes in mm). others: LEGO track and monorail on the same ground, to warn where one runs into the other. */
export function buildToy(w: Wasm, bySystem: Record<ToySystem, ToyRoute[]>, opts: Partial<PieceOptions>, others: Route[] = [], report: (what: string) => void = () => {}): ToyResult {
  const o = { ...OPTION_DEFAULTS, ...opts }, X = o.printBedX, Y = o.printBedY, scad = new Scad(w), res: ToyResult = { pieces: [], volume: 0, warnings: [], issues: [] };
  const ground: { half: number; at: Pose[] }[] = [];
  const poses = (rt: Route) => { const L = routeLength(rt), out: Pose[] = []; for (let s = 0; s <= L; s += 8) out.push(routePose(rt, s)); return out; };
  if (others.length) ground.push({ half: 24, at: others.flatMap(poses) });
  for (const system of ['wood', 'plastic'] as const) {
    const routes = bySystem[system].filter((r) => r.route.segments.length && routeLength(r.route) > 1);
    if (!routes.length) continue;
    const spec = toySpec(system, opts), bad = toyProblem(spec), what = NAME[system];
    if (bad) { res.warnings.push(`the ${what} track isn't built: ${bad} (${whereSet(system === 'wood' ? 'woodWidth' : 'plasticGauge')})`); continue; }
    const half = toyHalf(spec), tight = routes.find((r) => r.route.segments.some((sg) => sg.kind === 'arc' && sg.radius < half + 5));
    if (tight) { res.warnings.push(`the ${what} track isn't built: ${tight.route.id} has a curve tighter than the track is wide (its radius must be over ${Math.ceil(half + 5)} mm)`); continue; }
    const { plans, short } = planToy(spec, routes, X, Y, o.toyMaxLen, o.cutParts !== 'no');
    if (short.length) res.warnings.push(`${[...new Set(short)].join(', ')}: too short for a socket (${Math.ceil(toyMargin(spec))} mm at least), so left without one`);
    if (system === 'plastic' && plans.some((p) => p.points)) res.warnings.push('plastic switches have no moving points: the rails are gapped for both ways, so a train that runs by itself isn\'t steered down either. Push trains through, or keep to loops and crossings');
    const count = { track: 0, junction: 0 };
    plans.forEach((p, k) => {
      report(`Building ${what} track, part ${k + 1} of ${plans.length}`);
      const name = `${system}-${p.junction ? 'junction' : 'track'}${++count[p.junction ? 'junction' : 'track']}`;
      const outline = toyOutline(spec, p.parts, p.ends), turn = fitAngle(outline, X, Y) ?? 0;
      const id = JSON.stringify([spec, p.parts.map((q) => [q.route.start, q.route.segments, q.a, q.b]), p.ends, p.junction, p.weld, turn]);
      const b = solids.get(id, () => arena(w, () => {
        const made = toyPiece(scad, spec, p.parts, p.ends, p.junction, p.weld);
        const g = made.getMesh(), tv = g.triVerts, vp = g.vertProperties, np = g.numProp, positions = new Float32Array(tv.length * 3);
        for (let i = 0; i < tv.length; i++) for (let c = 0; c < 3; c++) positions[i * 3 + c] = vp[tv[i] * np + c];
        return { positions, stl: stlBytes(turn ? made.rotate([0, 0, -turn]).getMesh() : g, true), volume: made.volume() };
      }, () => []));
      res.pieces.push({ name, color: COLOURS[system], positions: b.positions.slice(), stl: b.stl.slice() });
      res.volume += b.volume;
      // (with cutting off, build.ts says what doesn't fit)
      if (!p.fits && o.cutParts !== 'no') {
        const xs = outline.map((q) => q[0]), ys = outline.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        res.issues.push({ at: [(x0 + x1) / 2, (y0 + y1) / 2], r: Math.hypot(x1 - x0, y1 - y0) / 2, text: `${name} is too big for the ${X} x ${Y} print bed` });
        res.warnings.push(`${name} doesn't fit the ${X} x ${Y} print bed: where tracks share ground they aren't cut`);
      }
    });
    const mine = routes.flatMap((r) => poses(r.route));
    for (const g of ground) {
      const r = g.half + half, hit = mine.find((p) => g.at.some((q) => Math.abs(p[0] - q[0]) < r && Math.hypot(p[0] - q[0], p[1] - q[1]) < r));
      if (hit) { res.issues.push({ at: [hit[0], hit[1]], r: 48, text: `The ${what} track runs into another kind of track here` }); res.warnings.push(`the ${what} track runs into another kind of track: they can't share ground, so move one`); }
    }
    ground.push({ half, at: mine });
  }
  return res;
}
