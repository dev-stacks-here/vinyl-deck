const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('vinylDesktop', {
  pickMusicFolder: () => ipcRenderer.invoke('pick-music-folder'),
  loadSavedFolder: () => ipcRenderer.invoke('load-saved-folder'),
  scanPaths: (paths) => ipcRenderer.invoke('scan-paths', paths),
  readMp3TagSlices: (filePath) => ipcRenderer.invoke('read-mp3-tag-slices', filePath),
  readAudioFileBytes: (filePath) => ipcRenderer.invoke('read-audio-file-bytes', filePath),
  getDroppedFilePaths: (fileList) => {
    const out = [];
    for (const file of fileList) {
      try {
        const p = webUtils.getPathForFile(file);
        if (p) out.push(p);
      } catch (_) {}
    }
    return out;
  }
});
