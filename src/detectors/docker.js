import { exec, which } from '../exec.js';
import { installHint, startDockerHint, whoUsesPortHint } from '../platform.js';
import { isPortInUse } from '../ports.js';

const GROUP = 'Docker';
const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];

/** Host ports published by a compose file (best effort, no full YAML parse). */
export function composeHostPorts(text) {
  const ports = new Set();
  const lines = String(text ?? '').split(/\r?\n/);
  let blockIndent = -1;
  for (const raw of lines) {
    const line = raw.replace(/\s+#.*$/, '');
    if (line.trim() === '') continue;
    const indent = /^\s*/.exec(line)[0].length;
    const trimmed = line.trim();

    if (/^ports:\s*$/.test(trimmed)) {
      blockIndent = indent;
      continue;
    }
    if (blockIndent >= 0 && indent <= blockIndent && !trimmed.startsWith('-')) blockIndent = -1;
    if (blockIndent < 0) continue;

    // Long syntax: "published: 8080"
    const long = /^-?\s*published:\s*["']?(\d+)["']?$/.exec(trimmed);
    if (long) {
      ports.add(Number(long[1]));
      continue;
    }
    if (!trimmed.startsWith('-')) continue;

    // Short syntax: "8080:80", "127.0.0.1:8080:80/tcp", "${PORT:-3000}:3000"
    let spec = trimmed.slice(1).trim().replace(/^["']|["']$/g, '');
    spec = spec.replace(/\$\{[^}:]+:-([^}]*)\}/g, '$1');
    if (spec.includes('$')) continue; // variable without a default
    const parts = spec.replace(/\/\w+$/, '').split(':');
    if (parts.length < 2) continue; // container port only: host port is random
    const host = parts[parts.length - 2];
    if (/^\d+$/.test(host)) ports.add(Number(host));
  }
  return [...ports].sort((a, b) => a - b);
}

export function detectDocker(ctx) {
  const composeFile = ctx.firstOf(COMPOSE_FILES);
  const hasDockerfile = ctx.has('Dockerfile');
  if (!composeFile && !hasDockerfile) return;

  // A lone Dockerfile is often only used for deployment, so it is not a hard requirement.
  const severity = composeFile ? 'fail' : 'warn';
  const reason = composeFile ?? 'Dockerfile';

  let daemon;
  const daemonRunning = () => {
    daemon ??= exec('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 8000 });
    return daemon;
  };

  ctx.add('docker.cli', GROUP, async () => {
    if (!which('docker')) {
      return { status: severity, title: `Docker is not installed (the project has a ${reason})`, hint: installHint('docker') };
    }
    return null; // the daemon check reports the good news
  });

  ctx.add('docker.daemon', GROUP, async () => {
    if (!which('docker')) return null;
    const info = await daemonRunning();
    if (!info.ok) {
      return {
        status: severity,
        title: info.timedOut ? 'Docker is not responding' : 'Docker is installed, but the Docker daemon is not running',
        hint: startDockerHint(),
      };
    }
    return { status: 'pass', title: `Docker ${info.stdout.trim() || 'daemon'} is running` };
  });

  if (!composeFile) return;

  ctx.add('docker.compose', GROUP, async () => {
    if (!which('docker')) return null;
    const plugin = await exec('docker', ['compose', 'version']);
    if (plugin.ok || which('docker-compose')) return null;
    return {
      status: 'fail',
      title: `Docker Compose is not available (needed for ${composeFile})`,
      hint: 'https://docs.docker.com/compose/install/',
    };
  });

  ctx.add('docker.ports', GROUP, async () => {
    const ports = composeHostPorts(ctx.read(composeFile));
    if (!ports.length) return null;
    const busy = [];
    for (const port of ports) {
      if (await isPortInUse(port)) busy.push(port);
    }
    if (!busy.length) {
      return { status: 'pass', title: `Ports for ${composeFile} are free (${ports.join(', ')})` };
    }
    // Ports held by running containers usually mean the stack is already up.
    let published = '';
    if (which('docker') && (await daemonRunning()).ok) {
      published = (await exec('docker', ['ps', '--format', '{{.Ports}}'])).stdout;
    }
    const foreign = busy.filter((port) => !new RegExp(`:${port}->`).test(published));
    if (!foreign.length) {
      return { status: 'pass', title: `Ports ${busy.join(', ')} are served by running containers` };
    }
    return {
      status: 'warn',
      title: `Port${foreign.length === 1 ? '' : 's'} ${foreign.join(', ')} from ${composeFile} ${foreign.length === 1 ? 'is' : 'are'} already used by another program`,
      hint: `Find it with: ${whoUsesPortHint(foreign[0])}`,
    };
  });
}
