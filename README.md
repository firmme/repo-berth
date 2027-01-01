# Repo Berth

在一个桌面应用里管理多个 GitHub 账号、仓库和本地副本。每个副本可独立绑定**访问账号**和**提交身份**，不用反复切换全局 Git 配置。

## 安装

### Windows x64

需要 Git 和 Microsoft Edge WebView2 Runtime。

首次安装 Scoop：从开始菜单打开普通 **PowerShell**（无需管理员），依次执行：

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
irm https://get.scoop.sh | iex
scoop install git
```

已安装 Scoop 和 Git 可跳过；找不到 `scoop` 命令时，安装后关闭并重新打开终端。若电脑的组织策略限制脚本执行，请联系管理员。

安装 Repo Berth：

```powershell
scoop bucket add firmme https://github.com/firmme/scoop-bucket
scoop install firmme/repo-berth
```

已经添加过 `firmme` 源时，跳过第一行；若找不到包，先运行 `scoop update`。也可从 [GitHub Releases](https://github.com/firmme/repo-berth/releases) 下载 Windows x64 ZIP 并解压运行。

WinGet 尚未上架，[提交](https://github.com/microsoft/winget-pkgs/pull/502167)中的 Microsoft Defender 校验正在排查。遇到安全拦截时，不要关闭防护或强行运行。

### macOS（Apple 芯片）

```sh
brew install --cask firmme/tap/repo-berth
```

按 Homebrew 提示确认可信的第三方源，或者从 [GitHub Releases](https://github.com/firmme/repo-berth/releases) 下载 Apple 芯片版。尚未做 Apple 公证；如果首次启动时 macOS 提示无法验证开发者，确认是从本项目官方渠道获得的包后，可在「系统设置 → 隐私与安全性」选择「仍要打开」。若提示恶意软件或文件损坏，请停止并重新核对来源和校验值。

### 更新

通过 Scoop 或 Homebrew 安装时，建议继续用同一工具升级。手动下载的版本可在应用内选择「更新 → 检查更新」。

## 能做什么

- **集中找仓库**：同步有权访问的 GitHub 仓库，按类型、分组、收藏、最近使用和账号筛选，筛选栏支持左右方向键，导入本地目录及 Git worktree。
- **管理 GitHub 远端**：选已同步的仓库或粘贴 HTTPS / SSH 地址，添加、更改、复制或移除远端。添加或更改时统一保存为 HTTPS 地址；改址后先 Fetch 刷新跟踪分支。
- **按副本切换账号**：独立选择访问账号和提交身份。克隆、拉取或推送时使用该副本的绑定，而不按仓库所有者猜账号。
- **看改动、做提交**：查看文件树、分支和历史，预览常见文件，切换统一或并排差异，暂存、提交、Fetch / Pull / Push。
- **浏览云端代码**：无需克隆即可切换分支，浏览文件、提交历史和单栏或双栏差异。
- **合并与冲突处理**：默认快进拉取，按需合并本地或远程跟踪分支，逐块编辑冲突并完成或中止合并。
- **管理 Git 子模块**：查看状态、按父仓库记录初始化或更新、进入子仓库，以及暂存指针变更。
- **确认再撤销**：丢弃未提交修改或重置历史前查看影响范围。将目录移出管理不会删除磁盘文件。

## 界面截图

以下使用虚构的示例仓库和文件，未登录真实账号。

![在 Repo Berth 中查看示例仓库的完整文件和工作区改动](docs/screenshots/demo-workspace.png)

![在 Repo Berth 中查看同一示例文件的差异](docs/screenshots/demo-diff.png)

## 从哪里开始

1. 只管理本地项目：在应用里导入现有 Git 仓库，打开「变更」查看工作区。
2. 管理远端仓库：在「账号与身份」通过 GitHub CLI 连接账号，或按需用 Token，再同步仓库。
3. 有多个账号时，在仓库设置为每个本地副本确认访问账号和提交身份后再推送。

本机账号凭据保存在系统凭据库或仅保留在当前会话。组织 SSO、Token 权限、跨平台换行符、数据位置及构建与发布流程见 [使用与开发参考](docs/USAGE_DETAILS.md)；另见 [Git 工作流](docs/COMMON_GIT_WORKFLOWS.md)和[开发环境说明](DEVELOPER_SETUP.md)。
