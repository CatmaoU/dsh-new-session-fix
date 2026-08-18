/**
 * dsh-new-session-fix — New Session no-op 修复。
 *
 * 问题：新建工作区后，流程会把你带进该工作区自动创建的「当前空白会话」；
 * 此时点侧边栏 + / 新建会话，`WorkspaceRuntime.connectWorkspace` 的「复用空白
 * 会话」扫描会把「当前会话」本身当作命中直接返回，`sessions.open(当前会话)`
 * 是幂等操作 → 界面上什么都不会发生。
 *
 * 修复：复用条件排除当前会话（`summary.id !== current`）；任何其他「停靠」
 * 的空白会话仍可复用（防堆叠 + 失败提示恢复保持不变）。
 *
 * 实现方式：不修改磁盘上的 bundle，而是在 @deepseek-ai/dsh-client-runtime 的
 * 浏览器 bundle 上注册一条 **exact webserver 路由**（exact 优先于 client-modules
 * 的 /plugins prefix 路由），把「已含修复的原始文件」或「内存中打补丁后的文本」
 * 作为 `/plugins/@deepseek-ai/dsh-client-runtime/client.js` 的内容提供给浏览器。
 * - 已带修复的版本（如 rc.7 之后官方合并）→ 原样转发，本插件退化为 no-op；
 * - 旧版本（含该 bug）→ 每次加载时对文本做一次确定性补丁，随后原样服务；
 * - 无法识别的 bundle 形状 → 记录警告并按原样服务（绝不破坏启动）。
 */
import { readFileSync } from 'node:fs'

export const name = 'dsh-new-session-fix'
export const inject = ['webServer', 'clientModules']

/** 被打补丁的浏览器包所属插件 id（与 client-modules 表中的 entry id 一致）。 */
const RUNTIME_ID = '@deepseek-ai/dsh-client-runtime'
/** 该包的浏览器 bundle 在 webserver 上的精确路径（exact 路由的 shadow 目标）。 */
const BUNDLE_PATH = '/plugins/@deepseek-ai/dsh-client-runtime/client.js'
/** 修复标志：旧 bundle 中不存在，已修复的 bundle 与我们的补丁结果都包含它。 */
const FIX_MARKER = 'summary.id !== current'

/**
 * 旧版本（含 bug）中 connectWorkspace 的复用扫描代码块（tsdown 输出保持可读，
 * 变量名与源码一致）。`(\s*)` 捕获 for 循环行的缩进，供替换时复用。
 */
const BUGGY_BLOCK =
  /const sessions = this\.sessions\.list\.getSnapshot\(\);\n(\s*)for \(const id of sessions\.ids\) \{\n\s*const summary = sessions\.byId\[id\];\n\s*if \(summary !== void 0 && summary\.blank && summary\.cwd === workspace\.path && workspace\.sessionIds\.includes\(summary\.id\) && !archived\.includes\(summary\.id\)\) return summary\.id;\n\s*\}/

/**
 * 补丁结果：在 `const sessions = …` 之后声明 `const current = sessions.current`，
 * 并把复用谓词改为排除当前会话。
 * @param indent - 捕获到的 for 循环行缩进（制表符串）。
 * @returns 替换文本。
 */
function fixedBlock(indent) {
  return `const sessions = this.sessions.list.getSnapshot();\n`
    + `${indent}const current = sessions.current;\n`
    + `${indent}for (const id of sessions.ids) {\n`
    + `${indent}\tconst summary = sessions.byId[id];\n`
    + `${indent}\tif (summary !== void 0 && summary.id !== current && summary.blank && summary.cwd === workspace.path && workspace.sessionIds.includes(summary.id) && !archived.includes(summary.id)) return summary.id;\n`
    + `${indent}}`
}

/**
 * 对一段 bundle 文本应用修复。
 * @param text - 浏览器 bundle 的 UTF-8 文本。
 * @returns `{ text, status }`；status 为 `'fixed'`（原已修复）/ `'patched'`（刚补丁）/
 * `'unknown'`（形状无法识别，text 原样返回）。
 */
export function patchBundle(text) {
  if (text.includes(FIX_MARKER)) return { text, status: 'fixed' }
  const match = BUGGY_BLOCK.exec(text)
  if (match === null) return { text, status: 'unknown' }
  const patched = fixedBlock(match[1])
  return {
    text: `${text.slice(0, match.index)}${patched}${text.slice(match.index + match[0].length)}`,
    status: 'patched',
  }
}

/**
 * 注册 exact 路由：把「修复后」的运行时 bundle 提供给浏览器。
 * 全部副作用都在 ctx.effect 内，重载/HMR 时自动释放与重建。
 */
export const apply = (ctx) => {
  return ctx.effect(() => {
    const clientPath = ctx.clientModules.clientPath(RUNTIME_ID)
    if (clientPath === undefined) {
      ctx.logger.warn(`dsh-new-session-fix: ${RUNTIME_ID} 未作为 client 条目加载，跳过（无可补丁对象）`)
      return
    }
    const body = Buffer.from(readFileSync(clientPath, 'utf8'), 'utf8')
    const patched = patchBundle(body.toString('utf8'))
    // patchBundle 返回的 text 与 body 内容一致或为补丁后的新文本；统一重编码，
    // 避免可能的多余 UTF-8 规格化差异。
    const served = Buffer.from(patched.text, 'utf8')
    if (patched.status === 'unknown') {
      ctx.logger.warn(`dsh-new-session-fix: ${clientPath} 的 bundle 形状无法识别，按原样服务（修复可能未生效）`)
    } else if (patched.status === 'patched') {
      ctx.logger.info(`dsh-new-session-fix: 已对 ${clientPath} 打补丁（复用规则排除当前会话），经 ${BUNDLE_PATH} 提供服务`)
    } else {
      ctx.logger.info(`dsh-new-session-fix: ${clientPath} 已包含修复，原样服务`)
    }
    const handler = (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405)
        res.end()
        return
      }
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-cache',
      })
      res.end(served)
    }
    return ctx.webServer.register({ kind: 'exact', path: BUNDLE_PATH, handler })
  }, 'dsh-new-session-fix: client-runtime bundle shadow')
}