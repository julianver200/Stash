// Copy as .env (PRD AC-11): KEY=VALUE lines in the saved order. A value with whitespace, #,
// quotes, a backslash in a quoted context, or a newline is double-quoted and escaped, so
// re-pasting the block yields the same rows.
const NEEDS_QUOTES = /[\s#"']/

function quote(v: string): string {
  return (
    '"' +
    v
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t') +
    '"'
  )
}

export function formatDotenv(rows: { key: string; value: string }[]): string {
  return rows
    .map(({ key, value }) => `${key}=${NEEDS_QUOTES.test(value) ? quote(value) : value}\n`)
    .join('')
}
