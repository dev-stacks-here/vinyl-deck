const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let mainWindow = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'library.json');
}

function readSavedFolderPath() {
  try {
    const raw = fs.readFileSync(getConfigPath(), 'utf8');
    const data = JSON.parse(raw);
    if (data && typeof data.folderPath === 'string' && fs.existsSync(data.folderPath)) {
      return data.folderPath;
    }
  } catch (_) {}
  return null;
}

function saveFolderPath(folderPath) {
  try {
    fs.writeFileSync(
      getConfigPath(),
      JSON.stringify({ folderPath }, null, 2),
      'utf8'
    );
  } catch (_) {}
}

const SUPPORTED_AUDIO_EXTS = new Set([
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
  '.webm',
  '.mp4',
  '.wma'
]);

function walkMp3Files(targetPath, outList) {
  let stat;
  try {
    stat = fs.statSync(targetPath);
  } catch (_) {
    return;
  }

  if (stat.isFile()) {
    if (SUPPORTED_AUDIO_EXTS.has(path.extname(targetPath).toLowerCase())) {
      outList.push({
        name: path.basename(targetPath),
        path: targetPath,
        size: stat.size,
        fileUrl: pathToFileURL(targetPath).href
      });
    }
    return;
  }

  if (stat.isDirectory()) {
    let entries = [];
    try {
      entries = fs.readdirSync(targetPath, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      walkMp3Files(path.join(targetPath, entry.name), outList);
    }
  }
}

function scanTargetPaths(targetPaths, rememberSingleDir = false) {
  const files = [];
  for (const p of targetPaths) {
    walkMp3Files(p, files);
  }
  files.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true })
  );

  let folderName = 'Music Library';
  let folderPath = '';
  if (targetPaths.length === 1) {
    try {
      const st = fs.statSync(targetPaths[0]);
      if (st.isDirectory()) {
        folderPath = targetPaths[0];
        folderName = path.basename(folderPath) || folderPath;
        if (rememberSingleDir) saveFolderPath(folderPath);
      } else {
        folderName = path.basename(path.dirname(targetPaths[0])) || 'Dropped MP3s';
      }
    } catch (_) {}
  }

  return { folderName, folderPath, files };
}

async function readMp3TagSlices(filePath) {
  let handle = null;
  try {
    const stat = await fs.promises.stat(filePath);
    handle = await fs.promises.open(filePath, 'r');

    const head10 = Buffer.alloc(12);
    const { bytesRead } = await handle.read(head10, 0, 12, 0);
    let headerBuf = Buffer.alloc(0);

    if (
      bytesRead >= 10 &&
      head10[0] === 0x49 &&
      head10[1] === 0x44 &&
      head10[2] === 0x33
    ) {
      const tagSize =
        ((head10[6] & 0x7f) << 21) |
        ((head10[7] & 0x7f) << 14) |
        ((head10[8] & 0x7f) << 7) |
        (head10[9] & 0x7f);
      const totalTagBytes = Math.min(stat.size, 10 + tagSize, 16 * 1024 * 1024);
      headerBuf = Buffer.alloc(totalTagBytes);
      await handle.read(headerBuf, 0, totalTagBytes, 0);
    } else if (
      bytesRead >= 4 &&
      head10[0] === 0x66 &&
      head10[1] === 0x4c &&
      head10[2] === 0x61 &&
      head10[3] === 0x43
    ) {
      const cap = Math.min(stat.size, 4 * 1024 * 1024);
      headerBuf = Buffer.alloc(cap);
      await handle.read(headerBuf, 0, cap, 0);
    } else if (
      bytesRead >= 8 &&
      head10[4] === 0x66 &&
      head10[5] === 0x74 &&
      head10[6] === 0x79 &&
      head10[7] === 0x70
    ) {
      const cap = Math.min(stat.size, 2 * 1024 * 1024);
      headerBuf = Buffer.alloc(cap);
      await handle.read(headerBuf, 0, cap, 0);
    }

    let tailBuf = Buffer.alloc(0);
    if (stat.size >= 128) {
      tailBuf = Buffer.alloc(128);
      await handle.read(tailBuf, 0, 128, stat.size - 128);
    }

    return {
      headerBytes: new Uint8Array(headerBuf),
      tailBytes: new Uint8Array(tailBuf)
    };
  } catch (_) {
    return {
      headerBytes: new Uint8Array(0),
      tailBytes: new Uint8Array(0)
    };
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch (_) {}
    }
  }
}

function createWindow() {
  Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 740,
    minHeight: 620,
    title: 'Vinyl Deck',
    backgroundColor: '#0f1115',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

ipcMain.handle('pick-music-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Music Folder',
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return { canceled: true };
  }
  const scanned = scanTargetPaths([result.filePaths[0]], true);
  return { canceled: false, ...scanned };
});

ipcMain.handle('load-saved-folder', async () => {
  const saved = readSavedFolderPath();
  if (!saved) return null;
  return scanTargetPaths([saved], false);
});

ipcMain.handle('scan-paths', async (_event, paths) => {
  if (!Array.isArray(paths) || paths.length === 0) {
    return { folderName: 'Dropped Files', folderPath: '', files: [] };
  }
  return scanTargetPaths(paths, paths.length === 1);
});

ipcMain.handle('read-mp3-tag-slices', async (_event, filePath) => {
  return readMp3TagSlices(filePath);
});

ipcMain.handle('read-audio-file-bytes', async (_event, filePath) => {
  try {
    const buf = await fs.promises.readFile(filePath);
    return new Uint8Array(buf);
  } catch (_) {
    return null;
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
