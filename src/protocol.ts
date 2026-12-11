// 面板与 worker 之间的契约。
export type EnhanceMode = 'default' | 'structured' | 'coding' | 'concise' | 'writing'
export type EnhanceIntensity = 1 | 2 | 3 | 4 | 5
export type KeySource = 'secret' | 'env' | 'dsh' | 'none'

export type EnhanceResult = {
  enhanced: string
  original: string
  model: string
  mode: EnhanceMode
  intensity: EnhanceIntensity
  ms: number
  at: number
}

export type PanelState = {
  draft: string
  mode: EnhanceMode
  intensity: EnhanceIntensity
  result: EnhanceResult | null
  history: EnhanceResult[]
}

export type ConfigSummary = {
  model: string
  baseUrl: string
  hasKey: boolean
  keySource: KeySource
  keyPreview: string
  hasCustomPrompt: boolean
}

declare module 'orca' {
  interface PluginRequests {
    /** 读取插件配置状态与最近一次面板状态。 */
    'enhance.info': {
      input?: Record<string, never>
      output: ConfigSummary & {
        state: PanelState
      }
    }
    /** 保存 API Key（加密存储）、API 地址和模型设置。 */
    'enhance.saveConfig': {
      input: {
        apiKey?: string
        clearKey?: boolean
        baseUrl?: string
        model?: string
      }
      output: { ok: boolean } & ConfigSummary
    }
    /** 把草稿改写成结构化提示词。 */
    'enhance.run': {
      input: { text: string; mode?: EnhanceMode; intensity?: EnhanceIntensity }
      output: EnhanceResult
    }
    /** 把文本写进系统剪贴板。 */
    'enhance.copy': {
      input: { text: string }
      output: { ok: boolean; bytes: number }
    }
    /** 暂存草稿、模式、强度或历史记录（随 worker 生命周期保留）。 */
    'enhance.saveState': {
      input: {
        draft?: string
        mode?: EnhanceMode
        intensity?: EnhanceIntensity
        result?: EnhanceResult | null
        clearHistory?: boolean
      }
      output: { ok: boolean }
    }
  }
}
