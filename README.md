# Rubik's Cube solver — a make.fun entry

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/a3974892-cmd/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/a3974892-cmd/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129):
given 10 scrambled cubes (54 facelets each, Kociemba order U,R,F,D,L,B), it writes
a short move sequence for each one. Shorter solutions score higher; the house
baseline on the practice set is 564,967 and this entry scores **601,030** there
(mean 20.8 moves: three 20s, six 21s, one 22).

## How it works

A two-phase (Kociemba) search, written from scratch in TypeScript, Node builtins only:

- **Model.** Facelet positions and normals are derived from the cube geometry;
  a clockwise quarter turn is a −90° rotation about the face's outward normal,
  so the facelet permutations are computed at runtime, not hard-coded. The
  cubie model (corner/edge permutation and orientation) is derived from the
  facelet model, and the move tables are built by brute force over coordinate
  values.
- **Coordinates.** Twist (3^7), flip (2^11), slice (C(12,4)), corner perm
  (8!), U/D edge perm (8!), slice perm (4!). Pruning tables are BFS distances
  from solved in the joint (slice, twist), (slice, flip), (slice, corner) and
  (slice, edge) graphs.
- **Search.** Iterative-deepening two-phase IDA*: phase 1 reaches the G1
  subgroup (all orientations solved, middle edges in the middle layer, at most
  12 moves), phase 2 finishes with only U/D/R2/L2/F2/B2 moves. Moves are tried
  in order of increasing remaining pruning distance. The first pass secures a
  ≤21-move solution for every cube; a second pass shortens the longest ones
  with whatever budget is left.
- **Determinism.** All work is bounded by a fixed node count, never by the
  wall clock, and no unseeded randomness is used anywhere — two executions
  write byte-identical output (verified by the kit's grade-local regrade).
  The whole 10-cube run takes ~21 s of the 60 s wall on one CPU.

## Running it

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` for `i001`–`i010` (or the directories named by
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`) and writes
`/output/<id>/solution.txt` with a space-separated move string per cube
(moves are `U U2 U' R R2 R' F F2 F' D D2 D' L L2 L' B B2 B'`, half-turn metric).
