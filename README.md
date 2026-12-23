# Office 文档查看器 (WPS/MS Office)

在 VS Code 中打开 Word/Excel/PPT 文档时，自动启动 WPS 或 Microsoft Office，并在编辑器区域显示关联面板。

## 功能特性

- 在 VS Code 编辑器中打开 Office 文档（.doc/.docx/.xls/.xlsx/.ppt/.pptx）
- 自动检测并启动 WPS Office 或 Microsoft Office
- 显示文档路径和真实的启动状态（检测、启动、PID、退出码或具体错误）
- 支持再次打开和在资源管理器中显示文档

## 安装要求

- VS Code 1.85.0 或更高版本
- 已安装 WPS Office 或 Microsoft Office

## 安装方法

1. 在 VS Code 扩展市场中搜索 "Office 文档查看器"
2. 点击安装

## 使用方法

### 方法一：直接打开文档

1. 在 VS Code 中打开任意 Office 文档（.doc/.docx/.xls/.xlsx/.ppt/.pptx）
2. 编辑器会自动显示文档信息面板
3. 点击"再次用 WPS 打开"按钮启动 Office 应用

### 方法二：使用命令

1. 按 `Ctrl+Shift+P` 打开命令面板
2. 输入并选择以下命令之一：
   - `Office: 用 Office 打开当前文件`
   - `Office: 用 WPS 打开当前文件`
   - `Office: 用 Microsoft Office 打开当前文件`

## 配置选项

在 VS Code 设置中搜索 `wpsOfficeViewer`，可配置以下选项：

| 设置项 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| wpsOfficeViewer.preferredOffice | string | "auto" | 首选 Office 程序（auto/wps/msoffice） |
| wpsOfficeViewer.wpsOffice6Path | string | "" | WPS office6 文件夹路径（留空自动从注册表/常见目录查找） |
| wpsOfficeViewer.msofficePath | string | "" | Microsoft Office 安装路径（留空自动查找） |
| wpsOfficeViewer.launchOnOpen | boolean | true | 打开文档时是否自动启动 Office |

## 技术说明

由于 VS Code 的 Webview 基于 Web 技术，无法直接嵌入原生 Windows 窗口。本扩展通过以下方式工作：

1. 在 VS Code 编辑器区域显示 HTML 面板
2. 面板显示文档信息和状态
3. 点击按钮时启动对应的 Office 应用程序
4. 使用 `spawn` 以分离模式启动 Office，不影响 VS Code

## 自动检测路径

### WPS Office
Windows 上按以下顺序查找并启动 WPS：

1. 设置项 `wpsOfficeViewer.wpsOffice6Path` 指定的目录（应包含 `wps.exe`）；
2. Windows 注册表中 WPS 的文件关联命令，例如 `HKCR\ET.Xlsx.6\shell\open\command`；
3. 注册表 `App Paths` 中的 `wps.exe` / `et.exe` / `wpp.exe`（当前用户、本机及 32 位视图）；
4. 常见安装目录 `%LOCALAPPDATA%\Kingsoft\WPS Office\<版本>\office6`。

通过注册表或目录找到 WPS 后，使用 WPS 当前注册的官方启动方式：`wps.exe /prometheus /wps|/et|/wpp "<文档>"`，不经过 cmd/PowerShell，也不会拼接 shell 命令。因此 WPS 升级换了版本目录后仍然可以自动找到新版本；手动配置的路径失效时也会自动回退到注册表。

启动状态会区分“正在检测”“已启动（含 PID）”“启动进程正常退出”“启动进程异常退出（退出码）”“找不到可执行文件 / 无权限”等情况；详情和诊断信息会写入输出面板 `WPS Office Viewer`。修改 `wpsOfficeViewer` 设置后，已经打开的报错/待启动面板会自动重新检测。

### Microsoft Office
扩展会自动在以下位置查找：
```
C:\Program Files\Microsoft Office\
C:\Program Files (x86)\Microsoft Office\
```

如自动检测失败，可在设置中手动指定路径。

## 开发者

### 构建和运行

```bash
# 安装依赖
npm install

# 编译 TypeScript
npm run compile

# 开发模式运行
F5 (在 VS Code 中按 F5 启动调试)
```

### 发布

```bash
# 安装 vsce
npm install -g @vscode/vsce

# 打包
vsce package

# 发布
vsce publish
```

## 许可证

MIT License

## 贡献

欢迎提交 Issue 和 Pull Request！

## 更新日志

### 0.2.0
- 初始版本发布
- 支持 WPS Office 和 Microsoft Office
- 支持所有常见 Office 文档格式
- 自动检测 Office 安装路径
- 自定义编辑器面板
