import net from 'net';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

let ollamaMock;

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
    timeout: 180000,
  },
  async onPrepare() {
    const mock = path.join(root, 'tests', 'ollama-mock.mjs');
    ollamaMock = spawn(process.execPath, [mock], {
      env: { ...process.env, PORT: '18114' },
      stdio: 'inherit',
    });
    const started = Date.now();
    await new Promise((resolve, reject) => {
      const tick = () => {
        const socket = net.connect(18114, '127.0.0.1', () => {
          socket.end();
          resolve();
        });
        socket.on('error', () => {
          if (Date.now() - started > 10000) reject(new Error('The Ollama mock did not start.'));
          else setTimeout(tick, 100);
        });
      };
      tick();
    });
  },
  onComplete() {
    if (ollamaMock && !ollamaMock.killed) ollamaMock.kill();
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
