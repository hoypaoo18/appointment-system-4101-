import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { connectCypressDatabase } from './cypress-database.mjs';

const root = path.resolve(import.meta.dirname, '..');
const logs = path.join(root, 'outputs', 'qa-local-20261031');
await mkdir(logs, { recursive: true });
try {
  const connection = await connectCypressDatabase(root, logs);
  await connection.end();
} catch (error) {
  console.error('Unable to start the local database: ' + error.message);
  process.exit(1);
}
const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'], {
  cwd: root, stdio: 'inherit', windowsHide: false,
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
