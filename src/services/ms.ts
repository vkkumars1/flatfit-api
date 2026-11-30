// Turns a time string like "15m" into milliseconds.

/**
 * Parses "15m", "7d", "30s", "1h" or "500ms" into milliseconds.
 * A tiny parser like this saves us an extra dependency. A plain number string is used as is.
 */
export default function ms(input: string): number {
  const m = /^(\d+)\s*(ms|s|m|h|d)$/.exec(input.trim());
  if (!m) return Number(input) || 0;
  const n = Number(m[1]);
  const unit = m[2];
  const mult =
    unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return n * mult;
}
