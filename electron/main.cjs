const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const fs = require('node:fs');

class ServiceClient {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
    this.process = null;
  }

  start() {
    const userData = app.getPath('userData');
    fs.mkdirSync(userData, { recursive: true });
    const dbPath = path.join(userData, 'kexu.sqlite3');
    const templateDir = path.join(userData, 'templates');
    fs.mkdirSync(templateDir, { recursive: true });

    const isDev = !app.isPackaged;
    const developmentPython = process.platform === 'win32'
      ? path.join(__dirname, '..', 'backend', '.venv', 'Scripts', 'python.exe')
      : path.join(__dirname, '..', 'backend', '.venv', 'bin', 'python');
    const executable = isDev
      ? (process.env.KEXU_PYTHON || (fs.existsSync(developmentPython) ? developmentPython : 'python3'))
      : path.join(process.resourcesPath, 'service', process.platform === 'win32' ? 'kexu-service.exe' : 'kexu-service');
    const args = isDev
      ? [path.join(__dirname, '..', 'backend', 'service.py'), '--db', dbPath, '--templates', templateDir]
      : ['--db', dbPath, '--templates', templateDir];

    const child = spawn(executable, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.process = child;
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      try {
        const response = JSON.parse(line);
        const pending = this.pending.get(response.id);
        if (!pending) return;
        this.pending.delete(response.id);
        if (response.error) pending.reject(new Error(response.error.message || '本地服务调用失败'));
        else pending.resolve(response.result);
      } catch (error) {
        console.error('Invalid service response', line, error);
      }
    });
    child.stderr.on('data', (chunk) => console.error(`[kexu-service] ${chunk}`));
    const disconnect = (message) => {
      if (this.process !== child) return;
      this.process = null;
      for (const pending of this.pending.values()) pending.reject(new Error(message));
      this.pending.clear();
    };
    child.on('error', (error) => disconnect(`无法启动本地服务，请检查 Python 环境：${error.message}`));
    child.on('exit', (code) => disconnect(`本地服务已退出 (${code})`));
  }

  call(method, params = {}) {
    if (!this.process || !this.process.stdin.writable) return Promise.reject(new Error('本地服务尚未就绪'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  stop() {
    if (this.process) this.process.kill();
  }

  cancelAndRestart() {
    const child = this.process;
    this.process = null;
    for (const pending of this.pending.values()) pending.reject(new Error('排课已取消'));
    this.pending.clear();
    if (child) child.kill();
    this.start();
  }
}

const workbenchDemo = process.argv.includes('--workbench-demo');
const workbench = workbenchDemo || process.argv.includes('--workbench');
if (workbench) {
  const profile = workbenchDemo ? '课序工作台演示' : '课序工作台';
  const location = workbenchDemo ? path.join(app.getPath('appData'), profile)
    : process.env.KEXU_WORKBENCH_DATA || path.join(app.getPath('appData'), profile);
  fs.mkdirSync(location, { recursive: true });
  app.setPath('userData', location);
  if (!app.requestSingleInstanceLock()) app.exit();
}
const service = new ServiceClient();

async function savePackagedImportTemplate(filePath) {
  const templatePath = path.join(__dirname, 'assets', '课序排课数据模板.xlsx');
  if (!fs.existsSync(templatePath)) {
    return service.call('excel.createImportTemplate', { filePath });
  }
  await fs.promises.copyFile(templatePath, filePath);
  return { cancelled: false, path: filePath };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1536,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#ffffff',
    title: '课序',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  if (workbench) {
    win.webContents.on('will-prevent-unload', event => {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['继续使用', '仍然退出'], defaultId: 0, cancelId: 0,
        message: '当前有未保存的数据、进行中的操作或尚未同步的 Excel。',
        detail: '退出后未保存的编辑会丢失。已保存的课表会保留，待同步的文件可在下次启动后继续处理。',
      });
      if (choice === 1) event.preventDefault();
    });
    win.loadFile(path.join(__dirname, '..', 'docs', '课序-2.0-原型', '可运行原型', 'prototype.html'));
  } else if (!app.isPackaged) win.loadURL('http://127.0.0.1:5173');
  else win.loadFile(path.join(__dirname, '..', 'web-dist', 'index.html'));
}

const saveDialog = async (options) => {
  const result = await dialog.showSaveDialog(options);
  return result.canceled ? null : result.filePath;
};

const openDialog = async (options) => {
  const result = await dialog.showOpenDialog(options);
  return result.canceled ? null : result.filePaths[0];
};

function registerIpc() {
  if (workbench) {
    ipcMain.handle('workbench:state', () => service.call(workbenchDemo ? 'workbench.loadDemo' : 'workbench.state'));
    const actions = ['saveData', 'saveDisplay', 'generate', 'startSolve', 'solveProgress', 'cancelSolve', 'mutate', 'targets', 'publish'];
    for (const action of actions) {
      ipcMain.handle(`workbench:${action}`, (_, args) => service.call(`workbench.${action}`, action === 'publish' ? {} : args));
    }
    ipcMain.handle('workbench:openImport', async () => {
      const filePath = await openDialog({ properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
      return filePath ? service.call('workbench.openImport', { path: filePath }) : null;
    });
    ipcMain.handle('workbench:bind', async (_, { templates, exportTypes, includeIndex }) => {
      const filePath = await saveDialog({ title: '选择课表工作簿保存位置', defaultPath: '全部课表.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
      return filePath ? service.call('workbench.publish', { path: filePath, templates, export_types: exportTypes, include_index: includeIndex }) : null;
    });
  }
  ipcMain.handle('bootstrap:get', () => service.call('bootstrap.get'));
  ipcMain.handle('schedule:solve', (_, mode = 'quick') => service.call('schedule.solve', { mode, previewCandidate: mode === 'optimize' }));
  ipcMain.handle('schedule:cancel', () => { service.cancelAndRestart(); return { cancelled: true }; });
  ipcMain.handle('schedule:accept-candidate', () => service.call('schedule.acceptCandidate'));
  ipcMain.handle('schedule:discard-candidate', () => service.call('schedule.discardCandidate'));
  ipcMain.handle('schedule:swap-preview', (_, params) => service.call('schedule.swapPreview', params));
  ipcMain.handle('schedule:swap-suggestions', (_, params) => service.call('schedule.swapSuggestions', params));
  ipcMain.handle('schedule:swap-commit', (_, params) => service.call('schedule.swapCommit', params));
  ipcMain.handle('schedule:undo', () => service.call('schedule.undo'));
  ipcMain.handle('schedule:redo', () => service.call('schedule.redo'));
  ipcMain.handle('recovery:restore', (_, pointId) => service.call('recovery.restore', { pointId }));
  ipcMain.handle('rules:update', (_, rules) => service.call('rules.update', { rules }));
  ipcMain.handle('rules:update-with-subjects', (_, params) => service.call('rules.update', params));
  ipcMain.handle('settings:update', (_, settings) => service.call('settings.update', settings));
  ipcMain.handle('workflow:update-mode', (_, mode) => service.call('workflow.updateMode', { mode }));
  ipcMain.handle('teachers:update', (_, teachers) => service.call('teachers.update', { teachers }));
  ipcMain.handle('classes:upsert', (_, classes) => service.call('classes.upsert', { classes }));
  ipcMain.handle('classes:delete', (_, classId) => service.call('classes.delete', { classId }));
  ipcMain.handle('curriculum:upsert', (_, items) => service.call('curriculum.upsert', { items }));
  ipcMain.handle('curriculum:delete', (_, curriculumId) => service.call('curriculum.delete', { curriculumId }));
  ipcMain.handle('teaching-plan:upsert', (_, items) => service.call('teachingPlan.upsert', { items }));
  ipcMain.handle('assignments:upsert', (_, assignments) => service.call('assignments.upsert', { assignments }));
  ipcMain.handle('assignments:delete', (_, assignmentId) => service.call('assignments.delete', { assignmentId }));
  ipcMain.handle('excel:download-template', async (_, includeResources = false) => {
    const filePath = await saveDialog({ defaultPath: includeResources ? '课序排课数据模板（含场地）.xlsx' : '课序排课数据模板.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
    if (!filePath) return { cancelled: true };
    return workbench ? service.call('excel.createImportTemplate', { filePath, includeResources: includeResources === true }) : savePackagedImportTemplate(filePath);
  });
  ipcMain.handle('excel:validate-import', async () => {
    const filePath = await openDialog({ properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
    return filePath ? service.call('excel.validateImport', { filePath }) : { cancelled: true, rows: [] };
  });
  ipcMain.handle('excel:commit-import', () => service.call('excel.commitImport'));
  ipcMain.handle('export-template:import', async (_, exportType) => {
    const filePath = await openDialog({ properties: ['openFile'], filters: [{ name: 'Excel 模板', extensions: ['xlsx', 'xltx'] }] });
    return filePath ? service.call('exportTemplate.import', { filePath, exportType }) : { cancelled: true };
  });
  ipcMain.handle('export-template:preview', (_, params) => service.call('exportTemplate.preview', params));
  ipcMain.handle('export-template:save', (_, template) => service.call('exportTemplate.save', { template }));
  ipcMain.handle('export-template:copy', (_, templateId) => service.call('exportTemplate.copy', { templateId }));
  ipcMain.handle('export-template:delete', (_, templateId) => service.call('exportTemplate.delete', { templateId }));
  ipcMain.handle('schedule-export:run', async (_, params) => {
    const target = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (target.canceled) return { cancelled: true, paths: [] };
    return service.call('scheduleExport.run', { ...params, directory: target.filePaths[0] });
  });
  ipcMain.handle('schedule-export:run-all', async (_, params) => {
    const singleWorkbook = params.layout !== 'directories';
    const target = await dialog.showOpenDialog({
      title: singleWorkbook ? '选择“全部课表.xlsx”的保存目录' : '选择全部课表的导出根目录',
      buttonLabel: singleWorkbook ? '保存到此目录' : '导出到此目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (target.canceled) return { cancelled: true, paths: [] };
    return service.call('scheduleExport.runAll', { ...params, directory: target.filePaths[0] });
  });
  ipcMain.handle('system:reveal-path', async (_, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('导出位置不存在或已被移动');
    if (fs.statSync(filePath).isDirectory()) {
      const error = await shell.openPath(filePath);
      if (error) throw new Error(`无法打开导出目录：${error}`);
    } else {
      shell.showItemInFolder(filePath);
    }
  });
  ipcMain.handle('backup:export', async () => {
    const filePath = await saveDialog({ defaultPath: `课序备份-${new Date().toISOString().slice(0, 10)}.paike-backup`, filters: [{ name: '课序备份', extensions: ['paike-backup'] }] });
    return filePath ? service.call('backup.export', { filePath }) : { cancelled: true };
  });
  ipcMain.handle('backup:restore', async () => {
    const filePath = await openDialog({ properties: ['openFile'], filters: [{ name: '课序备份', extensions: ['paike-backup'] }] });
    return filePath ? service.call('backup.restore', { filePath }) : { cancelled: true };
  });
}

app.whenReady().then(() => {
  service.start();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => service.stop());
