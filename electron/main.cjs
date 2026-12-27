const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('node:path'), os = require('node:os');
let win, relay;
app.commandLine.appendSwitch('disable-renderer-backgrounding');
const lan = () => Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
function create() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 680, backgroundColor: '#05070a', title: 'Iron Vesper', show: !process.env.IV_HIDDEN, autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}
ipcMain.handle('relay', async () => {
  if (!relay) { const { startRelay } = await import('../server/relay.mjs'); try { relay = await startRelay(8787); } catch (e) { if (e.code !== 'EADDRINUSE') throw e; relay = { port: 8787 }; } }
  return { port: relay.port, addresses: lan() };
});
ipcMain.handle('fullscreen', (_e, v) => { win.setFullScreen(typeof v === 'boolean' ? v : !win.isFullScreen()); return win.isFullScreen(); });
ipcMain.handle('quit', () => app.quit());
app.whenReady().then(() => {
  // no browser shortcuts such as Ctrl+W or Ctrl+R in the middle of a match
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'Edit', submenu: [{ role: 'copy' }, { role: 'paste' }] }]) : null); create();
});
app.on('window-all-closed', () => app.quit());
