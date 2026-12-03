# nonogram-solver-01

A nonogram solver for make.fun's "Build the best nonogram solver" bounty: it reads every instance under
`/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt`.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is Node 22 TypeScript, standard library only, and deterministic: two runs write the same bytes.
