// Reads a finished Nx Cloud run's task timings and prints what the benchmark
// measures: how long typechecks wait after their dependencies finish, and how
// the longest typecheck chain splits into running and waiting.
//
// Usage: node tools/scripts/analyze.mjs <run id> [<run id> ...]
//
// Fetches tasks with `nx-cloud api` using your `nx login` for snapshot.nx.app
// (npx nx-cloud auth login https://snapshot.nx.app). A run id is the last part
// of an Nx Cloud run URL, e.g. https://snapshot.nx.app/runs/<run id>.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildGraph, tasksOf } from './graph.mjs';
import { line, report } from './simulate.mjs';

const nxJson = JSON.parse(readFileSync('nx.json', 'utf8'));
const env = { ...process.env, NX_CLOUD_API: nxJson.nxCloudUrl };
delete env.NX_CLOUD_ACCESS_TOKEN;
delete env.NX_CLOUD_AUTH_TOKEN;

const tasks = tasksOf(buildGraph());
for (const runId of process.argv.slice(2)) {
  const out = execFileSync(
    'npx',
    [
      'nx-cloud',
      'api',
      `runs/${runId}/tasks`,
      '--nxCloudId',
      nxJson.nxCloudId,
      '--pages',
      '20',
      '--format',
      'ndjson',
    ],
    { env, encoding: 'utf8', maxBuffer: 64 << 20 },
  );
  const rows = out
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const t0 = Math.min(...rows.map((r) => Date.parse(r.startedAt)));
  const state = {};
  const agents = {};
  for (const r of rows) {
    const start = (Date.parse(r.startedAt) - t0) / 1000;
    const end = (Date.parse(r.completedAt) - t0) / 1000;
    state[r.id] = { start, end };
    (agents[r.agentName] ??= []).push([start, end]);
  }
  const missing = tasks.filter((t) => !state[t.id]);
  if (missing.length) {
    console.log(
      `${runId}: ${missing.length} tasks of the graph are not in this run (an older graph?), skipped`,
    );
    continue;
  }
  const misses = rows.filter((r) => r.cacheStatus === 'cache-miss').length;
  console.log(`${runId}: ${rows.length} tasks, ${misses} cache misses`);
  console.log(`  ${line(report(tasks, state))}`);
  for (const [name, spans] of Object.entries(agents).sort()) {
    const events = spans
      .flatMap(([s, e]) => [
        [s, 1],
        [e, -1],
      ])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let now = 0,
      peak = 0;
    for (const [, d] of events) peak = Math.max(peak, (now += d));
    const last = Math.max(...spans.map(([, e]) => e));
    console.log(
      `  ${name.replace(/.*-(agent-\d+)$/, '$1')}: ${spans.length} tasks, at most ${peak} at once, last ends ${Math.round(last)}s`,
    );
  }
}
