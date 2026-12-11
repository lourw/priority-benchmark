// Writes one Nx project per project of the benchmark graph (graph.mjs) under
// projects/web/, replacing what is there. The graph comes from a fixed seed, so
// the tasks, dependencies and durations are the same every time.
//
// Usage: node tools/scripts/generate-projects.mjs
//
// Each project has three targets, all running tools/scripts/task.mjs for a fixed
// time: typecheck (dependsOn ^typecheck through implicitDependencies), lint and
// test (no dependencies).
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildGraph, stats } from './graph.mjs';

const ROOT = 'projects';
rmSync(ROOT, { recursive: true, force: true });

const projects = buildGraph();
const run = (id, seconds) => `node tools/scripts/task.mjs ${id} ${seconds}`;
for (const p of projects) {
  const dir = join(ROOT, 'web', p.name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'project.json'),
    JSON.stringify(
      {
        name: p.name,
        $schema: '../../../node_modules/nx/schemas/project-schema.json',
        projectType: 'library',
        tags: [`level:${p.level}`, ...(p.hub ? ['hub'] : [])],
        implicitDependencies: p.deps,
        targets: {
          typecheck: { command: run(`${p.name}:typecheck`, p.typecheck) },
          lint: { command: run(`${p.name}:lint`, p.lint) },
          test: { command: run(`${p.name}:test`, p.test) },
        },
      },
      null,
      2,
    ) + '\n',
  );
}

execFileSync('npx', ['prettier', '--write', ROOT], { stdio: 'ignore' });

const s = stats(projects);
console.log(
  `${s.projects} projects, typecheck web ${s.depth} levels deep, median ${s.medianTypecheckDeps} typecheck dependencies, ` +
    `hub fan-in ${s.topFanIn.join(' ')}, longest typecheck path ${s.typecheckCriticalPathSec} s of work`,
);
for (const [target, t] of Object.entries(s.targets)) {
  console.log(
    `${target.padEnd(9)} ${t.tasks} tasks, median ${t.medianSec} s (${t.minSec}-${t.maxSec} s), ${t.taskMinutes} task-minutes`,
  );
}
