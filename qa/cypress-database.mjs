import mysql from 'mysql2/promise';
import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function connectCypressDatabase(root, output) {
  const config = { host: '127.0.0.1', port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', connectTimeout: 2000 };
  const connect = () => mysql.createConnection(config);
  try { return await connect(); }
  catch (error) {
    if (error.code !== 'ECONNREFUSED') throw new Error('Cannot connect to the local QA database. Check DB_USER and DB_PASSWORD in .env.local. ' + error.message, { cause: error });
    if (process.platform !== 'win32' || config.port !== 3307) {
      throw new Error(`No local database is listening on port ${config.port}. Start MySQL/MariaDB in Laragon or XAMPP, or correct DB_PORT in .env.local.`, { cause: error });
    }
  }

  // Start only this project's existing private QA instance, never a hosting DB
  // or the user's normal MySQL service. Do not initialize or replace its data.
  const data = path.join(root, 'outputs', 'qa-local-20261031', 'mysql-data');
  const ini = path.join(data, 'my.ini');
  const executable = 'C:\\xampp\\mysql\\bin\\mysqld.exe';
  try {
    await access(executable);
    const settings = await readFile(ini, 'utf8');
    const configuredData = /^datadir\s*=\s*(.+)$/mi.exec(settings)?.[1].trim();
    const configuredPort = /^port\s*=\s*(\d+)\s*$/mi.exec(settings)?.[1];
    if (!configuredData || path.resolve(configuredData).toLowerCase() !== data.toLowerCase() || configuredPort !== '3307') {
      throw new Error('Private QA database configuration does not match this project.');
    }
    await access(path.join(data, 'mysql'));
  } catch (error) {
    throw new Error('Port 3307 is stopped and the existing private QA database is unavailable. Start your local database and set DB_PORT to its port in .env.local. ' + error.message, { cause: error });
  }

  const log = path.join(output, 'database-startup.log');
  const fd = openSync(log, 'a');
  let child;
  const state = { error: null, exited: false };
  try {
    child = spawn(executable, ['--defaults-file=' + ini, '--bind-address=127.0.0.1', '--port=3307', '--console'], {
      cwd: root, detached: true, windowsHide: true, stdio: ['ignore', fd, fd],
    });
    child.once('error', error => { state.error = error; });
    child.once('exit', () => { state.exited = true; });
    child.unref();
  } finally { closeSync(fd); }
  console.log('Starting the existing private QA database on 127.0.0.1:3307...');
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const connection = await connect();
      console.log('QA database ready. It stays running for subsequent test commands.');
      return connection;
    } catch (error) {
      if (error.code !== 'ECONNREFUSED') throw new Error('QA database started, but authentication failed. Check .env.local. ' + error.message, { cause: error });
      if (state.error || state.exited) break;
      await delay(300);
    }
  }
  throw new Error('Could not start the private QA database. See ' + log, { cause: state.error || undefined });
}
