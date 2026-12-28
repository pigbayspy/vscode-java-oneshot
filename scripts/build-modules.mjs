import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const builds = {
  language: [['run', 'compile']],
  debug: [['run', 'compile']],
  test: [['run', 'compile'], ['exec', '--', 'webpack', '--mode', 'development']],
  maven: [['run', 'compile'], ['run', 'webpack']],
  gradle: [['run', 'compile']],
  project: [['run', 'compile']],
  help: [['run', 'compile']],
  spring: [['run', 'compile'], ['run', 'check-types']],
  'spring-initializr': [['run', 'compile']],
  'spring-dashboard': [['run', 'compile'], ['run', 'webpack']],
};
const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const selected = onlyArg
  ? onlyArg.slice('--only='.length).split(',').filter(Boolean)
  : Object.keys(builds);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

for (const name of selected) {
  if (!(name in builds)) throw new Error(`Unknown module: ${name}`);
  for (const args of builds[name]) {
    console.log(`\n[${name}] npm ${args.join(' ')}`);
    const result = spawnSync(npm, args, {
      cwd: path.join(root, 'modules', name),
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        npm_config_cache: path.join(root, '.cache', 'npm'),
      },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
