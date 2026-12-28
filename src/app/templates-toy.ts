// Wooden railway and plastic train set track, as templates. Wooden: the usual BRIO-type lengths and curves, in mm (IKEA's
// joins with it, more or less: its pegs differ a little). Plastic: starting points, till its own track is measured.
import type { Design, DRoute } from './design';

type Seg = DRoute['segs'][number];
/** (a design's lengths are in studs of 8 mm) */
const st = (mm: number): Seg => ({ kind: 'straight', studs: mm / 8 });
const cv = (mm: number, angle: number): Seg => ({ kind: 'curve', radius: mm / 8, angle });
/** The wooden curves' radii, mm, to the track's middle. */
export const WOOD_LARGE = 202, WOOD_SMALL = 110;
const PLASTIC_R = 300;

function range(system: 'wood' | 'plastic', word: string, straights: number[], curves: [string, number][], len: number, cross: number): Record<string, Design> {
  const route = (name: string, segs: Seg[], more: Partial<DRoute> = {}): DRoute => ({ name, x: 0, y: 0, heading: 0, system, segs, ...more });
  const design = (...routes: DRoute[]): Design => ({ version: 1, gaugeStuds: 4, routes });
  const out: Record<string, Design> = {}, r0 = curves[0][1];
  for (const l of straights) out[`${word} straight, ${l} mm`] = design(route('T1', [st(l)]));
  for (const [n, r] of curves) out[`${word} curve${n} (45°)`] = design(route('T1', [cv(r, 45)]));
  for (const [hand, k] of [['left', 1], ['right', -1]] as const) out[`${word} switch ${hand}`] = design(route('Main', [st(len)]), route('Branch', [cv(r0, 45 * k)]));
  out[`${word} crossing (90°)`] = design(route('A', [st(cross)], { y: -cross / 16 }), route('B', [st(cross)], { x: cross / 16, heading: 90 }));
  out[`${word} circle`] = design(route('Loop', Array.from({ length: 8 }, () => cv(r0, 45))));
  out[`${word} oval`] = design(route('Loop', [st(2 * len), cv(r0, 180), st(2 * len), cv(r0, 180)]));
  return out;
}
export const WOOD_TRACK = range('wood', 'Wooden', [54, 108, 144, 216], [[', large', WOOD_LARGE], [', small', WOOD_SMALL]], 144, 108);
export const PLASTIC_TRACK = range('plastic', 'Plastic', [100, 200], [['', PLASTIC_R]], 200, 120);
