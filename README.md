# SnapPart 3D

![SnapPart 3D](assets/snappart-banner.svg)

SnapPart 3D is a beginner-friendly snap-together 3D modeler for 3D printing. Drop shapes on a build plate, snap them together, cut and resize them, and export STL or 3MF. An optional AI panel can edit the selected part. It talks to local [Ollama](https://ollama.com) by default, and it can also use other providers.

Version 0.1.5 is an unsigned desktop app for Windows and macOS, licensed under Apache-2.0. Use this release. It keeps the import, Ollama, Combine, and export fixes, and AI Help now docks with the other tools and resizes with them. A ResizeObserver browser warning no longer covers the window. The release also includes stretch and rotate handles, fastener holes, shortcuts, and a history timeline. Earlier releases: 0.1.0 opens a blank window, and 0.1.1 imports meshes as blocks and cannot export a hollow plate.

## Download

Installers are on the [Releases](https://github.com/CM-Samoa/snappart-3d/releases) page.

- Windows: [SnapPart.3D_0.1.5_x64-setup.exe](https://github.com/CM-Samoa/snappart-3d/releases/download/v0.1.5/SnapPart.3D_0.1.5_x64-setup.exe) (NSIS) and [SnapPart.3D_0.1.5_x64_en-US.msi](https://github.com/CM-Samoa/snappart-3d/releases/download/v0.1.5/SnapPart.3D_0.1.5_x64_en-US.msi)
- macOS: [SnapPart.3D_0.1.5_universal.dmg](https://github.com/CM-Samoa/snappart-3d/releases/download/v0.1.5/SnapPart.3D_0.1.5_universal.dmg)

The build plate starts empty. The grid and the printer bed stay visible.

## Unsigned installers

These builds are not code-signed. The operating system will warn you.

**Windows SmartScreen.** If the dialog has **More info**, choose that, then **Run anyway**.

If the only choice is **Don't run**, the download still has the Mark of the Web. Unblock the installer, then open it again:

```powershell
Unblock-File "$env:USERPROFILE\Downloads\SnapPart.3D_0.1.5_x64-setup.exe"
```

The same checkbox is in the file's Properties window: tick **Unblock**, then **Apply**. Unblocking removes the zone mark. It does not satisfy Smart App Control.

**Smart App Control.** When Smart App Control is On, Windows can block an unsigned installer and show no **Run anyway** button. `Unblock-File` does not override that. Turning Smart App Control off is a one-way change in Windows Security unless the PC is still in evaluation mode, and turning it back on later can require a reinstall. Leave it On if you can.

**macOS.** Right-click the app and choose **Open**. Or, after you copy it to Applications:

```bash
xattr -dr com.apple.quarantine "/Applications/SnapPart 3D.app"
```

## Ollama

Install Ollama and start it so it listens on `http://localhost:11434`. In the AI panel, leave the provider on **Ollama (local)** and choose **Connect**. Pull a model with `ollama pull` if the list is empty.

The desktop app calls Ollama from the Rust side, so the webview origin is not sent and the default Ollama origin list is enough.

Ollama's default `OLLAMA_ORIGINS` includes `tauri://*`, which matches the macOS webview origin `tauri://localhost`. It does not include `http://tauri.localhost`, which is the Windows (and Linux) webview origin. If something calls Ollama from that webview, set this and restart Ollama:

```bash
OLLAMA_ORIGINS=http://localhost,https://localhost,http://localhost:*,https://localhost:*,http://127.0.0.1,https://127.0.0.1,http://127.0.0.1:*,https://127.0.0.1:*,http://0.0.0.0,https://0.0.0.0,http://0.0.0.0:*,https://0.0.0.0:*,app://*,file://*,tauri://*,http://tauri.localhost,https://tauri.localhost,vscode-webview://*,vscode-file://*
```

Current Ollama also keeps those defaults when the variable is set. The full line still works on older releases that replace the list.

## Using other AI providers

Open the gear in the AI panel. Providers:

| Provider | Default URL | Key |
| --- | --- | --- |
| Ollama (local) | `http://localhost:11434` | none |
| Ollama on another computer | your URL, for example `http://100.66.193.22:11434` | none |
| OpenAI | `https://api.openai.com/v1` | yes |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | yes |
| OpenRouter | `https://openrouter.ai/api/v1` | yes |
| Groq | `https://api.groq.com/openai/v1` | yes |
| LM Studio | `http://localhost:1234/v1` | usually none |
| Custom OpenAI-compatible | your base URL | if the server requires one |
| Anthropic | `https://api.anthropic.com` | yes |

Free options: local Ollama, LM Studio, the Gemini free tier, and OpenRouter models marked free (the id often ends in `:free`). Use **Fetch models** and **Test connection**. Attach an image when the model can see one. If it cannot, SnapPart sends the text and says so.

API keys stay on this computer. Windows and macOS use the OS keychain. If that is unavailable, and in a browser, the key is kept in local storage. Keys are not written into the chat log.

In a browser, some providers block cross-origin calls. The desktop app sends those requests itself.

## Run it in a browser

The interface is compiled when you build. After `npm run build`, open `dist/index.html` from disk, or use the dev server:

```bash
npm ci
npm run dev
```

Then open `http://127.0.0.1:1420`. Fonts fall back to the system if Inter or JetBrains Mono are not installed. Saving a file uses the browser download. In the desktop app, export and import use a Save / Open dialog.

STL and 3MF files are millimeters with Z up, which is what Bambu Studio and PrusaSlicer expect. OBJ import keeps Y up, which is the usual OBJ convention.

## Build from source

You need Node.js 20, Rust, and the Tauri system libraries for your OS. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm ci
npm test
npm run tauri dev
npm run tauri build
```

GitHub Actions builds the Windows NSIS `.exe`, the Windows `.msi`, and the universal macOS `.dmg` when a `v*` tag is pushed. Pull requests run tests and do not publish a release. Nothing is code-signed.

## License

Apache License 2.0. Copyright 2026 CM Polvado. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
