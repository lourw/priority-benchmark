// Stands in for a real task: prints a line now and then and exits after a fixed time.
//
// Usage: node tools/scripts/task.mjs <task id> <seconds>
//
// It uses almost no CPU or memory, so how many tasks fit on an agent is set by
// parallelism and packing, not by the task itself.
//
// Environment:
//   PRIORITY_BENCH_TIME_SCALE  multiplies the duration, e.g. 0.02 for a quick local run.
const [id = 'task', secondsArg] = process.argv.slice(2);
const seconds = Number(secondsArg);
if (!(seconds > 0)) {
  console.error('usage: node tools/scripts/task.mjs <task id> <seconds>');
  process.exit(2);
}
const scale = Number(process.env.PRIORITY_BENCH_TIME_SCALE ?? 1);
const durationMs = seconds * scale * 1000;
const started = Date.now();
console.log(`${id}: running for ${(durationMs / 1000).toFixed(1)}s`);
const tick = setInterval(() => {
  console.log(`${id}: ${((Date.now() - started) / 1000).toFixed(0)}s`);
}, 5000);
setTimeout(() => {
  clearInterval(tick);
  console.log(`${id}: done`);
}, durationMs);
