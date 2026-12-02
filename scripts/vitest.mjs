// Runs vitest from an upper-case drive path.
// On Windows a terminal can open the project as "d:\..." while Node resolves
// packages as "D:\...". Vitest then loads two copies of itself and every suite
// fails with "Vitest failed to find the runner". Starting it from the
// upper-case spelling keeps both the same. Elsewhere this is a plain pass-through.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const cli = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const { status } = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(status ?? 1);
