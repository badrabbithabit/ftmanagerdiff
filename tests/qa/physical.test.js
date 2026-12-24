/* tests/qa/physical.test.js — physical resampling (axis-shift-aware table
 * comparison): C.physicalCompare plus its diffTable/summarizeTables wiring.
 *
 * When two grids do not line up positionally (resized tables, shifted
 * breakpoints) the same cell INDEX is a different physical point — but the
 * same AXIS VALUE is the same physical point wherever it appears.
 * physicalCompare interpolates BASE at every finite-valued COMP cell's axis
 * coordinates and reports what base would have output there ("base
 * equivalent"). Holes are never assumed zero and out-of-range points are
 * never clamped — both are counted, not fabricated.
 *
 * Plain node runner: node tests/qa/physical.test.js
 */
'use strict';
const assert = require('node:assert');
const C = require('../../src/ftm-core.js');

let passed = 0, failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message)); }
}

/** Minimal extracted-table stand-in (same shape extractTables produces). */
function tbl(path, xAxes, yAxes, matrix) {
  const rows = matrix.length, cols = matrix[0] ? matrix[0].length : 0;
  return {
    path: path.slice(), name: path[path.length - 1],
    xAxes: xAxes.slice(), yAxes: yAxes.slice(),
    rows, cols, matrix: matrix.map(r => r.slice()), is1D: rows === 1
  };
}
const near = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);

(async () => {
  await t('bilinear resample: hand-computed 5x5 grid, delta = baseEq - comp', () => {
    // base rows y=0:[0,10], y=10:[20,30]  =>  baseEq(x,y) = x + 2y on the grid
    const base = tbl(['T'], [0, 10], [0, 10], [[0, 10], [20, 30]]);
    const g = [0, 2.5, 5, 7.5, 10];
    const comp = tbl(['T'], g, g, g.map(() => g.map(() => 0)));
    const p = C.physicalCompare(base, comp);
    assert.strictEqual(p.points, 25);
    assert.strictEqual(p.baseEq, 25);
    assert.strictEqual(p.holes, 0);
    assert.strictEqual(p.outside, 0);
    assert.strictEqual(p.unknownCoords, 0);
    assert.strictEqual(p.changed, 24, 'only (0,0) matches base (0)');
    assert.strictEqual(p.maxDelta, 30, 'largest |delta| at (10,10): 30 - 0');
    assert.ok(near(p.meanDelta, 375 / 24), 'mean delta 15.625, got ' + p.meanDelta);
    assert.ok(near(p.meanAbsDelta, 375 / 24));
    // samples: top-5 by |delta| desc — (10,10)=30, (7.5,10)=27.5, then the 25s
    assert.strictEqual(p.samples.length, 5);
    assert.strictEqual(p.samples[0].delta, 30);
    assert.strictEqual(p.samples[0].x, 10);
    assert.strictEqual(p.samples[0].y, 10);
    assert.strictEqual(p.samples[1].delta, 27.5);
    // interior/edge interpolation, isolated so the points make the top-5:
    // (5,5): mean of the four corners = (0+10+20+30)/4 = 15
    // (2.5,2.5): .5625*0 + .1875*10 + .1875*20 + .0625*30 = 7.5
    // (2.5,0): pure x-interpolation 0.75*0 + 0.25*10 = 2.5
    const sparse = g.map(y => g.map(x => (x === 5 && y === 5) || (x === 2.5 && y === 2.5) || (x === 2.5 && y === 0) ? 0 : NaN));
    const q = C.physicalCompare(base, tbl(['T'], g, g, sparse));
    assert.strictEqual(q.points, 3);
    assert.strictEqual(q.baseEq, 3);
    assert.strictEqual(q.changed, 3);
    assert.deepStrictEqual(q.samples.map(s => s.delta), [15, 7.5, 2.5]);
    const s55 = q.samples[0];
    assert.strictEqual(s55.x, 5); assert.strictEqual(s55.y, 5); assert.strictEqual(s55.baseEq, 15);
    const s25 = q.samples[1];
    assert.strictEqual(s25.x, 2.5); assert.strictEqual(s25.y, 2.5);
    assert.ok(near(s25.baseEq, 7.5) && near(s25.delta, 7.5));
    const s20 = q.samples[2];
    assert.strictEqual(s20.x, 2.5); assert.strictEqual(s20.y, 0);
    assert.ok(near(s20.baseEq, 2.5) && s20.delta === 2.5);
  });

  await t('exact grid hits return the stored value bit-for-bit; float noise absorbed', () => {
    const xs = [0.1, 0.3, 1.1]; // deliberately not binary-exact
    const base = tbl(['T'], xs, [0.2], [[7.1, 8.2, 9.3]]);
    let p = C.physicalCompare(base, tbl(['T'], xs, [0.2], [[7.1, 8.2, 9.3]]));
    assert.strictEqual(p.points, 3);
    assert.strictEqual(p.baseEq, 3, 'every point is an exact hit');
    assert.strictEqual(p.changed, 0);
    // sub-tolerance wobble on a ~8 value (tol = 1e-6 * 8.2) -> unchanged
    p = C.physicalCompare(base, tbl(['T'], xs, [0.2], [[7.1, 8.2 + 1e-9, 9.3]]));
    assert.strictEqual(p.changed, 0, 'relative tolerance absorbs 1e-9 float noise');
    // real change surfaces and baseEq is the stored double exactly
    p = C.physicalCompare(base, tbl(['T'], xs, [0.2], [[7.1, 8.2 + 1e-3, 9.3]]));
    assert.strictEqual(p.changed, 1);
    const s = p.samples[0];
    assert.strictEqual(s.baseEq, 8.2, 'exact hit -> bit-identical baseEq');
    assert.ok(s.delta < 0 && near(s.delta, -1e-3, 1e-12));
  });

  await t('NaN base corners are holes, never zero', () => {
    const base = tbl(['T'], [0, 10], [0, 10], [[0, NaN], [NaN, 30]]);
    const comp = tbl(['T'], [0, 10], [0, 10], [[0, 5], [5, 30]]);
    const p = C.physicalCompare(base, comp);
    assert.strictEqual(p.points, 4);
    assert.strictEqual(p.baseEq, 2, '(0,0) and (10,10) are exact finite hits');
    assert.strictEqual(p.holes, 2, 'the two NaN-corner points');
    assert.strictEqual(p.changed, 0, 'hole points are NOT compared as zero');
    assert.strictEqual(p.points, p.baseEq + p.holes + p.outside + p.unknownCoords, 'invariant');
    // interior points straddling a hole are holes too
    const q = C.physicalCompare(base, tbl(['T'], [0, 5, 10], [0, 10], [[0, 0, 5], [5, 0, 30]]));
    assert.strictEqual(q.points, 6);
    assert.strictEqual(q.baseEq, 2);
    assert.strictEqual(q.holes, 4, '(5,0) straddle + (10,0)/(0,10)/(5,10) NaN corners');
    assert.strictEqual(q.changed, 0);
  });

  await t('points outside the base axis range are counted, never clamped', () => {
    const base = tbl(['T'], [0, 10], [0], [[0, 10]]);
    const comp = tbl(['T'], [-5, 0, 10, 20], [0], [[9, 0, 10, 99]]);
    const p = C.physicalCompare(base, comp);
    assert.strictEqual(p.points, 4);
    assert.strictEqual(p.baseEq, 2, 'x=0 and x=10 exact hits, both delta 0');
    assert.strictEqual(p.outside, 2, 'x=-5 and x=20');
    assert.strictEqual(p.changed, 0, 'no clamped edge-value fabrication (x=20 would be -89)');
  });

  await t('descending / non-finite base axes -> not computable (null)', () => {
    const desc = tbl(['T'], [10, 0], [0], [[1, 2]]);
    const up = tbl(['T'], [0, 10], [0], [[1, 2]]);
    assert.strictEqual(C.physicalCompare(desc, up), null);
    const nanAxis = tbl(['T'], [NaN, NaN], [0], [[1, 2]]);
    assert.strictEqual(C.physicalCompare(nanAxis, up), null);
    // diffTable attaches physical: null when same-size axes differ but base is unusable
    const d = C.diffTable(desc, tbl(['T'], [0, 5], [0], [[1, 2]]));
    assert.strictEqual(d.sameSize, true);
    assert.strictEqual(d.physical, null);
  });

  await t('same size + shifted axes: positional stats kept, physical resample attached', () => {
    const base = tbl(['T'], [0, 10], [0], [[0, 10]]);
    const comp = tbl(['T'], [0, 20], [0], [[5, 10]]);
    const d = C.diffTable(base, comp);
    assert.strictEqual(d.sameSize, true);
    assert.strictEqual(d.changedCells, 1, 'positional: 0 vs 5');
    assert.deepStrictEqual(d.xDelta, [0, -10], 'xDelta still reported (base - comp per node)');
    assert.ok(d.physical, 'physical resample attached because axes shifted');
    assert.strictEqual(d.physical.points, 2);
    assert.strictEqual(d.physical.baseEq, 1, 'x=0 exact hit');
    assert.strictEqual(d.physical.outside, 1, 'x=20 beyond base range');
    assert.strictEqual(d.physical.changed, 1);
    assert.strictEqual(d.physical.maxDelta, -5, 'baseEq 0 - comp 5');
    // identical axes -> positional == physical, no resample attached
    const d2 = C.diffTable(base, tbl(['T'], [0, 10], [0], [[0, 99]]));
    assert.strictEqual(d2.physical, undefined);
  });

  await t('resized + axes differ: counts-only positional stats + full-grid physical resample', () => {
    const base = tbl(['T'], [0, 10], [0, 10], [[0, 10], [20, 30]]);
    const comp = tbl(['T'], [0, 5, 20], [0, 10], [[0, 5, 99], [20, 25, 30]]);
    const d = C.diffTable(base, comp);
    assert.strictEqual(d.sameSize, false);
    assert.strictEqual(d.partialOverlap, false);
    assert.strictEqual(d.maxDelta, null, 'positional deltas stay null');
    assert.strictEqual(d.changedCells, 2, 'overlap counts: 10-vs-5 and 30-vs-25');
    const p = d.physical;
    assert.ok(p);
    assert.strictEqual(p.points, 6, 'full compare grid');
    assert.strictEqual(p.baseEq, 4, 'x=0 exact hits + x=5 midpoints ((0+10)/2=5, (20+30)/2=25) match comp');
    assert.strictEqual(p.outside, 2, 'x=20 beyond base x range');
    assert.strictEqual(p.holes, 0);
    assert.strictEqual(p.changed, 0, 'resampled base agrees with comp at the 4 covered points');
    assert.strictEqual(p.points, p.baseEq + p.holes + p.outside + p.unknownCoords);
  });

  await t('resized + matching overlap axes: physical covers breakpoints beyond the overlap', () => {
    const base = tbl(['T'], [0, 10], [0], [[0, 10]]);
    const comp = tbl(['T'], [0, 10, 20], [0], [[0, 2.5, 99]]);
    const d = C.diffTable(base, comp);
    assert.strictEqual(d.partialOverlap, true, 'first overlap axes match');
    assert.strictEqual(d.changedCells, 1, 'positional overlap: 10 vs 2.5');
    assert.ok(d.physical);
    assert.strictEqual(d.physical.points, 3);
    assert.strictEqual(d.physical.baseEq, 2);
    assert.strictEqual(d.physical.outside, 1, 'x=20 beyond base');
    assert.strictEqual(d.physical.changed, 1);
    assert.strictEqual(d.physical.maxDelta, 7.5, 'baseEq 10 - comp 2.5');
  });

  await t('1-D base curve applies to every compare row (degenerate y axis)', () => {
    const base = tbl(['C'], [0, 10], [0], [[0, 10]]);
    const comp = tbl(['C'], [0, 5, 10], [0, 7], [[0, 5, 10], [100, 105, 110]]);
    const p = C.physicalCompare(base, comp);
    assert.strictEqual(p.points, 6);
    assert.strictEqual(p.baseEq, 6, 'y coordinate ignored: base ydom has one node');
    assert.strictEqual(p.changed, 3, 'row 1 sits 100 above the curve at every x');
    assert.strictEqual(p.maxDelta, -100);
    assert.ok(near(p.meanDelta, -100));
    assert.strictEqual(p.samples[0].y, null, 'degenerate axis -> null coord in samples');
  });

  await t('self-diff: every finite cell is an exact hit, nothing changed', () => {
    const xs = [-3, 0, 2.5, 10], ys = [0, 1, 2];
    const m = [[1.5, NaN, 3.5, 4], [NaN, 2, 2.5, NaN], [3, 3.5, NaN, 4.5]];
    const s = tbl(['S'], xs, ys, m);
    const p = C.physicalCompare(s, s);
    const finite = m.flat().filter(Number.isFinite).length;
    assert.strictEqual(p.points, finite, 'NaN comp cells are not points');
    assert.strictEqual(p.baseEq, finite, 'exact hits only');
    assert.strictEqual(p.changed, 0);
    assert.strictEqual(p.holes, 0);
  });

  await t('changed threshold is relative: big-value noise ignored, real change caught', () => {
    const base = tbl(['T'], [0, 1000], [0], [[0, 1000]]);
    const p1 = C.physicalCompare(base, tbl(['T'], [0, 1000], [0], [[0, 1000.0005]]));
    assert.strictEqual(p1.changed, 0, '5e-4 on 1000 is under the ~1e-3 relative tolerance');
    const p2 = C.physicalCompare(base, tbl(['T'], [0, 1000], [0], [[0, 1002]]));
    assert.strictEqual(p2.changed, 1);
    assert.strictEqual(p2.maxDelta, -2);
  });

  await t('property: invariants hold on randomized grids (seeded, deterministic)', () => {
    let seed = 12345;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const mkAxis = n => { const a = []; let x = rand() * 10; for (let i = 0; i < n; i++) { a.push(x); x += rand() * 5; } return a; };
    const mkMatrix = (rows, cols) => {
      const m = [];
      for (let r = 0; r < rows; r++) {
        const row = [];
        for (let c = 0; c < cols; c++) row.push(rand() < 0.2 ? NaN : rand() * 200 - 100);
        m.push(row);
      }
      return m;
    };
    for (let iter = 0; iter < 40; iter++) {
      const rows = 1 + Math.floor(rand() * 4), cols = 1 + Math.floor(rand() * 6);
      const base = tbl(['P'], mkAxis(cols), mkAxis(rows), mkMatrix(rows, cols));
      // comp: perturbed axes, possibly different dims, random values with holes
      const cRows = rows + (rand() < 0.5 ? 0 : 1 + Math.floor(rand() * 2));
      const cCols = cols + (rand() < 0.5 ? 0 : 1 + Math.floor(rand() * 2));
      const comp = tbl(['P'], mkAxis(cCols), mkAxis(cRows), mkMatrix(cRows, cCols));
      const p = C.physicalCompare(base, comp);
      assert.ok(p, 'base axes always finite+ascending -> computable (iter ' + iter + ')');
      assert.strictEqual(p.points, p.baseEq + p.holes + p.outside + p.unknownCoords,
        'invariant at iter ' + iter + ': ' + JSON.stringify(p).slice(0, 160));
      assert.ok(p.changed <= p.baseEq, 'changed <= baseEq at iter ' + iter);
      if (p.changed > 0) {
        assert.ok(Number.isFinite(p.maxDelta) && Number.isFinite(p.meanDelta) && Number.isFinite(p.meanAbsDelta));
        assert.strictEqual(p.samples.length, Math.min(5, p.changed));
        let mx = 0;
        for (const s of p.samples) {
          assert.ok(near(s.delta, s.baseEq - s.comp, 1e-12), 'sample delta consistent');
          mx = Math.max(mx, Math.abs(s.delta));
        }
        assert.ok(mx <= Math.abs(p.maxDelta) + 1e-12, 'top samples within maxDelta');
      }
    }
  });

  await t('summarizeTables: rows carry physical for axis-shifted grids, null elsewhere', () => {
    const base = [tbl(['A'], [0, 10], [0], [[0, 10]]), tbl(['B'], [0, 10], [0, 10], [[0, 10], [20, 30]])];
    const comp = [tbl(['A'], [0, 20], [0], [[5, 10]]), tbl(['B'], [0, 10], [0, 10], [[0, 10], [20, 30]])];
    const rows = C.summarizeTables(base, comp);
    const a = rows.find(r => r.path === 'A'), b = rows.find(r => r.path === 'B');
    assert.ok(a.physical, 'A: same size, axes shifted -> physical');
    assert.strictEqual(a.physical.changed, 1);
    assert.strictEqual(a.status, 'changed');
    assert.ok(!b.physical, 'B: identical grids -> no physical field');
    assert.strictEqual(b.status, 'equal');
  });

  console.log('\nphysical: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
