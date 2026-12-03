// A nonogram solver for make.fun's nonogram-solver-01: line propagation that counts every placement of a
// line's blocks, then a depth-first search that branches on the most constrained line and undoes nothing but
// its own guess. Everything here is deterministic: no clock, no randomness, so two runs write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

function readPuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/** The fewest cells a clue needs: its blocks plus one empty cell between each pair. */
function span(clue: number[]): number {
  if (clue.length === 0) return 0;
  let total = clue.length - 1;
  for (const b of clue) total += b;
  return total;
}

/** How many placements of one line the counting pass will enumerate before it gives up on forcing fills. */
const PLACEMENT_CAP = 60000;

/**
 * Line solving for one line of `n` cells, read through `at(i)` and written through `set(i, state)`.
 * Returns false on a contradiction. Every placement consistent with the known cells is enumerated and
 * counted: a cell filled in all of them is filled, a cell in none of them is empty.
 */
function solveLine(n: number, clue: number[], at: (i: number) => number, set: (i: number, v: number) => void): boolean {
  const m = clue.length;
  const total = span(clue);
  if (total > n) return false;

  const cells = new Int8Array(n);
  let unknownCount = 0;
  for (let i = 0; i < n; i++) {
    const v = at(i);
    cells[i] = v;
    if (v === UNKNOWN) unknownCount++;
  }
  if (unknownCount === 0) return true; // nothing left to learn

  if (m === 0) {
    for (let i = 0; i < n; i++) {
      if (cells[i] === FILLED) return false;
      if (cells[i] === UNKNOWN) set(i, EMPTY);
    }
    return true;
  }

  const cover = new Int32Array(n);
  const stack = new Int32Array(m);
  let placed = 0;
  let complete = 0;
  let aborted = false;

  // remaining[k] = the space the blocks from k on still need, separators included
  const remaining = new Int32Array(m + 1);
  for (let k = m - 1; k >= 0; k--) remaining[k] = remaining[k + 1] + clue[k]! + (k + 1 < m ? 1 : 0);

  const walk = (bi: number, pos: number): void => {
    if (aborted) return;
    if (bi === m) {
      for (let i = pos; i < n; i++) if (cells[i] === FILLED) return; // leftover cells must be empty
      for (let k = 0; k < placed; k++) {
        const s = stack[k]!;
        const len = clue[k]!;
        for (let i = s; i < s + len; i++) cover[i]!++;
      }
      complete++;
      if (complete > PLACEMENT_CAP) aborted = true;
      return;
    }
    const len = clue[bi]!;
    const last = n - remaining[bi]!;
    for (let s = pos; s <= last; s++) {
      if (s > pos && cells[s - 1] === FILLED) return; // a gap cannot swallow a filled cell
      let ok = true;
      for (let i = s; i < s + len; i++) {
        if (cells[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (ok && s + len < n && cells[s + len] === FILLED) ok = false;
      if (!ok) continue;
      stack[placed++] = s;
      walk(bi + 1, s + len + 1);
      placed--;
      if (aborted) return;
    }
  };
  walk(0, 0);

  if (complete === 0) return false;
  if (aborted) {
    // Only the sound half of the result: a cell no placement covers is empty in every solution.
    for (let i = 0; i < n; i++) if (cover[i] === 0 && cells[i] === UNKNOWN) set(i, EMPTY);
    return true;
  }
  for (let i = 0; i < n; i++) {
    if (cover[i] === complete) {
      if (cells[i] === EMPTY) return false;
      if (cells[i] === UNKNOWN) set(i, FILLED);
    } else if (cover[i] === 0) {
      if (cells[i] === FILLED) return false;
      if (cells[i] === UNKNOWN) set(i, EMPTY);
    }
  }
  return true;
}

/** Propagate rows and columns until nothing changes. False on a contradiction. */
function propagate(grid: Int8Array, p: Puzzle): boolean {
  const { width, height } = p;
  let changed = true;
  while (changed) {
    changed = false;
    const set = (i: number, v: number): void => {
      if (grid[i] !== v) {
        grid[i] = v;
        changed = true;
      }
    };
    for (let y = 0; y < height; y++) {
      const base = y * width;
      if (!solveLine(width, p.rows[y]!, (i) => grid[base + i]!, (i, v) => set(base + i, v))) return false;
    }
    for (let x = 0; x < width; x++) {
      if (!solveLine(height, p.cols[x]!, (i) => grid[i * width + x]!, (i, v) => set(i * width + x, v))) return false;
    }
  }
  return true;
}

function solved(grid: Int8Array): boolean {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

/** The unknown cell of the line that has the fewest unknown cells: the branch a search should take first. */
function pickCell(grid: Int8Array, p: Puzzle): number {
  const { width, height } = p;
  let best = -1;
  let bestUnknown = Number.MAX_SAFE_INTEGER;
  for (let y = 0; y < height; y++) {
    let unk = 0;
    let first = -1;
    for (let x = 0; x < width; x++) {
      if (grid[y * width + x] === UNKNOWN) {
        unk++;
        if (first < 0) first = x;
      }
    }
    if (unk > 0 && unk < bestUnknown) {
      bestUnknown = unk;
      best = y * width + first;
    }
  }
  for (let x = 0; x < width; x++) {
    let unk = 0;
    let first = -1;
    for (let y = 0; y < height; y++) {
      if (grid[y * width + x] === UNKNOWN) {
        unk++;
        if (first < 0) first = y;
      }
    }
    if (unk > 0 && unk < bestUnknown) {
      bestUnknown = unk;
      best = first * width + x;
    }
  }
  return best;
}

let nodes = 0;

/** Depth-first search. Each branch works on its own copy, so a failed guess costs nothing to undo. */
function search(grid: Int8Array, p: Puzzle, budget: number): Int8Array | null {
  nodes++;
  if (nodes > budget) return null;
  if (!propagate(grid, p)) return null;
  if (solved(grid)) return grid;
  const cell = pickCell(grid, p);
  if (cell < 0) return null;
  for (const guess of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[cell] = guess;
    const found = search(next, p, budget);
    if (found) return found;
    if (nodes > budget) return null;
  }
  return null;
}

/** The answer: the solved grid, or the best partial one (unknown cells written empty) if the search ran out. */
function solve(p: Puzzle, budget: number): Int8Array {
  nodes = 0;
  const grid = new Int8Array(p.width * p.height);
  const found = search(grid, p, budget);
  return found ?? grid;
}

/** A step budget per instance, so the run stays deterministic and inside one wall for the whole set. */
function budgetFor(p: Puzzle): number {
  const area = p.width * p.height;
  return area <= 900 ? 400000 : area <= 2500 ? 250000 : 120000;
}

for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const grid = solve(puzzle, budgetFor(puzzle));
  const rows: string[] = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    rows.push(row);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}
