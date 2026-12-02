/** Terminal output, kept dumb on purpose: no colour when not a TTY, no wrapping that breaks pipes. */

export function table(rows, columns) {
  if (rows.length === 0) return '(none)';
  const width = (value) => String(value ?? '').length;
  const widths = columns.map((column) =>
    Math.max(
      column.header.length,
      ...rows.map((row) => width(column.value(row))),
    ),
  );

  const line = (cells) =>
    cells
      .map((cell, index) => String(cell ?? '').padEnd(widths[index]))
      .join('  ')
      .trimEnd();

  const head = line(columns.map((column) => column.header));
  const rule = widths.map((w) => '-'.repeat(w)).join('  ');
  const body = rows.map((row) =>
    line(columns.map((column) => column.value(row))),
  );

  return [head, rule, ...body].join('\n');
}

export function money(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number.toFixed(2) : '0.00';
}

export function say(stream, text) {
  stream.write(`${text}\n`);
}

export const out = {
  /** Human lines to stdout. */
  line: (text) => say(process.stdout, text),
  /** Diagnostics to stderr, so `smplly products list | jq` stays clean. */
  note: (text) => say(process.stderr, text),
  json: (value) => say(process.stdout, JSON.stringify(value, null, 2)),
};
