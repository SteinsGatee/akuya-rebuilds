export function credit(spend: number, level: number): number {
  const multiplier: number = level >= 3 ? 2 : 1;
  return Math.max(0, spend * multiplier);
}
