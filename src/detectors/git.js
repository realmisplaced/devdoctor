import fs from 'node:fs';
import { exec, which } from '../exec.js';
import { installHint } from '../platform.js';

const GROUP = 'Git';

export function detectGit(ctx) {
  if (!ctx.isRoot || !ctx.has('.git') || !which('git')) return;

  if (ctx.has('.gitmodules')) {
    ctx.add('git.submodules', GROUP, async () => {
      const status = await exec('git', ['submodule', 'status'], { cwd: ctx.dir });
      if (!status.ok) return null;
      const lines = status.stdout.split(/\r?\n/).filter((line) => line.trim());
      if (!lines.length) return null;
      const missing = lines.filter((line) => line.startsWith('-')).map((line) => line.trim().split(/\s+/)[1]);
      if (!missing.length) {
        return { status: 'pass', title: `All ${lines.length} git submodules are checked out` };
      }
      return {
        status: 'fail',
        title: `${missing.length} git submodule${missing.length === 1 ? ' is' : 's are'} not checked out`,
        details: [`missing: ${missing.join(', ')}`],
        fix: {
          description: 'Check out git submodules',
          command: 'git submodule update --init --recursive',
          cwd: ctx.dir,
          auto: true,
        },
      };
    });
  }

  if (/filter=lfs/.test(ctx.read('.gitattributes') ?? '')) {
    ctx.add('git.lfs', GROUP, async () => {
      const lfs = await exec('git', ['lfs', 'version'], { cwd: ctx.dir });
      if (lfs.ok) return { status: 'pass', title: 'Git LFS is installed' };
      return {
        status: 'fail',
        title: 'Git LFS is not installed, so large files are only placeholder text',
        hint: `${installHint('git-lfs')}, then: git lfs install && git lfs pull`,
      };
    });
  }

  // Hooks live in .git/hooks only for a normal clone (not worktrees or submodules).
  const plainClone = ctx.isDir('.git');

  if (ctx.has('.pre-commit-config.yaml') && plainClone) {
    ctx.add('git.hooks', GROUP, async () => {
      if (!which('pre-commit')) {
        return {
          status: 'warn',
          title: 'pre-commit is not installed (the project has a .pre-commit-config.yaml)',
          hint: `${installHint('pre-commit')}, then: pre-commit install`,
        };
      }
      const hooksPath = (await exec('git', ['config', 'core.hooksPath'], { cwd: ctx.dir })).stdout.trim();
      if (hooksPath || fs.existsSync(ctx.path('.git/hooks/pre-commit'))) {
        return { status: 'pass', title: 'pre-commit hooks are installed' };
      }
      return {
        status: 'warn',
        title: 'pre-commit hooks are not installed in this clone',
        fix: { description: 'Install the pre-commit git hooks', command: 'pre-commit install', cwd: ctx.dir, auto: true },
      };
    });
  } else if (ctx.isDir('.husky') && plainClone) {
    ctx.add('git.hooks', GROUP, async () => {
      const hooksPath = (await exec('git', ['config', 'core.hooksPath'], { cwd: ctx.dir })).stdout.trim();
      if (hooksPath) return { status: 'pass', title: 'Husky git hooks are active' };
      return {
        status: 'warn',
        title: 'Husky git hooks are not active in this clone',
        hint: 'Install dependencies (the "prepare" script enables them), or run: npx husky',
      };
    });
  }
}
