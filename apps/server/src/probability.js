import { createHash } from 'node:crypto';
import { selectPrize } from './lottery/select-prize.js';

const configuration = [
  { id: 'first', probability: 100, stock: 3 },
  { id: 'second', probability: 500, stock: 20 },
  { id: 'third', probability: 2000, stock: 200 },
  { id: 'none', probability: 7400, stock: null },
];

function randomSource(seed) {
  let counter = 0;
  let buffer = Buffer.alloc(0);
  let offset = 0;
  return maximum => {
    const limit = Math.floor(0x100000000 / maximum) * maximum;
    let value;
    do {
      if (offset >= buffer.length) {
        buffer = createHash('sha256').update(`${seed}:${counter++}`).digest();
        offset = 0;
      }
      value = buffer.readUInt32BE(offset);
      offset += 4;
    } while (value >= limit);
    return value % maximum;
  };
}

function describe(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return { mean, variance, min: Math.min(...values), max: Math.max(...values) };
}

function counterfactual(strategy, seed) {
  const random = randomSource(seed);
  const stock = Object.fromEntries(configuration.filter(item => item.stock !== null).map(item => [item.id, item.stock]));
  const counts = { first: 0, second: 0, third: 0, none: 0 };
  let accepted = 0;
  let rejected = 0;
  for (let attempt = 0; attempt < 2000; attempt++) {
    if (strategy === 'C' && Object.values(stock).some(value => value === 0)) {
      rejected++;
      continue;
    }
    const candidates = strategy === 'B' ? configuration.filter(item => item.stock === null || stock[item.id] > 0) : configuration;
    let prize = selectPrize(candidates, random);
    if (prize.stock !== null && stock[prize.id] === 0) prize = configuration[3];
    if (prize.stock !== null) stock[prize.id]--;
    counts[prize.id]++;
    accepted++;
  }
  return { counts, accepted, rejected, pointsSpent: accepted * 100, pointsRemaining: 200000 - accepted * 100 };
}

export function verifyProbability() {
  const rounds = 100;
  const samplesPerRound = 10000;
  const samples = Object.fromEntries(configuration.map(item => [item.id, []]));
  for (let round = 0; round < rounds; round++) {
    const random = randomSource(`probability:${round}`);
    const counts = { first: 0, second: 0, third: 0, none: 0 };
    for (let draw = 0; draw < samplesPerRound; draw++) counts[selectPrize(configuration, random).id]++;
    for (const item of configuration) samples[item.id].push(counts[item.id]);
  }
  const probability = configuration.map(item => {
    const p = item.probability / 10000;
    const stats = describe(samples[item.id]);
    const observed = stats.mean / samplesPerRound;
    const standardError = Math.sqrt(p * (1 - p) / (rounds * samplesPerRound));
    return { prize: item.id, expectedProbability: p, observedProbability: observed, meanCount: stats.mean, sampleVariance: stats.variance, theoreticalVariance: samplesPerRound * p * (1 - p), zScore: (observed - p) / standardError, pass: Math.abs(observed - p) <= 5 * standardError };
  });
  const strategies = ['A', 'B', 'C'].map(strategy => {
    const scenarios = Array.from({ length: rounds }, (_, round) => counterfactual(strategy, `strategy:${round}`));
    return {
      strategy,
      accepted: describe(scenarios.map(item => item.accepted)),
      rejected: describe(scenarios.map(item => item.rejected)),
      firstCount: describe(scenarios.map(item => item.counts.first)),
      firstRatePerAttempt: describe(scenarios.map(item => item.counts.first / 2000)),
      firstRatePerAccepted: describe(scenarios.map(item => item.accepted ? item.counts.first / item.accepted : 0)),
      averageCounts: Object.fromEntries(configuration.map(item => [item.id, describe(scenarios.map(result => result.counts[item.id])).mean])),
      averagePointsRemaining: describe(scenarios.map(item => item.pointsRemaining)).mean,
      sample: scenarios[0],
    };
  });
  return { rounds, samplesPerRound, probability, strategies, strategyCDefinition: '任一实物奖项售罄后拒绝后续请求，不扣积分；2000 次为请求次数。' };
}
