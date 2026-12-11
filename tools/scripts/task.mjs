// Stands in for a real task: keeps one CPU core busy and holds some memory for a
// fixed time, printing a line now and then.
//
// Usage: node tools/scripts/task.mjs <task id> <seconds>
//
// Using a core is what makes the benchmark work: Nx Cloud's task packing sees
// each task needs a core, so an agent runs about as many at once as it has
// cores, and typechecks compete with lint and test for those slots. The run
// time is wall clock, so a task takes the same time however busy the agent is.
//
// Environment:
//   PRIORITY_BENCH_TIME_SCALE  multiplies the duration, e.g. 0.02 for a quick local run.
//   PRIORITY_BENCH_MEMORY_MB   memory to hold while running (default 256).
const [id = 'task', secondsArg] = process.argv.slice(2);
const seconds = Number(secondsArg);
if (!(seconds > 0)) {
  console.error('usage: node tools/scripts/task.mjs <task id> <seconds>');
  process.exit(2);
}
const scale = Number(process.env.PRIORITY_BENCH_TIME_SCALE ?? 1);
const memoryMb = Number(process.env.PRIORITY_BENCH_MEMORY_MB ?? 256);
const durationMs = seconds * scale * 1000;

// Touch every page so the memory is really held.
const held = Buffer.alloc(memoryMb * 1024 * 1024, 1);

const started = Date.now();
console.log(`${id}: running for ${(durationMs / 1000).toFixed(1)}s`);
let nextLog = started + 5000;
let x = 0;
for (;;) {
  // Spin in short bursts and check the clock between them.
  for (let i = 0; i < 1e6; i++) x = (x * 1664525 + 1013904223) | 0;
  const now = Date.now();
  if (now - started >= durationMs) break;
  if (now >= nextLog) {
    console.log(`${id}: ${((now - started) / 1000).toFixed(0)}s`);
    nextLog += 5000;
  }
}
console.log(`${id}: done (${held.length >> 20} MB held, ${x & 1})`);
