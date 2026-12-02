'use strict';
// Printing / PDF export through a hidden, locked-down window (no preload, no network).
const { BrowserWindow, session, dialog } = require('electron');
const fs = require('fs');
const Settings = require('./services/settings');
const Sales = require('./services/sales');
const Receipt = require('./receipt');
const { AppError } = require('./services/errors');

const MICRONS_PER_PX = 264.5833;
let partitionReady = false;

function lockPartition() {
  if (partitionReady) return;
  const ses = session.fromPartition('print');
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('data:') }));
  ses.setPermissionRequestHandler((wc, p, cb) => cb(false));
  partitionReady = true;
}

function receiptHtml(saleId, user) {
  const sale = Sales.getForUser(saleId, user);
  const S = Settings.getAll();
  return { sale, S, html: Receipt.build(sale, S, Settings.getLogo()) };
}

async function withWindow(html, fn) {
  lockPartition();
  const win = new BrowserWindow({
    show: false, width: 900, height: 1200,
    webPreferences: { partition: 'print', sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const heightPx = await win.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)');
    return await fn(win, heightPx);
  } finally { if (!win.isDestroyed()) win.destroy(); }
}

function printOnce(wc, options) {
  return new Promise((resolve, reject) => {
    wc.print(options, (ok, reason) => (ok || reason === 'cancelled' ? resolve(ok) : reject(new AppError(`Printing failed: ${reason}`))));
  });
}

async function print(saleId, user) {
  const { S, html } = receiptHtml(saleId, user);
  return withWindow(html, async (win, heightPx) => {
    const thermal = S.receipt_width !== 'a4';
    const opts = { silent: !!S.print_silent, printBackground: true, margins: { marginType: thermal ? 'none' : 'default' } };
    if (S.printer_name) opts.deviceName = S.printer_name;
    if (thermal) {
      opts.pageSize = { width: Number(S.receipt_width) * 1000, height: Math.max(Math.round((heightPx + 24) * MICRONS_PER_PX), 50000) };
    } else opts.pageSize = 'A4';
    const printed = await printOnce(win.webContents, opts);
    return { printed };
  });
}

async function savePdf(saleId, user, parentWindow) {
  const { sale, S, html } = receiptHtml(saleId, user);
  const res = await dialog.showSaveDialog(parentWindow, {
    title: 'Save invoice as PDF', defaultPath: `Invoice-${sale.invoice_no}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePath) return { saved: false };
  const buf = await withWindow(html, (win, heightPx) => {
    const thermal = S.receipt_width !== 'a4';
    return win.webContents.printToPDF({
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      pageSize: thermal ? { width: Number(S.receipt_width) / 25.4, height: Math.max((heightPx + 24) / 96, 1) } : 'A4',
    });
  });
  try { fs.writeFileSync(res.filePath, buf); } catch (e) { throw new AppError(`Could not save the PDF: ${e.message}`); }
  return { saved: true, path: res.filePath };
}

async function listPrinters(win) {
  const list = await win.webContents.getPrintersAsync();
  return list.map((p) => ({ name: p.name, isDefault: !!p.isDefault }));
}

module.exports = { print, savePdf, receiptHtml, listPrinters };
