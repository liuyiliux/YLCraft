#!/usr/bin/env node
/**
 * 画布运行时回归网（本地实页冒烟）。
 *
 * 覆盖三条最容易被重构碰坏的链路：
 *   1. 新建 → 运行 → 结果回填（文本节点纯透传，不发网络、不花钱）
 *   2. 撤销 → 重做 往返
 *   3. 图片节点参考栏固定「主体」标记
 *
 * 设计原则：**不动现有画布数据**。
 *   - 测试节点通过 dock 的「文本节点」按钮临时新建；
 *   - 跑完用两次撤销把「运行 + 新建」都回退，节点数回到初始值；
 *   - 不写备份 key（画布图片 base64 已接近 localStorage 5MB 配额）。
 *
 * 前提：前端 dev server（默认 3000）在跑；bsk daemon 已启动；浏览器已登录；
 *       当前画布至少有一个图片节点（用于验证主体标记）。
 * 用法：node scripts/canvas-e2e.mjs [url]
 */
import { spawnSync } from 'node:child_process'

const URL = process.argv[2] || 'http://localhost:3000/canvas'
const STORAGE_KEY = 'ylcraft-canvas-documents-v1'
const ENV = { ...process.env, BSK_AUTO_START: '0' }

function run(args) {
  const result = spawnSync('bsk', args, {
    encoding: 'utf8',
    env: ENV,
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) throw result.error
  // bsk 会把「有新版本」之类的提示打到 stderr；下游靠 JSON.parse 消费输出，
  // 这类横幅混进来就会炸。只剥横幅行，保留 error: 等真正的诊断信息。
  return `${result.stdout || ''}${result.stderr || ''}`
    .split('\n')
    .filter((line) => !line.startsWith('A new bsk version is available:'))
    .join('\n')
    .trim()
}

function sync() {
  const out = run(['sync', '--json'])
  const start = out.indexOf('{')
  if (start < 0) throw new Error(`bsk sync 未返回 JSON：${out.slice(0, 200)}`)
  const parsed = JSON.parse(out.slice(start))
  return { ctx: parsed.ctx, obs: parsed.observation_id }
}

function evaluate(expression, attempts = 3) {
  let lastError
  for (let i = 0; i < attempts; i += 1) {
    try {
      const { obs } = sync()
      const out = run(['evaluate', expression, '--observation', obs])
      if (!out.startsWith('{') && !out.startsWith('[')) throw new Error(out.slice(0, 300))
      return JSON.parse(out)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function clickSelector(selector, attempts = 3) {
  let lastError
  for (let i = 0; i < attempts; i += 1) {
    try {
      const { ctx, obs } = sync()
      const out = run(['click', '--selector', selector, '--context', ctx, '--observation', obs])
      if (out.startsWith('error:')) throw new Error(out)
      return out
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function clickIcon(icon, { last = false, attempts = 3 } = {}) {
  let lastError
  for (let i = 0; i < attempts; i += 1) {
    try {
      const snapshot = run(['snapshot'])
      const lines = snapshot.split('\n').filter((item) => item.includes(`button "${icon}"`))
      const line = last ? lines[lines.length - 1] : lines[0]
      if (!line) throw new Error(`找不到 ${icon} 按钮`)
      const ref = line.match(/@(e\d+)/)?.[1]
      if (!ref) throw new Error(`解析不到 ${icon} 的 ref`)
      const { ctx, obs } = sync()
      const out = run(['click', ref, '--context', ctx, '--observation', obs])
      if (out.startsWith('error:')) throw new Error(out)
      return out
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

const selectNodeScript = (nodeId, waitMs = 500) => `(async () => {
  const el = document.querySelector('div[data-canvas-node-id="${nodeId}"][data-canvas-node-type]');
  if (!el) return JSON.stringify({ error: 'node-missing' });
  const original = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = function () {};
  const rect = el.getBoundingClientRect();
  const base = {
    bubbles: true, cancelable: true, clientX: rect.x + 10, clientY: rect.y + 10,
    pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0,
  };
  el.dispatchEvent(new PointerEvent('pointerdown', base));
  el.dispatchEvent(new PointerEvent('pointerup', base));
  el.dispatchEvent(new MouseEvent('click', Object.assign({}, base, { view: window, detail: 1 })));
  Element.prototype.setPointerCapture = original;
  await new Promise((resolve) => setTimeout(resolve, ${waitMs}));
  return JSON.stringify({ ok: true, text: (el.innerText || '').replace(/\\s+/g, ' ') });
})()`

const runNodeScript = (nodeId, waitMs = 1400) => `(async () => {
  const el = document.querySelector('div[data-canvas-node-id="${nodeId}"]');
  if (!el) return JSON.stringify({ error: 'node-missing' });
  const buttons = [...el.querySelectorAll('button.ant-btn-circle')];
  if (!buttons.length) return JSON.stringify({ error: 'no-run-button' });
  buttons[buttons.length - 1].click();
  await new Promise((resolve) => setTimeout(resolve, ${waitMs}));
  return JSON.stringify({ ok: true, buttons: buttons.length });
})()`

const readNodeScript = (nodeId) => `JSON.stringify((() => {
  const docs = JSON.parse(localStorage.getItem('${STORAGE_KEY}') || '[]');
  const doc = docs[0] || {};
  const node = (doc.nodes || []).find((item) => item.id === '${nodeId}');
  return {
    nodeCount: (doc.nodes || []).length,
    node: node ? { status: (node.metadata || {}).status, text: ((node.metadata || {}).output || {}).text || '' } : null,
  };
})())`

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

let createdNodeId = ''
try {
  run(['open', URL])
  const initial = evaluate(`JSON.stringify((() => {
    const docs = JSON.parse(localStorage.getItem('${STORAGE_KEY}') || '[]');
    const doc = docs[0] || { nodes: [] };
    const image = (doc.nodes || []).find((node) => node.type === 'image');
    return { nodeCount: (doc.nodes || []).length, imageId: image ? image.id : '' };
  })())`)
  check('画布可读', typeof initial?.nodeCount === 'number', `初始 ${initial?.nodeCount} 节点`)
  if (!initial?.nodeCount) throw new Error('当前画布没有节点，先打开任意画布再跑')
  if (!initial?.imageId) throw new Error('当前画布没有图片节点，无法验证主体标记')

  // 新建一个临时文本节点（不写备份、不碰现有节点）
  clickSelector('[data-canvas-dock] button:has(.anticon-file-text)')
  run(['wait-ms', '700'])
  const created = evaluate(`JSON.stringify((() => {
    const ids = [...document.querySelectorAll('div[data-canvas-node-id][data-canvas-node-type]')]
      .map((el) => el.getAttribute('data-canvas-node-id'))
      .filter((id) => id && id.startsWith('node-text-'));
    const docs = JSON.parse(localStorage.getItem('${STORAGE_KEY}') || '[]');
    const doc = docs[0] || { nodes: [] };
    const known = new Set((doc.nodes || []).map((node) => node.id));
    return { newest: ids.filter((id) => !known.has(id)).pop() || ids[ids.length - 1] || '' };
  })())`)
  createdNodeId = created?.newest || ''
  check('新建临时文本节点', Boolean(createdNodeId), createdNodeId)

  if (!createdNodeId) throw new Error('新建文本节点失败')
  const selected = evaluate(selectNodeScript(createdNodeId))
  check('选中临时节点', selected.ok === true, selected.error || '')

  // 链路 1：运行 → 回填
  evaluate(runNodeScript(createdNodeId))
  const afterRun = evaluate(readNodeScript(createdNodeId))
  check('运行后写回 success', afterRun?.node?.status === 'success', JSON.stringify(afterRun?.node))
  check('运行后 output 有内容', Boolean(afterRun?.node?.text), afterRun?.node?.text || '')

  // 链路 2：撤销 → 重做
  clickIcon('undo')
  run(['wait-ms', '900'])
  const afterUndo = evaluate(readNodeScript(createdNodeId))
  check('撤销后不再是 success', afterUndo?.node?.status !== 'success', JSON.stringify(afterUndo?.node))
  clickIcon('redo')
  run(['wait-ms', '900'])
  const afterRedo = evaluate(readNodeScript(createdNodeId))
  check('重做后恢复 success', afterRedo?.node?.status === 'success', JSON.stringify(afterRedo?.node))

  // 链路 3：图片节点参考栏固定「主体」
  const imageSelected = evaluate(selectNodeScript(initial.imageId, 600))
  check('选中图片节点', imageSelected.ok === true, imageSelected.error || '')
  check('参考栏出现「主体」标记', String(imageSelected.text || '').includes('主体'), imageSelected.text || '')

  // 收尾：删除临时节点（addNode 不进 history，撤销删不掉），节点数回到初始
  evaluate(selectNodeScript(createdNodeId))
  clickIcon('delete', { last: true })
  run(['wait-ms', '1400'])
  const final = evaluate(`JSON.stringify((() => {
    const docs = JSON.parse(localStorage.getItem('${STORAGE_KEY}') || '[]');
    return { nodeCount: ((docs[0] || {}).nodes || []).length };
  })())`)
  check('收尾回到初始节点数', final?.nodeCount === initial.nodeCount, `期望 ${initial.nodeCount}，实际 ${final?.nodeCount}`)
} catch (error) {
  check('执行中断', false, error instanceof Error ? error.message.slice(0, 240) : String(error))
}

const failed = results.filter((item) => !item.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length ? 1 : 0)
