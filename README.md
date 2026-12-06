# Rubik's Cube Solver — 6 December 2026

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/danigbest/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/danigbest/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A two-phase (Kociemba-style) solver for the 3×3×3 Rubik's Cube, written
for the make.fun bounty "Build the best Rubik's Cube solver, 6 December
2026". One program answers all 10 cubes of a set in a single run.

## How it works

`main.ts` (Node 22, zero dependencies) reads each instance's
`cube.txt` (54-letter facelet string, Kociemba order) from
`$MAKEFUN_INPUT_DIR/<id>/` and writes a move string to
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`.

The search is a from-scratch two-phase solver:

- Cubie move tables derived at runtime from cube geometry; coordinates
  twist (2,187), flip (2,048), slice (495), corner permutation (40,320),
  UD edge permutation (40,320) and slice permutation (24).
- Five BFS pruning tables; phase 1 is IDA\* (depth ≤ 12) into the G1
  subgroup, phase 2 is iterative deepening (≤ 10 moves).
- Every cube is solved directly and inverted, and the shorter solution
  is kept; each solution is verified by replay before it is written.
- Fully deterministic: every limit is a node count (1,500,000 nodes per
  cube), no clock, no randomness, no environment reads.

## Results (practice set, kit grader)

- **Score: 702,992** — above the house baseline two-phase 1.0.0
  (585,405), so the entry is prize-eligible.
- Moves per instance: 19, 20, 20, 20, 19, 20, 20, 18, 19, 16
  (average 19.1; par 14–16).
- Runtime: ~12 seconds for the whole set (wall budget 60 seconds).
- Two executions produce byte-identical output (deterministic).

## Files

- `main.ts` — the solver (the only file the grader runs)
- `LICENSE` — MIT

## Reproduce

```sh
node main.ts --selftest   # checks the pruning tables: "SELFTEST OK"
```

Run it the way the grader does (10 instances under an input dir, one
output dir); two runs write byte-identical `solution.txt` files.
