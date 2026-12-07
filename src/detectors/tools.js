import { which, toolVersion } from '../exec.js';
import { satisfies } from '../semver.js';
import { installHint } from '../platform.js';
import { checkPinnedVersion, toolVersionsEntry } from './node.js';

// Files that imply a tool must be installed.
// `optional` tools produce a warning instead of a failure.
const RULES = [
  { files: ['Makefile', 'makefile', 'GNUmakefile'], tool: 'make', optional: true },
  { files: ['justfile', 'Justfile', '.justfile'], tool: 'just', optional: true },
  { files: ['Taskfile.yml', 'Taskfile.yaml'], tool: 'task', optional: true },
  { files: ['Gemfile'], tool: 'ruby' },
  { files: ['Gemfile'], tool: 'bundle', name: 'Bundler' },
  { files: ['composer.json'], tool: 'php' },
  { files: ['composer.json'], tool: 'composer' },
  { files: ['pom.xml'], tool: 'java', args: ['-version'] },
  { files: ['pom.xml'], tool: 'mvn', name: 'Maven', unless: ['mvnw', 'mvnw.cmd'] },
  { files: ['build.gradle', 'build.gradle.kts'], tool: 'java', args: ['-version'] },
  { files: ['build.gradle', 'build.gradle.kts'], tool: 'gradle', name: 'Gradle', unless: ['gradlew', 'gradlew.bat'] },
  { files: ['deno.json', 'deno.jsonc'], tool: 'deno' },
  { files: ['main.tf', '.terraform-version', '.terraform.lock.hcl'], tool: 'terraform', args: ['version'] },
  { files: ['global.json'], tool: 'dotnet' },
  { files: ['CMakeLists.txt'], tool: 'cmake' },
  { files: ['build.zig'], tool: 'zig', args: ['version'] },
  { files: ['mix.exs'], tool: 'mix', name: 'Elixir (mix)' },
  { files: ['pubspec.yaml'], tool: 'dart' },
  { files: ['mise.toml', '.mise.toml'], tool: 'mise', optional: true },
];

// Tools whose pinned version in a version file should match what is installed.
const PINNED = [
  { tool: 'ruby', file: '.ruby-version', asdf: ['ruby'] },
  { tool: 'terraform', file: '.terraform-version', asdf: ['terraform'], args: ['version'] },
  { tool: 'go', file: '.go-version', asdf: ['golang', 'go'], args: ['version'] },
  { tool: 'deno', file: null, asdf: ['deno'] },
  { tool: 'bun', file: null, asdf: ['bun'] },
];

function detectRust(ctx) {
  if (!ctx.has('Cargo.toml')) return;
  ctx.add('rust.toolchain', 'Rust', async () => {
    const rustc = await toolVersion('rustc');
    if (!rustc || !which('cargo')) {
      return { status: 'fail', title: 'Rust (cargo) is not installed', hint: installHint('cargo') };
    }
    const toolchain = ctx.read('rust-toolchain.toml') ?? ctx.read('rust-toolchain');
    const channel = toolchain ? (/channel\s*=\s*"([^"]+)"/.exec(toolchain)?.[1] ?? toolchain.trim()) : null;
    if (channel && which('rustup')) {
      return { status: 'pass', title: `Rust ${rustc} (rustup installs toolchain "${channel}" on demand)` };
    }
    if (channel && /^\d+\.\d+/.test(channel) && satisfies(rustc, `~${channel}`) === false) {
      return {
        status: 'fail',
        title: `Rust ${rustc} is installed, but rust-toolchain asks for ${channel}`,
        hint: installHint('cargo'),
      };
    }
    const msrv = /^\s*rust-version\s*=\s*"([^"]+)"/m.exec(ctx.read('Cargo.toml') ?? '')?.[1];
    if (msrv && satisfies(rustc, `>=${msrv}`) === false) {
      return {
        status: 'fail',
        title: `Rust ${rustc} is older than the required ${msrv} (rust-version in Cargo.toml)`,
        hint: which('rustup') ? 'rustup update stable' : installHint('cargo'),
      };
    }
    return { status: 'pass', title: `Rust ${rustc}${msrv ? ` (needs >=${msrv})` : ''}` };
  });
}

function detectGo(ctx) {
  if (!ctx.has('go.mod')) return;
  ctx.add('go.version', 'Go', async () => {
    const go = await toolVersion('go', ['version']);
    if (!go) return { status: 'fail', title: 'Go is not installed', hint: installHint('go') };
    const wanted = /^go\s+(\d+\.\d+(?:\.\d+)?)/m.exec(ctx.read('go.mod') ?? '')?.[1];
    if (wanted && satisfies(go, `>=${wanted}`) === false) {
      return {
        status: 'fail',
        title: `Go ${go} is older than the ${wanted} required by go.mod`,
        hint: installHint('go'),
      };
    }
    return { status: 'pass', title: `Go ${go}${wanted ? ` (needs >=${wanted})` : ''}` };
  });
}

export function detectTools(ctx) {
  detectRust(ctx);
  detectGo(ctx);

  const seen = new Set();
  for (const rule of RULES) {
    const trigger = ctx.firstOf(rule.files);
    if (!trigger || seen.has(rule.tool)) continue;
    if (rule.unless && ctx.firstOf(rule.unless)) continue; // a wrapper script ships with the repo
    seen.add(rule.tool);
    const label = rule.name ?? rule.tool;
    ctx.add(`tool.${rule.tool}`, 'Tools', async () => {
      const version = await toolVersion(rule.tool, rule.args);
      if (version) {
        return { status: 'pass', title: `${label}${version === '0.0.0' ? '' : ` ${version}`} (for ${trigger})` };
      }
      return {
        status: rule.optional ? 'warn' : 'fail',
        title: `${label} is not installed (the project has a ${trigger})`,
        hint: installHint(rule.tool),
      };
    });
  }

  const toolVersions = ctx.read('.tool-versions');
  for (const pin of PINNED) {
    const fromFile = pin.file ? ctx.read(pin.file)?.split(/\r?\n/)[0]?.trim() : null;
    const wanted = fromFile || toolVersionsEntry(toolVersions, pin.asdf);
    if (!wanted) continue;
    const source = fromFile ? pin.file : '.tool-versions';
    ctx.add(`tool.${pin.tool}.version`, 'Tools', async () => {
      const installed = await toolVersion(pin.tool, pin.args);
      if (!installed) {
        // Already reported above when a rule covers this tool.
        if (seen.has(pin.tool)) return null;
        return { status: 'fail', title: `${pin.tool} is not installed (${source} asks for ${wanted})`, hint: installHint(pin.tool) };
      }
      const verdict = checkPinnedVersion(installed, wanted.replace(/^[a-z-]+-/, ''));
      if (verdict === 'fail' || verdict === 'warn') {
        return {
          status: verdict,
          title: `${pin.tool} ${installed} is installed, but ${source} asks for ${wanted}`,
          hint: which('mise') ? 'mise install' : which('asdf') ? 'asdf install' : installHint(pin.tool),
        };
      }
      return null;
    });
  }
}
