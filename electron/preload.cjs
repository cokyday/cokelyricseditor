const { contextBridge, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktopBridge', {
  isElectron: true,
  getPathForFile: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        const resolved = webUtils.getPathForFile(file);
        if (typeof resolved === 'string' && resolved.trim()) {
          return resolved.trim();
        }
      }
      if (file && typeof file.path === 'string' && file.path.trim()) {
        return file.path.trim();
      }
    } catch {
      // Ignore path resolution failure
    }
    return '';
  },
});
