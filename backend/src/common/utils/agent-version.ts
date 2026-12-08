export const versionPattern = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function parse(value: string) {
  const match = versionPattern.exec(value);
  if (!match || value.length > 50) return null;
  const pre = match[4]?.split('.') ?? [];
  if (pre.some(part => /^0\d+$/.test(part))) return null;
  return { core: match.slice(1, 4).map(Number), pre };
}

export const validAgentVersion = (value: string) => parse(value) !== null;

export function compareVersions(left: string, right: string): number | null {
  const a = parse(left), b = parse(right);
  if (!a || !b) return null;
  for (const [index, number] of a.core.entries()) {
    if (number !== b.core[index]) return number - b.core[index];
  }
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length);
  for (const [index, part] of a.pre.entries()) {
    const other = b.pre[index];
    if (other === undefined) return 1;
    if (part === other) continue;
    const numeric = /^\d+$/.test(part), otherNumeric = /^\d+$/.test(other);
    if (numeric !== otherNumeric) return numeric ? -1 : 1;
    if (numeric && part.length !== other.length) return part.length - other.length;
    return part < other ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}
