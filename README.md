# Claude Overlay

A small macOS menu bar / Windows tray app that opens [claude.ai/new](https://claude.ai/new) in a floating window. It has no Dock icon and doesn't appear in Cmd+Tab.

> Unofficial personal project, not affiliated with or endorsed by Anthropic. It's a window that loads claude.ai; you sign in with your own Claude account.

## Download (Windows)

Go to [**Releases**](https://github.com/qamanuar/claude-overlay/releases/latest) and download:

- **Claude-Overlay-Setup-1.0.0.exe**: installer (recommended)
- **Claude-Overlay-Portable-1.0.0.exe**: runs without installing

The app isn't code-signed, so Windows shows "Windows protected your PC" the first time. Click **More info**, then **Run anyway**. The app then appears in the system tray (bottom right, maybe under the **^** arrow). Press **Ctrl+Shift+Space** to show or hide it.

## Download (Mac)

Go to [**Releases**](https://github.com/qamanuar/claude-overlay/releases/latest) and download the DMG for your Mac (Apple menu > **About This Mac**, then check **Chip**):

- **Claude-Overlay-1.0.0-Mac-arm64.dmg**: Apple Silicon (M1, M2, M3, M4…)
- **Claude-Overlay-1.0.0-Mac-x64.dmg**: Intel

Open the DMG and drag **Claude Overlay** into **Applications**. The app isn't notarized by Apple, so the first time you open it macOS says it can't verify the app:

1. Click **Done** (not Move to Trash).
2. Open **System Settings > Privacy & Security**, scroll down, and click **Open Anyway** next to "Claude Overlay was blocked". Confirm with your password.

(On macOS 14 or older you can instead right-click the app and choose **Open**.) Or run this once in Terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/Claude Overlay.app"
```

The app appears in the menu bar (top right), not the Dock. Press **Cmd+Shift+Space** to show or hide it.

## Video guides

| 1. Install on Windows (32 s) | 2. How to use it (40 s) |
|---|---|
| [![How to install Claude Overlay](videos/1-how-to-install.jpg)](videos/1-how-to-install.mp4) | [![How to use Claude Overlay](videos/2-how-to-use.jpg)](videos/2-how-to-use.mp4) |
| [▶ Watch](videos/1-how-to-install.mp4) | [▶ Watch](videos/2-how-to-use.mp4) |

The videos show Windows. On a Mac it works the same way: use **Cmd** where the video says **Ctrl**, and **Cmd+Ctrl+Shift+4** for screenshots.

You can also download both videos from the [release page](https://github.com/qamanuar/claude-overlay/releases/latest).

## Run

```sh
npm install
npm start
```

## Use

- **Cmd+Shift+Space** shows or hides the window from anywhere.
- **Click** the menu bar icon to show or hide the window. **Right-click** it for the menu: Show/Hide, New chat, Always on top, Hide when I click away, Start at login, Reset window position, Reload, Quit.
- **Transparency**: right-click the menu bar icon, then **Transparency**, and pick a level from Solid down to 10%. While the window is focused, **Cmd+Option+Up** makes it more solid and **Cmd+Option+Down** more see-through. The level is remembered.
- **Screenshots to chat**: press **Cmd+Ctrl+Shift+4** (the macOS shortcut that copies a screenshot to the clipboard) and select an area. The window opens and the screenshot is pasted into the chat box. It works for any image-only clipboard copy, including Cmd+Ctrl+Shift+3. Turn it off with **Paste screenshots into chat** in the menu.
- Closing the window only hides it. Use **Quit** in the menu (or Cmd+Q while the window is focused) to exit.
- You stay signed in between launches. Sign-in with Google or Apple opens inside the app. Other links open in your default browser.

## Settings

`HOTKEY`, `URL` and `SIZE` are at the top of `main.js`. Window position, size and the menu toggles are saved to
`~/Library/Application Support/Claude Overlay/settings.json`. Delete that file to start fresh.

## Build a DMG

```sh
npm run build
```

This builds Apple Silicon and Intel DMGs in `dist/`. They're ad-hoc signed but not notarized: see [Download (Mac)](#download-mac) for how to open them.

## Windows

The same code runs on Windows. Differences:

- The icon is in the system tray (bottom right; it may be under the **^** arrow). It isn't on the taskbar.
- **Ctrl+Shift+Space** shows or hides the window. **Ctrl+Alt+Up / Down** changes transparency. **Ctrl+R** reloads, **Ctrl+W** hides, **Ctrl+Q** quits.
- **Screenshots to chat**: press **Win+Shift+S** and select an area.
- Settings are saved in `%APPDATA%\Claude Overlay\settings.json`.

Build on a Mac or a Windows PC:

```sh
npm run build:win
```

This writes two files to `dist/`:

- `Claude-Overlay-Setup-1.0.0.exe`: installer. Adds a Start menu shortcut and an uninstaller.
- `Claude-Overlay-Portable-1.0.0.exe`: runs without installing.

They're unsigned, so Windows SmartScreen shows "Windows protected your PC" the first time. Click **More info**, then **Run anyway**.

## Notes

- **Start at login** registers whichever app is running. Turn it on from the built app in `/Applications`, not from `npm start`.
- The menu bar icons are made by `npm run icons` (`scripts/make-icons.js`), which writes `assets/iconTemplate.png` and `@2x`.
