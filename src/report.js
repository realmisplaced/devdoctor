import { summarize } from './diagnose.js';

function supportsUnicode() {
  if (process.platform !== 'win32') return true;
  return Boolean(process.env.WT_SESSION || process.env.TERM_PROGRAM || process.env.ConEmuTask || process.env.TERM);
}

export function createStyle({ color }) {
  const wrap = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
  const unicode = supportsUnicode();
  return {
    green: wrap(32),
    red: wrap(31),
    yellow: wrap(33),
    cyan: wrap(36),
    dim: wrap(2),
    bold: wrap(1),
    symbols: unicode
      ? { pass: '✔', fail: '✖', warn: '⚠', skip: '○', arrow: '→', dot: '·' }
      : { pass: 'ok', fail: 'x', warn: '!', skip: '-', arrow: '->', dot: '-' },
  };
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function fixLine(fix) {
  if (!fix) return null;
  const where = fix.cwdLabel && fix.cwdLabel !== '.' ? ` (in ${fix.cwdLabel})` : '';
  if (fix.command) return `${fix.command}${where}`;
  return `devdoctor --fix  (${fix.description})`;
}

/** Human-readable report. Returns the text; the caller prints it. */
export function renderPretty({ results, name, version, elapsedMs, fixes = null, quiet = false, style }) {
  const s = style;
  const out = [];
  const paint = { pass: s.green, fail: s.red, warn: s.yellow, skip: s.dim };

  out.push('');
  out.push(` ${s.bold('devdoctor')} ${s.dim(`v${version} ${s.symbols.dot} ${name}`)}`);

  if (fixes && fixes.length) {
    out.push('');
    out.push(` ${s.bold('Fixes applied')}`);
    for (const fix of fixes) {
      const mark = fix.ok ? s.green(s.symbols.pass) : s.red(s.symbols.fail);
      const what = fix.command ?? fix.description;
      out.push(`  ${mark} ${what}${fix.ok ? '' : s.red(` (${fix.error})`)}`);
    }
  }

  const shown = quiet ? results.filter((r) => r.status !== 'pass') : results;
  let currentHeading = null;
  for (const result of shown) {
    const heading = result.dir ? `${result.group} ${s.symbols.dot} ./${result.dir}` : result.group;
    if (heading !== currentHeading) {
      out.push('');
      out.push(` ${s.bold(heading)}`);
      currentHeading = heading;
    }
    const color = paint[result.status] ?? ((x) => x);
    const title = result.status === 'pass' || result.status === 'skip' ? result.title : s.bold(result.title);
    out.push(`  ${color(s.symbols[result.status] ?? '?')} ${result.status === 'skip' ? s.dim(title) : title}`);
    if (result.status === 'pass') continue;
    for (const detail of result.details ?? []) out.push(`      ${s.dim(detail)}`);
    const fix = fixLine(result.fix);
    if (fix) out.push(`      ${s.cyan(`${s.symbols.arrow} fix:`)} ${fix}`);
    if (result.fix?.needsTrust) out.push(`      ${s.dim('(devdoctor --fix runs this once the config is trusted: devdoctor --trust)')}`);
    if (result.hint) out.push(`      ${s.cyan(s.symbols.arrow)} ${result.hint}`);
  }

  const summary = summarize(results);
  out.push('');
  if (results.length === 0) {
    out.push(` ${s.yellow('No checks apply here.')} devdoctor did not recognize a project in this folder.`);
    out.push(` ${s.dim('Run it in a repository root, or describe your setup with: devdoctor init')}`);
    out.push('');
    return out.join('\n');
  }

  const parts = [];
  if (summary.fail) parts.push(s.red(plural(summary.fail, 'problem')));
  if (summary.warn) parts.push(s.yellow(plural(summary.warn, 'warning')));
  if (summary.skip) parts.push(s.dim(`${summary.skip} skipped`));
  parts.push(s.green(`${summary.pass} passed`));
  const time = elapsedMs >= 1000 ? `${(elapsedMs / 1000).toFixed(1)}s` : `${Math.round(elapsedMs)}ms`;
  out.push(` ${parts.join(s.dim(` ${s.symbols.dot} `))} ${s.dim(`${s.symbols.dot} ${time}`)}`);

  const fixable = results.filter((r) => r.fix?.auto && (r.status === 'fail' || r.status === 'warn')).length;
  if (!summary.fail && !summary.warn) {
    out.push(` ${s.green('Everything looks good. You are ready to code.')}`);
  } else if (fixable && !fixes) {
    out.push(` ${s.cyan(`Run \`devdoctor --fix\` to fix ${fixable} of them automatically.`)}`);
  }
  out.push('');
  return out.join('\n');
}

function publicFix(fix) {
  if (!fix) return null;
  return {
    description: fix.description,
    command: fix.command ?? null,
    cwd: fix.cwd ?? null,
    auto: Boolean(fix.auto),
  };
}

/** Stable, machine-readable report for CI and coding agents. */
export function renderJson({ results, root, version, fixes = null, strict = false }) {
  const summary = summarize(results);
  return JSON.stringify(
    {
      devdoctor: version,
      directory: root,
      ok: summary.fail === 0 && (!strict || summary.warn === 0),
      summary,
      checks: results.map((r) => ({
        id: r.id,
        group: r.group,
        dir: r.dir || '.',
        status: r.status,
        title: r.title,
        details: r.details ?? [],
        hint: r.hint ?? null,
        fix: publicFix(r.fix),
      })),
      ...(fixes ? { fixes } : {}),
      system: { platform: process.platform, arch: process.arch, node: process.version },
    },
    null,
    2,
  );
}

const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Markdown report, e.g. for a GitHub Actions job summary or a PR comment. */
export function renderMarkdown({ results, name }) {
  const summary = summarize(results);
  const icon = { pass: '✅', fail: '❌', warn: '⚠️', skip: '⏭️' };
  const lines = [`## devdoctor: ${name}`, ''];
  lines.push(
    `**${summary.fail} problem${summary.fail === 1 ? '' : 's'}**, ${summary.warn} warning${summary.warn === 1 ? '' : 's'}, ${summary.pass} passed`,
    '',
  );
  if (results.length) {
    lines.push('| | Check | Result | How to fix |', '|---|---|---|---|');
    for (const r of results) {
      const fix = r.status === 'pass' ? '' : (r.fix?.command ?? r.hint ?? r.fix?.description ?? '');
      const title = [r.title, ...(r.details ?? [])].join(' — ');
      lines.push(`| ${icon[r.status] ?? ''} | \`${r.id}\` | ${cell(title)} | ${fix ? `\`${cell(fix)}\`` : ''} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
