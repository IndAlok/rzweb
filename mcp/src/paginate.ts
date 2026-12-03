export function paginate<T>(items: T[], offset = 0, limit = 100): { items: T[]; total: number; offset: number; limit: number } {
  const safeOffset = Math.max(0, Math.floor(offset) || 0);
  const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit) || 100));
  return {
    items: items.slice(safeOffset, safeOffset + safeLimit),
    total: items.length,
    offset: safeOffset,
    limit: safeLimit,
  };
}
