# Monexus Workspace for Windows

[Download Monexus for Windows (x64)](https://github.com/RafaelAlvizo/MonexusDesktop/releases/latest/download/Monexus-Workspace-Setup-x64.exe). Open the downloaded file, choose your desktop shortcuts and select **Install**. A newer installer offers **Install newest version?** and reopens the updated app automatically. Running the same version offers **Repair**. Select **Open Monexus** after a first install or repair.

Setup installs Microsoft Edge WebView2 if needed and checks the installed files against its package. Stay connected to the internet if setup needs to download WebView2. If a check fails, the wizard shows the step and Windows error code and offers **Retry** and **Open setup report**.

Select **Open Monexus** to launch the workspace. If Windows repeatedly refuses to create the browser window with error `0x8007139F`, Monexus automatically tries another display scaling mode with your existing profile. It remembers a working mode. Setup and the first launch share a report with the Windows build, WebView2 version, profile location, attempted modes and results. If startup still fails, the error dialog can open the report directly.

Save your work, select **Update** inside Monexus, and confirm **Install newest version?**. Monexus verifies the release version and SHA-256 digest, closes the workspace and tray, installs the update, and reopens the new version.

This repository contains the desktop client. Company records require a verified workspace account. A push to main runs the desktop model tests, builds on Windows and publishes the installer after the build succeeds.

IT can run the installer with `/quiet` in the intended user's Windows session. The exit code is zero after verification succeeds. Use `/desktop` or `/nodesktop` for the launcher and `/update-shortcut` or `/no-update-shortcut` for the updater. Setup remembers these choices for future updates. Reports are saved in the user's Monexus data folder under `Setup logs`, with the Windows temporary folder as a fallback.

To build locally on Windows x64, install Node.js 22 and run `npm ci` followed by `npm run installer`. The Windows build uses .NET Framework 4.8 and the system WebView2 runtime.

## Preparing an update

Edit the headings and bullets in [RELEASE_NOTES.md](../RELEASE_NOTES.md) before shipping each desktop version. The first launch after an upgrade shows these notes with the installed build number. Users can reopen them from **Inbox → Updates**.

The Windows build produces the installer and a separate Performance Buddy executable. Publish both assets from the same build. Users install Buddy from **Plugin library**. For a local or offline install, keep the matching plugin executable next to the installer when running setup.
