import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const apiRequire = createRequire(resolve(root, 'apps/api/package.json'));
const webRequire = createRequire(resolve(root, 'apps/web/package.json'));
// Calling Node directly avoids platform-dependent .cmd shell quoting.
const children = [];
const run = (args, cwd = root) =>
  spawn(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true });
const build = run(
  [apiRequire.resolve('typescript/bin/tsc'), '-p', 'tsconfig.json'],
  resolve(root, 'apps/api'),
);
const code = await new Promise((res) => build.on('exit', res));
if (code !== 0) process.exit(Number(code) || 1);
children.push(run(['--env-file=.env', 'apps/api/dist/main.js']));
children.push(
  run(
    [
      resolve(dirname(webRequire.resolve('vite/package.json')), 'bin/vite.js'),
      '--host',
      '127.0.0.1',
    ],
    resolve(root, 'apps/web'),
  ),
);
let closing = false;
const stop = () => {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children)
  child.on('exit', (code) => {
    stop();
    process.exitCode = code || 0;
  });
