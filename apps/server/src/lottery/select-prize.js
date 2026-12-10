export function selectPrize(candidates, random) {
  const total = candidates.reduce((sum, item) => sum + item.probability, 0);
  if (!Number.isSafeInteger(total) || total <= 0 || candidates.some(item => !Number.isSafeInteger(item.probability) || item.probability < 0)) {
    throw new Error('奖池权重配置不正确');
  }
  let selected = random(total);
  if (!Number.isInteger(selected) || selected < 0 || selected >= total) throw new Error('随机数超出奖池范围');
  return candidates.find(item => { selected -= item.probability; return selected < 0; });
}
