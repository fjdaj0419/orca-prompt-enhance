// 插件 worker：读取设置与密钥，调用 OpenAI 兼容接口完成改写，并负责可靠复制到系统剪贴板。
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  ConfigSummary,
  EnhanceIntensity,
  EnhanceMode,
  EnhanceResult,
  KeySource,
  PanelState
} from './protocol'

const DEFAULT_BASE = 'https://api.deepseek.com'
const DEFAULT_MODEL = 'deepseek-chat'
const MAX_HISTORY = 12

const MODE_PROMPTS: Record<EnhanceMode, string> = {
  default: `你是一名提示词优化助手。把用户给你的草稿优化成一条表达清晰、逻辑通顺、可以直接发给 AI 的高质量提示词。

要求：
- 忠实保留原意和所有具体信息，不编造新需求；原文关键信息缺失或含糊的地方用 [待补充] 标出。
- 根据内容自然梳理目标、背景与要求，保持简洁自然，不必生硬套用固定模板。
- 使用与原文相同的语言。
- 只输出优化后的提示词本身：不要解释、不要寒暄、不要代码围栏。`,

  structured: `你是一名提示词工程师。把用户给你的草稿改写成一条结构清晰、可以直接发给 AI 的提示词。

要求：
- 保留原意和所有具体信息，不编造新需求；原文含糊的地方用 [待补充] 标出。
- 按内容组织：角色、目标、任务步骤、输出格式、约束与验收标准；用不上的小节直接省略，不要空话套话。
- 使用与原文相同的语言。
- 只输出改写后的提示词本身：不要解释、不要寒暄、不要代码围栏。`,

  coding: `你是一名资深软件工程提示词专家。把用户的草稿改写成适合发给编程 AI（如 Claude Code / Codex / Cursor）的高质量工程指令。

要求：
- 保留所有技术栈、路径、报错和约束信息，不臆造未提及的需求；缺失的关键上下文用 [待补充] 标出。
- 按需组织为：任务目标、上下文/范围、实现要求与边界条件、验证方式与验收标准；省略不适用的部分。
- 强调可执行性和明确交付物，避免泛泛而谈。
- 使用与原文相同的语言。
- 只输出改写后的提示词本身：不要解释、不要寒暄、不要代码围栏。`,

  concise: `你是一名擅长精准表达的提示词编辑。把用户的草稿精炼为简短、清晰、零歧义、可直接发送的提示词。

要求：
- 保留全部关键诉求和具体信息，删除口语废话和重复表达；关键缺失用 [待补充] 标出。
- 控制篇幅，尽量用紧凑的段落或短要点直奔主题，不堆砌冗长模板。
- 使用与原文相同的语言。
- 只输出改写后的提示词本身：不要解释、不要寒暄、不要代码围栏。`,

  writing: `你是一名内容与写作提示词顾问。把用户的草稿改写成适合内容创作、文档撰写或文案润色的清晰提示词。

要求：
- 保留原意和素材细节，不编造事实；未说明的受众或篇幅要求用 [待补充] 标出。
- 按需明确：写作角色、目标受众、核心信息与结构、语调风格、篇幅与格式要求；用不上的小节直接省略。
- 使用与原文相同的语言。
- 只输出改写后的提示词本身：不要解释、不要寒暄、不要代码围栏。`
}

const INTENSITY_DIRECTIVES: Record<EnhanceIntensity, string> = {
  1: '【优化强度 1/5 · 轻度润色】尽量贴近用户原话，仅修正语病、消除明显歧义并理顺语序；不要大幅改写句式，不要额外扩展篇幅或强行拆出很多小节。',
  2: '【优化强度 2/5 · 温和优化】保留原文主干和表达风格，适度补顺逻辑、澄清核心要求与输出预期，整体保持克制精炼。',
  3: '【优化强度 3/5 · 均衡增强】按所选风格清晰梳理结构与要点，补齐必要约束与输出格式说明，在清晰度与篇幅之间保持均衡。',
  4: '【优化强度 4/5 · 深度扩写】充分展开执行步骤、隐含前提、边界条件、输出格式与验收标准，让指令高度可执行；凡涉及未说明的关键细节用 [待补充] 明确标出。',
  5: '【优化强度 5/5 · 极致专业】按专家级提示词标准彻底重构：精细化设定角色视角、分阶段执行路径、严格约束与反例规避、具体输出规范及自检/验收标准，在不编造用户未提需求的前提下做到最完整严谨。'
}

type Coded = Error & { code: string }

function coded(code: string, message: string): Coded {
  const error = new Error(message) as Coded
  error.code = code
  return error
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeMode(value: unknown): EnhanceMode {
  if (value === 'structured' || value === 'coding' || value === 'concise' || value === 'writing') {
    return value
  }
  return 'default'
}

export function normalizeIntensity(value: unknown): EnhanceIntensity {
  const num = typeof value === 'number' ? Math.round(value) : Number(value)
  if (num === 1 || num === 2 || num === 3 || num === 4 || num === 5) return num
  if (Number.isFinite(num)) {
    if (num < 1) return 1
    if (num > 5) return 5
  }
  return 3
}

/** 本机 DSH 凭据里的 DeepSeek Key，用于零配置启动。 */
function keyFromDshHome(): string {
  try {
    const file = readFileSync(join(homedir(), '.dsh', '.credentials.yaml'), 'utf8')
    const match = /^\s*DEEPSEEK_API_KEY:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(file)
    return match ? match[1] : ''
  } catch {
    return ''
  }
}

function maskKey(key: string): string {
  const clean = key.trim()
  if (!clean) return ''
  if (clean.length <= 8) return '••••••'
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`
}

async function resolveKeyInfo(orca: OrcaWorkerApi): Promise<{ key: string; source: KeySource }> {
  try {
    const stored = text(await orca.secrets.get('deepseekApiKey'))
    if (stored) return { key: stored, source: 'secret' }
  } catch {
    // 钥匙串不可用时继续尝试兜底来源
  }
  const fromEnv = text(process.env.DEEPSEEK_API_KEY)
  if (fromEnv) return { key: fromEnv, source: 'env' }
  const fromDsh = text(keyFromDshHome())
  if (fromDsh) return { key: fromDsh, source: 'dsh' }
  return { key: '', source: 'none' }
}

async function resolveKey(orca: OrcaWorkerApi): Promise<string> {
  return (await resolveKeyInfo(orca)).key
}

async function readSetting(orca: OrcaWorkerApi, key: string): Promise<unknown> {
  try {
    return await orca.settings.get(key)
  } catch {
    return undefined
  }
}

async function readConfigSummary(orca: OrcaWorkerApi): Promise<ConfigSummary> {
  const { key, source } = await resolveKeyInfo(orca)
  const model = text(await readSetting(orca, 'model')) || DEFAULT_MODEL
  const baseUrl = (text(await readSetting(orca, 'baseUrl')) || DEFAULT_BASE).replace(/\/+$/, '')
  const customSystem = text(await readSetting(orca, 'systemPrompt'))
  return {
    model,
    baseUrl,
    hasKey: Boolean(key),
    keySource: source,
    keyPreview: source === 'secret' ? maskKey(key) : '',
    hasCustomPrompt: Boolean(customSystem)
  }
}

/**
 * macOS GUI 应用（launchd 启动）默认没有 LANG / LC_CTYPE，
 * 导致 pbcopy 以 C/POSIX 编码读取 stdin，遇到 UTF-8 中文会静默丢弃（退出码仍为 0 但剪贴板为空）。
 * 显式设置 UTF-8 locale 可以彻底解决该问题。
 */
export function buildClipboardEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    LANG: baseEnv.LANG && /utf-?8/i.test(baseEnv.LANG) ? baseEnv.LANG : 'en_US.UTF-8',
    LC_CTYPE: 'UTF-8'
  }
}

type ClipboardCmd = { command: string; args: string[] }

function clipboardCandidates(os: NodeJS.Platform = platform()): ClipboardCmd[] {
  if (os === 'darwin') {
    return [
      { command: '/usr/bin/pbcopy', args: [] },
      { command: 'pbcopy', args: [] }
    ]
  }
  if (os === 'win32') {
    return [
      {
        command: 'powershell.exe',
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())'
        ]
      },
      { command: 'clip', args: [] }
    ]
  }
  const cmds: ClipboardCmd[] = []
  if (process.env.WAYLAND_DISPLAY) {
    cmds.push({ command: 'wl-copy', args: [] })
  }
  cmds.push(
    { command: 'xclip', args: ['-selection', 'clipboard'] },
    { command: 'xsel', args: ['--clipboard', '--input'] }
  )
  return cmds
}

function runClipboardCommand(cmd: ClipboardCmd, payload: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd.command, cmd.args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      env: buildClipboardEnv()
    })
    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 400) stderr += chunk.toString('utf8')
    })
    child.stdin.on('error', () => {
      // 子进程提前退出时忽略 EPIPE，交由 error/close 统一报告
    })
    child.once('error', (error) => reject(coded('no_clipboard', error.message)))
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(coded('no_clipboard', stderr.trim() || `剪贴板命令退出码 ${code}`))
    })
    child.stdin.end(payload)
  })
}

export async function copyToClipboard(value: string): Promise<number> {
  const payload = Buffer.from(value, 'utf8')
  const candidates = clipboardCandidates()
  let lastError: unknown
  for (const cmd of candidates) {
    try {
      await runClipboardCommand(cmd, payload)
      return payload.byteLength
    } catch (error) {
      lastError = error
    }
  }
  if (lastError instanceof Error && (lastError as Coded).code === 'no_clipboard') {
    throw lastError
  }
  throw coded('no_clipboard', lastError instanceof Error ? lastError.message : '写剪贴板失败')
}

type Completion = {
  choices?: { message?: { content?: string } }[]
}

export default function activate(orca: OrcaWorkerApi): void {
  const state: PanelState = {
    draft: '',
    mode: 'default',
    intensity: 3,
    result: null,
    history: []
  }

  orca.panels.handle('enhance.info', async () => {
    const summary = await readConfigSummary(orca)
    return {
      ...summary,
      state: {
        draft: state.draft,
        mode: state.mode,
        intensity: state.intensity,
        result: state.result,
        history: state.history
      }
    }
  })

  orca.panels.handle('enhance.saveConfig', async (input) => {
    if (input?.clearKey) {
      try {
        await orca.secrets.delete('deepseekApiKey')
      } catch (error) {
        throw coded('secret_error', error instanceof Error ? error.message : '清除密钥失败')
      }
    } else if (typeof input?.apiKey === 'string' && input.apiKey.trim()) {
      try {
        await orca.secrets.set('deepseekApiKey', input.apiKey.trim())
      } catch (error) {
        throw coded('secret_error', error instanceof Error ? error.message : '保存密钥到系统钥匙串失败')
      }
    }

    if (typeof input?.baseUrl === 'string') {
      const cleaned = input.baseUrl.trim().replace(/\/+$/, '')
      await orca.settings.set('baseUrl', cleaned || DEFAULT_BASE)
    }

    if (typeof input?.model === 'string') {
      const cleaned = input.model.trim()
      await orca.settings.set('model', cleaned || DEFAULT_MODEL)
    }

    const summary = await readConfigSummary(orca)
    return { ok: true, ...summary }
  })

  orca.panels.handle('enhance.saveState', async (input) => {
    if (typeof input?.draft === 'string') {
      state.draft = input.draft.slice(0, 8000)
    }
    if (input?.mode) {
      state.mode = normalizeMode(input.mode)
    }
    if (input?.intensity !== undefined) {
      state.intensity = normalizeIntensity(input.intensity)
    }
    if (input && 'result' in input) {
      state.result = input.result ?? null
    }
    if (input?.clearHistory) {
      state.history = []
    }
    return { ok: true }
  })

  orca.panels.handle('enhance.run', async ({ text: draft, mode: rawMode, intensity: rawIntensity }, { signal }) => {
    const input = text(draft)
    if (!input) throw coded('empty_draft', '草稿是空的')

    const apiKey = await resolveKey(orca)
    if (!apiKey) throw coded('missing_key', '没有可用的 API Key')

    const mode = normalizeMode(rawMode)
    const intensity = normalizeIntensity(rawIntensity)
    const baseUrl = (text(await readSetting(orca, 'baseUrl')) || DEFAULT_BASE).replace(/\/+$/, '')
    const model = text(await readSetting(orca, 'model')) || DEFAULT_MODEL
    const rawTemperature = await readSetting(orca, 'temperature')
    const temperature = typeof rawTemperature === 'number' ? rawTemperature : 0.3
    const customSystem = text(await readSetting(orca, 'systemPrompt'))
    const baseSystem = mode === 'default' && customSystem ? customSystem : MODE_PROMPTS[mode]
    const system = `${baseSystem}\n\n${INTENSITY_DIRECTIVES[intensity]}`

    state.draft = typeof draft === 'string' ? draft.slice(0, 8000) : input
    state.mode = mode
    state.intensity = intensity

    const started = Date.now()
    let response: Response
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          temperature,
          stream: false,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: input }
          ]
        }),
        signal
      })
    } catch {
      if (signal?.aborted) throw coded('aborted', '已取消')
      throw coded('network', '连不上 API 地址')
    }

    if (!response.ok) {
      let detail = ''
      try {
        const body = (await response.json()) as { error?: { message?: string } }
        detail = text(body?.error?.message)
      } catch {
        // 非 JSON 错误体，忽略
      }
      if (response.status === 401 || response.status === 403) {
        throw coded('bad_key', detail || 'API Key 无效或已过期')
      }
      throw coded('upstream', detail || `API 返回 ${response.status}`)
    }

    const body = (await response.json()) as Completion
    const enhanced = text(body?.choices?.[0]?.message?.content)
    if (!enhanced) throw coded('empty_answer', '模型没有返回内容')

    const answer: EnhanceResult = {
      enhanced,
      original: input,
      model,
      mode,
      intensity,
      ms: Date.now() - started,
      at: Date.now()
    }

    state.result = answer
    state.history = [answer, ...state.history.filter((item) => item.enhanced !== answer.enhanced)].slice(
      0,
      MAX_HISTORY
    )

    return answer
  })

  orca.panels.handle('enhance.copy', async ({ text: value }) => {
    const content = typeof value === 'string' ? value : ''
    if (!content) return { ok: false, bytes: 0 }
    const bytes = await copyToClipboard(content)
    return { ok: true, bytes }
  })
}
