import { shell } from './exec.js';

/** The automatic fixes worth running for a set of results, without duplicates. */
export function planFixes(results) {
  const plan = [];
  const seen = new Set();
  for (const result of results) {
    const fix = result.fix;
    if (!fix || !fix.auto || (result.status !== 'fail' && result.status !== 'warn')) continue;
    const key = fix.command ? `${fix.cwd ?? ''}\0${fix.command}` : result.id;
    if (seen.has(key)) continue;
    seen.add(key);
    plan.push({ id: result.id, dir: result.dir, ...fix });
  }
  return plan;
}

/**
 * Run the planned fixes one after another.
 * `onStart` is called before each fix; `stdio` decides where command output goes.
 */
export async function applyFixes(plan, { onStart = () => {}, stdio = 'inherit' } = {}) {
  const outcomes = [];
  for (const fix of plan) {
    onStart(fix);
    const outcome = { id: fix.id, description: fix.description, command: fix.command ?? null, ok: true, error: null };
    try {
      if (fix.apply) {
        await fix.apply();
      } else {
        const result = await shell(fix.command, { cwd: fix.cwd, inherit: stdio, timeout: 15 * 60_000 });
        if (!result.ok) {
          outcome.ok = false;
          outcome.error = result.timedOut ? 'timed out' : `exit code ${result.code}`;
        }
      }
    } catch (err) {
      outcome.ok = false;
      outcome.error = err?.message ?? String(err);
    }
    outcomes.push(outcome);
  }
  return outcomes;
}
