/**
 * Claude Code hook: makes sure interface work goes through the dreampdf-design skill.
 *
 *   PostToolUse (Edit, Write, Bash, PowerShell, Skill): notes that interface files were changed, and
 *     reminds Claude once to load the skill; notes when the skill was loaded.
 *   Stop: if interface files were changed, the skill must have been loaded and the design check
 *     must pass. Asks once per stop, so it can never loop.
 *
 * Never fails a session: any error here lets the work go on.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI_FILE = /apps[\\/]+desktop[\\/]+src[\\/].*\.(tsx|css)$|apps[\\/]+desktop[\\/]+src[\\/]+lib[\\/]+(shortcuts|theme|viewTransition)\.ts$/i;
/** A shell command that writes to an interface file (sed -i, >, tee, patch, git apply, a script...). */
const UI_COMMAND = /(src[\\/]+components|index\.css|\.tsx)/i;
const WRITES = /sed -i|perl -\S*i|\btee\b|>\s*["']?\S*\.(tsx|css)|\bpatch\b|git apply|open\([^)]*['"]w|writeFile|Set-Content|Out-File|Copy-Item|\bcp\b|\bmv\b/i;

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const dir = join(tmpdir(), 'dreampdf-design-hook');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${String(input.session_id ?? 'none').replace(/[^\w-]/g, '')}.json`);
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const save = () => writeFileSync(file, JSON.stringify(state));
  const answer = (o) => process.stdout.write(JSON.stringify(o));

  if (input.hook_event_name === 'PostToolUse') {
    const t = input.tool_input ?? {};
    if (input.tool_name === 'Skill') {
      if (/(^|:)dreampdf-design$/.test(t.skill ?? '')) {
        state.skill = true;
        save();
      }
    } else if (t.file_path ? UI_FILE.test(t.file_path) : t.command && UI_COMMAND.test(t.command) && WRITES.test(t.command)) {
      const first = !state.changed;
      state.changed = true;
      save();
      if (first && !state.skill) {
        answer({
          hookSpecificOutput: {
            hookEventName: 'PostToolUse',
            additionalContext:
              'You changed part of DreamPDF\'s interface. Load the dreampdf-design skill now (Skill tool) if you haven\'t: answer its "Before" questions, build from the shared parts, and finish with its "After" steps and scorecard.',
          },
        });
      }
    }
  } else if (input.hook_event_name === 'Stop' && state.changed && !input.stop_hook_active) {
    const reasons = [];
    if (!state.skill)
      reasons.push('Interface files were changed but the dreampdf-design skill was not loaded. Load it and do its "After" steps (screenshots, scorecard with at least three weaknesses).');
    const check = spawnSync(process.execPath, [join(root, 'scripts/design-check.mjs')], { encoding: 'utf8', timeout: 20000 });
    if (check.status === 1) reasons.push(`The design check fails:\n${(check.stderr || '').trim().slice(0, 3000)}`);
    if (reasons.length) answer({ decision: 'block', reason: reasons.join('\n\n') });
    else {
      state.changed = false; // the next change is checked again
      save();
    }
  }
} catch {
  /* never get in the way */
}
