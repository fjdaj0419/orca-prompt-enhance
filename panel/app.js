(() => {
  'use strict'

  const MODES = ['default', 'structured', 'coding', 'concise', 'writing']
  const VIEWS = ['preview', 'raw', 'original']

  const MODE_LABELS = {
    default: '默认',
    structured: '结构化',
    coding: '编程',
    concise: '精炼',
    writing: '写作'
  }

  const INTENSITY_META = {
    1: { label: '1 · 轻度', desc: '贴近原话，仅做语病与语序微调' },
    2: { label: '2 · 温和', desc: '保留原风格，适度澄清意图与约束' },
    3: { label: '3 · 均衡', desc: '清晰梳理结构与要点，兼顾完整度与简洁度' },
    4: { label: '4 · 深度', desc: '充分细化步骤、边界条件与验收标准' },
    5: { label: '5 · 极致', desc: '专家级全面重构，严谨覆盖角色、流程与规范' }
  }

  const STORAGE_KEY = 'orca.prompt-enhance.v2'
  const isMac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)

  const $ = (id) => document.getElementById(id)

  const els = {
    brandIcon: $('brandIcon'),
    liveDot: $('liveDot'),
    modelPill: $('modelPill'),
    historyBtn: $('historyBtn'),
    historyCount: $('historyCount'),
    historyDrawer: $('historyDrawer'),
    historyList: $('historyList'),
    clearHistoryBtn: $('clearHistoryBtn'),
    settingsBtn: $('settingsBtn'),
    gearDot: $('gearDot'),
    openSettingsFromNotice: $('openSettingsFromNotice'),
    settingsModal: $('settingsModal'),
    closeSettingsBtn: $('closeSettingsBtn'),
    cancelSettingsBtn: $('cancelSettingsBtn'),
    settingsForm: $('settingsForm'),
    providerPresets: $('providerPresets'),
    keyStatusBadge: $('keyStatusBadge'),
    clearKeyBtn: $('clearKeyBtn'),
    apiKeyInput: $('apiKeyInput'),
    toggleKeyVisBtn: $('toggleKeyVisBtn'),
    eyeOpenIcon: $('eyeOpenIcon'),
    eyeClosedIcon: $('eyeClosedIcon'),
    baseUrlInput: $('baseUrlInput'),
    modelInput: $('modelInput'),
    settingsMsg: $('settingsMsg'),
    saveSettingsBtn: $('saveSettingsBtn'),
    keyNotice: $('keyNotice'),
    modeBar: $('modeBar'),
    modeGlider: $('modeGlider'),
    customPromptPill: $('customPromptPill'),
    intensityBar: $('intensityBar'),
    intensitySlider: $('intensitySlider'),
    intensityBadge: $('intensityBadge'),
    composerCard: $('composerCard'),
    draftInput: $('draftInput'),
    charCount: $('charCount'),
    clearDraftBtn: $('clearDraftBtn'),
    kbdHint: $('kbdHint'),
    runBtn: $('runBtn'),
    runBoltIcon: $('runBoltIcon'),
    runSpinner: $('runSpinner'),
    runBtnLabel: $('runBtnLabel'),
    loadingCard: $('loadingCard'),
    loadingTimer: $('loadingTimer'),
    cancelBtn: $('cancelBtn'),
    errorBox: $('errorBox'),
    errorTitle: $('errorTitle'),
    errorMsg: $('errorMsg'),
    retryBtn: $('retryBtn'),
    resultCard: $('resultCard'),
    viewTabs: $('viewTabs'),
    viewGlider: $('viewGlider'),
    previewPane: $('previewPane'),
    rawEditor: $('rawEditor'),
    originalPane: $('originalPane'),
    resultLatency: $('resultLatency'),
    resultChars: $('resultChars'),
    copyBtn: $('copyBtn'),
    copyIcon: $('copyIcon'),
    checkIcon: $('checkIcon'),
    copyBtnLabel: $('copyBtnLabel'),
    regenBtn: $('regenBtn'),
    useAsDraftBtn: $('useAsDraftBtn'),
    emptyCard: $('emptyCard')
  }

  const state = {
    draft: '',
    mode: 'default',
    intensity: 3,
    model: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com',
    hasKey: false,
    keySource: 'none',
    keyPreview: '',
    hasCustomPrompt: false,
    result: null,
    history: [],
    view: 'preview',
    busy: false,
    error: '',
    errorTitle: '改写失败',
    historyOpen: false,
    settingsOpen: false
  }

  let abortCtrl = null
  let loadingInterval = null
  let copiedTimer = null
  let saveTimer = null
  let lastResultAt = 0

  if (!isMac) {
    els.kbdHint.textContent = 'Ctrl+↵'
  }

  function applyTheme(colorScheme) {
    const isDark = colorScheme === 'dark'
    document.documentElement.classList.toggle('dark', isDark)
    document.documentElement.classList.toggle('light', !isDark)
  }

  function clampIntensity(value) {
    const n = Math.round(Number(value))
    if (n >= 1 && n <= 5) return n
    return 3
  }

  function readLocalFallback() {
    try {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }

  function writeLocalFallback() {
    try {
      globalThis.localStorage?.setItem(
        STORAGE_KEY,
        JSON.stringify({
          draft: state.draft,
          mode: state.mode,
          intensity: state.intensity,
          result: state.result,
          history: state.history.slice(0, 12)
        })
      )
    } catch {
      // 沙盒框架不允许 localStorage 时静默忽略
    }
  }

  function scheduleSave(payload) {
    writeLocalFallback()
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      window.orca?.plugin?.request('enhance.saveState', payload).catch(() => {})
    }, 280)
  }

  function messageOf(error) {
    const code = error && typeof error === 'object' ? error.code : undefined
    if (code === 'missing_key') {
      return '还没配置 API Key，请点击右上角齿轮图标填入你的密钥。'
    }
    if (code === 'bad_key') return 'API Key 无效或已过期，请点击右上角齿轮重新填写。'
    if (code === 'secret_error') return '保存密钥到系统钥匙串失败，可改用环境变量 DEEPSEEK_API_KEY。'
    if (code === 'network') return '连不上 API 地址，请检查网络或右上角齿轮中的「API 地址」。'
    if (code === 'aborted' || code === 'timeout') return '请求已取消或超时，可以再试一次。'
    if (code === 'empty_draft') return '请先写一点草稿。'
    if (code === 'no_clipboard') return '写入系统剪贴板失败，请切换「编辑」后按 ⌘C 复制。'
    const msg = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : ''
    return msg && msg !== code ? msg : '改写失败，请稍后再试。'
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  function renderInline(raw) {
    let html = escapeHtml(raw)
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>')
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    html = html.replace(/\[待补充([^\]]*)\]/g, '<span class="todo-pill">[待补充$1]</span>')
    return html
  }

  function renderParagraphContent(raw) {
    const labelMatch = /^([\u4e00-\u9fa5A-Za-z0-9/·\s]{1,14}[：:])\s*(.*)$/.exec(raw)
    if (labelMatch && !labelMatch[2].startsWith('//')) {
      return `<span class="kv-label">${escapeHtml(labelMatch[1])}</span> ${renderInline(labelMatch[2])}`
    }
    return renderInline(raw)
  }

  /** 轻量、安全的 Markdown 渲染器（无外部依赖，兼容严格 CSP）。 */
  function renderMarkdown(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
    const out = []
    let i = 0

    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim()) {
        i++
        continue
      }

      if (line.trim().startsWith('```')) {
        const buf = []
        i++
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i])
          i++
        }
        if (i < lines.length) i++
        out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`)
        continue
      }

      const heading = /^(#{1,4})\s+(.+)$/.exec(line.trim())
      if (heading) {
        const level = heading[1].length
        out.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`)
        i++
        continue
      }

      if (/^>\s?/.test(line.trim())) {
        const quoteLines = []
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
          i++
        }
        out.push(`<blockquote>${quoteLines.map(renderInline).join('<br>')}</blockquote>`)
        continue
      }

      if (/^\s*[-*•]\s+/.test(line)) {
        const items = []
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ''))
          i++
        }
        out.push(`<ul>${items.map((item) => `<li>${renderParagraphContent(item)}</li>`).join('')}</ul>`)
        continue
      }

      if (/^\s*\d+[.)、]\s+/.test(line)) {
        const items = []
        while (i < lines.length && /^\s*\d+[.)、]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+[.)、]\s+/, ''))
          i++
        }
        out.push(`<ol>${items.map((item) => `<li>${renderParagraphContent(item)}</li>`).join('')}</ol>`)
        continue
      }

      const para = []
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^#{1,4}\s+/.test(lines[i].trim()) &&
        !/^>\s?/.test(lines[i].trim()) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)、]\s+/.test(lines[i])
      ) {
        para.push(lines[i].trim())
        i++
      }
      out.push(`<p>${para.map(renderParagraphContent).join('<br>')}</p>`)
    }

    return out.join('')
  }

  function autoResizeDraft() {
    const el = els.draftInput
    el.style.height = 'auto'
    const next = Math.min(Math.max(el.scrollHeight, 88), 200)
    el.style.height = `${next}px`
  }

  function formatTime(ts) {
    if (!ts) return ''
    const d = new Date(ts)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `${hh}:${mm}`
  }

  function popBadge() {
    els.intensityBadge.classList.remove('is-pop')
    void els.intensityBadge.offsetWidth
    els.intensityBadge.classList.add('is-pop')
  }

  function triggerResultReveal() {
    els.resultCard.classList.remove('is-entering')
    void els.resultCard.offsetWidth
    els.resultCard.classList.add('is-entering')
  }

  function resetCopyVisual() {
    if (copiedTimer) {
      clearTimeout(copiedTimer)
      copiedTimer = null
    }
    els.copyBtn.classList.remove('is-copied')
    els.copyIcon.hidden = false
    els.checkIcon.hidden = true
    els.copyBtnLabel.textContent = '复制结果'
  }

  function showCopiedVisual() {
    if (copiedTimer) clearTimeout(copiedTimer)
    els.copyBtn.classList.remove('is-copied')
    void els.copyBtn.offsetWidth
    els.copyBtn.classList.add('is-copied')
    els.copyIcon.hidden = true
    els.checkIcon.hidden = false
    els.copyBtnLabel.textContent = '已复制到剪贴板'
    copiedTimer = setTimeout(() => {
      resetCopyVisual()
    }, 2000)
  }

  function renderHistory() {
    const list = state.history
    els.historyBtn.hidden = list.length === 0
    els.historyCount.textContent = String(list.length)
    els.historyBtn.classList.toggle('is-active', state.historyOpen)
    els.historyBtn.setAttribute('aria-expanded', String(state.historyOpen))
    els.historyDrawer.hidden = !state.historyOpen || list.length === 0

    els.historyList.innerHTML = ''
    for (const item of list) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'history-item'
      const tag = MODE_LABELS[item.mode] || '默认'
      const snippet = (item.original || item.enhanced || '').replace(/\s+/g, ' ').trim()
      btn.innerHTML =
        `<span class="history-item-tag">${escapeHtml(tag)}</span>` +
        `<span class="history-item-text">${escapeHtml(snippet)}</span>` +
        `<span class="history-item-time">${escapeHtml(formatTime(item.at))}</span>`
      btn.addEventListener('click', () => {
        state.draft = item.original || state.draft
        state.mode = item.mode || state.mode
        if (item.intensity) state.intensity = clampIntensity(item.intensity)
        state.result = { ...item }
        state.error = ''
        state.historyOpen = false
        els.draftInput.value = state.draft
        autoResizeDraft()
        resetCopyVisual()
        scheduleSave({
          draft: state.draft,
          mode: state.mode,
          intensity: state.intensity,
          result: state.result
        })
        lastResultAt = 0
        render()
      })
      els.historyList.appendChild(btn)
    }
  }

  function render() {
    // 顶部实时状态光效
    els.brandIcon.classList.toggle('is-active', state.busy)
    els.liveDot.classList.toggle('is-busy', state.busy)
    els.composerCard.classList.toggle('is-busy', state.busy)

    // 模式栏与弹性滑块位置
    els.modeBar.hidden = false
    els.customPromptPill.hidden = !(state.hasCustomPrompt && state.mode === 'default')
    const modeIdx = Math.max(0, MODES.indexOf(state.mode))
    els.modeGlider.style.transform = `translateX(${modeIdx * 100}%)`
    els.modeBar.querySelectorAll('.mode-btn').forEach((btn) => {
      const active = btn.dataset.mode === state.mode
      btn.classList.toggle('is-active', active)
      btn.setAttribute('aria-checked', String(active))
      btn.disabled = state.busy
    })

    // 优化强度进度条
    const level = clampIntensity(state.intensity)
    const meta = INTENSITY_META[level]
    els.intensityBar.dataset.level = String(level)
    els.intensitySlider.value = String(level)
    els.intensitySlider.style.setProperty('--pct', `${((level - 1) / 4) * 100}%`)
    els.intensitySlider.disabled = state.busy
    els.intensityBadge.textContent = meta.label
    els.intensityBadge.title = meta.desc

    // 草稿与按钮状态
    const len = state.draft.length
    els.charCount.textContent = `${len} 字`
    els.clearDraftBtn.hidden = len === 0 || state.busy
    els.draftInput.disabled = state.busy
    els.runBtn.disabled = state.draft.trim().length === 0 || state.busy
    els.runBoltIcon.hidden = state.busy
    els.runSpinner.hidden = !state.busy
    els.runBtnLabel.textContent = state.busy ? '重构中' : '增强'

    // Loading / Error / Result / Empty
    els.loadingCard.hidden = !state.busy

    if (state.error) {
      els.errorBox.hidden = false
      els.errorTitle.textContent = state.errorTitle
      els.errorMsg.textContent = state.error
    } else {
      els.errorBox.hidden = true
    }

    const res = state.result
    const showResult = Boolean(res) && !state.busy
    els.resultCard.hidden = !showResult
    els.emptyCard.hidden = Boolean(res) || state.busy || Boolean(state.error)

    if (showResult && res) {
      if (res.at && res.at !== lastResultAt) {
        lastResultAt = res.at
        triggerResultReveal()
      }
      els.resultLatency.textContent = `${(res.ms / 1000).toFixed(1)}s`
      els.resultChars.textContent = `${res.enhanced.length} 字`
      els.previewPane.innerHTML = renderMarkdown(res.enhanced)
      if (els.rawEditor.value !== res.enhanced) {
        els.rawEditor.value = res.enhanced
      }
      els.originalPane.textContent = res.original || state.draft

      els.previewPane.hidden = state.view !== 'preview'
      els.rawEditor.hidden = state.view !== 'raw'
      els.originalPane.hidden = state.view !== 'original'

      const viewIdx = Math.max(0, VIEWS.indexOf(state.view))
      els.viewGlider.style.transform = `translateX(${viewIdx * 100}%)`
      els.viewTabs.querySelectorAll('.view-tab').forEach((tab) => {
        const active = tab.dataset.view === state.view
        tab.classList.toggle('is-active', active)
        tab.setAttribute('aria-selected', String(active))
      })

      els.regenBtn.disabled = state.busy
    }

    renderHistory()
  }

  async function runEnhance() {
    const input = state.draft.trim()
    if (!input || state.busy) return

    state.busy = true
    state.error = ''
    state.errorTitle = '改写失败'
    resetCopyVisual()
    render()

    const startedAt = Date.now()
    els.loadingTimer.textContent = '0.0s'
    if (loadingInterval) clearInterval(loadingInterval)
    loadingInterval = setInterval(() => {
      els.loadingTimer.textContent = `${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    }, 100)

    abortCtrl = new AbortController()
    try {
      const answer = await window.orca.plugin.request(
        'enhance.run',
        { text: input, mode: state.mode, intensity: state.intensity },
        { signal: abortCtrl.signal, timeoutMs: 90000 }
      )
      state.result = answer
      state.view = 'preview'
      state.history = [
        answer,
        ...state.history.filter((item) => item.enhanced !== answer.enhanced)
      ].slice(0, 12)
      els.modelPill.textContent = answer.model || els.modelPill.textContent
      els.keyNotice.hidden = true
      writeLocalFallback()
    } catch (error) {
      if (abortCtrl?.signal.aborted) {
        state.error = ''
      } else {
        state.errorTitle = '改写失败'
        state.error = messageOf(error)
      }
    } finally {
      if (loadingInterval) {
        clearInterval(loadingInterval)
        loadingInterval = null
      }
      abortCtrl = null
      state.busy = false
      render()
    }
  }

  async function copyViaBrowser(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        // 沙盒 iframe 中 Clipboard API 可能受限，继续尝试 execCommand
      }
    }
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    } finally {
      document.body.removeChild(ta)
    }
    return ok
  }

  async function copyResult() {
    if (!state.result) return
    const text = state.result.enhanced
    if (!text) return

    let copied = false
    try {
      const res = await window.orca.plugin.request('enhance.copy', { text }, { timeoutMs: 5000 })
      copied = Boolean(res && res.ok)
    } catch {
      copied = false
    }

    if (!copied) {
      copied = await copyViaBrowser(text)
    }

    if (copied) {
      state.error = ''
      showCopiedVisual()
      render()
      return
    }

    state.view = 'raw'
    state.errorTitle = '复制失败'
    state.error = '写入剪贴板失败，已为你切换到编辑视图并全选，按 ⌘C 即可复制。'
    render()
    els.rawEditor.focus()
    els.rawEditor.select()
  }

  function applyConfigSummary(info) {
    if (!info) return
    if (info.model) state.model = info.model
    if (info.baseUrl) state.baseUrl = info.baseUrl
    state.hasKey = Boolean(info.hasKey)
    state.keySource = info.keySource || (info.hasKey ? 'secret' : 'none')
    state.keyPreview = info.keyPreview || ''
    state.hasCustomPrompt = Boolean(info.hasCustomPrompt)

    els.modelPill.textContent = state.model
    els.keyNotice.hidden = state.hasKey
    els.gearDot.hidden = state.hasKey
  }

  function syncPresetHighlight() {
    const curUrl = els.baseUrlInput.value.trim().replace(/\/+$/, '')
    els.providerPresets.querySelectorAll('.preset-chip').forEach((chip) => {
      const match = chip.dataset.url === curUrl
      chip.classList.toggle('is-active', match)
    })
  }

  function renderSettingsStatus() {
    els.keyStatusBadge.classList.remove('is-ok', 'is-missing')
    if (state.keySource === 'secret') {
      els.keyStatusBadge.textContent = state.keyPreview ? `已加密 ${state.keyPreview}` : '钥匙串已保存'
      els.keyStatusBadge.classList.add('is-ok')
      els.clearKeyBtn.hidden = false
      els.apiKeyInput.placeholder = '已配置，留空保持不变或输入新密钥覆盖'
    } else if (state.keySource === 'env' || state.keySource === 'dsh') {
      els.keyStatusBadge.textContent = '本机环境已提供'
      els.keyStatusBadge.classList.add('is-ok')
      els.clearKeyBtn.hidden = true
      els.apiKeyInput.placeholder = '可留空使用本机环境，或填入专用密钥'
    } else {
      els.keyStatusBadge.textContent = '未配置'
      els.keyStatusBadge.classList.add('is-missing')
      els.clearKeyBtn.hidden = true
      els.apiKeyInput.placeholder = '粘贴你的 API Key（如 sk-...）'
    }
  }

  function setSettingsMsg(text, kind) {
    if (!text) {
      els.settingsMsg.hidden = true
      els.settingsMsg.textContent = ''
      els.settingsMsg.className = 'modal-msg'
      return
    }
    els.settingsMsg.hidden = false
    els.settingsMsg.textContent = text
    els.settingsMsg.className = `modal-msg ${kind ? `is-${kind}` : ''}`
  }

  function openSettingsModal() {
    state.settingsOpen = true
    state.historyOpen = false
    renderHistory()
    els.settingsBtn.classList.add('is-active')
    els.settingsBtn.setAttribute('aria-expanded', 'true')
    els.apiKeyInput.value = ''
    els.apiKeyInput.type = 'password'
    els.eyeOpenIcon.hidden = false
    els.eyeClosedIcon.hidden = true
    els.baseUrlInput.value = state.baseUrl
    els.modelInput.value = state.model
    renderSettingsStatus()
    syncPresetHighlight()
    setSettingsMsg('', '')
    els.settingsModal.hidden = false
    els.apiKeyInput.focus()
  }

  function closeSettingsModal() {
    state.settingsOpen = false
    els.settingsModal.hidden = true
    els.settingsBtn.classList.remove('is-active')
    els.settingsBtn.setAttribute('aria-expanded', 'false')
  }

  async function saveSettings(ev) {
    ev.preventDefault()
    els.saveSettingsBtn.disabled = true
    setSettingsMsg('', '')
    try {
      const payload = {
        baseUrl: els.baseUrlInput.value.trim(),
        model: els.modelInput.value.trim()
      }
      const keyVal = els.apiKeyInput.value.trim()
      if (keyVal) payload.apiKey = keyVal
      const res = await window.orca.plugin.request('enhance.saveConfig', payload)
      applyConfigSummary(res)
      renderSettingsStatus()
      els.apiKeyInput.value = ''
      state.error = ''
      render()
      setSettingsMsg('配置已保存', 'ok')
      setTimeout(() => {
        if (state.settingsOpen) closeSettingsModal()
      }, 480)
    } catch (error) {
      setSettingsMsg(messageOf(error), 'error')
    } finally {
      els.saveSettingsBtn.disabled = false
    }
  }

  async function clearSavedKey() {
    els.clearKeyBtn.disabled = true
    setSettingsMsg('', '')
    try {
      const res = await window.orca.plugin.request('enhance.saveConfig', { clearKey: true })
      applyConfigSummary(res)
      renderSettingsStatus()
      render()
      setSettingsMsg('已清除已保存的 API Key', 'ok')
    } catch (error) {
      setSettingsMsg(messageOf(error), 'error')
    } finally {
      els.clearKeyBtn.disabled = false
    }
  }

  // 事件绑定
  els.draftInput.addEventListener('input', () => {
    state.draft = els.draftInput.value
    autoResizeDraft()
    scheduleSave({ draft: state.draft })
    render()
  })

  els.draftInput.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
      ev.preventDefault()
      void runEnhance()
    }
  })

  els.clearDraftBtn.addEventListener('click', () => {
    state.draft = ''
    els.draftInput.value = ''
    autoResizeDraft()
    scheduleSave({ draft: '' })
    render()
    els.draftInput.focus()
  })

  els.runBtn.addEventListener('click', () => {
    void runEnhance()
  })

  els.cancelBtn.addEventListener('click', () => {
    abortCtrl?.abort()
  })

  els.retryBtn.addEventListener('click', () => {
    void runEnhance()
  })

  els.regenBtn.addEventListener('click', () => {
    void runEnhance()
  })

  els.copyBtn.addEventListener('click', () => {
    void copyResult()
  })

  els.useAsDraftBtn.addEventListener('click', () => {
    if (!state.result) return
    state.draft = state.result.enhanced
    els.draftInput.value = state.draft
    autoResizeDraft()
    scheduleSave({ draft: state.draft })
    render()
    els.draftInput.focus()
  })

  els.rawEditor.addEventListener('input', () => {
    if (!state.result) return
    state.result.enhanced = els.rawEditor.value
    els.resultChars.textContent = `${state.result.enhanced.length} 字`
    resetCopyVisual()
    scheduleSave({ result: state.result })
  })

  els.modeBar.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.mode-btn')
    if (!btn || state.busy) return
    const mode = btn.dataset.mode
    if (mode && mode !== state.mode) {
      state.mode = mode
      scheduleSave({ mode })
      render()
    }
  })

  els.intensitySlider.addEventListener('input', () => {
    const next = clampIntensity(els.intensitySlider.value)
    if (next !== state.intensity) {
      state.intensity = next
      scheduleSave({ intensity: next })
      render()
      popBadge()
    }
  })

  els.viewTabs.addEventListener('click', (ev) => {
    const tab = ev.target.closest('.view-tab')
    if (!tab) return
    const nextView = tab.dataset.view
    if (nextView && nextView !== state.view) {
      state.view = nextView
      render()
    }
  })

  els.historyBtn.addEventListener('click', () => {
    state.historyOpen = !state.historyOpen
    renderHistory()
  })

  els.clearHistoryBtn.addEventListener('click', () => {
    state.history = []
    state.historyOpen = false
    scheduleSave({ clearHistory: true })
    renderHistory()
  })

  els.settingsBtn.addEventListener('click', () => {
    if (state.settingsOpen) closeSettingsModal()
    else openSettingsModal()
  })

  els.openSettingsFromNotice.addEventListener('click', () => {
    openSettingsModal()
  })

  els.closeSettingsBtn.addEventListener('click', () => {
    closeSettingsModal()
  })

  els.cancelSettingsBtn.addEventListener('click', () => {
    closeSettingsModal()
  })

  els.settingsModal.addEventListener('click', (ev) => {
    if (ev.target === els.settingsModal) closeSettingsModal()
  })

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.settingsOpen) {
      ev.preventDefault()
      closeSettingsModal()
    }
  })

  els.providerPresets.addEventListener('click', (ev) => {
    const chip = ev.target.closest('.preset-chip')
    if (!chip) return
    els.baseUrlInput.value = chip.dataset.url || ''
    els.modelInput.value = chip.dataset.model || ''
    syncPresetHighlight()
  })

  els.baseUrlInput.addEventListener('input', () => {
    syncPresetHighlight()
  })

  els.toggleKeyVisBtn.addEventListener('click', () => {
    const show = els.apiKeyInput.type === 'password'
    els.apiKeyInput.type = show ? 'text' : 'password'
    els.eyeOpenIcon.hidden = show
    els.eyeClosedIcon.hidden = !show
  })

  els.settingsForm.addEventListener('submit', (ev) => {
    void saveSettings(ev)
  })

  els.clearKeyBtn.addEventListener('click', () => {
    void clearSavedKey()
  })

  els.emptyCard.querySelectorAll('.sample-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const sample = chip.dataset.sample || ''
      const mode = chip.dataset.mode || 'default'
      state.draft = sample
      state.mode = mode
      els.draftInput.value = sample
      autoResizeDraft()
      scheduleSave({ draft: state.draft, mode: state.mode })
      render()
      els.draftInput.focus()
    })
  })

  // 初始化
  async function init() {
    if (document.documentElement.classList.contains('dark')) {
      applyTheme('dark')
    } else if (document.documentElement.classList.contains('light')) {
      applyTheme('light')
    }
    window.orca?.on?.('theme', (payload) => {
      if (payload && payload.colorScheme) {
        applyTheme(payload.colorScheme)
      }
    })

    const cached = readLocalFallback()
    if (cached && typeof cached === 'object') {
      if (typeof cached.draft === 'string') state.draft = cached.draft
      if (cached.mode) state.mode = cached.mode
      if (cached.intensity) state.intensity = clampIntensity(cached.intensity)
      if (cached.result) {
        state.result = cached.result
        lastResultAt = cached.result.at || 0
      }
      if (Array.isArray(cached.history)) state.history = cached.history
      els.draftInput.value = state.draft
      autoResizeDraft()
      render()
    }

    try {
      const info = await window.orca.plugin.request('enhance.info')
      if (info) {
        applyConfigSummary(info)
        if (info.state) {
          if (info.state.draft && !state.draft) state.draft = info.state.draft
          if (info.state.mode) state.mode = info.state.mode
          if (info.state.intensity) state.intensity = clampIntensity(info.state.intensity)
          if (info.state.result) {
            state.result = info.state.result
            lastResultAt = info.state.result.at || 0
          }
          if (Array.isArray(info.state.history) && info.state.history.length > 0) {
            state.history = info.state.history
          }
          els.draftInput.value = state.draft
          autoResizeDraft()
        }
      }
    } catch {
      // worker 尚未就绪或离线测试环境，保持当前状态即可
    }

    render()
  }

  void init()
})()
