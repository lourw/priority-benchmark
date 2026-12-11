// Writes one project per Nx project under projects/, from a fixed seed, so the
// task graph and every task's duration are the same on every run.
//
// Usage: node tools/scripts/generate-projects.mjs
//
// The graph:
// - web/: 100 projects whose typechecks form a Webflow-shaped web
//   (typecheck dependsOn ^typecheck, 18 levels, six hub projects most others
//   depend on). Each also has a lint and a test with no dependencies.
// - builds/: pkg-01 -> pkg-30, a chain where each build waits on the previous
//   one, and bundle-01..10, one hanging off every third link. pkg-01:build
//   also waits on the types and plugin-contract typechecks. Each has a lint,
//   and a test that depends on its own build.
//
// Every task runs tools/scripts/task.mjs, which waits a fixed number of seconds.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261211);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (lo, hi) => lo + (hi - lo) * rnd();
const logn = (median, sigma, lo, hi) => {
  // Box-Muller
  const u = 1 - rnd(),
    v = rnd();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.min(hi, Math.max(lo, median * Math.exp(sigma * z)));
};

// ---------- typecheck web (100) ----------
// Levels mimic Webflow: a few roots, a wide band of mid layers, a big band near
// the bottom, and a thin tail of apps. Depth 1..18.
const LEVELS = [
  ['core', 4],
  ['core', 4],
  ['contract', 4],
  ['protocol', 5],
  ['runtime', 6],
  ['host', 7],
  ['host', 7],
  ['platform', 7],
  ['ui', 7],
  ['ui', 6],
  ['plugin', 6],
  ['plugin', 6],
  ['plugin', 6],
  ['feature', 7],
  ['feature', 7],
  ['feature', 5],
  ['app', 3],
  ['app', 3],
];
const WORDS = {
  core: ['types', 'units', 'utils', 'errors', 'ids', 'clock', 'log', 'config'],
  contract: ['plugin-contract', 'api-contract', 'schema', 'events'],
  protocol: ['api-protocol', 'rpc', 'session', 'wire', 'auth'],
  runtime: ['runtime', 'store', 'network', 'query', 'cache', 'telemetry'],
  host: [
    'host-channel',
    'host-worker',
    'host-socket',
    'host-server',
    'host-processes',
    'host-store',
    'host-install',
    'host-doctor',
    'host-downloads',
    'host-evals',
    'host-machine',
    'host-isolate',
    'host-objects',
    'host-stack',
  ],
  platform: [
    'design-system',
    'theme',
    'icons',
    'layout',
    'render',
    'keybindings',
    'dnd',
  ],
  ui: [
    'dialogs',
    'palette',
    'sidebar',
    'dock',
    'grid',
    'editor',
    'files',
    'tree',
    'notifications',
    'settings',
    'composer',
    'comments',
    'conversation',
  ],
  plugin: [
    'inbox',
    'tasks',
    'review',
    'search',
    'memory',
    'browser',
    'terminal',
    'threads',
    'github',
    'linear',
    'slack',
    'mcp',
    'notebook',
    'projects',
    'previews',
    'profile',
    'evals',
    'worktrees',
  ],
  feature: [
    'onboarding',
    'checkout',
    'billing',
    'insights',
    'automations',
    'marketplace',
    'feedback',
    'dictation',
    'artifacts',
    'checkpoints',
    'compaction',
    'trajectory',
    'workspaces',
    'dreaming',
    'babysit',
    'history',
    'quotes',
    'naming',
    'import',
  ],
  app: ['web', 'desktop', 'cli', 'tui', 'cloud', 'daemon'],
};
const used = new Set();
function nameFor(kind) {
  const bare = ['core', 'contract', 'protocol', 'runtime', 'host'].includes(
    kind,
  );
  for (const w of WORDS[kind]) {
    const n = bare ? w : `${kind}-${w}`;
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
  let i = 2;
  while (used.has(`${kind}-${i}`)) i++;
  used.add(`${kind}-${i}`);
  return `${kind}-${i}`;
}

const tcs = []; // {name, level, deps[], dur, hub}
LEVELS.forEach(([kind, count], li) => {
  for (let i = 0; i < count; i++)
    tcs.push({ name: nameFor(kind), level: li + 1, kind, deps: [] });
});
// hubs: high fan-in projects, like plugin-contract (182 of 261) in Webflow
const hubSpec = [
  ['plugin-contract', 0.7],
  ['api-protocol', 0.6],
  ['types', 0.5],
  ['host-channel', 0.4],
  ['platform-design-system', 0.35],
  ['runtime', 0.3],
];
const byName = Object.fromEntries(tcs.map((t) => [t.name, t]));
for (const t of tcs) {
  if (t.level === 1) continue;
  const lower = tcs.filter((x) => x.level < t.level);
  const prev = tcs.filter((x) => x.level === t.level - 1);
  const deps = new Set([pick(prev).name]);
  for (const [h, p] of hubSpec)
    if (byName[h] && byName[h].level < t.level && rnd() < p) deps.add(h);
  const extra = Math.round(logn(3, 0.6, 0, 10));
  for (let i = 0; i < extra; i++) deps.add(pick(lower).name);
  t.deps = [...deps];
}
const hubNames = new Set(hubSpec.map(([h]) => h));
for (const t of tcs) {
  t.hub = hubNames.has(t.name);
  // Webflow typechecks: p50 5.6s, p90 11.8s, max 17s. We double them so the web
  // weighs more against the filler, and make hubs and apps the long ones.
  t.dur = Math.round(
    t.hub
      ? between(22, 30)
      : t.kind === 'app'
        ? between(25, 40)
        : logn(11, 0.5, 4, 26),
  );
}

// ---------- builds (40): a 30-deep chain + 10 side builds ----------
const builds = [];
for (let i = 1; i <= 30; i++) {
  builds.push({
    name: `pkg-${String(i).padStart(2, '0')}`,
    chain: i,
    deps: i === 1 ? [] : [`pkg-${String(i - 1).padStart(2, '0')}`],
    dur: Math.round(between(14, 22)),
  });
}
const sideAt = [3, 6, 9, 12, 15, 18, 21, 24, 27, 30];
sideAt.forEach((at, i) =>
  builds.push({
    name: `bundle-${String(i + 1).padStart(2, '0')}`,
    chain: 0,
    deps: [`pkg-${String(at).padStart(2, '0')}`],
    dur: Math.round(between(15, 30)),
  }),
);
// The chain head needs the typecheck hubs' declarations: pkg-01:build depends on
// types:typecheck and plugin-contract:typecheck, so the chain cannot start until
// the web's roots are done.
builds[0].tcDeps = ['types', 'plugin-contract'];

// ---------- tasks ----------
const tasks = {};
const add = (id, target, project, dur, deps) =>
  (tasks[id] = { id, target, project, dur, deps });
for (const t of tcs)
  add(
    `${t.name}:typecheck`,
    'typecheck',
    t.name,
    t.dur,
    t.deps.map((d) => `${d}:typecheck`),
  );
for (const b of builds)
  add(`${b.name}:build`, 'build', b.name, b.dur, [
    ...b.deps.map((d) => `${d}:build`),
    ...(b.tcDeps ?? []).map((d) => `${d}:typecheck`),
  ]);
const projects = [...tcs.map((t) => t.name), ...builds.map((b) => b.name)];
for (const p of projects) {
  add(`${p}:lint`, 'lint', p, Math.round(between(4, 12)), []);
  const isBuild = builds.some((b) => b.name === p);
  // A build package's test needs its build (a child of a prioritized task).
  add(
    `${p}:test`,
    'test',
    p,
    Math.round(between(5, 15)),
    isBuild ? [`${p}:build`] : [],
  );
}

// ---------- write projects ----------
const ROOT = 'projects';
rmSync(ROOT, { recursive: true, force: true });

const run = (id, seconds) => `node tools/scripts/task.mjs ${id} ${seconds}`;
const write = (dir, project) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'project.json'),
    JSON.stringify(project, null, 2) + '\n',
  );
};

for (const t of tcs) {
  const lint = tasks[`${t.name}:lint`];
  const test = tasks[`${t.name}:test`];
  write(join(ROOT, 'web', t.name), {
    name: t.name,
    $schema: '../../../node_modules/nx/schemas/project-schema.json',
    projectType: 'library',
    tags: ['type:web', `level:${t.level}`, ...(t.hub ? ['hub'] : [])],
    implicitDependencies: t.deps,
    targets: {
      typecheck: { command: run(`${t.name}:typecheck`, t.dur) },
      lint: { command: run(lint.id, lint.dur) },
      test: { command: run(test.id, test.dur) },
    },
  });
}

for (const b of builds) {
  const lint = tasks[`${b.name}:lint`];
  const test = tasks[`${b.name}:test`];
  const dependsOn = [];
  if (b.deps.length) dependsOn.push({ projects: b.deps, target: 'build' });
  if (b.tcDeps) dependsOn.push({ projects: b.tcDeps, target: 'typecheck' });
  write(join(ROOT, 'builds', b.name), {
    name: b.name,
    $schema: '../../../node_modules/nx/schemas/project-schema.json',
    projectType: 'library',
    tags: ['type:build', b.chain ? `chain:${b.chain}` : 'bundle'],
    implicitDependencies: [...b.deps, ...(b.tcDeps ?? [])],
    targets: {
      build: { command: run(`${b.name}:build`, b.dur), dependsOn },
      lint: { command: run(lint.id, lint.dur) },
      test: { command: run(test.id, test.dur), dependsOn: ['build'] },
    },
  });
}

// ---------- summary ----------
const ids = Object.keys(tasks);
const longest = {};
const upTo = (id) =>
  longest[id] ??
  (longest[id] = tasks[id].dur + Math.max(0, ...tasks[id].deps.map(upTo)));
ids.forEach(upTo);
const fmt = (s) =>
  `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`;
for (const target of ['typecheck', 'build', 'lint', 'test']) {
  const ds = ids
    .filter((id) => tasks[id].target === target)
    .map((id) => tasks[id].dur);
  console.log(
    `${target.padEnd(9)} ${String(ds.length).padStart(3)} tasks, ${Math.min(...ds)}-${Math.max(...ds)} s, ${Math.round(ds.reduce((a, b) => a + b, 0) / 60)} task-minutes`,
  );
}
console.log(
  `critical path ${fmt(Math.max(...ids.map((id) => longest[id])))}, typecheck web ${fmt(Math.max(...ids.filter((id) => tasks[id].target === 'typecheck').map((id) => longest[id])))}`,
);
