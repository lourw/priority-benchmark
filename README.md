# priority-benchmark

A DTE benchmark for prioritizing tasks by target (`NX_CLOUD_HIGH_PRIORITY_TASK_TARGETS`).
It runs 420 tasks: a Webflow-shaped web of typechecks and a deep chain of builds,
with lint and test tasks filling the rest. Without priority, the agents fill up
with lint and test tasks and each link of the build chain waits behind them. With
`typecheck,build` prioritized, each link starts as soon as the one before it finishes.

| Target      | Tasks | Duration | Depends on                                                     |
| ----------- | ----- | -------- | -------------------------------------------------------------- |
| `typecheck` | 100   | 4-40 s   | `^typecheck`: 18 levels, six hub projects most others use      |
| `build`     | 40    | 14-30 s  | `pkg-01` → `pkg-30` chain, 10 `bundle-NN` off every third link |
| `lint`      | 140   | 4-12 s   | nothing                                                        |
| `test`      | 140   | 5-15 s   | nothing, except build packages' tests (their `build`)          |

`pkg-01:build` also waits on the `types` and `plugin-contract` typechecks, two of the hubs.

About 79 task-minutes of work. The critical path is 10m 42s (the typecheck hubs,
then the whole chain, then `pkg-30:test`). In a simple simulation on 4 agents with 3
tasks each, the run takes 10m 42s with `typecheck,build` prioritized and 13-13.5
minutes without.

## Running

```bash
npx nx run-many -t typecheck build lint test
```

CI runs this on 4 `linux-medium-js` agents (`.nx/ci-config.yaml`) against
snapshot.nx.app, with continuous assignment, task packing and the agent task queue
on, and `NX_CLOUD_HIGH_PRIORITY_TASK_TARGETS=typecheck,build`. To measure the run
without priority, start the workflow by hand with `prioritize` unchecked.

Every task is cacheable. Bump `bust` in `nx.json` to make every task run again.

A quick local run:

```bash
PRIORITY_BENCH_TIME_SCALE=0.02 npx nx run-many -t typecheck build lint test --skip-nx-cache
```

## Changing the graph

Edit `tools/scripts/generate-projects.mjs` and run:

```bash
node tools/scripts/generate-projects.mjs
```

It rewrites `projects/` from a fixed seed and prints each target's task count, work
and the critical path. `tools/scripts/task.mjs <task id> <seconds>` runs one task: it
waits that long and uses almost no CPU or memory.
