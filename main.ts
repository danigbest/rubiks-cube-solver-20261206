// main.ts — Rubik's Cube solver: two-phase search (Kociemba-style), written fresh in this session.
// Node 22, zero dependencies. Reads $MAKEFUN_INPUT_DIR/<id>/cube.txt (default /input), writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output).
// Deterministic: every search limit is a node count; no clock, no randomness, no environment.
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

// ---------------- moves ----------------
// Facelet indices, Kociemba order: U 0..8, R 9..17, F 18..26, D 27..35, L 36..44, B 45..53.
export const MOVE_NAMES = ["U", "U2", "U'", "R", "R2", "R'", "F", "F2", "F'", "D", "D2", "D'", "L", "L2", "L'", "B", "B2", "B'"];
export const MOVE_FACE = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
export const MOVE_AXIS = [0, 0, 0, 1, 1, 1, 2, 2, 2, 0, 0, 0, 1, 1, 1, 2, 2, 2];
// Phase-2 moves only: U,U2,U',D,D2,D',R2,L2,F2,B2 (quarter turns on U/D, half turns elsewhere).
export const PHASE2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Clockwise quarter-turn of each face, as [from, to] sticker pairs (8 face stickers + 12 ring).
const CW_PAIRS: number[][][] = [
  [[0, 2], [2, 8], [8, 6], [6, 0], [1, 5], [5, 7], [7, 3], [3, 1], [18, 36], [19, 37], [20, 38], [36, 45], [37, 46], [38, 47], [45, 9], [46, 10], [47, 11], [9, 18], [10, 19], [11, 20]],
  [[9, 11], [11, 17], [17, 15], [15, 9], [10, 14], [14, 16], [16, 12], [12, 10], [2, 51], [5, 48], [8, 45], [45, 35], [48, 32], [51, 29], [29, 20], [32, 23], [35, 26], [20, 2], [23, 5], [26, 8]],
  [[18, 20], [20, 26], [26, 24], [24, 18], [19, 23], [23, 25], [25, 21], [21, 19], [6, 9], [7, 12], [8, 15], [9, 29], [12, 28], [15, 27], [27, 38], [28, 41], [29, 44], [38, 8], [41, 7], [44, 6]],
  [[27, 29], [29, 35], [35, 33], [33, 27], [28, 32], [32, 34], [34, 30], [30, 28], [24, 15], [25, 16], [26, 17], [15, 51], [16, 52], [17, 53], [51, 42], [52, 43], [53, 44], [42, 24], [43, 25], [44, 26]],
  [[36, 38], [38, 44], [44, 42], [42, 36], [37, 41], [41, 43], [43, 39], [39, 37], [0, 18], [3, 21], [6, 24], [18, 27], [21, 30], [24, 33], [27, 53], [30, 50], [33, 47], [47, 6], [50, 3], [53, 0]],
  [[45, 47], [47, 53], [53, 51], [51, 45], [46, 50], [50, 52], [52, 48], [48, 46], [0, 42], [1, 39], [2, 36], [36, 33], [39, 34], [42, 35], [33, 17], [34, 14], [35, 11], [11, 0], [14, 1], [17, 2]],
];

function composePerm(a: Uint8Array, b: Uint8Array): Uint8Array {
  const r = new Uint8Array(54); // apply a, then b: r[i] = b[a[i]]
  for (let i = 0; i < 54; i++) r[i] = b[a[i]];
  return r;
}

export const FACE_PERM: Uint8Array[] = CW_PAIRS.map((pairs) => {
  const p = new Uint8Array(54);
  for (let i = 0; i < 54; i++) p[i] = i;
  for (const [s, d] of pairs) p[s] = d;
  return p;
});

// MOVE_PERM[m]: old-index -> new-index facelet map for move m (cw, cw2, ccw per face).
export const MOVE_PERM: Uint8Array[] = [];
for (let f = 0; f < 6; f++) {
  const cw = FACE_PERM[f];
  const cw2 = composePerm(cw, cw);
  MOVE_PERM.push(cw, cw2, composePerm(cw2, cw));
}

export function applyFaceletPerm(state: Uint8Array, perm: Uint8Array): Uint8Array {
  const out = new Uint8Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = state[i];
  return out;
}

// ---------------- cubie layout ----------------
// Corner positions: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB. Each triple lists the
// U/D facelet first, then the other two facelets in clockwise order as seen from
// outside that corner (so orientation is a cyclic shift along the triple).
export const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
// Edge positions: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR. The first facelet is
// the U/D one, or the F/B one for the four middle edges.
export const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];

// Which home corner / edge each facelet sticker belongs to.
const cornerOfSticker = new Int8Array(54).fill(-1);
const edgeOfSticker = new Int8Array(54).fill(-1);
for (let c = 0; c < 8; c++) for (const f of CORNER_FACELETS[c]) cornerOfSticker[f] = c;
for (let e = 0; e < 12; e++) for (const f of EDGE_FACELETS[e]) edgeOfSticker[f] = e;

// Cubie move tables, derived at startup by applying each facelet move to a solved,
// sticker-labelled cube and reading off where every cubie goes and how it twists.
//   newCp[i] = oldCp[CP_MOVE[m][i]];  newCo[i] = (oldCo[CP_MOVE[m][i]] + CO_DELTA[m][i]) % 3
//   newEp[i] = oldEp[EP_MOVE[m][i]];  newEo[i] = (oldEo[EP_MOVE[m][i]] + EO_DELTA[m][i]) % 2
export const CP_MOVE: number[][] = [];
export const CO_DELTA: number[][] = [];
export const EP_MOVE: number[][] = [];
export const EO_DELTA: number[][] = [];
{
  const solved = new Uint8Array(54);
  for (let i = 0; i < 54; i++) solved[i] = i;
  for (let m = 0; m < 18; m++) {
    const after = applyFaceletPerm(solved, MOVE_PERM[m]);
    const cp: number[] = new Array(8);
    const co: number[] = new Array(8);
    for (let pos = 0; pos < 8; pos++) {
      const t = CORNER_FACELETS[pos];
      const home = cornerOfSticker[after[t[0]]];
      cp[pos] = home;
      const primary = CORNER_FACELETS[home][0]; // this cubie's U/D sticker
      co[pos] = after[t[1]] === primary ? 1 : after[t[2]] === primary ? 2 : 0;
    }
    const ep: number[] = new Array(12);
    const eo: number[] = new Array(12);
    for (let pos = 0; pos < 12; pos++) {
      const p = EDGE_FACELETS[pos];
      const home = edgeOfSticker[after[p[0]]];
      ep[pos] = home;
      const primary = EDGE_FACELETS[home][0];
      eo[pos] = after[p[0]] === primary ? 0 : 1;
    }
    CP_MOVE.push(cp); CO_DELTA.push(co); EP_MOVE.push(ep); EO_DELTA.push(eo);
  }
}

export type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

export function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

export function applyCubieMove(st: Cubie, m: number): Cubie {
  const cpm = CP_MOVE[m], com = CO_DELTA[m], epm = EP_MOVE[m], eom = EO_DELTA[m];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = st.cp[cpm[i]]; co[i] = (st.co[cpm[i]] + com[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = st.ep[epm[i]]; eo[i] = (st.eo[epm[i]] + eom[i]) & 1; }
  return { cp, co, ep, eo };
}

// Facelet colours: 0=U, 1=R, 2=F, 3=D, 4=L, 5=B. Solved facelet i has colour (i/9)|0.
export function cubieToFacelets(st: Cubie): Uint8Array {
  const out = new Uint8Array(54);
  out[4] = 0; out[13] = 1; out[22] = 2; out[31] = 3; out[40] = 4; out[49] = 5; // centres
  for (let pos = 0; pos < 8; pos++) {
    const home = st.cp[pos];
    const t = CORNER_FACELETS[pos];
    const c0 = (CORNER_FACELETS[home][0] / 9) | 0;
    const c1 = (CORNER_FACELETS[home][1] / 9) | 0;
    const c2 = (CORNER_FACELETS[home][2] / 9) | 0;
    const o = st.co[pos];
    out[t[o]] = c0; out[t[(o + 1) % 3]] = c1; out[t[(o + 2) % 3]] = c2;
  }
  for (let pos = 0; pos < 12; pos++) {
    const home = st.ep[pos];
    const p = EDGE_FACELETS[pos];
    const c0 = (EDGE_FACELETS[home][0] / 9) | 0;
    const c1 = (EDGE_FACELETS[home][1] / 9) | 0;
    const o = st.eo[pos];
    out[p[o]] = c0; out[p[1 - o]] = c1;
  }
  return out;
}

// Parse a 54-letter facelet string (U,R,F,D,L,B) into a cubie state.
const LETTER_TO_COLOR: Record<string, number> = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
export function faceletsToCubie(text: string): Cubie {
  const col = new Uint8Array(54);
  for (let i = 0; i < 54; i++) col[i] = LETTER_TO_COLOR[text[i]];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let pos = 0; pos < 8; pos++) {
    const t = CORNER_FACELETS[pos];
    const set = [col[t[0]], col[t[1]], col[t[2]]].sort((a, b) => a - b);
    const key = set[0] * 36 + set[1] * 6 + set[2];
    cp[pos] = CORNER_KEY_TO_HOME.get(key) as number;
    const ud = col[t[0]] === 0 || col[t[0]] === 3 ? 0 : col[t[1]] === 0 || col[t[1]] === 3 ? 1 : 2;
    co[pos] = ud;
  }
  for (let pos = 0; pos < 12; pos++) {
    const p = EDGE_FACELETS[pos];
    const a = col[p[0]], b = col[p[1]];
    const key = Math.min(a, b) * 6 + Math.max(a, b);
    ep[pos] = EDGE_KEY_TO_HOME.get(key) as number;
    // The cubie's primary colour is U/D for a U/D cubie, F/B for a middle cubie;
    // orientation is 0 when that sticker sits on the position's primary facelet.
    const home = ep[pos];
    const primary = home < 8 ? (a === 0 || a === 3 ? a : b) : (a === 2 || a === 5 ? a : b);
    eo[pos] = col[p[0]] === primary ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

// Colour-set -> home cubie lookups, built from the solved cube.
const CORNER_KEY_TO_HOME = new Map<number, number>();
const EDGE_KEY_TO_HOME = new Map<number, number>();
for (let c = 0; c < 8; c++) {
  const cols = CORNER_FACELETS[c].map((f) => (f / 9) | 0).sort((a, b) => a - b);
  CORNER_KEY_TO_HOME.set(cols[0] * 36 + cols[1] * 6 + cols[2], c);
}
for (let e = 0; e < 12; e++) {
  const cols = EDGE_FACELETS[e].map((f) => (f / 9) | 0).sort((a, b) => a - b);
  EDGE_KEY_TO_HOME.set(cols[0] * 6 + cols[1], e);
}

export function isSolvedCubie(st: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// ---------------- coordinates ----------------
export const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
export const POW3 = [1, 3, 9, 27, 81, 243, 729];
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(13).fill(0));
  BINOM[n][0] = 1;
  if (n > 0) BINOM[n][n] = 1;
  for (let k = 1; k < n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}

export function encodePerm8(a: number[]): number {
  let r = 0;
  for (let i = 0; i < 7; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (a[j] < a[i]) c++;
    r += c * FACT[7 - i];
  }
  return r;
}
export function decodePerm8(r: number, a: number[]): void {
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const idx = (r / f) | 0;
    a[i] = pool.splice(idx, 1)[0];
    r -= idx * f;
  }
}
export function encodePerm4(a: number[]): number {
  let r = 0;
  for (let i = 0; i < 3; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (a[j] < a[i]) c++;
    r += c * FACT[3 - i];
  }
  return r;
}
export function decodePerm4(r: number, a: number[]): void {
  const pool = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const idx = (r / f) | 0;
    a[i] = pool.splice(idx, 1)[0];
    r -= idx * f;
  }
}
export function encodeTwist(co: number[]): number {
  let r = 0;
  for (let i = 0; i < 7; i++) r += co[i] * POW3[i];
  return r;
}
export function decodeTwist(r: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = r % 3; s += co[i]; r = (r / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
}
export function encodeFlip(eo: number[]): number {
  let r = 0;
  for (let i = 0; i < 11; i++) r += eo[i] * (1 << i);
  return r;
}
export function decodeFlip(r: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = r & 1; s += eo[i]; r >>= 1; }
  eo[11] = s & 1;
}
// Slice coordinate: combinadic rank of the positions of the four middle edges (home 8..11),
// complemented so the solved state (edges at positions 8..11) has coordinate 0.
export function encodeSlice(ep: number[]): number {
  let r = 0, k = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (ep[pos] >= 8) { r += BINOM[pos][k + 1]; k++; }
  }
  return 494 - r;
}
export function decodeSlice(r: number, ep: number[]): void {
  const pos: number[] = new Array(4);
  let rem = 494 - r, upper = 11;
  for (let i = 3; i >= 0; i--) {
    let p = upper;
    while (p >= 0 && BINOM[p][i + 1] > rem) p--;
    pos[i] = p; rem -= BINOM[p][i + 1]; upper = p - 1;
  }
  let si = 0, ui = 0;
  for (let p = 0; p < 12; p++) {
    if (si < 4 && pos[si] === p) { ep[p] = 8 + si; si++; }
    else { ep[p] = ui; ui++; }
  }
}
export function encodeEdgePermUD(ep: number[]): number {
  return encodePerm8(ep.slice(0, 8));
}
export function encodeSlicePerm(ep: number[]): number {
  return encodePerm4([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}

// ---------------- coordinate move tables (built once at startup) ----------------
export let twistMove: Int32Array = new Int32Array(0);
export let flipMove: Int32Array = new Int32Array(0);
export let sliceMove: Int32Array = new Int32Array(0);
export let cornerPermMove: Int32Array = new Int32Array(0);
export let edgePermMove: Int32Array = new Int32Array(0);
export let slicePermMove: Int32Array = new Int32Array(0);

export function buildCoordMoveTables(): void {
  twistMove = new Int32Array(2187 * 18);
  flipMove = new Int32Array(2048 * 18);
  sliceMove = new Int32Array(495 * 18);
  const co = new Array(8), eo = new Array(12), ep = new Array(12), cp = new Array(8);
  for (let tw = 0; tw < 2187; tw++) {
    decodeTwist(tw, co);
    for (let m = 0; m < 18; m++) {
      const cpm = CP_MOVE[m], com = CO_DELTA[m];
      let r = 0;
      for (let i = 0; i < 7; i++) r += ((co[cpm[i]] + com[i]) % 3) * POW3[i];
      twistMove[tw * 18 + m] = r;
    }
  }
  for (let fl = 0; fl < 2048; fl++) {
    decodeFlip(fl, eo);
    for (let m = 0; m < 18; m++) {
      const epm = EP_MOVE[m], eom = EO_DELTA[m];
      let r = 0;
      for (let i = 0; i < 11; i++) r += ((eo[epm[i]] + eom[i]) & 1) << i;
      flipMove[fl * 18 + m] = r;
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    decodeSlice(sl, ep);
    for (let m = 0; m < 18; m++) {
      const epm = EP_MOVE[m];
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[epm[i]];
      sliceMove[sl * 18 + m] = encodeSlice(nep);
    }
  }
  cornerPermMove = new Int32Array(40320 * 10);
  edgePermMove = new Int32Array(40320 * 10);
  slicePermMove = new Int32Array(24 * 10);
  for (let p = 0; p < 40320; p++) {
    decodePerm8(p, cp);
    for (let o = 0; o < 10; o++) {
      const m = PHASE2[o];
      const cpm = CP_MOVE[m];
      const ncp = new Array(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[cpm[i]];
      cornerPermMove[p * 10 + o] = encodePerm8(ncp);
    }
    decodePerm8(p, cp); // reuse cp as the 8 UD-edge permutation
    for (let o = 0; o < 10; o++) {
      const m = PHASE2[o];
      const epm = EP_MOVE[m];
      const nep = new Array(8);
      for (let i = 0; i < 8; i++) nep[i] = cp[epm[i]];
      edgePermMove[p * 10 + o] = encodePerm8(nep);
    }
  }
  for (let p = 0; p < 24; p++) {
    const sp = new Array(4);
    decodePerm4(p, sp);
    for (let o = 0; o < 10; o++) {
      const m = PHASE2[o];
      const epm = EP_MOVE[m];
      const full = [0, 1, 2, 3, 4, 5, 6, 7, 8 + sp[0], 8 + sp[1], 8 + sp[2], 8 + sp[3]];
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = full[epm[i]];
      slicePermMove[p * 10 + o] = encodeSlicePerm(nep);
    }
  }
}

// ---------------- pruning tables (breadth-first search over coordinate pairs) ----------------
export let tsPrun: Int8Array = new Int8Array(0);
export let fsPrun: Int8Array = new Int8Array(0);
export let tfPrun: Int8Array = new Int8Array(0);
export let csPrun: Int8Array = new Int8Array(0);
export let esPrun: Int8Array = new Int8Array(0);

function bfs2(na: number, nb: number, nm: number, moveA: Int32Array, moveB: Int32Array): Int8Array {
  const N = na * nb;
  const tab = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  tab[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = tab[s] + 1;
    const a = (s / nb) | 0, b = s % nb;
    const baseA = a * nm, baseB = b * nm;
    for (let m = 0; m < nm; m++) {
      const ns = moveA[baseA + m] * nb + moveB[baseB + m];
      if (tab[ns] < 0) { tab[ns] = d; q[qt++] = ns; }
    }
  }
  return tab;
}

export function buildPruningTables(): void {
  tsPrun = bfs2(2187, 495, 18, twistMove, sliceMove);
  fsPrun = bfs2(2048, 495, 18, flipMove, sliceMove);
  tfPrun = bfs2(2187, 2048, 18, twistMove, flipMove);
  csPrun = bfs2(40320, 24, 10, cornerPermMove, slicePermMove);
  esPrun = bfs2(40320, 24, 10, edgePermMove, slicePermMove);
}

// ---------------- search ----------------
const PER_CUBE_BUDGET = 1500000; // search nodes per cube (deterministic budget, not time)
const P2_CALL_CAP = 120000; // nodes allowed for one phase-2 attempt at one G1 state
const MAX_D1 = 12; // phase-1 depth cap (the max phase-1 distance; exhaustive within it)
let nodeCount = 0;
let nodeBudget = 0;
let p2NodeLimit = 0;
let g1Count = 0;
let p2CappedCount = 0;
let bestMoves: number[] | null = null;
let bestLen = Infinity;
let maxTotalCap = 24;
let startCubie: Cubie = solvedCubie();

function moveAllowed(m: number, prev: number): boolean {
  if (prev < 0) return true;
  if (MOVE_FACE[m] === MOVE_FACE[prev]) return false;
  if (MOVE_AXIS[m] === MOVE_AXIS[prev] && MOVE_FACE[m] < MOVE_FACE[prev]) return false;
  return true;
}

function h1(twist: number, flip: number, slice: number): number {
  return Math.max(tsPrun[twist * 495 + slice], fsPrun[flip * 495 + slice], tfPrun[twist * 2048 + flip]);
}

// Depth-limited phase-2 DFS; returns true as soon as it finds a solution of length <= maxDepth.
function phase2DFS(cp: number, ep: number, sp: number, depth: number, maxDepth: number, seq: number[], d1: number): boolean {
  nodeCount++;
  if (nodeCount > nodeBudget || nodeCount > p2NodeLimit) return false;
  if (cp === 0 && ep === 0 && sp === 0) {
    const total = d1 + depth;
    if (total < bestLen) { bestLen = total; bestMoves = seq.slice(); }
    return true;
  }
  if (depth >= maxDepth) return false;
  if (d1 + depth + 1 >= bestLen) return false;
  const prev = seq.length > 0 ? seq[seq.length - 1] : -1;
  for (let o = 0; o < 10; o++) {
    const m = PHASE2[o];
    if (!moveAllowed(m, prev)) continue;
    const ncp = cornerPermMove[cp * 10 + o];
    const nep = edgePermMove[ep * 10 + o];
    const nsp = slicePermMove[sp * 10 + o];
    const ch = Math.max(csPrun[ncp * 24 + nsp], esPrun[nep * 24 + nsp]);
    if (depth + 1 + ch > maxDepth) continue;
    seq.push(m);
    if (phase2DFS(ncp, nep, nsp, depth + 1, maxDepth, seq, d1)) return true;
    seq.pop();
    if (nodeCount > nodeBudget || nodeCount > p2NodeLimit) return false;
  }
  return false;
}

// Phase 2 as iterative deepening: the first depth that yields a solution is the shortest
// phase-2 length for this G1 state.
function phase2IDA(cp: number, ep: number, sp: number, d1: number, maxD2: number, seq: number[]): void {
  const hh = Math.max(csPrun[cp * 24 + sp], esPrun[ep * 24 + sp]);
  if (hh > maxD2) return;
  p2NodeLimit = nodeCount + P2_CALL_CAP;
  const base = seq.length;
  for (let d = hh; d <= maxD2; d++) {
    if (d1 + d >= bestLen) return; // even this depth cannot improve the best total
    seq.length = base;
    if (phase2DFS(cp, ep, sp, 0, d, seq, d1)) return;
    if (nodeCount > nodeBudget) return;
    if (nodeCount > p2NodeLimit) { p2CappedCount++; return; }
  }
  seq.length = base;
}

function replayCubie(st: Cubie, seq: number[]): Cubie {
  let cur = st;
  for (const m of seq) cur = applyCubieMove(cur, m);
  return cur;
}

// Phase-1 DFS. At every G1 state reached, runs phase 2; keeps the shortest total found.
function phase1DFS(twist: number, flip: number, slice: number, depth: number, hh: number, seq: number[]): void {
  nodeCount++;
  if (nodeCount > nodeBudget) return;
  if (depth + hh > MAX_D1) return;
  if (depth + hh >= bestLen) return;
  if (twist === 0 && flip === 0 && slice === 0) {
    g1Count++;
    const maxTotal = bestLen === Infinity ? maxTotalCap : bestLen - 1;
    let maxD2 = maxTotal - depth;
    if (maxD2 > 18) maxD2 = 18;
    if (maxD2 >= 0) {
      const st = replayCubie(startCubie, seq);
      const cp = encodePerm8(st.cp);
      const ep = encodeEdgePermUD(st.ep);
      const sp = encodeSlicePerm(st.ep);
      const baseLen = seq.length;
      phase2IDA(cp, ep, sp, depth, maxD2, seq);
      seq.length = baseLen;
    }
    if (nodeCount > nodeBudget) return;
  }
  if (depth >= MAX_D1) return;
  const prev = seq.length > 0 ? seq[seq.length - 1] : -1;
  // Try the most promising moves first (smallest child h1): the deep stage is
  // budget-limited, so reaching good G1 states early matters more than move order.
  const cands: number[] = [];
  for (let m = 0; m < 18; m++) {
    if (!moveAllowed(m, prev)) continue;
    const ntw = twistMove[twist * 18 + m];
    const nfl = flipMove[flip * 18 + m];
    const nsl = sliceMove[slice * 18 + m];
    const ch = h1(ntw, nfl, nsl);
    if (depth + 1 + ch > MAX_D1) continue;
    if (depth + 1 + ch >= bestLen) continue;
    cands.push(m, ch, ntw, nfl, nsl);
  }
  // Insertion sort by child h1 (few candidates, stable order for determinism).
  for (let i = 5; i < cands.length; i += 5) {
    const m = cands[i], ch = cands[i + 1], a = cands[i + 2], b = cands[i + 3], c = cands[i + 4];
    let j = i - 5;
    while (j >= 0 && cands[j + 1] > ch) {
      cands[j + 5] = cands[j]; cands[j + 6] = cands[j + 1]; cands[j + 7] = cands[j + 2];
      cands[j + 8] = cands[j + 3]; cands[j + 9] = cands[j + 4];
      j -= 5;
    }
    cands[j + 5] = m; cands[j + 6] = ch; cands[j + 7] = a; cands[j + 8] = b; cands[j + 9] = c;
  }
  for (let i = 0; i < cands.length; i += 5) {
    const m = cands[i], ch = cands[i + 1], ntw = cands[i + 2], nfl = cands[i + 3], nsl = cands[i + 4];
    seq.push(m);
    phase1DFS(ntw, nfl, nsl, depth + 1, ch, seq);
    seq.pop();
    if (nodeCount > nodeBudget) return;
  }
}

// Inverse of a cubie state: cp' = cp^-1, co'[cp[i]] = (-co[i]) mod 3,
// ep' = ep^-1, eo'[ep[i]] = eo[i].
export function invertCubie(st: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[st.cp[i]] = i; co[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[st.ep[i]] = i; eo[st.ep[i]] = st.eo[i]; }
  return { cp, co, ep, eo };
}

// Inverse of a move sequence: reverse order, invert each move
// (clockwise <-> counter-clockwise, double stays double).
export function invertMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const p = m % 3;
    out.push((m - p) + (p === 0 ? 2 : p === 1 ? 1 : 0));
  }
  return out;
}

function solveOne(st: Cubie, cap: number): number[] | null {
  startCubie = st;
  if (isSolvedCubie(st)) return [];
  nodeCount = 0;
  g1Count = 0;
  p2CappedCount = 0;
  bestMoves = null;
  bestLen = Infinity;
  maxTotalCap = cap;
  nodeBudget = PER_CUBE_BUDGET;
  phase1DFS(encodeTwist(st.co), encodeFlip(st.eo), encodeSlice(st.ep), 0,
    h1(encodeTwist(st.co), encodeFlip(st.eo), encodeSlice(st.ep)), []);
  return bestMoves;
}

// Solves the cube and also its inverse (the two-phase decomposition aligns
// differently, so the inverse search sometimes finds a shorter solution).
export function solveCube(text: string): number[] {
  const st = faceletsToCubie(text);
  const fwd = solveOne(st, 24);
  const invSol = solveOne(invertCubie(st), 24);
  let best: number[] | null = fwd;
  if (invSol && (!best || invSol.length < best.length)) best = invertMoves(invSol);
  if (!best) best = solveOne(st, 30); // fallback: allow longer totals
  if (!best) return []; // unreachable in practice; keeps the answer file well-formed
  return best;
}

export function verifySolution(text: string, moves: number[]): boolean {
  const col = new Uint8Array(54);
  for (let i = 0; i < 54; i++) col[i] = LETTER_TO_COLOR[text[i]];
  let cur = col;
  for (const m of moves) cur = applyFaceletPerm(cur, MOVE_PERM[m]);
  for (let f = 0; f < 6; f++) for (let i = 0; i < 9; i++) if (cur[f * 9 + i] !== f) return false;
  return true;
}

// ---------------- driver ----------------
const IDS = ["i001", "i002", "i003", "i004", "i005", "i006", "i007", "i008", "i009", "i010"];

export function main(): void {
  // The harness sets MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (process driver);
  // the server sandbox mounts /input and /output. Default to the sandbox paths.
  const I = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  buildCoordMoveTables();
  buildPruningTables();
  for (const id of IDS) {
    const text = fs.readFileSync(`${I}/${id}/cube.txt`, "utf8").trim();
    const moves = solveCube(text);
    const ok = verifySolution(text, moves);
    fs.mkdirSync(`${O}/${id}`, { recursive: true });
    fs.writeFileSync(`${O}/${id}/solution.txt`, moves.map((m) => MOVE_NAMES[m]).join(" "));
    console.error(`${id}: ${moves.length} moves, nodes=${nodeCount}, g1=${g1Count}, p2capped=${p2CappedCount}, verified=${ok}`);
  }
}

// ---------------- self-test (node main.ts --selftest) ----------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function selfTest(): void {
  const assert = (cond: boolean, msg: string): void => {
    if (!cond) { console.error(`SELFTEST FAIL: ${msg}`); process.exit(1); }
  };
  // 1. Facelet moves: x4 = identity, cw + ccw = identity.
  for (let f = 0; f < 6; f++) {
    const p = FACE_PERM[f];
    const q = composePerm(composePerm(composePerm(p, p), p), p);
    for (let i = 0; i < 54; i++) assert(q[i] === i, `face ${f} x4 != identity`);
    const id = composePerm(p, MOVE_PERM[f * 3 + 2]);
    for (let i = 0; i < 54; i++) assert(id[i] === i, `face ${f} cw+ccw != identity`);
  }
  // 2. Cubie <-> facelet consistency on random cubes.
  const rnd = mulberry32(12345);
  for (let t = 0; t < 200; t++) {
    let st = solvedCubie();
    const fl = new Uint8Array(54);
    for (let i = 0; i < 54; i++) fl[i] = i;
    let cur = fl;
    const n = 5 + ((rnd() * 20) | 0);
    for (let k = 0; k < n; k++) {
      const m = (rnd() * 18) | 0;
      st = applyCubieMove(st, m);
      cur = applyFaceletPerm(cur, MOVE_PERM[m]);
    }
    const back = cubieToFacelets(st);
    for (let i = 0; i < 54; i++) assert(back[i] === ((cur[i] / 9) | 0), `cubie/facelet mismatch trial ${t} facelet ${i}`);
    const text = Array.from(back, (c) => "URFDLB"[c]).join("");
    const st2 = faceletsToCubie(text);
    const back2 = cubieToFacelets(st2);
    for (let i = 0; i < 54; i++) assert(back2[i] === back[i], `parse roundtrip mismatch trial ${t}`);
    const cp2 = new Array(8); decodePerm8(encodePerm8(st.cp), cp2);
    for (let i = 0; i < 8; i++) assert(cp2[i] === st.cp[i], `corner perm roundtrip trial ${t}`);
    const co2 = new Array(8); decodeTwist(encodeTwist(st.co), co2);
    for (let i = 0; i < 8; i++) assert(co2[i] === st.co[i], `twist roundtrip trial ${t}`);
    const eo2 = new Array(12); decodeFlip(encodeFlip(st.eo), eo2);
    for (let i = 0; i < 12; i++) assert(eo2[i] === st.eo[i], `flip roundtrip trial ${t}`);
    const ep2 = new Array(12); decodeSlice(encodeSlice(st.ep), ep2);
    for (let i = 0; i < 12; i++) assert((ep2[i] >= 8) === (st.ep[i] >= 8), `slice roundtrip trial ${t}`);
    // Slice-perm roundtrip is only meaningful in G1 (slice edges at positions 8..11).
    if (st.ep[8] >= 8 && st.ep[9] >= 8 && st.ep[10] >= 8 && st.ep[11] >= 8) {
      const sp2 = new Array(4); decodePerm4(encodeSlicePerm(st.ep), sp2);
      for (let i = 0; i < 4; i++) assert(sp2[i] === st.ep[8 + i] - 8, `slice perm roundtrip trial ${t}`);
    }
  }
  // Slice-perm / phase-2 coordinate roundtrips on genuine G1 states (phase-2 moves only).
  for (let t = 0; t < 200; t++) {
    let st = solvedCubie();
    const n = 5 + ((rnd() * 20) | 0);
    for (let k = 0; k < n; k++) st = applyCubieMove(st, PHASE2[(rnd() * 10) | 0]);
    assert(st.ep[8] >= 8 && st.ep[9] >= 8 && st.ep[10] >= 8 && st.ep[11] >= 8, `G1 state trial ${t}`);
    const sp2 = new Array(4); decodePerm4(encodeSlicePerm(st.ep), sp2);
    for (let i = 0; i < 4; i++) assert(sp2[i] === st.ep[8 + i] - 8, `slice perm roundtrip G1 trial ${t}`);
    const cp2 = new Array(8); decodePerm8(encodePerm8(st.cp), cp2);
    for (let i = 0; i < 8; i++) assert(cp2[i] === st.cp[i], `corner perm roundtrip G1 trial ${t}`);
    const epU = new Array(8); decodePerm8(encodeEdgePermUD(st.ep), epU);
    for (let i = 0; i < 8; i++) assert(epU[i] === st.ep[i], `edge perm roundtrip G1 trial ${t}`);
  }
  // 3. Coordinate move tables agree with cubie-level application.
  buildCoordMoveTables();
  for (let t = 0; t < 500; t++) {
    const m = (rnd() * 18) | 0;
    const tw = (rnd() * 2187) | 0;
    const co = new Array(8); decodeTwist(tw, co);
    let r = 0;
    for (let i = 0; i < 7; i++) r += ((co[CP_MOVE[m][i]] + CO_DELTA[m][i]) % 3) * POW3[i];
    assert(twistMove[tw * 18 + m] === r, `twistMove mismatch trial ${t}`);
    const fl = (rnd() * 2048) | 0;
    const eo = new Array(12); decodeFlip(fl, eo);
    r = 0;
    for (let i = 0; i < 11; i++) r += ((eo[EP_MOVE[m][i]] + EO_DELTA[m][i]) & 1) << i;
    assert(flipMove[fl * 18 + m] === r, `flipMove mismatch trial ${t}`);
    const sl = (rnd() * 495) | 0;
    const ep = new Array(12); decodeSlice(sl, ep);
    const nep = new Array(12);
    for (let i = 0; i < 12; i++) nep[i] = ep[EP_MOVE[m][i]];
    assert(sliceMove[sl * 18 + m] === encodeSlice(nep), `sliceMove mismatch trial ${t}`);
  }
  for (let t = 0; t < 300; t++) {
    const o = (rnd() * 10) | 0;
    const m = PHASE2[o];
    const p = (rnd() * 40320) | 0;
    const cp = new Array(8); decodePerm8(p, cp);
    const ncp = new Array(8);
    for (let i = 0; i < 8; i++) ncp[i] = cp[CP_MOVE[m][i]];
    assert(cornerPermMove[p * 10 + o] === encodePerm8(ncp), `cornerPermMove mismatch trial ${t}`);
    const nep = new Array(8);
    for (let i = 0; i < 8; i++) nep[i] = cp[EP_MOVE[m][i]];
    assert(edgePermMove[p * 10 + o] === encodePerm8(nep), `edgePermMove mismatch trial ${t}`);
  }
  // 4. Pruning tables: build and report unreachable states (must be 0 for phase 1).
  buildPruningTables();
  const unreached = (tab: Int8Array): number => {
    let c = 0;
    for (let i = 0; i < tab.length; i++) if (tab[i] < 0) c++;
    return c;
  };
  console.error(`unreached ts=${unreached(tsPrun)} fs=${unreached(fsPrun)} tf=${unreached(tfPrun)} cs=${unreached(csPrun)} es=${unreached(esPrun)}`);
  assert(unreached(tsPrun) === 0 && unreached(fsPrun) === 0 && unreached(tfPrun) === 0, "phase-1 tables must be fully reachable");
  console.error("SELFTEST OK");
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (invoked === import.meta.url) {
  if (process.argv.includes("--selftest")) selfTest();
  else main();
}
