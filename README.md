# dsh-new-session-fix

修复「新建工作区后点 **+** 号并不能在那个工作区新建新会话」的问题。DSH Desktop / dsh web 的宿主插件，纯 Node 半，无浏览器代码。

## 问题背景

- 新建工作区后，工作区流程会把用户带进该工作区 **自动创建的空白会话**（这就是「当前会话」）。
- 此时点击侧边栏的 **+ / 新建会话**，客户端 `WorkspaceRuntime.connectWorkspace` 的「复用空白会话」扫描会命中「当前会话」本身（空白 ∧ cwd 匹配 ∧ 属于该工作区 ∧ 未归档），直接返回它；`sessions.open(当前会话)` 是幂等操作 → **界面上什么都不会发生**。
- 已有的运行时单测只覆盖了「显式 → 当前工作区 → 最近工作区」的定位顺序，未覆盖「创建后即点 +」这一序列，因此漏网。

## 修复内容

`connectWorkspace` 的复用谓词增加 `summary.id !== current`：

- **当前空白会话永不作为复用命中** → New Session 必然 `session.create` 一个全新会话；
- 其他「停靠」的空白会话仍可复用（防堆叠、失败提示恢复等行为保持不变）。

对应仓库提交：`packages/client/runtime`（`workspaces/service.ts` + 回归测试 + README）。

## 工作原理（纯路由影子，不碰磁盘文件）

本插件不在 `node_modules` 里改写任何文件，而是在 webserver 上为 `/plugins/@deepseek-ai/dsh-client-runtime/client.js` 注册一条 **exact 路由**（exact 优先于 `client-modules` 的 `/plugins` prefix 路由），把「已修复的 bundle 文本」提供给浏览器：

1. 通过 `ctx.clientModules.clientPath('@deepseek-ai/dsh-client-runtime')` 拿到模块注册表实际服务的 bundle 绝对路径（与官方模块路由同源，天然适配安装/商店的任意目录）；
2. 读文本并检测：
   - 已含修复标志 `summary.id !== current`（如官方后续版本合并了修复）→ **原样服务**，插件退化为 no-op；
   - 含旧 bug 形状 → 做一次**确定性文本补丁**（变量名保持 tsdown 可读输出，逐字节可复现）；
   - 形状无法识别 → 记录警告并按原样服务，**绝不破坏启动**；
3. 服务响应带 `cache-control: no-cache`，每次刷新页面都会拿到补丁后的内容。

## 安装

```sh
# 在你的 profile 目录（如 $DSH_HOME/profiles/web）下安装本包
dsh plugin --profile web add /path/to/dsh-new-session-fix
```

或在 profile 的插件来源中登记本包目录后重启 `dsh web`。宿主侧在启动时挂载即可生效，无需编译、无需客户端构建。

## 验证

```sh
node test/patch.test.mjs
```

启动后日志会打印三种状态之一：

- `已对 <path> 打补丁 …` —— 旧 bundle 被修复并服务；
- `<path> 已包含修复，原样服务` —— 无需补丁；
- `bundle 形状无法识别 …` —— 检查版本是否过旧/过新。

浏览器侧验证：打开 GUI → 新建工作区 → 点 + → 应立刻出现一个新会话（且不在当前空白会话上原地踏步）。

## License

MIT