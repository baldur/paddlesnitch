// Which views a short night-shift run scores next: the ones the current label
// has no score for yet, at most `limit` of them, in views.json order.
export function missingIds(ids: string[], scored: Record<string, unknown> | undefined, limit?: number): string[] {
  const left = ids.filter((id) => !scored || !(id in scored))
  return limit === undefined ? left : left.slice(0, limit)
}
