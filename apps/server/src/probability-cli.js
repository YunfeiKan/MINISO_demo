import { verifyProbability } from './probability.js';

const result = verifyProbability();
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (result.probability.some(item => !item.pass)) process.exitCode = 1;
