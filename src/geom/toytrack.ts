// Track that isn't LEGO's: wooden railway (IKEA LILLABO, BRIO and the like: a board with two grooves the wheels run in)
// and the plastic track of a battery train round the Christmas tree (two rails on ties). Both are a cross-section swept
// along the routes, so a switch or a crossing is every track's body together, less every track's wheelways: there are
// no moving parts. Both join with a round peg on a neck that goes into a round socket from above.
//
// Units: mm, z = 0 the underside; a piece prints as it lies.
import type { Pose, Route } from '../route/route';
import { routeLength, routePose } from '../route/route';
import { placeAt } from './monorail';
import { type CS, type Man, type Scad, T } from './scad';
import { sweepRoute } from './sweep';

export type ToySystem = 'wood' | 'plastic';
/** The joint: a peg on a neck at one end, a socket and its throat at the other. reach: from the track's end to the middle of either. */
export interface ToyJoint { pegD: number; neckW: number; reach: number; socketD: number; throatW: number }
export interface WoodSpec extends ToyJoint { system: 'wood'; width: number; height: number; grooveW: number; grooveD: number; grooveApart: number }
export interface PlasticSpec extends ToyJoint { system: 'plastic'; gauge: number; railW: number; railH: number; tieL: number; tieW: number; tieT: number; tiePitch: number; flangeway: number }
export type ToySpec = WoodSpec | PlasticSpec;

/** What a piece is made of: stretches of routes, and what's at its ends (P: the end, heading out of the piece). */
export interface ToyPart { route: Route; a: number; b: number }
export interface ToyEnd { P: Pose; kind: 'peg' | 'socket' | 'plain' }

/** Half the track's width. */
export const toyHalf = (o: ToySpec) => (o.system === 'wood' ? o.width : o.tieL) / 2;
/** How much track a joint takes up inside a piece: its socket, and a wall behind it. */
export const toyMargin = (o: ToySpec) => o.reach + o.socketD / 2 + 4;
/** How far a peg sticks out of its piece. */
export const pegOut = (o: ToySpec) => o.reach + o.pegD / 2;

/** What's wrong with the measurements (undefined: they can be built). */
export function toyProblem(o: ToySpec): string | undefined {
  if (Object.values(o).some((v) => typeof v === 'number' && !(v > 0))) return 'every measurement must be more than 0';
  if (o.neckW >= o.pegD) return 'the peg\'s neck must be narrower than the peg';
  if (o.socketD <= o.pegD || o.throatW <= o.neckW) return 'the socket and its throat must be wider than the peg and its neck';
  if (o.throatW >= o.pegD) return 'the socket\'s throat must be narrower than the peg, or the joint pulls apart';
  if (o.reach <= o.socketD / 2) return 'the socket runs out through the track\'s end: put the peg further from the end';
  if (o.system === 'wood') {
    if (o.grooveD >= o.height - 1) return 'the grooves go through the board: make it thicker or them shallower';
    if (o.grooveApart / 2 + o.grooveW + 1 > o.width / 2) return 'the grooves don\'t fit in the track\'s width';
    if (o.socketD > o.width - 6) return 'the socket is too wide for the track';
  } else {
    if (o.gauge + 2 * o.railW > o.tieL) return 'the rails stand wider than the ties are long';
    if (o.socketD + 2 > o.gauge) return 'the socket doesn\'t fit between the rails';
    if (2 * o.flangeway >= o.gauge) return 'the flangeways fill the space between the rails';
    if (o.tiePitch < o.tieW) return 'the ties are wider than their spacing';
  }
  return undefined;
}

/** (mm) How far a cut goes on past what it cuts. */
const PAST = 1;
const rect = (s: Scad, x0: number, x1: number, z0: number, z1: number): CS => s.square([x1 - x0, z1 - z0]).translate([x0, z0]);

/** A cross-section along each part, on `past` beyond its ends in line with them. */
function along(s: Scad, cs: CS, parts: ToyPart[], past = 0): Man[] {
  return parts.flatMap(({ route, a, b }) => {
    const out = [sweepRoute(s, cs, route, a, b)];
    if (past > 0) for (const e of [a, b]) {
      const p = routePose(route, e);
      out.push(placeAt(T(cs.extrude(2 * past).rotate([90, 0, 0]), [0, past, 0]), p));
    }
    return out;
  });
}

/** A joint's peg (grow 0) or the hole for one, h high, at an end heading out along +y. */
function peg(s: Scad, d: number, w: number, reach: number, z0: number, h: number, back: number): Man {
  return T(s.union([T(s.cylinder(h, d / 2, d / 2, 64), [0, reach, 0]), T(s.cube([w, reach + back, h]), [-w / 2, -back, 0])]), [0, 0, z0]);
}

/**
 * One printed piece. junction: tracks share it (a switch, a crossing), so each one's wheelways are cut through the
 * others. weld: places where two tracks in it meet end to end, made one.
 */
export function toyPiece(s: Scad, o: ToySpec, parts: ToyPart[], ends: ToyEnd[], junction: boolean, weld: Pose[] = []): Man {
  const half = toyHalf(o), jointH = o.system === 'wood' ? o.height : o.tieT;
  const pegs = ends.filter((e) => e.kind === 'peg').map((e) => placeAt(peg(s, o.pegD, o.neckW, o.reach, 0, jointH, 0.5), e.P));
  // (into the piece: the end's own frame turned about)
  const sockets = ends.filter((e) => e.kind === 'socket').map((e) => placeAt(peg(s, o.socketD, o.throatW, o.reach, -PAST, jointH + 2 * PAST, PAST), [e.P[0], e.P[1], e.P[2] + 180]));
  const seam = (cs: CS) => weld.map((p) => placeAt(T(cs.extrude(0.1).rotate([90, 0, 0]), [0, 0.05, 0]), p));
  if (o.system === 'wood') {
    // (its long edges broken, 0.8 mm, top and bottom: as sanded, and no elephant's foot)
    const c = Math.min(0.8, o.height / 4), W = half, H = o.height, i = o.grooveApart / 2;
    const board = s.polygon([[-W + c, 0], [W - c, 0], [W, c], [W, H - c], [W - c, H], [-W + c, H], [-W, H - c], [-W, c]]);
    const grooves = [1, -1].flatMap((k) => along(s, k > 0 ? rect(s, i, i + o.grooveW, H - o.grooveD, H + PAST) : rect(s, -i - o.grooveW, -i, H - o.grooveD, H + PAST), parts, PAST));
    return s.union([s.difference(s.union([...along(s, board, parts), ...seam(board)]), [...grooves, ...sockets]), ...pegs]);
  }
  const g = o.gauge / 2, top = o.tieT + o.railH, plate = rect(s, -half, half, 0, o.tieT), base: Man[] = [], m = toyMargin(o);
  for (const p of parts) {
    // (solid where tracks share it; else a plate at each end, for the joint, and ties between)
    if (junction || p.b - p.a <= 2 * m + o.tieW) { base.push(...along(s, plate, [p])); continue; }
    base.push(...along(s, plate, [{ ...p, b: p.a + m }, { ...p, a: p.b - m }]));
    const room = p.b - p.a - 2 * m, n = Math.max(1, Math.round((room + o.tieW) / o.tiePitch) - 1), step = (room + o.tieW) / (n + 1);
    for (let k = 1; k <= n; k++) base.push(placeAt(T(s.cube([o.tieL, o.tieW, o.tieT]), [-half, -o.tieW / 2, 0]), routePose(p.route, p.a + m - o.tieW / 2 + k * step)));
  }
  const railCs = [rect(s, g, g + o.railW, 0, top), rect(s, -g - o.railW, -g, 0, top)];
  let rails = s.union(railCs.flatMap((cs) => [...along(s, cs, parts), ...seam(cs)]));
  // (each track's flanges run just inside its rails: cut through the other tracks' rails there)
  if (junction) rails = s.difference(rails, [rect(s, g - o.flangeway, g - 0.02, o.tieT, top + PAST), rect(s, -g + 0.02, -g + o.flangeway, o.tieT, top + PAST)].flatMap((cs) => along(s, cs, parts, PAST)));
  return s.union([s.difference(s.union([...base, ...seam(plate)]), sockets), rails, ...pegs]);
}

/** A piece's outline in plan (its sides every 6 mm, its pegs' tips), to fit it to the print bed. */
export function toyOutline(o: ToySpec, parts: ToyPart[], ends: ToyEnd[]): [number, number][] {
  const half = toyHalf(o), pts: [number, number][] = [];
  const at = (p: Pose, x: number, y: number) => { const c = Math.cos((p[2] * Math.PI) / 180), n = Math.sin((p[2] * Math.PI) / 180); pts.push([p[0] + x * c - y * n, p[1] + x * n + y * c]); };
  for (const { route, a, b } of parts) {
    const n = Math.max(1, Math.ceil((Math.min(b, routeLength(route)) - a) / 6));
    for (let k = 0; k <= n; k++) { const p = routePose(route, a + ((b - a) * k) / n); at(p, -half, 0); at(p, half, 0); }
  }
  for (const e of ends) if (e.kind === 'peg') for (let k = 0; k <= 8; k++) { const t = (k * Math.PI) / 8; at(e.P, (o.pegD / 2) * Math.cos(t), o.reach + (o.pegD / 2) * Math.sin(t)); }
  return pts;
}
