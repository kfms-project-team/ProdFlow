import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const apiRequire = createRequire(resolve(root, 'apps/api/package.json'));
const webRequire = createRequire(resolve(root, 'apps/web/package.json'));
const run = (args, cwd = root) => {
  const r = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status || 1);
};
run([apiRequire.resolve('typescript/bin/tsc'), '-p', 'apps/api/tsconfig.json']);
run([webRequire.resolve('typescript/bin/tsc'), '-p', 'apps/web/tsconfig.json']);
run(
  [resolve(dirname(webRequire.resolve('vite/package.json')), 'bin/vite.js'), 'build'],
  resolve(root, 'apps/web'),
);
run(['--test', 'apps/api/test/integration.test.cjs']);
