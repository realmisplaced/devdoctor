// A deliberately small YAML reader for devdoctor.yml: nested maps, lists,
// scalars, quoted strings, inline lists, comments and `|` block strings.
// Anchors, tags, multi-document files and flow maps are rejected with a
// clear error instead of being parsed wrongly.

export class YamlError extends Error {}

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseScalar(raw, lineNo) {
  const text = raw.trim();
  if (text === '' || text === '~' || text === 'null') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) throw new YamlError(`line ${lineNo}: unterminated string`);
    return text
      .slice(1, -1)
      .replace(/\\(["\\nt])/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
  }
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) throw new YamlError(`line ${lineNo}: unterminated string`);
    return text.slice(1, -1).replace(/''/g, "'");
  }
  if (text.startsWith('[')) {
    if (!text.endsWith(']')) throw new YamlError(`line ${lineNo}: unterminated inline list`);
    const inner = text.slice(1, -1).trim();
    if (inner === '') return [];
    return splitInline(inner).map((item) => parseScalar(item, lineNo));
  }
  if (/^[{&*!]/.test(text)) {
    throw new YamlError(`line ${lineNo}: unsupported YAML syntax "${text.slice(0, 20)}"`);
  }
  return text;
}

function splitInline(text) {
  const items = [];
  let current = '';
  let quote = null;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  items.push(current);
  return items;
}

const KEY = /^([A-Za-z0-9_.-]+|"[^"]*"|'[^']*')\s*:(?:\s+(.*))?$/;

export function parseYaml(source) {
  const rawLines = String(source).replace(/^\uFEFF/, '').split(/\r?\n/);
  const lines = [];
  rawLines.forEach((raw, index) => {
    if (/\t/.test(/^\s*/.exec(raw)[0])) {
      throw new YamlError(`line ${index + 1}: tabs are not allowed for indentation`);
    }
    lines.push({ raw, no: index + 1 });
  });

  let pos = 0;

  const meaningful = (line) => stripComment(line.raw).trim() !== '';
  const indentOf = (line) => /^ */.exec(line.raw)[0].length;
  const skipBlank = () => {
    while (pos < lines.length && !meaningful(lines[pos])) pos++;
  };

  function readBlockScalar(parentIndent) {
    const collected = [];
    let blockIndent = null;
    while (pos < lines.length) {
      const line = lines[pos];
      if (line.raw.trim() === '') {
        collected.push('');
        pos++;
        continue;
      }
      const indent = indentOf(line);
      if (indent <= parentIndent) break;
      if (blockIndent === null) blockIndent = indent;
      collected.push(line.raw.slice(Math.min(indent, blockIndent)));
      pos++;
    }
    while (collected.length && collected[collected.length - 1] === '') collected.pop();
    return collected.join('\n');
  }

  function readValue(rest, indent, lineNo) {
    const value = stripComment(rest ?? '').trim();
    if (value === '|' || value === '|-' || value === '>' || value === '>-') {
      const text = readBlockScalar(indent);
      return value.startsWith('>') ? text.replace(/\n/g, ' ') : text;
    }
    if (value !== '') return parseScalar(value, lineNo);
    skipBlank();
    if (pos < lines.length) {
      const next = lines[pos];
      const nextIndent = indentOf(next);
      const isListItem = /^-(\s|$)/.test(next.raw.trim());
      // A list may sit at the same indentation as its parent key.
      if (nextIndent > indent || (nextIndent === indent && isListItem)) {
        return readBlock(nextIndent);
      }
    }
    return null;
  }

  function readBlock(indent) {
    skipBlank();
    const first = lines[pos];
    const isList = /^-(\s|$)/.test(first.raw.trim());
    const result = isList ? [] : {};

    while (pos < lines.length) {
      skipBlank();
      if (pos >= lines.length) break;
      const line = lines[pos];
      const lineIndent = indentOf(line);
      if (lineIndent < indent) break;
      if (lineIndent > indent) throw new YamlError(`line ${line.no}: unexpected indentation`);
      const content = stripComment(line.raw).trim();

      if (isList) {
        if (!/^-(\s|$)/.test(content)) break;
        const rest = content.slice(1);
        const itemText = rest.trim();
        const itemIndent = indent + 1 + (rest.length - rest.trimStart().length);
        const keyed = KEY.exec(itemText);
        if (itemText === '') {
          pos++;
          result.push(readValue('', indent, line.no));
        } else if (keyed && !/^["'[]/.test(itemText)) {
          // "- key: value" starts a map whose keys align with `key`.
          lines[pos] = { raw: ' '.repeat(itemIndent) + itemText, no: line.no };
          result.push(readBlock(itemIndent));
        } else {
          pos++;
          result.push(parseScalar(itemText, line.no));
        }
      } else {
        const m = KEY.exec(content);
        if (!m) throw new YamlError(`line ${line.no}: expected "key: value"`);
        const key = m[1].replace(/^["']|["']$/g, '');
        pos++;
        // Use the raw remainder so block scalars and comments are handled once.
        const rawRest = line.raw.slice(line.raw.indexOf(':', lineIndent + m[1].length - 1) + 1);
        result[key] = readValue(rawRest, indent, line.no);
      }
    }
    return result;
  }

  skipBlank();
  if (pos >= lines.length) return {};
  const value = readBlock(indentOf(lines[pos]));
  skipBlank();
  if (pos < lines.length) throw new YamlError(`line ${lines[pos].no}: unexpected content`);
  return value;
}
