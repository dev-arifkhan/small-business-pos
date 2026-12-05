'use strict';
const { app, BrowserWindow, Menu, session, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const db = require('./services/db');
const Backup = require('./services/backup');
const ipc = require('./ipc');

const DEV = process.argv.includes('--dev');
// Lets a separate (demo/test) data folder be used without touching real data.
if (process.env.POS_DATA_DIR) app.setPath('userData', process.env.POS_DATA_DIR);
const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const INDEX_URL = pathToFileURL(path.join(RENDERER_DIR, 'index.html')).toString();
const APP_URL_PREFIX = pathToFileURL(RENDERER_DIR).toString();

let win = null;
let logFile = null;
let errorDialogShown = false;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    if (logFile) {
      try { if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, logFile + '.old'); } catch (_) { /* new file */ }
      fs.appendFileSync(logFile, line);
    }
  } catch (_) { /* logging must never crash the app */ }
  if (DEV) console.log(line.trim());
}

function fatal(title, err) {
  log(`${title}: ${err && err.stack ? err.stack : err}`);
  if (errorDialogShown) return;
  errorDialogShown = true;
  dialog.showErrorBox(title, `${err && err.message ? err.message : err}\n\nDetails were written to:\n${logFile || '(log unavailable)'}`);
  errorDialogShown = false;
}

process.on('uncaughtException', (e) => fatal('Unexpected error', e));
process.on('unhandledRejection', (e) => log(`Unhandled rejection: ${e && e.stack ? e.stack : e}`));

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
}

// Security: no navigation, no new windows, no permission prompts, no remote content.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e, url) => { if (url !== contents.getURL()) e.preventDefault(); });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'none'; frame-src about:; object-src 'none'; base-uri 'none'; form-action 'none'";

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 840, minWidth: 800, minHeight: 560, resizable: true, maximizable: true, show: false, backgroundColor: '#f3f5f8',
    title: 'Small Business POS', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
      allowRunningInsecureContent: false, experimentalFeatures: false, spellcheck: false, devTools: DEV,
    },
  });
  ipc.setWindow(win);
  win.once('ready-to-show', () => win.show());
  win.webContents.on('render-process-gone', (_e, details) => {
    log(`Renderer process gone: ${details.reason}`);
    ipc.signOut();
    dialog.showMessageBoxSync(win, { type: 'error', title: 'Small Business POS', message: 'The window stopped working and will be reloaded.',
      detail: 'Your saved sales and products are safe. Any unfinished cart was not saved.' });
    if (!win.isDestroyed()) win.loadURL(INDEX_URL);
  });
  win.webContents.on('unresponsive', () => log('Window became unresponsive'));
  win.on('closed', () => { win = null; });
  win.loadURL(INDEX_URL);
  if (DEV) win.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const userData = app.getPath('userData');
  logFile = path.join(userData, 'logs', 'app.log');
  try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); } catch (_) { logFile = null; }
  log(`Starting v${app.getVersion()} — data folder ${userData}`);

  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] } });
  });

  try {
    db.open(path.join(userData, 'data', 'pos.db'));
    Backup.init({ defaultDir: path.join(userData, 'backups') });
  } catch (e) {
    fatal('Cannot open the database', e);
    app.quit();
    return;
  }

  createWindow();
  ipc.register({ window: win, appUrlPrefix: APP_URL_PREFIX, logger: log });

  const autoBackup = () => Backup.runAutoIfDue(log).catch((e) => log(`Auto backup error: ${e.message}`));
  setTimeout(autoBackup, 15 * 1000);
  setInterval(autoBackup, 60 * 60 * 1000);
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { try { db.close(); } catch (_) { /* ignore */ } });
