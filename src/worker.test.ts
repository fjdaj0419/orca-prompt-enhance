import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

test('通过 OpenAI 兼容接口改写并记录历史', async () => {
  const original = globalThis.fetch
  let seenUrl = ''
  let seenBody: { model?: string; messages?: { role: string; content: string }[] } = {}

  globalThis.fetch = (async (url: string, init: { body?: string }) => {
    seenUrl = String(url)
    seenBody = JSON.parse(String(init?.body ?? '{}'))
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '## 目标\n改写后的提示词' } }] })
    }
  }) as unknown as typeof fetch

  try {
    const host = mockHost({ secrets: { deepseekApiKey: 'sk-test' } })
    const worker = await mountWorker(main, { host })

    const answer = await worker.request('enhance.run', {
      text: '帮我写个爬虫',
      mode: 'coding'
    })

    assert.equal(answer.enhanced, '## 目标\n改写后的提示词')
    assert.equal(answer.original, '帮我写个爬虫')
    assert.equal(answer.mode, 'coding')
    assert.equal(answer.model, 'deepseek-chat')
    assert.equal(seenUrl, 'https://api.deepseek.com/chat/completions')
    assert.equal(seenBody.model, 'deepseek-chat')
    assert.ok(seenBody.messages?.[0]?.content.includes('编程 AI'))
    assert.equal(seenBody.messages?.[1]?.content, '帮我写个爬虫')

    const info = await worker.request('enhance.info')
    assert.equal(info.hasKey, true)
    assert.equal(info.model, 'deepseek-chat')
    assert.equal(info.state.history.length, 1)
    assert.equal(info.state.draft, '帮我写个爬虫')
    assert.equal(info.state.mode, 'coding')

    await worker.request('enhance.saveState', { draft: '新草稿', clearHistory: true })
    const after = await worker.request('enhance.info')
    assert.equal(after.state.draft, '新草稿')
    assert.equal(after.state.history.length, 0)

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    globalThis.fetch = original
  }
})

test('剪贴板环境变量强制 UTF-8，防止 macOS GUI 进程丢弃中文', () => {
  const fromEmpty = main.buildClipboardEnv({})
  assert.equal(fromEmpty.LANG, 'en_US.UTF-8')
  assert.equal(fromEmpty.LC_CTYPE, 'UTF-8')

  const fromPosix = main.buildClipboardEnv({ LANG: 'C', PATH: '/usr/bin:/bin' })
  assert.equal(fromPosix.LANG, 'en_US.UTF-8')
  assert.equal(fromPosix.LC_CTYPE, 'UTF-8')
  assert.equal(fromPosix.PATH, '/usr/bin:/bin')

  const fromZh = main.buildClipboardEnv({ LANG: 'zh_CN.UTF-8' })
  assert.equal(fromZh.LANG, 'zh_CN.UTF-8')
  assert.equal(fromZh.LC_CTYPE, 'UTF-8')
})

test('默认栏支持内置模板与自定义系统提示词，且不影响其他风格栏', async () => {
  const original = globalThis.fetch
  const seenSystems: string[] = []

  globalThis.fetch = (async (_url: string, init: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      messages?: { role: string; content: string }[]
    }
    seenSystems.push(body.messages?.[0]?.content ?? '')
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '优化结果' } }] })
    }
  }) as unknown as typeof fetch

  try {
    const host = mockHost({
      secrets: { deepseekApiKey: 'sk-test' },
      settings: { systemPrompt: '我的自定义默认提示词' }
    })
    const worker = await mountWorker(main, { host })

    const r1 = await worker.request('enhance.run', { text: '测试默认栏' })
    assert.equal(r1.mode, 'default')
    assert.equal(r1.intensity, 3)
    assert.ok(seenSystems[0].includes('我的自定义默认提示词'))
    assert.ok(seenSystems[0].includes('优化强度 3/5'))

    const r2 = await worker.request('enhance.run', { text: '测试精炼栏', mode: 'concise', intensity: 5 })
    assert.equal(r2.mode, 'concise')
    assert.equal(r2.intensity, 5)
    assert.ok(seenSystems[1].includes('精炼'))
    assert.ok(seenSystems[1].includes('优化强度 5/5'))

    assert.equal(main.normalizeIntensity(0), 1)
    assert.equal(main.normalizeIntensity(9), 5)
    assert.equal(main.normalizeIntensity('bad'), 3)

    await worker.deactivate()
  } finally {
    globalThis.fetch = original
  }
})

test('通过 enhance.saveConfig 加密保存与清除 API Key 及接口配置', async () => {
  const host = mockHost({ secrets: {}, settings: {} })
  const worker = await mountWorker(main, { host })

  const saved = await worker.request('enhance.saveConfig', {
    apiKey: 'sk-1234567890abcd',
    baseUrl: 'https://api.openai.com/v1/',
    model: 'gpt-4o-mini'
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.hasKey, true)
  assert.equal(saved.keySource, 'secret')
  assert.equal(saved.keyPreview, 'sk-••••abcd')
  assert.equal(saved.baseUrl, 'https://api.openai.com/v1')
  assert.equal(saved.model, 'gpt-4o-mini')

  const cleared = await worker.request('enhance.saveConfig', { clearKey: true })
  assert.equal(cleared.ok, true)
  assert.equal(cleared.keySource === 'secret', false)

  await worker.deactivate()
})
