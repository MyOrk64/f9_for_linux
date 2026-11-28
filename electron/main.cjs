// F9 for Linux — janela própria (Electron), para os pacotes AppImage / deb / rpm.
// Serve a app numa porta local fixa (para as definições guardadas no navegador não se perderem)
// e autoriza o acesso MIDI com SysEx, que é o que a app precisa para falar com a FM9.
const { app, BrowserWindow, session, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'app');
const PORTS = [17929, 17930, 17931, 17932, 17933];
// parâmetros gerados pelo f9-linux-import (instalação com install.sh), se existirem
const USER_PARAMS = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'f9-linux', 'f9-params.json');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

// Ubuntu 24.04 e outras restringem o sandbox do Chromium dentro de um AppImage
if (process.env.APPIMAGE) app.commandLine.appendSwitch('no-sandbox');

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    let file = path.normalize(path.join(ROOT, p));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    if (p === '/f9-params.json' && fs.existsSync(USER_PARAMS)) file = USER_PARAMS;
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    const tryPort = (i) => {
      if (i >= PORTS.length) { reject(new Error('no free port')); return; }
      server.once('error', () => tryPort(i + 1));
      server.listen(PORTS[i], '127.0.0.1', () => resolve(PORTS[i]));
    };
    tryPort(0);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(async () => {
    const allowed = new Set(['midi', 'midiSysex']);
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((wc, permission) => allowed.has(permission));

    const port = await serve();
    win = new BrowserWindow({
      width: 1440,
      height: 940,
      title: 'F9 for Linux',
      icon: path.join(__dirname, '..', 'build', 'icon.png'),
      autoHideMenuBar: true,
      backgroundColor: '#14161a',
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    // ligações externas (GitHub, site da Fractal) abrem no navegador normal
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
    win.loadURL(`http://127.0.0.1:${port}/`);
  });

  app.on('window-all-closed', () => app.quit());
}
