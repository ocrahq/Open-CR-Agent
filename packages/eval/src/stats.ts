export function sum(values: readonly number[]): number {
  return values.reduce((total, v) => total + v, 0);
}

// NaN for no values: a caller with nothing to average decides what to show.
export function mean(values: readonly number[]): number {
  return sum(values) / values.length;
}

// A share of nothing is 0, so an empty run scores 0 rather than NaN.
export function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}
