// Replays the benchmark graph on simulated agents, to tune the graph before
// spending CI time on it. A rough model of DTE with the V4 agent, not a replica:
// - AGENTS agents run SLOTS tasks each at once (packing on 3-core agents, with
//   tasks that keep one core busy).
// - A finished task reaches the server REPORT_SEC after it ends.
// - An agent asks for work when its local queue runs low, about WINDOW_SEC of
//   work per slot, and gets it REQUEST_SEC later. It runs its queue longest
//   task first, as the V4 agent orders its queue by estimate.
// - Without priority the server hands ready tasks out in no particular order.
//   So a typecheck that becomes ready waits for an agent to ask, then behind
//   the longer lint and test tasks in that agent's batch.
// - With priority, typechecks are handed out first, longest remaining path
//   first, and run first on the agent. Each one brings up to CHILDREN_SEC of
//   the tasks right behind it whose other dependencies are finished or on the
//   same agent; they start there the moment their dependencies finish.
//
// Usage: node tools/scripts/simulate.mjs [--agents 4] [--slots 3] [--window 25]
import { buildGraph, tasksOf, downstreamTail } from './graph.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), Number(all[i + 1])]);
    return acc;
  }, []),
);
const REPORT_SEC = 1;
const REQUEST_SEC = 2.5;
const POLL_SEC = 1;
const CHILDREN_SEC = 20;
const STEP = 0.25;

export function simulate(
  tasks,
  {
    prioritize,
    agents = args.agents ?? 4,
    slots = args.slots ?? 3,
    windowSec = args.window ?? 25,
  },
) {
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const { tail, dependents } = downstreamTail(tasks);
  const isHigh = (t) => prioritize && t.target === 'typecheck';
  // A fixed shuffle stands in for the order the server hands out ordinary tasks.
  let seed = 7;
  const shuffle = Object.fromEntries(
    tasks.map((t) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return [t.id, seed / 2147483648];
    }),
  );
  const serverRank = (t) => (isHigh(t) ? 1e9 + tail[t.id] : shuffle[t.id]);
  const agentRank = (t) => (isHigh(t) ? 1e9 + tail[t.id] : t.dur);
  const state = Object.fromEntries(
    tasks.map((t) => [t.id, { status: 'waiting' }]),
  );
  const ag = Array.from({ length: agents }, (_, i) => ({
    i,
    running: [], // { id, end }
    queue: [], // tasks this agent holds, not started; children wait on dependencies
    arriving: [], // { ids, at }: a response on its way
  }));
  let done = 0;
  const finished = (id, at) => state[id].end != null && state[id].end <= at;
  const visible = (t, at) =>
    t.deps.every(
      (d) => state[d].end != null && state[d].end + REPORT_SEC <= at,
    );

  for (let now = 0; done < tasks.length; now += STEP) {
    for (const a of ag) {
      a.running = a.running.filter((r) => {
        if (r.end > now) return true;
        done++;
        return false;
      });
      a.arriving = a.arriving.filter((r) => {
        if (r.at > now) return true;
        a.queue.push(...r.ids);
        return false;
      });
      // Start queued tasks whose dependencies are done, highest first.
      a.queue.sort((x, y) => agentRank(byId[y]) - agentRank(byId[x]));
      a.queue = a.queue.filter((id) => {
        if (
          a.running.length >= slots ||
          !byId[id].deps.every((d) => finished(d, now))
        )
          return true;
        const end = now + byId[id].dur;
        state[id] = {
          ...state[id],
          status: 'running',
          start: now,
          end,
          agent: a.i,
        };
        a.running.push({ id, end });
        return false;
      });
      // Ask for more when the queue runs low and nothing is on its way. With
      // priority the agent also asks, every POLL_SEC, for high-priority work
      // alone whenever it holds none: that lane has a budget of its own.
      const queuedWork = a.queue.reduce((s, id) => s + byId[id].dur, 0);
      if (a.arriving.length) continue;
      let highOnly = false;
      if (queuedWork > windowSec) {
        if (
          !prioritize ||
          a.queue.some((id) => isHigh(byId[id])) ||
          now < (a.nextHighPoll ?? 0)
        )
          continue;
        highOnly = true;
        a.nextHighPoll = now + POLL_SEC;
      }
      let want = highOnly ? windowSec : slots * windowSec - queuedWork;
      const ready = tasks
        .filter(
          (t) =>
            state[t.id].status === 'waiting' &&
            visible(t, now) &&
            (!highOnly || isHigh(t)),
        )
        .sort((x, y) => serverRank(y) - serverRank(x));
      const ids = [];
      const here = new Set([...a.running.map((r) => r.id), ...a.queue]);
      for (const t of ready) {
        if (want <= 0) break;
        if (state[t.id].status !== 'waiting') continue;
        state[t.id].status = 'assigned';
        ids.push(t.id);
        here.add(t.id);
        want -= t.dur;
        if (!isHigh(t)) continue;
        // Children of a prioritized task, within CHILDREN_SEC.
        let left = CHILDREN_SEC;
        const frontier = new Set(dependents[t.id] ?? []);
        for (;;) {
          const next = [...frontier]
            .map((id) => byId[id])
            .filter(
              (c) =>
                state[c.id].status === 'waiting' &&
                c.dur <= left &&
                c.deps.every((d) => here.has(d) || state[d].end != null),
            )
            .sort((x, y) => agentRank(y) - agentRank(x))[0];
          if (!next) break;
          state[next.id].status = 'assigned';
          ids.push(next.id);
          here.add(next.id);
          left -= next.dur;
          want -= next.dur;
          frontier.delete(next.id);
          for (const d of dependents[next.id] ?? []) frontier.add(d);
        }
      }
      if (ids.length) a.arriving.push({ ids, at: now + REQUEST_SEC });
    }
  }
  return report(tasks, state);
}

// The measures the benchmark is about. state maps task id to { start, end }.
export function report(tasks, state) {
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const tcs = tasks.filter((t) => t.target === 'typecheck');
  const waits = tcs
    .filter((t) => t.deps.length)
    .map(
      (t) => state[t.id].start - Math.max(...t.deps.map((d) => state[d].end)),
    )
    .sort((a, b) => a - b);
  const q = (p) =>
    waits[Math.min(waits.length - 1, Math.floor(waits.length * p))];
  let cur = tcs.reduce((a, b) => (state[a.id].end > state[b.id].end ? a : b));
  const lastTypecheck = state[cur.id].end;
  let running = 0,
    gaps = 0,
    links = 0;
  for (;;) {
    running += state[cur.id].end - state[cur.id].start;
    links++;
    if (!cur.deps.length) {
      gaps += state[cur.id].start;
      break;
    }
    const prev =
      byId[cur.deps.reduce((a, b) => (state[a].end > state[b].end ? a : b))];
    gaps += state[cur.id].start - state[prev.id].end;
    cur = prev;
  }
  return {
    makespan: Math.max(...tasks.map((t) => state[t.id].end)),
    lastTypecheck,
    waitP50: q(0.5),
    waitP90: q(0.9),
    waitMax: waits.at(-1),
    chain: { links, running, gaps },
  };
}

export const fmt = (s) =>
  `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, '0')}s`;
export const line = (r) =>
  `makespan ${fmt(r.makespan)}  last typecheck ${fmt(r.lastTypecheck)}  ` +
  `wait after deps p50 ${r.waitP50.toFixed(1)}s p90 ${r.waitP90.toFixed(1)}s max ${Math.round(r.waitMax)}s  ` +
  `longest chain ${r.chain.links} typechecks: ${Math.round(r.chain.running)}s running, ${Math.round(r.chain.gaps)}s waiting`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const tasks = tasksOf(buildGraph());
  for (const prioritize of [false, true]) {
    console.log(
      `${prioritize ? 'priority   ' : 'no priority'}  ${line(simulate(tasks, { prioritize }))}`,
    );
  }
}
