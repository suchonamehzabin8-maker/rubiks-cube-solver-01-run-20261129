// Rubik's cube solver — two-phase (Kociemba) with strengthened phase-2 pruning.
// Written fresh in this session. Cube model (cubie tables) derived from 3D geometry
// by /tmp/rubiks/derive.mjs and verified against the kit checker's move behaviour.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
const FACES = 'URFDLB';
// BASIC: the six face turns as cubie permutations/orientation changes.
// cp/co for corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; ep/eo for edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR. new[to] = old[BASIC.cp[to]] etc.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function applyFace(cube, face) {
  const m = BASIC[face];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = m.cp[to]; ncp[to] = cube.cp[f]; nco[to] = (cube.co[f] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = m.ep[to]; nep[to] = cube.ep[f]; neo[to] = (cube.eo[f] + m.eo[to]) % 2; }
  cube.cp = ncp; cube.co = nco; cube.ep = nep; cube.eo = neo;
}
function applyMove(cube, m) {
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) applyFace(cube, face);
}
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function fromFacelets(s) {
  const c = solvedCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function Cnk(n, k) {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
function rotateLeft(a, l, r) { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; }
function rotateRight(a, l, r) { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; }
function lehmer(perm) {
  let idx = 0;
  const n = perm.length;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) c++; idx = idx * (n - i) + c; }
  return idx;
}
function unlehmer(idx, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const out = [];
  for (let i = n; i >= 1; i--) { const f = FACT[i - 1]; const q = (idx / f) | 0; idx %= f; out.push(avail.splice(q, 1)[0]); }
  return out;
}
// Permutation-index coordinates (Kociemba): index = a * maxB + b where a is the
// combination (which positions the tracked cubies occupy) and b the permutation.
// get/set are exact inverses; `fromEnd` selects the scan direction (FRtoBR).
function permIndexGet(perm, start, end, fromEnd) {
  const maxOur = end - start, maxAll = perm.length - 1, maxB = FACT[maxOur + 1];
  const our = new Array(maxOur + 1).fill(-1);
  let a = 0, b = 0, x = 0;
  if (fromEnd) {
    for (let j = maxAll; j >= 0; j--) if (start <= perm[j] && perm[j] <= end) { a += Cnk(maxAll - j, x + 1); our[maxOur - x] = perm[j]; x++; }
  } else {
    for (let j = 0; j <= maxAll; j++) if (start <= perm[j] && perm[j] <= end) { a += Cnk(j, x + 1); our[x] = perm[j]; x++; }
  }
  for (let j = maxOur; j >= 0; j--) { let k = 0; while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; } b = (j + 1) * b + k; }
  return a * maxB + b;
}
function permIndexSet(perm, start, end, fromEnd, index) {
  const maxOur = end - start, maxAll = perm.length - 1, maxB = FACT[maxOur + 1];
  const our = []; for (let i = 0; i <= maxOur; i++) our.push(i + start);
  let b = index % maxB, a = (index / maxB) | 0;
  for (let j = 1; j <= maxOur; j++) { let k = b % (j + 1); b = (b / (j + 1)) | 0; while (k-- > 0) rotateRight(our, 0, j); }
  for (let i = 0; i <= maxAll; i++) perm[i] = -1;
  let x = maxOur;
  if (fromEnd) {
    for (let j = 0; j <= maxAll; j++) { const c = Cnk(maxAll - j, x + 1); if (a - c >= 0) { perm[j] = our[maxOur - x]; a -= c; x--; } }
  } else {
    for (let j = maxAll; j >= 0; j--) { const c = Cnk(j, x + 1); if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; } }
  }
  return perm;
}
// Coordinates (getters) on a cubie cube.
const coord = {
  flip: (c) => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; },
  twist: (c) => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; },
  FRtoBR: (c) => permIndexGet(c.ep, 8, 11, true),
  URFtoDLF: (c) => permIndexGet(c.cp, 0, 5, false),
  URtoDF: (c) => permIndexGet(c.ep, 0, 5, false),
  URtoUL: (c) => permIndexGet(c.ep, 0, 2, false),
  UBtoDF: (c) => permIndexGet(c.ep, 3, 5, false),
  CP: (c) => lehmer(c.cp),
  EPud: (c) => lehmer(c.ep.slice(0, 8)),
  slice: (c) => lehmer(c.ep.slice(8, 12).map((e) => e - 8)),
};
function parityOf(c) { let s = 0; for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++; return s % 2; }
// Coordinate setters: place a cube at the given coordinate value (other cubies in
// identity order, so the cube is a full legal cube). Used only to build move tables.
function setCoord(cube, name, index) {
  const c = cube;
  if (name === 'flip') {
    let v = index, parity = 0;
    for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
    c.eo[11] = (2 - (parity % 2)) % 2;
  } else if (name === 'twist') {
    let v = index, parity = 0;
    for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
    c.co[7] = (3 - (parity % 3)) % 3;
  } else if (name === 'FRtoBR') {
    permIndexSet(c.ep, 8, 11, true, index);
    const rest = [0, 1, 2, 3, 4, 5, 6, 7].filter((e) => !c.ep.includes(e));
    let k = 0; for (let i = 0; i < 12; i++) if (c.ep[i] === -1) c.ep[i] = rest[k++];
  } else if (name === 'URFtoDLF') {
    permIndexSet(c.cp, 0, 5, false, index);
    const rest = [6, 7].filter((e) => !c.cp.includes(e));
    let k = 0; for (let i = 0; i < 8; i++) if (c.cp[i] === -1) c.cp[i] = rest[k++];
  } else if (name === 'URtoDF') {
    permIndexSet(c.ep, 0, 5, false, index);
    const rest = [6, 7, 8, 9, 10, 11].filter((e) => !c.ep.includes(e));
    let k = 0; for (let i = 0; i < 12; i++) if (c.ep[i] === -1) c.ep[i] = rest[k++];
  } else if (name === 'URtoUL') {
    permIndexSet(c.ep, 0, 2, false, index);
    const rest = [3, 4, 5, 6, 7, 8, 9, 10, 11].filter((e) => !c.ep.includes(e));
    let k = 0; for (let i = 0; i < 12; i++) if (c.ep[i] === -1) c.ep[i] = rest[k++];
  } else if (name === 'UBtoDF') {
    permIndexSet(c.ep, 3, 5, false, index);
    const rest = [0, 1, 2, 6, 7, 8, 9, 10, 11].filter((e) => !c.ep.includes(e));
    let k = 0; for (let i = 0; i < 12; i++) if (c.ep[i] === -1) c.ep[i] = rest[k++];
  } else if (name === 'CP') {
    c.cp = unlehmer(index, 8);
  } else if (name === 'EPud') {
    const u = unlehmer(index, 8);
    for (let i = 0; i < 8; i++) c.ep[i] = u[i];
  } else if (name === 'slice') {
    const u = unlehmer(index, 4);
    for (let i = 0; i < 4; i++) c.ep[8 + i] = u[i] + 8;
  }
  return c;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880, N_SLICE1 = 495, N_SLICE2 = 24;
const N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

const T = {};
const IDX2 = new Array(18).fill(-1);
MOVES2.forEach((m, j) => { IDX2[m] = j; });
function buildMoveTable(name, size, moves) {
  const tab = new Int32Array(size * moves.length);
  const get = coord[name];
  const movePos = new Map();
  moves.forEach((m, j) => movePos.set(m, j));
  for (let i = 0; i < size; i++) {
    const cube = solvedCube();
    setCoord(cube, name, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        applyFace(cube, f);
        const j = movePos.get(f * 3 + k);
        if (j !== undefined) tab[i * moves.length + j] = get(cube);
      }
      applyFace(cube, f); // fourth turn restores the set state
    }
  }
  return tab;
}
function bfsPrune(size, nmoves, next) {
  const tab = new Uint8Array(size).fill(255);
  tab[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (tab[i] !== depth) continue;
      for (let m = 0; m < nmoves; m++) {
        const j = next(i, m);
        if (tab[j] === 255) { tab[j] = depth + 1; done++; }
      }
    }
  }
  return tab;
}
function initTables() {
  if (T.ready) return;
  const ALL18 = Array.from({ length: 18 }, (_, m) => m);
  T.twist = buildMoveTable('twist', N_TWIST, ALL18);
  T.flip = buildMoveTable('flip', N_FLIP, ALL18);
  T.FRtoBR = buildMoveTable('FRtoBR', N_FRtoBR, ALL18);
  T.URFtoDLF = buildMoveTable('URFtoDLF', N_URFtoDLF, ALL18);
  T.URtoDF = buildMoveTable('URtoDF', N_URtoDF, ALL18);
  T.URtoUL = buildMoveTable('URtoUL', N_URtoUL, ALL18);
  T.UBtoDF = buildMoveTable('UBtoDF', N_UBtoDF, ALL18);
  T.CP2 = buildMoveTable('CP', 40320, MOVES2);
  T.EPud2 = buildMoveTable('EPud', 40320, MOVES2);
  T.slice2 = buildMoveTable('slice', 24, MOVES2);
  // merge URtoUL x UBtoDF -> URtoDF (valid on G1 positions, where both are < 336)
  T.merge = new Int32Array(336 * 336);
  {
    const epA = new Array(12), epB = new Array(12);
    for (let x = 0; x < 336; x++) {
      for (let y = 0; y < 336; y++) {
        permIndexSet(epA, 0, 2, false, x);
        permIndexSet(epB, 3, 5, false, y);
        const ep = epB.slice();
        let clash = false;
        for (let i = 0; i < 12; i++) {
          if (epA[i] !== -1) { if (ep[i] !== -1) { clash = true; break; } ep[i] = epA[i]; }
        }
        let v = -1;
        if (!clash) {
          const rest = [6, 7, 8, 9, 10, 11].filter((e) => !ep.includes(e));
          let k = 0;
          for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = rest[k++];
          const c = solvedCube(); c.ep = ep; v = coord.URtoDF(c);
        }
        T.merge[x * 336 + y] = v;
      }
    }
  }
  // phase-1 pruning: slice x flip, slice x twist
  T.sliceFlip = bfsPrune(N_SLICE1 * N_FLIP, 18, (i, m) => {
    const slice = i % N_SLICE1, flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceTwist = bfsPrune(N_SLICE1 * N_TWIST, 18, (i, m) => {
    const slice = i % N_SLICE1, twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  // phase-2 pruning: (URtoDF, slice, parity) and (URFtoDLF, slice, parity).
  // Here `slice` is the E-slice permutation (FRtoBR % 24, 0..23): feeding it to the
  // FRtoBR move table as a coordinate with slice-part 0 returns the new slice part.
  const p2next = (coordTab) => (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    return (coordTab[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  };
  const p2udf = p2next(T.URtoDF), p2urf = p2next(T.URFtoDLF);
  T.sliceURtoDFParity = bfsPrune(N_SLICE2 * N_URtoDF * 2, 10, (i, j) => p2udf(i, MOVES2[j]));
  T.sliceURFtoDLFParity = bfsPrune(N_SLICE2 * N_URFtoDLF * 2, 10, (i, j) => p2urf(i, MOVES2[j]));
  // stronger phase-2 pruning: (corner perm, slice) and (UD-edge perm, slice)
  const p2next2 = (coordTab) => (i, j) => {
    const slice = i % 24, c = (i / 24) | 0;
    return coordTab[c * 10 + j] * 24 + T.slice2[slice * 10 + j];
  };
  T.cpSlice = bfsPrune(40320 * 24, 10, p2next2(T.CP2));
  T.epudSlice = bfsPrune(40320 * 24, 10, p2next2(T.EPud2));
  T.ready = true;
}

// ---------------------------------------------------------------- search
const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
function dist2(urtodf, urftodlf, frtobr, parity, cp, epud, slice) {
  const a = T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity];
  const b = T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity];
  const c = T.cpSlice[cp * 24 + slice];
  const d = T.epudSlice[epud * 24 + slice];
  return Math.max(a, b, c, d);
}
function dist2old(urtodf, urftodlf, frtobr, parity) {
  return Math.max(
    T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
    T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);
}

// Solve one cube. Node budgets only (deterministic, never the clock).
// Returns an array of move numbers, or null.
function solveCube(cube, opts = {}) {
  initTables();
  const nodeBudget = opts.nodes ?? 15000000;   // total search nodes for this cube
  const p1Budget = opts.p1nodes ?? 5000000;    // phase-1 enumeration nodes
  const p2Cap = opts.p2cap ?? 1500000;         // nodes per phase-2 attempt
  const d1max = opts.d1max ?? 12;
  const flip0 = coord.flip(cube), twist0 = coord.twist(cube);
  const frtobr0 = coord.FRtoBR(cube), slice0 = (frtobr0 / 24) | 0;
  const urftodlf0 = coord.URFtoDLF(cube), urtoul0 = coord.URtoUL(cube), ubtodf0 = coord.UBtoDF(cube);
  const parity0 = parityOf(cube);
  let spent = 0;
  let best = null, bestLen = 23; // we accept solutions up to 22 moves

  // ---- phase 1: enumerate solutions to the G1 subgroup, collect candidates
  const cands = [];
  const path = new Int8Array(32);
  let p1nodes = 0, p1stop = false;
  function phase1(depth, togo, flip, twist, slice, urftodlf, frtobr, parity, urtoul, ubtodf, last) {
    if (++p1nodes > p1Budget || ++spent > nodeBudget) { p1stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0) {
        const urtodf = T.merge[urtoul * 336 + ubtodf];
        if (urtodf >= 0) {
          const d2 = dist2old(urtodf, urftodlf, frtobr, parity);
          if (depth + d2 < bestLen) cands.push({ d1: depth, path: Array.from(path.subarray(0, depth)), urtodf, urftodlf, frtobr, parity, d2min: d2 });
        }
      }
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    for (const m of NEXT1[last]) {
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0,
        T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m],
        T.URtoUL[urtoul * 18 + m], T.UBtoDF[ubtodf * 18 + m], (m / 3) | 0);
      if (p1stop) return;
    }
  }
  for (let d1 = 0; d1 <= d1max && !p1stop; d1++) phase1(0, d1, flip0, twist0, slice0, urftodlf0, frtobr0, parity0, urtoul0, ubtodf0, 6);

  // ---- phase 2: try the most promising candidates first (tightened bound)
  // Replay each candidate's phase-1 path to get the G1 position's CP / EPud / slice.
  for (const cand of cands) {
    const g1 = cloneCube(cube);
    for (const m of cand.path) applyMove(g1, m);
    cand.cp = coord.CP(g1); cand.epud = coord.EPud(g1); cand.slice = coord.slice(g1);
    cand.lb = cand.d1 + dist2(cand.urtodf, cand.urftodlf, cand.frtobr, cand.parity, cand.cp, cand.epud, cand.slice);
  }
  cands.sort((a, b) => a.lb - b.lb || a.d1 - b.d1);
  const p2path = new Int8Array(32);
  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, cp, epud, slice, last, st) {
    if (++spent > nodeBudget) { st.stop = true; return false; }
    if (++st.n > p2Cap) { st.abort = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity, cp, epud, slice) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity, cp, epud, slice) > togo) return false;
    for (const m of NEXT2[last]) {
      p2path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m],
        T.CP2[cp * 10 + IDX2[m]], T.EPud2[epud * 10 + IDX2[m]], T.slice2[slice * 10 + IDX2[m]], (m / 3) | 0, st)) return true;
      if (st.stop || st.abort) return false;
    }
    return false;
  }
  for (const cand of cands) {
    if (cand.lb >= bestLen) break;
    if (spent > nodeBudget) break;
    const last = cand.d1 === 0 ? 6 : (cand.path[cand.d1 - 1] / 3) | 0;
    const d2min = dist2(cand.urtodf, cand.urftodlf, cand.frtobr, cand.parity, cand.cp, cand.epud, cand.slice);
    for (let d2 = d2min; cand.d1 + d2 < bestLen; d2++) {
      const st = { n: 0, abort: false, stop: false };
      if (phase2(0, d2, cand.urtodf, cand.urftodlf, cand.frtobr, cand.parity, cand.cp, cand.epud, cand.slice, last, st)) {
        best = cand.path.concat(Array.from(p2path.subarray(0, d2)));
        bestLen = cand.d1 + d2;
        break;
      }
      if (st.stop || st.abort) break;
    }
  }

  // ---- fallback: first solution up to 22 moves (baseline style), fast
  if (best === null) {
    const fb = solveFirst(cube, 22, nodeBudget - spent);
    if (fb) { best = fb; bestLen = fb.length; }
  }
  return { moves: best, nodes: spent };
}

// First-solution search (phase 1 + phase 2, stop at first solution <= maxLength).
function solveFirst(cube, maxLength, nodes) {
  const flip0 = coord.flip(cube), twist0 = coord.twist(cube);
  const frtobr0 = coord.FRtoBR(cube), slice0 = (frtobr0 / 24) | 0;
  const urftodlf0 = coord.URFtoDLF(cube), urtoul0 = coord.URtoUL(cube), ubtodf0 = coord.UBtoDF(cube);
  const parity0 = parityOf(cube);
  const path = new Int8Array(64);
  let spent = 0, stop = false, found = null;
  const d2o = (urtodf, urftodlf, frtobr, parity) => dist2old(urtodf, urftodlf, frtobr, parity);
  function p2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return d2o(urtodf, urftodlf, frtobr, parity) === 0;
    if (d2o(urtodf, urftodlf, frtobr, parity) > togo) return false;
    for (const m of NEXT2[last]) {
      path[depth] = m;
      if (p2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startP2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m]; frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m]; urtoul = T.URtoUL[urtoul * 18 + m]; ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = d2o(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 <= maxLength; d2++) {
      if (p2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) { found = Array.from(path.subarray(0, d1 + d2)); stop = true; return; }
      if (stop) return;
    }
  }
  function p1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) { if (dist1(flip, twist, slice) === 0) startP2(depth); return; }
    if (dist1(flip, twist, slice) > togo) return;
    for (const m of NEXT1[last]) {
      path[depth] = m;
      p1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 <= maxLength && !stop; d1++) p1(0, d1, flip0, twist0, slice0, 6);
  return found;
}


// Inverse-cube trick: solving the inverse cube and reversing+inverting its
// solution often finds a shorter solution than the forward search alone.
// The forward search keeps the exact budgets of the submitted version, so
// taking the shorter of the two can only improve each cube. Inverse searches
// share a deterministic node pool so total work stays well inside the 60s wall.
function inverseCube(c) {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
function invertMoves(moves) {
  return moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
}
let invPoolUsed = 0;
const INV_POOL = 260000000;

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let { moves } = solveCube(cube, { nodes: 60000000, p1nodes: 20000000, p2cap: 1500000, d1max: 13 });
  if (invPoolUsed < INV_POOL) {
    const invRes = solveCube(inverseCube(cube), { nodes: 30000000, p1nodes: 20000000, p2cap: 1500000, d1max: 13 });
    invPoolUsed += invRes.nodes;
    if (invRes.moves) {
      const cand = invertMoves(invRes.moves);
      const chk = cloneCube(cube);
      for (const m of cand) applyMove(chk, m);
      if (isSolved(chk) && (!moves || cand.length < moves.length)) moves = cand;
    }
  }
  if (!moves) throw new Error(`${id}: no solution found`);
  // verify by replaying on the scrambled cube
  const check = cloneCube(cube);
  for (const m of moves) applyMove(check, m);
  if (!isSolved(check)) throw new Error(`${id}: solution does not solve the cube`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
