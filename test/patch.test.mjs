import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { patchBundle } from '../lib/index.mjs'

const root = dirname(fileURLToPath(import.meta.url))
// 提取自旧版 @deepseek-ai/dsh-client-runtime bundle 的 connectWorkspace 方法（逐字节保真，含制表符缩进）。
const buggy = readFileSync(join(root, 'fixtures/buggy-connect-workspace.js'), 'utf8')

test('old bundle shape is patched deterministically', () => {
  const { text, status } = patchBundle(buggy)
  assert.equal(status, 'patched')
  // 补丁后：声明 current 并把复用谓词改为排除当前会话
  assert.ok(text.includes('const current = sessions.current;'))
  assert.ok(text.includes('summary.id !== current'))
  // 旧的谓词开头（summary.blank 直接跟在 && 后）必须消失
  assert.ok(!text.includes('void 0 && summary.blank &&'))
  // 块的其他部分原样保留
  assert.ok(text.includes('workspace.sessionIds.includes(summary.id) && !archived.includes(summary.id)) return summary.id;'))
  // 幂等：对补丁结果再次检测 = 已修复，文本不变（绝不二次叠加补丁）
  const again = patchBundle(text)
  assert.equal(again.status, 'fixed')
  assert.equal(again.text, text)
})

test('already-fixed bundle passes through untouched', () => {
  const fixed = 'const s = 1; summary.id !== current; done'
  const { text, status } = patchBundle(fixed)
  assert.equal(status, 'fixed')
  assert.equal(text, fixed)
})

test('unrecognised bundle shape is left untouched', () => {
  const junk = 'const x = 1;\nfunction whatever() { return true }\n'
  const { text, status } = patchBundle(junk)
  assert.equal(status, 'unknown')
  assert.equal(text, junk)
})