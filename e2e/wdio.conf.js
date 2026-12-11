import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exeName = process.platform === 'win32' ? 'snappart-3d.exe' : 'snappart-3d';
const application = path.join(root, 'src-tauri', 'target', 'release', exeName);
const driverName = process.platform === 'win32' ? 'tauri-driver.exe' : 'tauri-driver';
const driverBin = path.join(os.homedir(), '.cargo', 'bin', driverName);

let tauriDriver;
let closed = false;

function closeTauriDriver() {
  if (closed) return;
  closed = true;
  if (tauriDriver && !tauriDriver.killed) tauriDriver.kill();
}

export const config = {
  runner: 'local',
  host: '127.0.0.1',
  port: 4444,
  specs: ['./specs/**/*.js'],
  maxInstances: 1,
  capabilities: [
    {
      maxInstances: 1,
      'tauri:options': { application },
    },
  ],
  logLevel: 'info',
  waitforTimeout: 30000,
  connectionRetryTimeout: 120000,
  connectionRetryCount: 3,
  framework: 'mocha',
  reporters: ['spec'],
  mochaOpts: {
    ui: 'bdd',
    timeout: 90000,
  },
  beforeSession() {
    tauriDriver = spawn(driverBin, [], { stdio: 'inherit' });
    tauriDriver.on('error', (error) => {
      console.error('tauri-driver failed to start:', error);
      process.exit(1);
    });
    tauriDriver.on('exit', (code) => {
      if (!closed) console.error('tauri-driver exited:', code);
    });
  },
  afterSession() {
    closeTauriDriver();
  },
};
