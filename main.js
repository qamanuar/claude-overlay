// Claude Overlay: claude.ai in a floating window that lives in the macOS menu bar or the Windows tray.

// ---- Settings ---------------------------------------------------------------
const HOTKEY = 'CommandOrControl+Shift+Space'; // Cmd+Shift+Space on Mac, Ctrl+Shift+Space on Windows
const URL = 'https://claude.ai/new';
const SIZE = { width: 460, height: 720 };
const OPACITY_STEPS = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1]; // choices in the Transparency menu
const MIN_OPACITY = 0.1; // the most see-through the window can go
const CLIPBOARD_POLL_MS = 600; // how often to check the clipboard for a new screenshot

const MARGIN = 10; // gap from the screen edge / menu bar for the default position
const PARTITION = 'persist:claude';
// Hosts (and their subdomains) that open inside the app. Everything else goes to the default browser.
const IN_APP_HOSTS = ['claude.ai', 'anthropic.com', 'accounts.google.com', 'appleid.apple.com'];
// -----------------------------------------------------------------------------

const { app, BrowserWindow, Tray, Menu, globalShortcut, shell, screen, session, nativeImage, clipboard } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
const MOD = IS_MAC ? 'Cmd' : 'Ctrl'; // for labels
const ALT = IS_MAC ? 'Option' : 'Alt';
const SCREENSHOT_KEYS = IS_MAC ? 'Cmd+Ctrl+Shift+4' : 'Win+Shift+S';
const HIDDEN_ARG = '--hidden'; // passed by "Start at login" on Windows

const UA_OS = IS_MAC ? 'Macintosh; Intel Mac OS X 10_15_7' : IS_WIN ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
const CHROME_UA =
  `Mozilla/5.0 (${UA_OS}) AppleWebKit/537.36 ` +
  `(KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

let win = null;
let tray = null;
let quitting = false;
let lastBlurHide = 0;
let lastBlur = 0;

// ---- Persisted settings -------------------------------------------------------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const defaults = { bounds: null, alwaysOnTop: true, hideOnBlur: false, openAtLogin: false, opacity: 1, autoPasteScreenshots: true };
let settings = { ...defaults };

function loadSettings() {
  try {
    settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    settings = { ...defaults };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (err) {
    console.warn('Could not save settings:', err.message);
  }
}

let saveTimer = null;
function saveBoundsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (win && !win.isDestroyed()) {
      settings.bounds = win.getBounds();
      saveSettings();
    }
  }, 400);
}

// ---- Window placement ---------------------------------------------------------
function defaultBounds() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const wa = display.workArea; // excludes the menu bar
  const width = Math.min(SIZE.width, wa.width - MARGIN * 2);
  const height = Math.min(SIZE.height, wa.height - MARGIN * 2);
  return { x: wa.x + wa.width - width - MARGIN, y: wa.y + MARGIN, width, height };
}

// Saved bounds count as valid if a usable part of the window (its top strip) is on a connected display.
function boundsAreVisible(b) {
  if (!b || [b.x, b.y, b.width, b.height].some((n) => typeof n !== 'number')) return false;
  const strip = { x: b.x, y: b.y, width: b.width, height: Math.min(40, b.height) };
  return screen.getAllDisplays().some(({ workArea: wa }) => {
    const w = Math.min(strip.x + strip.width, wa.x + wa.width) - Math.max(strip.x, wa.x);
    const h = Math.min(strip.y + strip.height, wa.y + wa.height) - Math.max(strip.y, wa.y);
    return w >= 100 && h >= 20;
  });
}

function initialBounds() {
  return boundsAreVisible(settings.bounds) ? settings.bounds : defaultBounds();
}

function resetPosition() {
  if (!win) return;
  win.setBounds(defaultBounds());
  settings.bounds = win.getBounds();
  saveSettings();
  showWindow();
}

// ---- Links --------------------------------------------------------------------
function isInAppUrl(url) {
  try {
    const { protocol, hostname } = new globalThis.URL(url);
    if (protocol !== 'https:') return false;
    return IN_APP_HOSTS.some((h) => hostname === h || hostname.endsWith('.' + h));
  } catch {
    return false;
  }
}

function openExternal(url) {
  try {
    const { protocol } = new globalThis.URL(url);
    if (['https:', 'http:', 'mailto:'].includes(protocol)) shell.openExternal(url);
  } catch {}
}

function handleLinks(contents, parent) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isInAppUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent, // keeps sign-in popups above the floating window
          width: 520,
          height: 720,
          minimizable: false,
          fullscreenable: false,
          autoHideMenuBar: true,
          webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
        },
      };
    }
    openExternal(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child) => {
    child.removeMenu();
    handleLinks(child.webContents, child);
  });
}

// ---- Main window --------------------------------------------------------------
function createWindow() {
  win = new BrowserWindow({
    ...initialBounds(),
    minWidth: 320,
    minHeight: 400,
    show: false,
    resizable: true,
    minimizable: false, // minimized windows go to the Dock/taskbar, which this app doesn't use
    skipTaskbar: !IS_MAC, // Windows: live in the tray only, like the Mac menu bar
    fullscreenable: false,
    title: 'Claude',
    backgroundColor: '#262624',
    autoHideMenuBar: true,
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  win.removeMenu();
  applyAlwaysOnTop();
  applyOpacity();
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // The main window only navigates to in-app hosts; other links open in the browser.
  win.webContents.on('will-navigate', (event, url) => {
    if (!isInAppUrl(url)) {
      event.preventDefault();
      openExternal(url);
    }
  });
  handleLinks(win.webContents, win);
  if (!IS_MAC) handleWindowsShortcuts(win.webContents);

  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('move', saveBoundsSoon);
  win.on('resize', saveBoundsSoon);
  win.on('blur', () => {
    lastBlur = Date.now();
    if (!settings.hideOnBlur) return;
    // Wait a moment: focus may have moved to one of our own popups (e.g. Google sign-in).
    setTimeout(() => {
      if (!win || !win.isVisible() || BrowserWindow.getFocusedWindow()) return;
      if (win.webContents.isDevToolsFocused()) return;
      lastBlurHide = Date.now();
      win.hide();
    }, 120);
  });

  win.loadURL(URL, { userAgent: CHROME_UA });
}

function applyAlwaysOnTop() {
  if (!win) return;
  if (settings.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
  else win.setAlwaysOnTop(false);
}

// ---- Transparency ---------------------------------------------------------------
function applyOpacity() {
  if (!win) return;
  const o = Math.min(1, Math.max(MIN_OPACITY, Number(settings.opacity) || 1));
  settings.opacity = o;
  win.setOpacity(o);
}

function setOpacity(o) {
  settings.opacity = Math.round(Math.min(1, Math.max(MIN_OPACITY, o)) * 100) / 100;
  applyOpacity();
  saveSettings();
}

const moreOpaque = () => setOpacity(settings.opacity + 0.1);
const moreTransparent = () => setOpacity(settings.opacity - 0.1);

// ---- Auto-paste screenshots -----------------------------------------------------
// Cmd+Ctrl+Shift+4 (macOS) and Win+Shift+S (Windows) copy a screenshot to the clipboard, so instead of
// grabbing the key we watch the clipboard. A screenshot puts only image data on it; images
// copied from a browser or Finder also carry HTML, text or file entries, so those are skipped.
// Uses the async clipboard API (Electron 45+); the old readImage/availableFormats are gone.
let lastClipSig = null;
let clipBusy = false;
const OVERLAY_DEBUG = !!process.env.OVERLAY_DEBUG;

// Resolves to a hash of the clipboard's PNG if it holds a screenshot, otherwise null.
async function clipSigSafe() {
  try {
    const items = await clipboard.read();
    if (items.length !== 1) return null;
    const { types } = items[0];
    if (!types.includes('image/png')) return null;
    // Real MIME types other than images (text/html, text/plain, text/uri-list...) mean it's not a screenshot.
    if (types.some((t) => !t.startsWith('image/') && !t.startsWith('electron application/'))) return null;
    const blob = await items[0].getType('image/png');
    const buf = Buffer.from(await blob.arrayBuffer());
    if (!buf.length) return null;
    return crypto.createHash('sha1').update(buf).digest('hex');
  } catch (err) {
    if (OVERLAY_DEBUG) console.log('[clip] read failed:', err.message);
    return null;
  }
}

function pasteScreenshot() {
  if (!win) return;
  showWindow();
  const focusComposer = `(() => {
    const el = document.querySelector('div[contenteditable="true"].ProseMirror')
      || document.querySelector('[contenteditable="true"]')
      || document.querySelector('textarea');
    if (el) el.focus();
    return !!el;
  })()`;
  // Give the window a moment to come forward, then focus the chat box and paste.
  setTimeout(() => {
    win.webContents
      .executeJavaScript(focusComposer)
      .catch(() => false)
      .then((found) => {
        if (OVERLAY_DEBUG) console.log('[clip] pasting; chat box found:', found);
        win.webContents.paste();
      });
  }, 250);
}

async function checkClipboard() {
  if (clipBusy) return;
  clipBusy = true;
  try {
    const sig = await clipSigSafe();
    if (settings.autoPasteScreenshots && sig && sig !== lastClipSig) {
      if (OVERLAY_DEBUG) console.log('[clip] new screenshot', sig.slice(0, 8));
      pasteScreenshot();
    }
    lastClipSig = sig;
  } finally {
    clipBusy = false;
  }
}

async function startClipboardWatch() {
  lastClipSig = await clipSigSafe(); // don't paste whatever was already on the clipboard at launch
  setInterval(checkClipboard, CLIPBOARD_POLL_MS);
}

function showWindow() {
  if (!win) return;
  win.show();
  win.focus();
  app.focus({ steal: true });
}

function toggleWindow() {
  if (!win) return;
  // On Windows, clicking the tray icon takes focus from the window just before the click arrives.
  const wasFocused = win.isFocused() || (!IS_MAC && Date.now() - lastBlur < 300);
  if (win.isVisible() && wasFocused) win.hide();
  else if (Date.now() - lastBlurHide < 300) return; // the click that blurred it already hid it
  else showWindow();
}

function newChat() {
  if (!win) return;
  win.loadURL(URL, { userAgent: CHROME_UA });
  showWindow();
}

// ---- Tray ---------------------------------------------------------------------
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    {
      label: win && win.isVisible() ? 'Hide' : 'Show',
      accelerator: HOTKEY,
      registerAccelerator: false,
      click: () => (win && win.isVisible() ? win.hide() : showWindow()),
    },
    { label: 'New chat', click: newChat },
    { type: 'separator' },
    {
      label: 'Always on top',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => {
        settings.alwaysOnTop = item.checked;
        applyAlwaysOnTop();
        saveSettings();
      },
    },
    {
      label: 'Transparency',
      submenu: [
        ...OPACITY_STEPS.map((o) => ({
          label: o === 1 ? 'Solid (100%)' : `${Math.round(o * 100)}%`,
          type: 'radio',
          checked: Math.abs(settings.opacity - o) < 0.001,
          click: () => setOpacity(o),
        })),
        { type: 'separator' },
        { label: 'More solid', accelerator: 'CommandOrControl+Alt+Up', registerAccelerator: false, click: moreOpaque },
        { label: 'More see-through', accelerator: 'CommandOrControl+Alt+Down', registerAccelerator: false, click: moreTransparent },
      ],
    },
    {
      label: `Paste screenshots into chat (${SCREENSHOT_KEYS})`,
      type: 'checkbox',
      checked: settings.autoPasteScreenshots,
      click: (item) => {
        settings.autoPasteScreenshots = item.checked;
        if (item.checked) clipSigSafe().then((sig) => (lastClipSig = sig));
        saveSettings();
      },
    },
    {
      label: 'Hide when I click away',
      type: 'checkbox',
      checked: settings.hideOnBlur,
      click: (item) => {
        settings.hideOnBlur = item.checked;
        saveSettings();
      },
    },
    {
      label: 'Start at login',
      type: 'checkbox',
      checked: settings.openAtLogin,
      click: (item) => {
        settings.openAtLogin = item.checked;
        app.setLoginItemSettings(
          IS_MAC ? { openAtLogin: item.checked, openAsHidden: true } : { openAtLogin: item.checked, args: [HIDDEN_ARG] }
        );
        saveSettings();
      },
    },
    { type: 'separator' },
    { label: 'Reset window position', click: resetPosition },
    { label: 'Reload', click: () => win && win.webContents.reload() },
    { type: 'separator' },
    { label: 'Quit', accelerator: IS_MAC ? 'Command+Q' : undefined, click: () => app.quit() },
  ]);
}

function createTray() {
  // Mac: black template image that macOS tints for the menu bar. Windows: a colored icon that
  // shows up on both light and dark taskbars.
  const file = IS_MAC ? 'iconTemplate.png' : 'tray.png';
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', file));
  if (IS_MAC) icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip(`Claude Overlay (${MOD}+Shift+Space)`);
  tray.on('click', toggleWindow);
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()));
}

// Windows has no hidden app menu (the window has no menu bar), so handle its keys here.
// Ctrl+C/V/X/A/Z work on their own in the page.
function handleWindowsShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control) return;
    const key = input.key.toLowerCase();
    let handled = true;
    if (input.alt && key === 'arrowup') moreOpaque();
    else if (input.alt && key === 'arrowdown') moreTransparent();
    else if (!input.alt && key === 'r') contents.reload();
    else if (!input.alt && key === 'w') win && win.hide();
    else if (!input.alt && key === 'q') app.quit();
    else if (!input.alt && (key === '=' || key === '+')) contents.setZoomLevel(contents.getZoomLevel() + 0.5);
    else if (!input.alt && key === '-') contents.setZoomLevel(contents.getZoomLevel() - 0.5);
    else if (!input.alt && key === '0') contents.setZoomLevel(0);
    else if (input.shift && key === 'i') contents.toggleDevTools();
    else handled = false;
    if (handled) event.preventDefault();
  });
}

// Hidden app menu (Mac): never shown (no Dock/menu bar), but it keeps Cmd+C/V/X/A/Z, Cmd+R and Cmd+W working.
function setAppMenu() {
  if (!IS_MAC) return;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { label: 'More solid', accelerator: 'CommandOrControl+Alt+Up', click: moreOpaque },
          { label: 'More see-through', accelerator: 'CommandOrControl+Alt+Down', click: moreTransparent },
        ],
      },
      { label: 'Window', submenu: [{ role: 'close' }] },
    ])
  );
}

// ---- Launch -------------------------------------------------------------------
function openedAtLogin() {
  if (!IS_MAC) return process.argv.includes(HIDDEN_ARG);
  const login = app.getLoginItemSettings();
  if (login.wasOpenedAtLogin || login.wasOpenedAsHidden) return true;
  // Newer macOS no longer reports wasOpenedAtLogin; a launch right after boot with the option on counts.
  return settings.openAtLogin && os.uptime() < 180;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    if (app.dock) app.dock.hide();
    loadSettings();
    settings.openAtLogin = app.getLoginItemSettings(IS_MAC ? undefined : { args: [HIDDEN_ARG] }).openAtLogin;
    if (IS_WIN) app.setAppUserModelId('local.claude-overlay');

    const ses = session.fromPartition(PARTITION);
    ses.setUserAgent(CHROME_UA);

    setAppMenu();
    createWindow();
    createTray();
    startClipboardWatch();

    if (!globalShortcut.register(HOTKEY, toggleWindow)) {
      console.warn(`Warning: could not register the global hotkey ${MOD}+Shift+Space; another app may be using it.`);
    }

    if (!openedAtLogin()) win.once('ready-to-show', showWindow);
  });

  app.on('before-quit', () => {
    quitting = true;
    if (win && !win.isDestroyed()) {
      settings.bounds = win.getBounds();
      saveSettings();
    }
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => {}); // stay alive in the menu bar / tray
  app.on('activate', showWindow);
}
