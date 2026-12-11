# priority-benchmark

A DTE benchmark for gaps between dependent typechecks.

It recreates a Webflow-shaped web of typechecks: many short typechecks, deeply
interdependent, sharing agents with longer lint and test tasks. Without help, a
typecheck whose dependencies just finished waits for an agent to ask for work,
then behind the lint and test tasks in that agent's queue. So the longest chain of
typechecks spends most of its time waiting. In the Webflow run this is based on,
that chain ran for 155 s and waited for 482 s.

With `NX_CLOUD_HIGH_PRIORITY_TASK_TARGETS=typecheck`, typechecks are handed out and
run first, and each one brings the typechecks right behind it to the same agent, so
they start the moment it finishes. Ideally the typechecks then run back to back.

| Target      | Tasks | Median, range | Depends on                                               |
| ----------- | ----- | ------------- | -------------------------------------------------------- |
| `typecheck` | 195   | 6 s, 3-18 s   | `^typecheck`: 24 levels, median 6 dependencies, six hubs |
| `lint`      | 195   | 14 s, 6-30 s  | nothing                                                  |
| `test`      | 195   | 28 s, 13-50 s | nothing                                                  |

About 164 task-minutes of work. The longest typecheck path is 198 s of work.

Every task runs `tools/scripts/task.mjs`, which keeps one CPU core busy and holds
256 MB for a fixed time. Task packing sees that, so each 3-core agent runs about 3
tasks at once and typechecks compete with lint and test for those slots. (Tasks that
only sleep let packing run 25 at once, and nothing ever waits.) Task packing learns
each task's needs from earlier runs, so the first run after a graph change is a
warm-up: compare runs after it.

## Running and comparing

CI runs `npx nx run-many -t typecheck lint test` on 4 `linux-medium-js` agents
(`.nx/ci-config.yaml`) against snapshot.nx.app, with continuous assignment, task
packing and the agent task queue on. Pushes and pull requests prioritize typechecks.
To measure a run without priority, start the workflow by hand with `prioritize`
unchecked, or open a pull request that sets `NX_CLOUD_HIGH_PRIORITY_TASK_TARGETS` to
`''`. Bump `bust` in `nx.json` to make every task run again; give each pull request
its own value.

Then compare the runs:

```bash
node tools/scripts/analyze.mjs <run id> <run id>
```

It prints, per run:

- how long typechecks wait after their last dependency finishes (median, 90th
  percentile, longest);
- the longest typecheck chain, split into time running and time waiting;
- when the last typecheck and the last task end, and how many tasks each agent ran
  at once.

It uses your `nx login` for snapshot.nx.app (`npx nx-cloud auth login https://snapshot.nx.app`).

## Simulating

```bash
node tools/scripts/simulate.mjs [--agents 4] [--slots 3] [--window 25]
```

Replays the graph on simulated agents, with and without priority, and prints the
same measures. It is a rough model of DTE and the V4 agent (see the top of the file),
for tuning the graph before spending CI time on it.

## Changing the graph

The graph is built in `tools/scripts/graph.mjs` from a fixed seed. After changing it:

```bash
node tools/scripts/generate-projects.mjs
```

It rewrites `projects/` and prints the graph's shape and each target's work.

A quick local run:

```bash
PRIORITY_BENCH_TIME_SCALE=0.02 PRIORITY_BENCH_MEMORY_MB=32 npx nx run-many -t typecheck lint test --skip-nx-cache
```
