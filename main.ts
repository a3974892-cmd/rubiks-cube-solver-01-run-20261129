// Rubik's Cube solver — two-phase (Kociemba) search, written from the prose spec.
// Node 22 runs this file directly (erasable TypeScript only, no imports beyond node).
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order U,R,F,D,L,B) for i001..i010
// and writes /output/<id>/solution.txt with a space-separated move string per cube.
// Deterministic by construction: all work is bounded by a fixed node count, never by
// the wall clock, and no unseeded randomness is used anywhere.
import * as fs from "node:fs";
import * as path from "node:path";

// ---------------------------------------------------------------------------
// Geometry: facelets, positions, normals, move permutations (derived at runtime)
// ---------------------------------------------------------------------------

// Facelet i: face = floor(i/9) in order U,R,F,D,L,B; row = floor((i%9)/3), col = i%3.
const FACE_OF: number[] = new Array(54);
const POS: number[][] = new Array(54); // [x, y, z]
const NORMAL: number[][] = new Array(54); // [nx, ny, nz]
for (let i = 0; i < 54; i++) {
  const face = Math.floor(i / 9);
  const j = i % 9;
  const row = Math.floor(j / 3);
  const col = j % 3;
  FACE_OF[i] = face;
  if (face === 0) { POS[i] = [col - 1, 1, row - 1]; NORMAL[i] = [0, 1, 0]; } // U
  else if (face === 1) { POS[i] = [1, 1 - row, 1 - col]; NORMAL[i] = [1, 0, 0]; } // R
  else if (face === 2) { POS[i] = [col - 1, 1 - row, 1]; NORMAL[i] = [0, 0, 1]; } // F
  else if (face === 3) { POS[i] = [col - 1, -1, 1 - row]; NORMAL[i] = [0, -1, 0]; } // D
  else if (face === 4) { POS[i] = [-1, 1 - row, col - 1]; NORMAL[i] = [-1, 0, 0]; } // L
  else { POS[i] = [1 - col, 1 - row, -1]; NORMAL[i] = [0, 0, -1]; } // B
}

function keyOf(p: number[], n: number[]): string {
  return p[0] + "," + p[1] + "," + p[2] + "," + n[0] + "," + n[1] + "," + n[2];
}
const FACELET_BY_PN = new Map<string, number>();
for (let i = 0; i < 54; i++) FACELET_BY_PN.set(keyOf(POS[i], NORMAL[i]), i);

// Rotation of a vector by -90 degrees about a unit axis (clockwise seen from the
// tip of the axis looking back at the origin). Axes are the six face normals.
function rotVec(v: number[], axis: number[]): number[] {
  const [x, y, z] = v;
  const [ax, ay, az] = axis;
  if (ax === 1) return [x, z, -y]; // -90 about +x
  if (ax === -1) return [x, -z, y]; // -90 about -x == +90 about +x
  if (ay === 1) return [-z, y, x]; // -90 about +y
  if (ay === -1) return [z, y, -x]; // -90 about -y == +90 about +y
  if (az === 1) return [y, -x, z]; // -90 about +z
  return [-y, x, z]; // -90 about -z == +90 about +z
}

// Outward normal of each face: U,R,F,D,L,B.
const FACE_NORMAL: number[][] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
// FACELET_PERM[f][i] = where the sticker at facelet i goes under a clockwise
// quarter turn of face f. Only the facelets in the turning layer move: those
// whose position lies on the face's plane (position . normal == 1).
const FACELET_PERM: number[][] = [];
for (let f = 0; f < 6; f++) {
  const perm = new Array(54);
  const axis = FACE_NORMAL[f];
  for (let i = 0; i < 54; i++) {
    const dot = POS[i][0] * axis[0] + POS[i][1] * axis[1] + POS[i][2] * axis[2];
    if (dot !== 1) { perm[i] = i; continue; }
    const p2 = rotVec(POS[i], axis);
    const n2 = rotVec(NORMAL[i], axis);
    perm[i] = FACELET_BY_PN.get(keyOf(p2, n2))!;
  }
  FACELET_PERM.push(perm);
}

function applyFaceletPerm(facelets: string[], perm: number[]): string[] {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = facelets[i];
  return out;
}

// Move indices: 0..17, move = face * 3 + turn, turn 0 = clockwise, 1 = half, 2 = inverse.
// MOVE_PERM[m] is the facelet permutation of move m.
const MOVE_PERM: number[][] = [];
for (let f = 0; f < 6; f++) {
  const p1 = FACELET_PERM[f];
  const p2 = new Array(54);
  const p3 = new Array(54);
  for (let i = 0; i < 54; i++) p2[i] = p1[p1[i]];
  for (let i = 0; i < 54; i++) p3[i] = p1[p2[i]];
  MOVE_PERM.push(p1, p2, p3);
}
const MOVE_FACE = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
const MOVE_NAME = [
  "U", "U2", "U'", "R", "R2", "R'", "F", "F2", "F'",
  "D", "D2", "D'", "L", "L2", "L'", "B", "B2", "B'",
];
// Phase-2 moves (preserve the G1 subgroup): U,D quarter/half/inverse, R2,L2,F2,B2.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const SOLVED_FACELETS: string[] = [];
for (let i = 0; i < 54; i++) SOLVED_FACELETS.push("URFDLB"[FACE_OF[i]]);

// ---------------------------------------------------------------------------
// Cubie model (derived from the facelet model at runtime)
// ---------------------------------------------------------------------------

// Corner slots and their facelet triples (U/D facelet first).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
// Edge slots and their facelet pairs (primary facelet first).
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];

// Color of a facelet of the solved cube, by face.
function solvedColor(facelet: number): string {
  return "URFDLB"[FACE_OF[facelet]];
}
// Primary color of an edge cubie: U/D for cubies 0..7, F/B for cubies 8..11.
// It is the color of the cubie's primary facelet in the solved cube.
function edgePrimaryColor(cubie: number): string {
  const face = FACE_OF[EDGE_FACELET[cubie][0]];
  if (face === 0) return "U";
  if (face === 3) return "D";
  if (face === 2) return "F";
  return "B";
}

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cubieColors(cubie: number, isCorner: boolean): string[] {
  if (isCorner) {
    return CORNER_FACELET[cubie].map((f) => solvedColor(f));
  }
  return EDGE_FACELET[cubie].map((f) => solvedColor(f));
}

function faceletsToCubie(facelets: string[]): Cubie {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let slot = 0; slot < 8; slot++) {
    const t = CORNER_FACELET[slot];
    const trip = [facelets[t[0]], facelets[t[1]], facelets[t[2]]];
    const colors = trip.slice().sort().join("");
    // Identify the cubie by its exact color multiset.
    let cubie = -1;
    for (let c = 0; c < 8; c++) {
      if (cubieColors(c, true).slice().sort().join("") === colors) { cubie = c; break; }
    }
    cp[slot] = cubie;
    // Orientation: index of the facelet holding the U/D color (in triple order).
    const ud = trip[0] === "U" || trip[0] === "D" ? 0 : trip[1] === "U" || trip[1] === "D" ? 1 : 2;
    co[slot] = ud;
  }
  for (let slot = 0; slot < 12; slot++) {
    const pr = EDGE_FACELET[slot];
    const colors = [facelets[pr[0]], facelets[pr[1]]].sort().join("");
    let cubie = -1;
    for (let c = 0; c < 12; c++) {
      if (cubieColors(c, false).slice().sort().join("") === colors) { cubie = c; break; }
    }
    ep[slot] = cubie;
    // Orientation (pair rule, consistent with cubieToFacelets): 0 when the cubie's
    // primary-coloured sticker sits on the slot's primary facelet, else 1. Together
    // with the slice coordinate this is exactly the standard orientation condition:
    // once the middle edges are in the middle layer, a 0 here means the U/D sticker
    // is on a U/D face (U/D edges) or the F/B sticker is on an F/B face (middle edges).
    // It composes as XOR with a move-and-slot-dependent delta, so it is a valid
    // coordinate, and the phase-2 moves preserve 0.
    const primary = edgePrimaryColor(cubie);
    eo[slot] = facelets[pr[0]] === primary ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

function cubieToFacelets(c: Cubie): string[] {
  const out = new Array(54);
  for (let slot = 0; slot < 8; slot++) {
    const cubie = c.cp[slot];
    const ori = c.co[slot];
    const home = cubieColors(cubie, true); // [U/D color, side A, side B]
    const t = CORNER_FACELET[slot];
    for (let j = 0; j < 3; j++) out[t[j]] = home[(j - ori + 3) % 3];
  }
  for (let slot = 0; slot < 12; slot++) {
    const cubie = c.ep[slot];
    const ori = c.eo[slot];
    const home = cubieColors(cubie, false); // [primary, secondary]
    const pr = EDGE_FACELET[slot];
    out[pr[0]] = home[ori];
    out[pr[1]] = home[1 - ori];
  }
  return out;
}

// Cubie move tables, derived at runtime: apply each move to the solved cube (via
// facelets) and read off where every cubie went and how it twisted.
// CP_DEST[m][a] = slot the cubie at slot a moves to; CO_DELTA[m][a] = its twist.
// EP_DEST / EO_DELTA likewise for edges.
const CP_DEST: number[][] = [];
const CO_DELTA: number[][] = [];
const EP_DEST: number[][] = [];
const EO_DELTA: number[][] = [];
for (let m = 0; m < 18; m++) {
  const moved = faceletsToCubie(applyFaceletPerm(SOLVED_FACELETS, MOVE_PERM[m]));
  const cpDest = new Array(8);
  const coDelta = new Array(8);
  const epDest = new Array(12);
  const eoDelta = new Array(12);
  for (let slot = 0; slot < 8; slot++) {
    const cubie = moved.cp[slot];
    cpDest[cubie] = slot;
    coDelta[cubie] = moved.co[slot];
  }
  for (let slot = 0; slot < 12; slot++) {
    const cubie = moved.ep[slot];
    epDest[cubie] = slot;
    eoDelta[cubie] = moved.eo[slot];
  }
  CP_DEST.push(cpDest);
  CO_DELTA.push(coDelta);
  EP_DEST.push(epDest);
  EO_DELTA.push(eoDelta);
}

function applyCubieMove(c: Cubie, m: number): Cubie {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let a = 0; a < 8; a++) {
    const b = CP_DEST[m][a];
    cp[b] = c.cp[a];
    co[b] = (c.co[a] + CO_DELTA[m][a]) % 3;
  }
  for (let a = 0; a < 12; a++) {
    const b = EP_DEST[m][a];
    ep[b] = c.ep[a];
    eo[b] = c.eo[a] ^ EO_DELTA[m][a];
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates (twist, flip, slice, corner perm, edge perm, slice perm)
// ---------------------------------------------------------------------------

const FACTORIAL = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Factorial (Lehmer) index of a permutation of 0..n-1.
function permToIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACTORIAL[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx: number, n: number): number[] {
  const items: number[] = [];
  for (let i = 0; i < n; i++) items.push(i);
  const p = new Array(n);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACTORIAL[n - 1 - i];
    const q = Math.floor(rest / f);
    rest -= q * f;
    p[i] = items[q];
    items.splice(q, 1);
  }
  return p;
}

// Binomial coefficients C(n,k), 0 when n < k or k < 0.
function choose(n: number, k: number): number {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}
// Combination index of 4 distinct slots out of 12 (ascending s0<s1<s2<s3).
function slotsToIndex(slots: number[]): number {
  return choose(slots[0], 1) + choose(slots[1], 2) + choose(slots[2], 3) + choose(slots[3], 4);
}
function indexToSlots(idx: number): number[] {
  // Decode descending: the k=4 slot first, each next slot strictly smaller.
  const slots: number[] = [];
  let rest = idx;
  let max = 11;
  for (let k = 4; k >= 1; k--) {
    let s = max;
    while (choose(s, k) > rest) s--;
    slots.push(s);
    rest -= choose(s, k);
    max = s - 1;
  }
  return slots.reverse(); // ascending order
}

function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
function sliceOf(c: Cubie): number {
  const slots: number[] = [];
  for (let s = 0; s < 12; s++) if (c.ep[s] >= 8) slots.push(s);
  return slotsToIndex(slots);
}
function cornerPermOf(c: Cubie): number {
  return permToIndex(c.cp);
}
function edgePermOf(c: Cubie): number {
  // Permutation of the 8 U/D edges among slots 0..7.
  return permToIndex(c.ep.slice(0, 8));
}
function slicePermOf(c: Cubie): number {
  // Permutation of the 4 middle edges among slots 8..11, as values 0..3.
  return permToIndex(c.ep.slice(8, 12).map((e) => e - 8));
}

// The solved slice combination: middle edges in slots 8,9,10,11.
const SOLVED_SLICE = slotsToIndex([8, 9, 10, 11]);

// Coordinate move tables, built by brute force over coordinate values.
function buildTwistMove(): Uint16Array[] {
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(2187);
    for (let t = 0; t < 2187; t++) {
      const co = new Array(8);
      let rest = t;
      for (let i = 6; i >= 0; i--) { co[i] = rest % 3; rest = Math.floor(rest / 3); }
      let sum = 0;
      for (let i = 0; i < 7; i++) sum += co[i];
      co[7] = (3 - (sum % 3)) % 3;
      const nc = new Array(8);
      for (let a = 0; a < 8; a++) nc[CP_DEST[m][a]] = (co[a] + CO_DELTA[m][a]) % 3;
      let nt = 0;
      for (let i = 0; i < 7; i++) nt = nt * 3 + nc[i];
      row[t] = nt;
    }
    table.push(row);
  }
  return table;
}
function buildFlipMove(): Uint16Array[] {
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(2048);
    for (let f = 0; f < 2048; f++) {
      const eo = new Array(12);
      for (let i = 0; i < 11; i++) eo[i] = (f >> (10 - i)) & 1;
      let sum = 0;
      for (let i = 0; i < 11; i++) sum += eo[i];
      eo[11] = sum % 2;
      const ne = new Array(12);
      for (let a = 0; a < 12; a++) ne[EP_DEST[m][a]] = eo[a] ^ EO_DELTA[m][a];
      let nf = 0;
      for (let i = 0; i < 11; i++) nf = nf * 2 + ne[i];
      row[f] = nf;
    }
    table.push(row);
  }
  return table;
}
function buildSliceMove(): Uint16Array[] {
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(495);
    for (let s = 0; s < 495; s++) {
      const slots = indexToSlots(s);
      const ns = slots.map((a) => EP_DEST[m][a]).sort((x, y) => x - y);
      row[s] = slotsToIndex(ns);
    }
    table.push(row);
  }
  return table;
}
function buildCornerPermMove(): Uint16Array[] {
  // Only the 10 phase-2 moves are used; build rows for all 18 anyway.
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(40320);
    for (let p = 0; p < 40320; p++) {
      const cp = indexToPerm(p, 8);
      const nc = new Array(8);
      for (let a = 0; a < 8; a++) nc[CP_DEST[m][a]] = cp[a];
      row[p] = permToIndex(nc);
    }
    table.push(row);
  }
  return table;
}
function buildEdgePermMove(): Uint16Array[] {
  // Only phase-2 moves preserve the U/D edge set; other rows are unused identity.
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(40320);
    if (!PHASE2_MOVES.includes(m)) {
      for (let p = 0; p < 40320; p++) row[p] = p;
      table.push(row);
      continue;
    }
    for (let p = 0; p < 40320; p++) {
      const ep = indexToPerm(p, 8);
      const ne = new Array(8);
      for (let a = 0; a < 8; a++) {
        const b = EP_DEST[m][a];
        if (b < 8) ne[b] = ep[a];
      }
      row[p] = permToIndex(ne);
    }
    table.push(row);
  }
  return table;
}
function buildSlicePermMove(): Uint16Array[] {
  // Only phase-2 moves preserve the slice edge set; other rows are unused identity.
  const table: Uint16Array[] = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(24);
    if (!PHASE2_MOVES.includes(m)) {
      for (let p = 0; p < 24; p++) row[p] = p;
      table.push(row);
      continue;
    }
    for (let p = 0; p < 24; p++) {
      const sp = indexToPerm(p, 4);
      const ns = new Array(4);
      for (let a = 0; a < 4; a++) {
        const b = EP_DEST[m][8 + a] - 8;
        ns[b] = sp[a];
      }
      row[p] = permToIndex(ns);
    }
    table.push(row);
  }
  return table;
}

// ---------------------------------------------------------------------------
// Pruning tables (BFS from the solved coordinate)
// ---------------------------------------------------------------------------

function bfsPrune(size: number, moves: number[], step: (state: number, m: number) => number, start = 0): Uint8Array {
  const table = new Uint8Array(size);
  table.fill(255);
  table[start] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s];
    for (const m of moves) {
      const ns = step(s, m);
      if (table[ns] === 255) {
        table[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return table;
}

// ---------------------------------------------------------------------------
// Search: Kociemba two-phase, iterative deepening, node-budgeted (deterministic)
// ---------------------------------------------------------------------------

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

const TWIST_MOVE = buildTwistMove();
const FLIP_MOVE = buildFlipMove();
const SLICE_MOVE = buildSliceMove();
const CP_MOVE = buildCornerPermMove();
const EP_MOVE = buildEdgePermMove();
const SP_MOVE = buildSlicePermMove();

const SLICE_TWIST_PRUN = bfsPrune(495 * 2187, ALL_MOVES, (s, m) => SLICE_MOVE[m][Math.floor(s / 2187)] * 2187 + TWIST_MOVE[m][s % 2187], SOLVED_SLICE * 2187);
const SLICE_FLIP_PRUN = bfsPrune(495 * 2048, ALL_MOVES, (s, m) => SLICE_MOVE[m][Math.floor(s / 2048)] * 2048 + FLIP_MOVE[m][s % 2048], SOLVED_SLICE * 2048);
const SLICE_CORNER_PRUN = bfsPrune(24 * 40320, PHASE2_MOVES, (s, m) => SP_MOVE[m][Math.floor(s / 40320)] * 40320 + CP_MOVE[m][s % 40320]);
const SLICE_EDGE_PRUN = bfsPrune(24 * 40320, PHASE2_MOVES, (s, m) => SP_MOVE[m][Math.floor(s / 40320)] * 40320 + EP_MOVE[m][s % 40320]);

function prun1(twist: number, flip: number, slice: number): number {
  const a = SLICE_TWIST_PRUN[slice * 2187 + twist];
  const b = SLICE_FLIP_PRUN[slice * 2048 + flip];
  return a > b ? a : b;
}
function prun2(cp: number, ep: number, sp: number): number {
  const a = SLICE_CORNER_PRUN[sp * 40320 + cp];
  const b = SLICE_EDGE_PRUN[sp * 40320 + ep];
  return a > b ? a : b;
}

// Node budget: one counter for the whole run; the search aborts cleanly past it.
let nodes = 0;
let nodeLimit = 0;
let aborted = false;

function budgetSpent(): boolean {
  nodes++;
  if ((nodes & 1023) === 0 && nodes > nodeLimit) {
    aborted = true;
    return true;
  }
  return false;
}

// Phase 1 never needs more than 12 moves to reach G1; capping it there keeps the
// phase-1 tree small (an uncapped DFS to the total length buries itself in deep
// branches where phase 2 has no room left and never finds a solution).
const PHASE1_MAX = 12;

// Scratch arrays for move ordering. They are indexed by search depth because
// the DFS is recursive: a child's ordering must not clobber its parent's
// (a single shared scratch array breaks the search — every call failed).
const P1_ORD_MOVE: Int32Array[] = [];
const P1_ORD_PRUN: Int32Array[] = [];
const P1_ORD_IDX: Int32Array[] = [];
for (let d = 0; d <= PHASE1_MAX; d++) {
  P1_ORD_MOVE.push(new Int32Array(18));
  P1_ORD_PRUN.push(new Int32Array(18));
  P1_ORD_IDX.push(new Int32Array(18));
}
const P2_ORD_MOVE: Int32Array[] = [];
const P2_ORD_PRUN: Int32Array[] = [];
const P2_ORD_IDX: Int32Array[] = [];
for (let d = 0; d <= 32; d++) {
  P2_ORD_MOVE.push(new Int32Array(10));
  P2_ORD_PRUN.push(new Int32Array(10));
  P2_ORD_IDX.push(new Int32Array(10));
}
// Sort the first n entries of the depth-d index array by the depth-d prun values
// (insertion sort; n <= 15).
function sortOrder(move: Int32Array[], prun: Int32Array[], idx: Int32Array[], d: number, n: number): void {
  const id = idx[d];
  const pr = prun[d];
  for (let i = 0; i < n; i++) id[i] = i;
  for (let i = 1; i < n; i++) {
    const k = id[i];
    const pk = pr[k];
    let j = i - 1;
    while (j >= 0 && pr[id[j]] > pk) { id[j + 1] = id[j]; j--; }
    id[j + 1] = k;
  }
}

// Phase-2 DFS. On success, path2 holds the phase-2 moves (appended in order).
// Moves are tried in order of increasing remaining phase-2 distance, so the
// search descends towards the goal instead of wandering.
function phase2DFS(cp: number, ep: number, sp: number, depthLeft: number, depth: number, prevFace: number, path2: number[]): boolean {
  if (aborted) return false;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depthLeft === 0) return false;
  if (prun2(cp, ep, sp) > depthLeft) return false;
  const mv = P2_ORD_MOVE[depth];
  const pr = P2_ORD_PRUN[depth];
  let n = 0;
  for (const m of PHASE2_MOVES) {
    const face = MOVE_FACE[m];
    if (face === prevFace) continue;
    mv[n] = m;
    pr[n] = prun2(CP_MOVE[m][cp], EP_MOVE[m][ep], SP_MOVE[m][sp]);
    n++;
  }
  sortOrder(P2_ORD_MOVE, P2_ORD_PRUN, P2_ORD_IDX, depth, n);
  const id = P2_ORD_IDX[depth];
  for (let i = 0; i < n; i++) {
    const m = mv[id[i]];
    const face = MOVE_FACE[m];
    if (budgetSpent()) return false;
    path2.push(m);
    if (phase2DFS(CP_MOVE[m][cp], EP_MOVE[m][ep], SP_MOVE[m][sp], depthLeft - 1, depth + 1, face, path2)) return true;
    path2.pop();
  }
  return false;
}

// (coordsAtLeaf is no longer needed: phase1DFS carries cp/ep/sp incrementally.)

// Per-depth edge-permutation scratch for phase 1. EP_TRACK[d] holds the edge
// cubie at each slot at phase-1 depth d (root.ep at depth 0). The phase-2
// coordinates edgePermOf/slicePermOf are only meaningful inside G1 (they assume
// the U/D slots hold exactly the U/D cubies), so they must NOT be tracked as
// indices from a non-G1 root — that produced garbage and the search returned
// "solutions" that left the U/D edges permuted. Instead the full edge perm is
// carried here and the indices are computed fresh at each G1 node.
const EP_TRACK: Int32Array[] = [];
for (let d = 0; d <= PHASE1_MAX; d++) EP_TRACK.push(new Int32Array(12));

// Lehmer index of a permutation segment, read straight from an Int32Array
// (values minus offset must be a permutation of 0..n-1).
function permIndexOf(arr: Int32Array, start: number, n: number, offset: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    const v = arr[start + i] - offset;
    for (let j = i + 1; j < n; j++) if (arr[start + j] - offset < v) smaller++;
    idx += smaller * FACTORIAL[n - 1 - i];
  }
  return idx;
}

// Phase-1 DFS to maxDepth1 (<= PHASE1_MAX). At every G1 node it tries phase 2
// with the remaining total depth. On success, path1 holds the phase-1 moves and
// path2 the phase-2 moves. Moves are tried in order of increasing remaining
// phase-1 distance. The corner perm is carried as an index; the edge perm is
// carried in EP_TRACK and the phase-2 indices are computed at G1 nodes.
function phase1DFS(
  twist: number, flip: number, slice: number, cp: number,
  depth: number, maxDepth1: number, totalMax: number, prevFace: number,
  path1: number[], path2: number[],
): boolean {
  if (aborted) return false;
  if (twist === 0 && flip === 0 && slice === SOLVED_SLICE) {
    const e = EP_TRACK[depth];
    const ep = permIndexOf(e, 0, 8, 0);
    const sp = permIndexOf(e, 8, 4, 8);
    if (prun2(cp, ep, sp) <= totalMax - depth) {
      if (phase2DFS(cp, ep, sp, totalMax - depth, 0, -1, path2)) return true;
    }
  }
  if (depth === maxDepth1) return false;
  if (prun1(twist, flip, slice) > maxDepth1 - depth) return false;
  const mv = P1_ORD_MOVE[depth];
  const pr = P1_ORD_PRUN[depth];
  let n = 0;
  for (const m of ALL_MOVES) {
    const face = MOVE_FACE[m];
    if (face === prevFace) continue;
    mv[n] = m;
    pr[n] = prun1(TWIST_MOVE[m][twist], FLIP_MOVE[m][flip], SLICE_MOVE[m][slice]);
    n++;
  }
  sortOrder(P1_ORD_MOVE, P1_ORD_PRUN, P1_ORD_IDX, depth, n);
  const id = P1_ORD_IDX[depth];
  const parentEp = EP_TRACK[depth];
  const childEp = EP_TRACK[depth + 1];
  for (let i = 0; i < n; i++) {
    const m = mv[id[i]];
    const face = MOVE_FACE[m];
    if (budgetSpent()) return false;
    for (let a = 0; a < 12; a++) childEp[EP_DEST[m][a]] = parentEp[a];
    path1.push(m);
    if (phase1DFS(TWIST_MOVE[m][twist], FLIP_MOVE[m][flip], SLICE_MOVE[m][slice], CP_MOVE[m][cp], depth + 1, maxDepth1, totalMax, face, path1, path2)) return true;
    path1.pop();
  }
  return false;
}

// Search for a solution of length at most maxLen. Returns the move list or null
// (null = no solution within maxLen found before the node budget ran out, or the
// search proved there is none at this length).
function searchLen(root: Cubie, maxLen: number): number[] | null {
  if (nodes >= nodeLimit) return null;
  aborted = false;
  const path1: number[] = [];
  const path2: number[] = [];
  const maxDepth1 = Math.min(maxLen, PHASE1_MAX);
  for (let a = 0; a < 12; a++) EP_TRACK[0][a] = root.ep[a];
  if (phase1DFS(twistOf(root), flipOf(root), sliceOf(root), cornerPermOf(root), 0, maxDepth1, maxLen, -1, path1, path2)) {
    return [...path1, ...path2];
  }
  return null;
}

function lowerBound(root: Cubie): number {
  const t = twistOf(root);
  const f = flipOf(root);
  const s = sliceOf(root);
  return prun1(t, f, s);
}

// First pass: secure any solution at total length 21 (fast and reliable — a
// length-20 search burns its whole budget proving failure on the ~40% of cubes
// whose two-phase optimum is 21), falling back to 22. No shortening here.
function solveCubeFirst(root: Cubie): number[] | null {
  for (const L of [21, 22]) {
    const sol = searchLen(root, L);
    if (sol) return sol;
    if (aborted) break;
  }
  return null;
}

// Second pass: shorten an existing solution as the budget allows. Each failed
// attempt costs the remaining allowance for this cube, so the caller caps it.
function shortenCube(root: Cubie, best: number[]): number[] {
  const lb = lowerBound(root);
  let target = best.length - 1;
  while (target >= lb && nodes < nodeLimit) {
    const sol = searchLen(root, target);
    if (sol) {
      best = sol;
      target = best.length - 1;
    } else {
      break;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main: read the set, solve each cube, write the answers.
// ---------------------------------------------------------------------------

// Total node budget for the whole set, sized from measured throughput (~6.5M
// nodes/s after the typed-array move tables) so the run lands near 15-20 s on
// this machine (well inside the 60 s wall). Split into a first pass (secure a
// solution for every cube) and a shortening pass.
const TOTAL_NODE_BUDGET = 120000000;
const FIRST_PASS_BUDGET = 80000000;
// A single cube may take this much of the first-pass pool; 2M per remaining
// cube is always reserved so no cube is starved outright.
const FIRST_PASS_CAP = 18000000;
const FIRST_PASS_RESERVE = 2000000;

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const ids = ["i001", "i002", "i003", "i004", "i005", "i006", "i007", "i008", "i009", "i010"];
  const roots: Cubie[] = [];
  for (const id of ids) {
    const text = fs.readFileSync(path.join(inputDir, id, "cube.txt"), "utf8").trim();
    const facelets = text.split("");
    if (facelets.length !== 54) throw new Error(id + ": bad cube.txt length " + facelets.length);
    roots.push(faceletsToCubie(facelets));
  }
  const solutions: (number[] | null)[] = new Array(ids.length).fill(null);
  // Pass 1: secure a solution for every cube. A hard cube may take up to the
  // cap; unused budget rolls forward, and 2M per remaining cube is reserved.
  for (let idx = 0; idx < ids.length; idx++) {
    const poolLeft = FIRST_PASS_BUDGET - nodes;
    const reserve = FIRST_PASS_RESERVE * (ids.length - idx - 1);
    const cap = Math.min(FIRST_PASS_CAP, Math.max(poolLeft - reserve, FIRST_PASS_RESERVE));
    nodeLimit = nodes + Math.max(cap, 1000000);
    let moves = solveCubeFirst(roots[idx]);
    if (!moves) {
      // Safety net: spend an emergency slice at a longer length so the instance
      // is still answered (an unanswered instance forfeits any reward).
      nodeLimit = nodes + 4000000;
      for (const L of [24, 25, 26]) {
        moves = searchLen(roots[idx], L);
        if (moves) break;
      }
    }
    if (!moves) throw new Error(ids[idx] + ": no solution found");
    solutions[idx] = moves;
  }
  // Pass 2: shorten, longest solutions first, sharing what is left.
  const order = ids.map((_, i) => i).sort((a, b) => (solutions[b] as number[]).length - (solutions[a] as number[]).length);
  for (let k = 0; k < order.length; k++) {
    const idx = order[k];
    const remaining = TOTAL_NODE_BUDGET - nodes;
    if (remaining <= 0) break;
    const share = Math.floor(remaining / (order.length - k));
    nodeLimit = nodes + share;
    solutions[idx] = shortenCube(roots[idx], solutions[idx] as number[]);
  }
  for (let idx = 0; idx < ids.length; idx++) {
    const moves = solutions[idx] as number[];
    const outDir = path.join(outputDir, ids[idx]);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "solution.txt"), moves.map((m) => MOVE_NAME[m]).join(" ") + "\n", { mode: 0o644 });
  }
}

main();
