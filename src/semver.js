// A small semver-range implementation. It covers what real projects put in
// `engines`, `.nvmrc`, `requires-python` and dependency ranges.
// Anything it does not understand yields `null`, so callers can skip the
// check instead of reporting a false problem.

const MAX = Number.MAX_SAFE_INTEGER;

/** Extract the first version-looking token from arbitrary text. */
export function findVersion(text) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text ?? ''));
  return m ? `${m[1]}.${m[2]}.${m[3] ?? 0}` : null;
}

/** Parse "1.2.3", "v1.2", "1" (pre-release/build tags are ignored). */
export function parseVersion(input) {
  const m = /^[v=\s]*(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/.exec(String(input ?? '').trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

export function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

// Parse a possibly partial version ("18", "18.x", "18.2", "*") into the
// half-open interval [lo, hi) it stands for, plus how many parts were given.
function parsePartial(text) {
  const t = text.trim().replace(/^v/, '').replace(/[-+].*$/, '');
  if (t === '' || t === '*' || t === 'x' || t === 'X') {
    return { lo: [0, 0, 0], hi: [MAX, 0, 0], parts: 0 };
  }
  const m = /^(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(t);
  if (!m) return null;
  const wild = (s) => s === undefined || /^[xX*]$/.test(s);
  const major = Number(m[1]);
  if (wild(m[2])) return { lo: [major, 0, 0], hi: [major + 1, 0, 0], parts: 1 };
  const minor = Number(m[2]);
  if (wild(m[3])) return { lo: [major, minor, 0], hi: [major, minor + 1, 0], parts: 2 };
  const patch = Number(m[3]);
  return { lo: [major, minor, patch], hi: [major, minor, patch + 1], parts: 3 };
}

// One comparator ("^1.2", ">=18", "20.x") -> [lo, hi) interval.
function comparatorInterval(token) {
  const m = /^(\^|~>?|>=|<=|>|<|=)?(.*)$/.exec(token);
  const op = m[1] ?? '';
  const p = parsePartial(m[2]);
  if (!p) return null;
  const top = [MAX, 0, 0];
  const zero = [0, 0, 0];
  switch (op) {
    case '':
    case '=':
      return [p.lo, p.hi];
    case '>=':
      return [p.lo, top];
    case '>':
      return [p.hi, top];
    case '<':
      return [zero, p.lo];
    case '<=':
      return [zero, p.hi];
    case '~':
    case '~>': {
      if (p.parts === 0) return [p.lo, p.hi];
      const hi = p.parts === 1 ? [p.lo[0] + 1, 0, 0] : [p.lo[0], p.lo[1] + 1, 0];
      return [p.lo, hi];
    }
    case '^': {
      if (p.parts === 0) return [p.lo, p.hi];
      const [a, b, c] = p.lo;
      let hi;
      if (a > 0 || p.parts === 1) hi = [a + 1, 0, 0];
      else if (b > 0 || p.parts === 2) hi = [0, b + 1, 0];
      else hi = [0, 0, c + 1];
      return [p.lo, hi];
    }
    default:
      return null;
  }
}

/**
 * Does `version` satisfy `range`?
 * Returns true/false, or null when the version or range cannot be understood.
 */
export function satisfies(version, range) {
  const v = Array.isArray(version) ? version : parseVersion(version);
  if (!v || typeof range !== 'string') return null;
  const alternatives = range.split('||');
  let understood = false;
  for (const alt of alternatives) {
    let text = alt.trim();
    // "1.2.3 - 2.0.0" -> ">=1.2.3 <=2.0.0"
    text = text.replace(/(\S+)\s+-\s+(\S+)/g, '>=$1 <=$2');
    // "> = 18" / ">= 18" -> ">=18"
    text = text.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1');
    const tokens = text.split(/[\s,]+/).filter(Boolean);
    if (tokens.length === 0) tokens.push('*');
    let ok = true;
    let valid = true;
    for (const token of tokens) {
      const interval = comparatorInterval(token);
      if (!interval) {
        valid = false;
        break;
      }
      if (compare(v, interval[0]) < 0 || compare(v, interval[1]) >= 0) ok = false;
    }
    if (!valid) continue;
    understood = true;
    if (ok) return true;
  }
  return understood ? false : null;
}

/** Convert a PEP 440 specifier (">=3.10,<3.13", "~=3.11") into a semver range. */
export function pep440ToRange(spec) {
  const parts = String(spec)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  for (const part of parts) {
    const m = /^(~=|===?|!=|>=|<=|>|<)\s*([\w.*]+)$/.exec(part);
    if (!m) return null;
    const [, op, ver] = m;
    if (op === '!=') continue;
    if (op === '~=') {
      const nums = ver.split('.');
      if (nums.length < 2) return null;
      const upper = nums.slice(0, -1);
      upper[upper.length - 1] = String(Number(upper[upper.length - 1]) + 1);
      out.push(`>=${ver}`, `<${upper.join('.')}`);
    } else if (op === '==' || op === '===') {
      out.push(ver.replace(/\.\*$/, '.x'));
    } else {
      out.push(`${op}${ver}`);
    }
  }
  return out.length ? out.join(' ') : '*';
}

/** Best guess at "which version should I install" for a range: its lowest bound. */
export function suggestVersion(range) {
  const m = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(range ?? ''));
  return m ? m[0] : null;
}
