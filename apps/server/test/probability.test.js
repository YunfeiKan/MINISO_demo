import assert from 'node:assert/strict';
import test from 'node:test';
import { selectPrize } from '../src/lottery/select-prize.js';
import { verifyProbability } from '../src/probability.js';

test('weighted selection covers every integer boundary', () => {
  const candidates = [
    { id: 'first', probability: 100 },
    { id: 'second', probability: 500 },
    { id: 'third', probability: 2000 },
    { id: 'none', probability: 7400 },
  ];
  const expected = [[0, 'first'], [99, 'first'], [100, 'second'], [599, 'second'], [600, 'third'], [2599, 'third'], [2600, 'none'], [9999, 'none']];
  for (const [position, id] of expected) assert.equal(selectPrize(candidates, () => position).id, id);
  assert.throws(() => selectPrize(candidates, () => 10000), /随机数超出/);
  assert.throws(() => selectPrize([{ probability: -1 }, { probability: 2 }], () => 0), /权重配置/);
});

test('fixed-seed frequency verification and strategy comparison are reproducible', () => {
  const result = verifyProbability();
  assert.equal(result.rounds, 100);
  assert.ok(result.probability.every(item => item.pass));
  const [strategyA, strategyB, strategyC] = result.strategies;
  assert.equal(strategyA.accepted.mean, 2000);
  assert.equal(strategyB.accepted.mean, 2000);
  assert.equal(strategyB.firstCount.mean, 3);
  assert.ok(strategyC.rejected.mean > 0);
  assert.equal(strategyC.sample.accepted + strategyC.sample.rejected, 2000);
  assert.equal(strategyC.sample.pointsRemaining, strategyC.sample.rejected * 100);
});
