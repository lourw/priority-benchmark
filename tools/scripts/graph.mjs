// The benchmark's task graph, built from a fixed seed so every run has the same
// tasks, dependencies and durations. generate-projects.mjs writes it out as Nx
// projects; simulate.mjs replays it.
//
// The shape follows a Webflow typecheck web:
// - LEVELS.length levels of projects. A project's typecheck depends on the
//   typechecks of projects below it: always one on the level right below (so
//   the web is that deep), a few hubs that most projects depend on, and a few
//   more picked from lower levels, recent ones more likely.
// - Typechecks are short (median about 6 s). Hubs are slower.
// - Every project also has a lint and a test with no dependencies. They are
//   longer, and ready from the start, so they fill the agents while the web
//   is still being worked through.

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Projects per level, bottom (1) to top.
export const LEVELS = [
  3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 11, 11, 11, 10, 10, 10, 9, 9, 8, 7, 6, 5,
  4,
];
// Hubs: the first projects on the lowest levels, which most projects depend on.
const HUBS = 6;

export function buildGraph({ seed = 20261212 } = {}) {
  const rnd = mulberry32(seed);
  const logn = (median, sigma, lo, hi) => {
    const u = 1 - rnd(),
      v = rnd();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.round(Math.min(hi, Math.max(lo, median * Math.exp(sigma * z))));
  };

  const projects = [];
  const byLevel = [];
  LEVELS.forEach((width, i) => {
    const level = i + 1;
    byLevel[level] = [];
    for (let j = 1; j <= width; j++) {
      const name = `l${String(level).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
      const p = { name, level, deps: [] };
      projects.push(p);
      byLevel[level].push(p);
    }
  });
  const hubs = projects.slice(0, HUBS);
  hubs.forEach((h) => (h.hub = true));

  for (const p of projects) {
    if (p.level === 1) continue;
    const deps = new Set();
    // One on the level right below keeps the web LEVELS.length deep.
    const below = byLevel[p.level - 1];
    deps.add(below[Math.floor(rnd() * below.length)].name);
    // Hubs below this project: each with a good chance.
    for (const h of hubs)
      if (h.level < p.level && rnd() < 0.55) deps.add(h.name);
    // A few more from lower levels, recent ones more likely.
    const extra = Math.floor(rnd() * 5);
    for (let k = 0; k < extra; k++) {
      const back = Math.min(
        p.level - 1,
        1 + Math.floor(-Math.log(1 - rnd()) * 3),
      );
      const lvl = byLevel[p.level - back];
      deps.add(lvl[Math.floor(rnd() * lvl.length)].name);
    }
    p.deps = [...deps];
  }

  for (const p of projects) {
    p.typecheck = p.hub ? logn(13, 0.2, 9, 18) : logn(6, 0.45, 3, 18);
    p.lint = logn(14, 0.35, 6, 30);
    p.test = logn(28, 0.35, 12, 50);
  }
  return projects;
}

// Every task as { id, project, target, dur, deps }.
export function tasksOf(projects) {
  const tasks = [];
  for (const p of projects) {
    tasks.push({
      id: `${p.name}:typecheck`,
      project: p.name,
      target: 'typecheck',
      dur: p.typecheck,
      deps: p.deps.map((d) => `${d}:typecheck`),
    });
    tasks.push({
      id: `${p.name}:lint`,
      project: p.name,
      target: 'lint',
      dur: p.lint,
      deps: [],
    });
    tasks.push({
      id: `${p.name}:test`,
      project: p.name,
      target: 'test',
      dur: p.test,
      deps: [],
    });
  }
  return tasks;
}

// Longest path of work from each task to the end of the graph, the task included.
export function downstreamTail(tasks) {
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const dependents = {};
  for (const t of tasks)
    for (const d of t.deps) (dependents[d] ??= []).push(t.id);
  const tail = {};
  const visit = (id) =>
    (tail[id] ??=
      byId[id].dur + Math.max(0, ...(dependents[id] ?? []).map(visit)));
  tasks.forEach((t) => visit(t.id));
  return { tail, dependents };
}

export function stats(projects) {
  const tasks = tasksOf(projects);
  const byTarget = {};
  for (const t of tasks) (byTarget[t.target] ??= []).push(t.dur);
  const { tail } = downstreamTail(tasks);
  const tcTasks = tasks.filter((t) => t.target === 'typecheck');
  const depCounts = tcTasks.map((t) => t.deps.length).sort((a, b) => a - b);
  const fanIn = {};
  for (const t of tcTasks)
    for (const d of t.deps) fanIn[d] = (fanIn[d] ?? 0) + 1;
  const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  return {
    projects: projects.length,
    depth: LEVELS.length,
    typecheckCriticalPathSec: Math.max(...tcTasks.map((t) => tail[t.id])),
    medianTypecheckDeps: median(depCounts),
    topFanIn: Object.values(fanIn)
      .sort((a, b) => b - a)
      .slice(0, 6),
    targets: Object.fromEntries(
      Object.entries(byTarget).map(([k, d]) => [
        k,
        {
          tasks: d.length,
          medianSec: median(d),
          minSec: Math.min(...d),
          maxSec: Math.max(...d),
          taskMinutes: Math.round(d.reduce((a, b) => a + b, 0) / 60),
        },
      ]),
    ),
  };
}
