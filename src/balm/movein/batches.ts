/** Bound each SQL input by both row count and encoded size. One D1 batch keeps the cutover atomic. */
export function chunks<T>(records: T[]): T[][] {
  const result: T[][] = []
  let group: T[] = [], size = 2
  for (const record of records) {
    const bytes = new TextEncoder().encode(JSON.stringify(record)).length + 1
    if (group.length && (group.length >= 250 || size + bytes > 200_000)) { result.push(group); group = []; size = 2 }
    group.push(record); size += bytes
  }
  if (group.length) result.push(group)
  return result
}
export function textChunks(value: string) {
  const result: string[] = []
  for (let start = 0; start < value.length;) {
    let end = Math.min(start + 100_000, value.length)
    // D1 encodes each binding separately. Keep both halves of a UTF-16 pair together.
    const last = value.charCodeAt(end - 1)
    if (end < value.length && last >= 0xd800 && last <= 0xdbff) end--
    result.push(value.slice(start, end))
    start = end
  }
  return result
}
