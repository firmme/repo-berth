# Repo Berth 使用与开发参考

返回 [项目主页](../README.md)。

## GitHub 组织仓库访问

推荐在“账号与身份”点击“通过 GitHub CLI 登录”，连接已登录的指定账号，或点击“在浏览器登录另一个账号”。已有账号可点击“改用 GitHub CLI”。需要安装 [官方 GitHub CLI](https://cli.github.com/)；应用调用官方 `gh auth login`，不借用其 Client ID。GitHub CLI 与 GitHub Desktop 属于 [GitHub 特权 OAuth 应用](https://docs.github.com/en/apps/oauth-apps/using-oauth-apps/privileged-oauth-apps)，官方浏览器登录不受普通第三方 OAuth 应用审批限制，组织 SSO 等策略仍适用。若 CLI 中已有凭据来自手动 PAT，其权限仍遵循相应 Token 的组织策略。

每次连接明确使用所选用户名获取凭据并验证 GitHub 账号归属，保存到 Repo Berth 的系统凭据库。后续云端同步及 Git 操作按应用中的账号绑定选择凭据，不随 CLI 当前账号变化。浏览器登录会更新 CLI 自己的当前账号；应用不运行 `gh auth setup-git`、不修改全局 Git 凭据助手配置。移除 Repo Berth 账号不会登出 CLI。

在“账号与身份”点击“使用 Token 添加账号”，或在已有账号点击“改用 Token”，可以使用个人 PAT 直接访问 GitHub，不依赖组织批准 Repo Berth 这个 OAuth 应用。Classic Token 的仓库操作需要 `repo`，修改 Actions 工作流还需要 `workflow`；Fine-grained Token 需选择对应仓库，并授予 Contents 读写权限。Token 验证账号归属后独立保存到系统凭据库，也可选择仅本次会话保存。保存后点击“同步仓库”。组织仍可单独禁止 Classic Token、要求 Fine-grained Token 审批或要求 SSO，应用无法取消这些组织策略。

云端同步包含当前账号有权访问的个人、协作和组织仓库。加入组织不代表组织已允许 Repo Berth 访问其私有仓库：在“账号与身份”点击“组织访问授权”，确认浏览器登录的是对应账号，在 GitHub 的 Authorized OAuth Apps 中选择本应用，为目标组织 Grant 或 Request access（申请需要组织管理员批准）。

使用 SAML SSO 的组织需先在浏览器中登录组织，再回到应用点击“重新授权”和“同步仓库”。必要时按 GitHub 提示撤销本应用的旧授权后重新授权。仓库操作使用界面所选的个人访问账号，无需添加组织为账号；账号本身仍需具有对应仓库的读写权限。GitHub 明确标记仓库列表因 SSO 不完整时，同步会提示授权问题并保留原有记录。

## 免克隆浏览 GitHub

同步仓库后，在仓库选择器切到“云端仓库”并选择项目。已关联 GitHub 的本地副本也可从工具栏进入“云端代码”。选择访问账号和分支后，展开目录查看文件。搜索范围为已展开的目录。预览上限为 2 MiB，Markdown 不加载远程图片，LFS 文件只显示指针。

“提交历史”按每页 100 条加载。选中提交后切换文件或单栏、双栏差异，点击“浏览此版本”即可查看该提交的文件树。刷新可获取新的分支位置。遇到 GitHub 限流或补丁截断时，可稍后重试或克隆后查看。浏览操作只读。

## 本地工作台

“变更”显示修改，“文件”按目录浏览工作区，“历史”查看提交。新文件可直接预览。半选框表示文件同时有已暂存和未暂存的内容。点击文件可切换“工作区”和“已暂存”差异，勾选半选框会暂存剩余修改。

修改远端地址后，先执行一次 Fetch 刷新跟踪分支。新远端已不存在的跟踪分支会被清理，本地分支保留。切换分支或快进拉取遇到会被覆盖的忽略文件时，先移走或备份这些文件再重试。

## 分支合并及冲突

Pull 保持仅快进。分叉时，在远端菜单选择“获取并合并远端同名分支”。也可在分支列表点击“合并…”或右键其他分支，使用本地已有的跟踪提交。检查双方提交数、来源改动及目标 SHA 后确认。操作前需清理工作区、设置提交身份并切换到本地分支。

能够快进时直接完成。非快进合并会停在提交前。出现冲突时，在“变更”里的“冲突文件”选择文件，逐块采用左侧、右侧或同时保留，也可编辑合并结果。“保存并标记解决”会暂存该文件。外部编辑后先刷新，再按磁盘内容标记解决。确认暂存清单和提交说明后点击“完成合并”。中止会放弃本次合并的处理结果。关闭应用时若有未保存的编辑，可选择保存、放弃或取消关闭。此时保存冲突草稿只写入工作区，重启后仍需确认解决。

二进制文件可整文件选择，删除冲突可明确保留或删除。超大文件、特殊对象、复杂重命名和子模块指针冲突请用外部 Git 工具处理。已有变基或 cherry-pick 冲突可以在应用中解决文件，请在外部继续或中止原操作。变基左侧是变基目标及已重放的内容，右侧为正在重放的提交。

## Git 子模块

在底部“子仓库”查看当前层的 Git Submodule。父仓库记录取自暂存区，更新会检出该提交，通常进入分离 HEAD。准备在子仓库开发时，先进入仓库并创建或切换本地分支。返回父仓库后，可单独暂存子模块指针变更。子仓库的文件需在子仓库内提交。

初始化和更新支持 GitHub HTTPS 地址以及能按 origin 解析的相对地址。每项可以选择访问账号，勾选递归后，下层沿用该项账号，最多处理 16 层。需要其他账号时可进入对应父仓库后单独操作。存在本地修改、未解决冲突或可能丢失分离提交时会跳过，并在任务日志中说明原因。解决后可重试。

克隆时可勾选“同时初始化子模块”和“递归初始化”。主仓库克隆成功后会单独创建子模块任务，部分失败不会删除主仓库。含子模块的仓库仍保留丢弃和重置限制。

## 跨平台换行符

应用遵循 Git 的系统、全局和仓库换行符配置（`core.autocrlf`、`core.eol`、`core.safecrlf`），由原生 Git 和 `.gitattributes` 决定转换规则。账号、凭据及其他系统/全局配置仍保持隔离。应用不自行重写暂存区内容。纯换行符的未暂存差异会从变更列表过滤；外部工具明确暂存的修改仍显示，提交时保留用户选择。

预览只读；保存时正文没有实际变化的文件保留原始字节与修改时间。编辑保存沿用文件原有 LF/CRLF，新增文件及编辑过的混合换行符文件默认使用 LF。实际发生的文件换行符调整和 Git 暂存转换会通过右下角消息提示，并在任务中心保留记录；暂存转换提示会明确标注工作文件保持原样。

建议跨 Windows/macOS 的项目在仓库根目录提交 `.gitattributes`，让所有 Git 客户端共享规则：

```gitattributes
* text=auto eol=lf
*.bat text eol=crlf
*.cmd text eol=crlf
```

这样普通文本签出为 LF，Windows 批处理脚本签出为 CRLF，Git 仓库中的文本统一存为 LF。编辑器可再通过 `.editorconfig` 的 `end_of_line = lf` 保持保存格式。已有历史文件的整体归一化可单独通过 `git add --renormalize .` 审核、提交。

## 构建

需要 Go **1.27.2+**、Node.js **24** 和 Git。依赖版本由 `go.sum` 与 `frontend/package-lock.json` 固定。

```powershell
npm ci --prefix frontend
node scripts/build.mjs
.\bin\<version>\RepoBerth.exe
```

构建脚本会自动生成压缩的第三方许可清单并嵌入二进制。Windows 构建需要 MinGW `windres` 生成 EXE 图标资源，可通过 `WINDRES` 指定路径。macOS 需要 Xcode Command Line Tools；Linux 需要 GTK4、WebKitGTK 6.0、X11 和 Secret Service。开发配置见 [DEVELOPER_SETUP.md](../DEVELOPER_SETUP.md)。

## 发布资产

每个平台只发布一个 `*-update.zip` 和一个 `.sha256`：

```powershell
node scripts/package-update.mjs
# Windows 发布验收
node scripts/verify-package.mjs --update
```

压缩包只包含一个顶层可执行文件或 `.app`，既满足更新器要求，也可直接解压运行。第三方许可、README 和依赖清单已压缩嵌入应用，发布时不再附带额外文件。`node scripts/package-windows.mjs` 仅保留用于生成完整开发验收包。

macOS 同理生成 `*-macos-*-update.zip`。所有压缩包同时上传对应的 `.sha256`。

## 验证

```powershell
node scripts/build.mjs
go test ./...
go vet ./...
npm test --prefix frontend
```

第三方许可由 `node scripts/generate-notices.mjs` 生成并压缩嵌入；`node scripts/build.mjs` 会自动执行。CI 在 Windows、macOS 和 Ubuntu 上运行构建与测试。

## 数据与安全

- OAuth Token 只存在于 Go 内存和系统凭据库。手动输入的 PAT 通过密码框送入 Go 后清空，不进入 SQLite、remote URL、命令行参数或日志；系统凭据库按账号保存，也支持仅本次会话保存。
- 每个网络命令使用独立 loopback 凭据通道和随机 nonce。
- Git 子进程隔离继承的 `GIT_*`、系统/全局配置和凭据助手链；只读取换行符设置白名单与显式的 `safe.directory` 信任，应用不写全局 Git 配置。
- 应用内提交不启用 GPG / SSH 签名，默认不初始化子模块，不自动下载 Git LFS 对象。
- 数据库位置：Windows `%APPDATA%/RepoBerth/berth.db`，macOS `~/Library/Application Support/RepoBerth/berth.db`，Linux `$XDG_CONFIG_HOME/RepoBerth/berth.db`。

更完整的产品边界与验收记录见 [PRODUCT_AUDIT.md](../PRODUCT_AUDIT.md)。

## 代码结构

```text
main.go              Wails 入口、原生目录选择和外部工具
internal/model       共享数据类型
internal/store       SQLite 存储
internal/vault       系统凭据库和会话凭据
internal/provider    GitHub API / Device Flow
internal/gitexec     Git 执行、凭据隔离、状态与历史
internal/service     账号、仓库、Git 和任务业务逻辑
frontend/src         React 桌面界面
scripts              构建、打包和验证脚本
```
