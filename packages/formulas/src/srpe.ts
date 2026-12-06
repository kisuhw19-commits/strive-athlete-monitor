// sRPE — session Rating of Perceived Exertion (Foster 1998)
// sports-science-advisor §5.1

export function computeSrpe(
  rpe: number | null | undefined,
  duration_min: number | null | undefined,
): number | null {
  if (rpe == null || duration_min == null) return null;
  return rpe * duration_min;
}
