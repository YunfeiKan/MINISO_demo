import { simulate } from './simulation.js';

const argument = process.argv[2];
const seed = argument === undefined ? 2026 : Number(argument);
const originalLog = console.log;
try {
  console.log = () => {};
  const report = simulate(seed);
  console.log = originalLog;
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.reconciliation.status !== 'ok') process.exitCode = 1;
} catch (error) {
  console.log = originalLog;
  console.error(error.message);
  process.exitCode = 1;
}
