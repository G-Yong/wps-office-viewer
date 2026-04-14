import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { spawn } from "child_process";

const VIEW_TYPE = "wps-office-viewer.officeDoc";
const OUTPUT_CHANNEL_NAME = "WPS Office Viewer";

let output: vscode.OutputChannel | undefined;

function log(message: string): void {
  if (!output) {
    return;
  }
  output.appendLine(`[${new Date().toISOString()}] ${message}`);
}

function fileExists(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function findOffice6Dir(configPath: string): string | undefined {
  const trimmed = configPath.trim();
  if (trimmed && fileExists(path.join(trimmed, "wps.exe"))) {
    return trimmed;
  }

  const local = process.env.LOCALAPPDATA;
  if (!local) {
    return undefined;
  }

  const root = path.join(local, "Kingsoft", "WPS Office");
  if (!fileExists(root)) {
    return undefined;
  }

  let best: { dir: string; mtime: number } | undefined;
  for (const name of fs.readdirSync(root, { withFileTypes: true })) {
    if (!name.isDirectory()) {
      continue;
    }
    const office6 = path.join(root, name.name, "office6");
    const wps = path.join(office6, "wps.exe");
    if (!fileExists(wps)) {
      continue;
    }
    try {
      const st = fs.statSync(office6);
      if (!best || st.mtimeMs > best.mtime) {
        best = { dir: office6, mtime: st.mtimeMs };
      }
    } catch {
      // ignore
    }
  }
  return best?.dir;
}

function exeForExt(office6: string, ext: string): string | undefined {
  const e = ext.toLowerCase();
  if (e === ".doc" || e === ".docx") {
    return path.join(office6, "wps.exe");
  }
  if (e === ".xls" || e === ".xlsx") {
    return path.join(office6, "et.exe");
  }
  if (e === ".ppt" || e === ".pptx") {
    return path.join(office6, "wpp.exe");
  }
  return undefined;
}

function launchWps(documentUri: vscode.Uri): { ok: boolean; message: string } {
  if (documentUri.scheme !== "file") {
    return { ok: false, message: `不支持的 URI scheme：${documentUri.scheme}` };
  }

  const cfg = vscode.workspace.getConfiguration("wpsOfficeViewer");
  if (!cfg.get<boolean>("launchOnOpen", true)) {
    return { ok: false, message: "已在设置中关闭自动启动 WPS（wpsOfficeViewer.launchOnOpen）。" };
  }

  const office6 = findOffice6Dir(cfg.get<string>("wpsOffice6Path", "") ?? "");
  if (!office6) {
    return {
      ok: false,
      message:
        "未找到 WPS 安装目录。请在设置中填写 wpsOfficeViewer.wpsOffice6Path（指向 office6 文件夹），或确认本机已安装 WPS。",
    };
  }

  const ext = path.extname(documentUri.fsPath);
  const exe = exeForExt(office6, ext);
  if (!exe || !fileExists(exe)) {
    return { ok: false, message: `未找到与扩展名 ${ext} 对应的 WPS 程序（office6 内应有 wps.exe / et.exe / wpp.exe）。` };
  }

  const filePath = documentUri.fsPath;
  try {
    log(`Launching: "${exe}" "${filePath}"`);
    const child = spawn(exe, [filePath], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
    return { ok: true, message: `已启动：${path.basename(exe)}` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, message: `启动失败：${msg}` };
  }
}

function getNonce(): string {
  let t = "";
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    t += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return t;
}

class OfficeDocEditorProvider implements vscode.CustomReadonlyEditorProvider {
  constructor(private readonly context: vscode.ExtensionContext) {}

  async openCustomDocument(
    uri: vscode.Uri,
    _openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken
  ): Promise<vscode.CustomDocument> {
    return { uri, dispose: () => {} };
  }

  async resolveCustomEditor(
    document: vscode.CustomDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const uri = document.uri;
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri],
    };

    const launch = launchWps(uri);
    const nonce = getNonce();
    const fileName = path.basename(uri.fsPath);
    const filePath = uri.fsPath;

    webviewPanel.webview.html = this.renderHtml({
      nonce,
      fileName,
      filePath,
      launchOk: launch.ok,
      launchMessage: launch.message,
      cspSource: webviewPanel.webview.cspSource,
    });

    webviewPanel.webview.onDidReceiveMessage((msg) => {
      if (msg?.type === "launchAgain") {
        const r = launchWps(uri);
        void webviewPanel.webview.postMessage({
          type: "launchResult",
          ok: r.ok,
          message: r.message,
        });
      }
      if (msg?.type === "reveal") {
        void vscode.commands.executeCommand("revealFileInOS", uri);
      }
    });
  }

  private renderHtml(args: {
    nonce: string;
    fileName: string;
    filePath: string;
    launchOk: boolean;
    launchMessage: string;
    cspSource: string;
  }): string {
    const statusColor = args.launchOk ? "#3fb950" : "#f85149";
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\n/g, " ");

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${args.cspSource} 'unsafe-inline'; script-src 'nonce-${args.nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(args.fileName)}</title>
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 20px; line-height: 1.5; }
    h1 { font-size: 1.25rem; font-weight: 600; margin: 0 0 8px 0; }
    .muted { opacity: 0.85; font-size: 0.9rem; word-break: break-all; }
    .status { margin: 16px 0; padding: 12px; border-radius: 6px; background: var(--vscode-editor-inactiveSelectionBackground); border-left: 4px solid ${statusColor}; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    button { cursor: pointer; padding: 8px 14px; border: none; border-radius: 4px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); font-size: 13px; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .note { margin-top: 24px; font-size: 0.85rem; opacity: 0.8; }
  </style>
</head>
<body>
  <h1>${esc(args.fileName)}</h1>
  <div class="muted">${esc(args.filePath)}</div>
  <div class="status" id="status">
    <strong>启动状态：</strong><span id="statusText">${esc(args.launchMessage)}</span>
  </div>
  <div class="row">
    <button id="again">再次用 WPS 打开</button>
    <button class="secondary" id="reveal">在资源管理器中显示</button>
  </div>
  <p class="note">说明：VS Code 的编辑器区域基于 Web 技术，无法把 WPS 窗口嵌入到标签页内。本扩展会在打开文档时启动 WPS，并在此页显示路径与状态。</p>
  <script nonce="${args.nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('again').addEventListener('click', () => vscode.postMessage({ type: 'launchAgain' }));
    document.getElementById('reveal').addEventListener('click', () => vscode.postMessage({ type: 'reveal' }));
    window.addEventListener('message', (event) => {
      const m = event.data;
      if (m && m.type === 'launchResult') {
        document.getElementById('statusText').textContent = m.message || '';
      }
    });
  </script>
</body>
</html>`;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME);
  context.subscriptions.push(output);
  log("Extension activated.");

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, new OfficeDocEditorProvider(context), {
      supportsMultipleEditorsPerDocument: false,
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("wpsOfficeViewer.openInWps", async () => {
      const finalUri = vscode.window.activeTextEditor?.document?.uri;
      if (!finalUri) {
        void vscode.window.showWarningMessage("没有可用的当前文件。请先在编辑器中打开一个 Office 文档。");
        return;
      }

      const r = launchWps(finalUri);
      if (r.ok) {
        void vscode.window.showInformationMessage(r.message);
      } else {
        void vscode.window.showErrorMessage(r.message);
      }
    })
  );
}

export function deactivate(): void {}
