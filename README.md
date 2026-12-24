# FTM Tune Compare

Offline, zero-dependency replacement for TuneCompare.com: diff two FuelTech
FT Manager `.ftm` tune files. Nothing is uploaded; everything runs locally.

## Try it
Live site: <https://badrabbithabit.github.io/ftmanagerdiff/> — your tune files
never leave the browser; the page makes no network calls.

## Use
Open `index.html` in a browser (no server needed). Drop a Base map and a
Compare map. The default **Tables** view is a flat, sortable list of every
table in either map with status badges (changed / resized / only-in-base /
only-in-comp / equal), dims, changed-cell counts and min/max/avg|Δ| stats
most-changed first; search + "Only show differences" filter it. Tables whose
grids don't line up positionally (resized or axis-shifted) also carry
**physical-resample** stats: the base table is interpolated at each Compare
breakpoint, so Max Δ / Avg |Δ| stay meaningful instead of showing "—" — hover
the row for the full story (points differing, outside-base-range, holes).
Click a row for the Base / Compare / Difference grids. The **Tree** toggle
brings back the old parameter tree.

## File format (what we reverse-engineered)
See [`docs/FORMAT.md`](docs/FORMAT.md) for the full writeup. TL;DR:

- `.ftm` (open flavor) = **deflate stream at byte 0** (gzip `1f8b` or zlib
  `78xx`, no header/magic) → **XML**, root `<Adjust>`. Tables are sparse
  .NET `Dictionary<double,double>` grids with `Colunas`/`Linhas` axes.
- A second **encrypted container flavor** exists for FuelTech's commercial
  PnP (plug-and-play) calibrations — entropy 8.0, incompressible, per-file
  keys. We reject those with a clear message and deliberately do not attempt
  to break them (license/DMCA). Maps you create or read from your own ECU
  are always the open flavor.
- Inside open maps there is also a *soft* lock (`Tuner_Enabled` flag) which
  FT Manager uses to hide contents — we show them with a warning instead.

## Layout
- `src/ftm-core.js` — UMD core (browser `<script>` + node `require()`):
  inflate (gzip/zlib/raw, node zlib or `DecompressionStream`), XML parser,
  table extraction, tree diff (0.001 numeric tolerance), table diff with
  full per-table stats, `summarizeTables()` (the data model the tables view
  renders from).
- `src/ui.js`, `index.html`, `styles.css` — dark single-page UI.
- `tools/make-fixtures.js` — writes synthetic `fixtures/*.ftm` (zlib + gzip +
  a tuner-locked one) and round-trips them through the core.
- `tests/` — `node tests/run-all.js` (or `npm test`) runs 6 suites:
  `core.test.js` (18), `qa/qa.test.js` (10 adversarial),
  `qa/real-samples.test.js` (10), `qa/table-view.test.js` (6 — tables-view
  data model + physical-resample goldens on the BMW M3 pair),
  `qa/physical.test.js` (13 — hand-computed + seeded-property tests for the
  axis-shift resampling) and the optional `qa/local-crypto.test.js` (4).
  The samples-dependent suites skip when `samples/` is absent; CI
  (`.github/workflows/test.yml`) runs the same command on push/PR (Node 22),
  where those suites skip by design.
- `samples/` is untracked: official FuelTech example maps from
  <https://www.fueltech.com.br/pages/mapas-de-exemplo> used for real-file QC.
- `research/` is git-ignored: third-party downloads (FuelTech manuals, archived
  TuneCompare.com pages) and deobfuscation scratch stay local.

## Notes vs the original TuneCompare behaviour
- Locked maps (`Tuner_Enabled` truthy) are flagged with a warning banner but
  their contents are still shown (the original wipes them).
- Keys present only in the Compare file are reported too (the original only
  walked the Base file).
- Sparse `Dictionary<double,double>` cells are matched by `Key`, not position,
  so reordered/missing columns still diff correctly; missing cells render as
  hatched "no value" cells instead of being assumed zero.
- Tolerance asymmetry (deliberate): tree leaves compare numerically with
  `NUM_TOL = 0.001`, but table *cells* are compared **exactly** (NaN-aware).
  A sub-milli wobble in a table cell shows as a changed cell but not as a
  tree diff — the two views can legitimately disagree.
- Physical resample (not in the original TuneCompare; idea borrowed from
  fpcal-drift's `fpdiff.py`): when the two grids don't line up positionally,
  the base table is interpolated (bilinear) at the compare map's breakpoints
  and reported as `physical` row stats — delta = base-equivalent − compare,
  relative 1e-6 tolerance (interpolated values carry float noise). Holes are
  never assumed zero and out-of-range breakpoints are counted, never clamped
  to the edge value.
