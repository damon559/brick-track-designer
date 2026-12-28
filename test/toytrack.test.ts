// Wooden and plastic toy track: its measurements, its joints, switches and crossings, how it's cut for the bed, and
// that it leaves the LEGO track beside it as it was.
import { describe, expect, it } from 'vitest';
import { kernel } from '../src/geom/kernel';
import { toyHalf, toyProblem, type ToySystem } from '../src/geom/toytrack';
import { buildDesign } from '../src/app/build';
import { type Design, type DRoute, readDesign, setSystem, TEMPLATES, toRoutes } from '../src/app/design';
import { planToy, toyRoute, toySpec } from '../src/app/toybuild';
import { stlSolid } from '../scripts/printability';
import { PLASTIC_TRACK, WOOD_TRACK } from '../src/app/templates-toy';

type W = Awaited<ReturnType<typeof kernel>>;
const route = (system: ToySystem, segs: DRoute['segs'], more: Partial<DRoute> = {}): DRoute => ({ name: 'T1', x: 0, y: 0, heading: 0, system, segs, ...more });
const design = (...routes: DRoute[]): Design => ({ version: 1, gaugeStuds: 4, routes });
const straight = (mm: number) => ({ kind: 'straight' as const, studs: mm / 8 });
const curve = (mm: number, angle: number) => ({ kind: 'curve' as const, radius: mm / 8, angle });
const plan = (d: Design, X = 256, Y = 256) => { const sys = d.routes[0].system as ToySystem, rts = toRoutes(d); return planToy(toySpec(sys, d.options), d.routes.map((r, i) => toyRoute(r, rts[i])), X, Y).plans; };
/** A part's mesh in the design as a solid. */
const solid = (w: W, positions: Float32Array) => {
  const m = new w.Mesh({ numProp: 3, vertProperties: positions, triVerts: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) });
  m.merge();
  return new w.Manifold(m);
};
const solidAt = (w: W, m: InstanceType<W['Manifold']>, x: number, y: number, z: number) => m.slice(z).intersect(w.CrossSection.square([0.2, 0.2], true).translate([x, y])).area() > 0.03;

describe('wooden and plastic track', { timeout: 120000 }, () => {
  it('a wooden straight: 40 x 12 mm, its grooves, a socket at the start and a peg at the end', async () => {
    const w = await kernel(), r = buildDesign(w, TEMPLATES['Wooden straight, 144 mm']);
    expect(r.pieces.map((p) => p.name)).toEqual(['wood-track1']);
    const m = solid(w, r.pieces[0].positions), b = m.boundingBox()!;
    expect(b.max[0] - b.min[0]).toBeCloseTo(40, 3);
    expect(b.max[2]).toBeCloseTo(12, 3); expect(b.min[2]).toBeCloseTo(0, 3);
    expect(b.max[1]).toBeCloseTo(144 + 12.5 + 5.75, 1);
    for (const x of [-13, 13]) { expect(solidAt(w, m, x, 72, 10)).toBe(false); expect(solidAt(w, m, x, 72, 8.8)).toBe(true); }
    for (const x of [0, 9.8, 16.2]) expect(solidAt(w, m, x, 72, 10)).toBe(true);
    expect(solidAt(w, m, 0, 12.5, 6)).toBe(false); expect(solidAt(w, m, 0, 2, 6)).toBe(false);
    expect(solidAt(w, m, 0, 156.5, 6)).toBe(true);
  });

  it('every template is built: each part one sound solid that lies on the bed and fits it', async () => {
    const w = await kernel();
    for (const [name, d] of Object.entries({ ...WOOD_TRACK, ...PLASTIC_TRACK })) {
      const r = buildDesign(w, d);
      expect(r.pieces.length, name).toBeGreaterThan(0);
      expect(r.info.warnings.filter((t) => !/no moving points/.test(t)), name).toEqual([]);
      for (const p of r.pieces) {
        const m = stlSolid(w, p.stl)!, b = m.boundingBox();
        expect(m.status(), `${name} ${p.name}`).toBe('NoError');
        expect(m.decompose(), `${name} ${p.name}`).toHaveLength(1);
        expect(b.max[0] - b.min[0], `${name} ${p.name}`).toBeLessThanOrEqual(256.01); expect(b.max[1] - b.min[1], `${name} ${p.name}`).toBeLessThanOrEqual(256.01);
      }
    }
  });

  it('parts laid out together never overlap, and a peg sits in each socket they share', async () => {
    const w = await kernel();
    for (const name of ['Wooden circle', 'Wooden oval', 'Plastic circle', 'Plastic oval']) {
      const ms = buildDesign(w, TEMPLATES[name]).pieces.map((p) => solid(w, p.positions));
      for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) expect(ms[i].intersect(ms[j]).volume(), `${name} ${i} ${j}`).toBeLessThan(0.5);
      const ends = plan(TEMPLATES[name]).flatMap((p) => p.ends);
      for (const e of ends) expect(ends.filter((q) => Math.hypot(q.P[0] - e.P[0], q.P[1] - e.P[1]) < 0.1).map((q) => q.kind).sort(), name).toEqual(['peg', 'socket']);
    }
  });

  it('a switch is one part: a socket at its toe, a peg at each other end, both ways\' grooves right through', async () => {
    const w = await kernel(), d = TEMPLATES['Wooden switch left'], ps = plan(d);
    expect(ps).toHaveLength(1);
    expect(ps[0].ends.map((e) => e.kind).sort()).toEqual(['peg', 'peg', 'socket']);
    const m = solid(w, buildDesign(w, d).pieces[0].positions);
    for (let y = 1; y < 144; y += 6) for (const x of [-13, 13]) expect(solidAt(w, m, x, y, 10), `${x}, ${y}`).toBe(false);
    for (let a = 1; a < 45; a += 3) for (const k of [-13, 13]) {
      const t = (a * Math.PI) / 180, r = 202 + k;
      expect(solidAt(w, m, -202 + r * Math.cos(t), r * Math.sin(t), 10), `${k}, ${a}°`).toBe(false);
    }
  });

  it('a plastic crossing: the wheels\' way clear through both tracks\' rails, the rails there outside it', async () => {
    const w = await kernel(), m = solid(w, buildDesign(w, TEMPLATES['Plastic crossing (90°)']).pieces[0].positions), g = 25.4 / 2;
    for (let v = -50; v <= 50; v += 2) for (const k of [g - 2, 2 - g]) { expect(solidAt(w, m, k, v, 6), `A ${k}, ${v}`).toBe(false); expect(solidAt(w, m, v, k, 6), `B ${v}, ${k}`).toBe(false); }
    expect(solidAt(w, m, g + 1, 50, 6)).toBe(true); expect(solidAt(w, m, 50, g + 1, 6)).toBe(true);
    expect(m.boundingBox().max[2]).toBeCloseTo(8, 3);
  });

  it('two tracks that meet: a peg one side, a socket the other, whichever way they were drawn; an end asked for wins', () => {
    const at = (y: number, more: Partial<DRoute>) => plan(design(route('wood', [straight(100)], { name: 'A', ...more }), route('wood', [straight(100)], { name: 'B', y: 25, heading: 180 })))
      .flatMap((p) => p.ends).filter((e) => Math.abs(e.P[1] - y) < 0.1);
    // (end to end, then start to start)
    expect(at(100, {}).map((e) => e.kind).sort()).toEqual(['peg', 'socket']);
    expect(at(200, { y: 25 }).map((e) => e.kind).sort()).toEqual(['peg', 'socket']);
    expect(plan(design(route('wood', [straight(100)], { toyStart: 'peg', toyEnd: 'plain' })))[0].ends.map((e) => e.kind)).toEqual(['peg', 'plain']);
  });

  it('long track is cut to the bed, or to the length asked for', async () => {
    const w = await kernel();
    expect(plan(design(route('wood', [straight(1000)]))).every((p) => p.fits)).toBe(true);
    expect(buildDesign(w, { ...design(route('wood', [straight(600)])), options: { toyMaxLen: 150 } }).pieces).toHaveLength(4);
    expect(buildDesign(w, { ...design(route('wood', [straight(600)])), options: { cutParts: 'no' } }).pieces).toHaveLength(1);
  });

  it('a figure of eight crosses itself in one part', () => {
    // (two 270 degree loops and the straights that cross, R 202)
    const s = straight(404), d = design(route('wood', [s, curve(202, 270), s, curve(202, -270)])), ps = plan(d);
    expect(ps.filter((p) => p.junction)).toHaveLength(1);
    expect(ps.find((p) => p.junction)!.ends).toHaveLength(4);
    expect(ps.every((p) => p.fits)).toBe(true);
  });

  it('LEGO track beside it is built just as without it', async () => {
    const w = await kernel(), lego = TEMPLATES['Left switch (LEGO)'], a = buildDesign(w, lego);
    const b = buildDesign(w, { ...lego, routes: [...lego.routes, route('wood', [straight(144)], { x: 60 })] });
    expect(b.pieces).toHaveLength(a.pieces.length + 1);
    a.pieces.forEach((p, i) => { expect(b.pieces[i].name).toBe(p.name); expect(b.pieces[i].stl).toEqual(p.stl); });
    expect(b.info.warnings).toEqual(a.info.warnings);
    // (on top of it: said)
    expect(buildDesign(w, { ...lego, routes: [...lego.routes, route('wood', [straight(144)])] }).info.warnings.join()).toMatch(/another kind of track/);
  });

  it('measurements that can\'t be built are said, not built', async () => {
    const w = await kernel(), one = design(route('wood', [straight(144)]));
    expect(toyProblem(toySpec('wood'))).toBeUndefined(); expect(toyProblem(toySpec('plastic'))).toBeUndefined();
    const r = buildDesign(w, { ...one, options: { woodSocketD: 10 } });
    expect(r.pieces).toHaveLength(0); expect(r.info.warnings.join()).toMatch(/socket and its throat must be wider/);
    expect(buildDesign(w, design(route('wood', [curve(22, 90)]))).info.warnings.join()).toMatch(/tighter than the track is wide/);
    expect(toyHalf(toySpec('plastic', { plasticTieL: 60 }))).toBe(30);
  });

  it('a saved design keeps its system and ends; changing system drops what the new one has not', () => {
    const d = readDesign(JSON.parse(JSON.stringify(design(route('plastic', [straight(100)], { toyEnd: 'plain' })))));
    expect(d.routes[0]).toMatchObject({ system: 'plastic', toyEnd: 'plain' });
    const r: DRoute = { name: 'A', x: 0, y: 0, heading: 0, segs: [], startEnd: 'buffer', monoHeight: 5 };
    setSystem(r, 'wood'); expect(r).toEqual({ name: 'A', x: 0, y: 0, heading: 0, segs: [], system: 'wood' });
  });
});
