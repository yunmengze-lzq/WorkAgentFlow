import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { modelDefaults, type Data, type Provider, type Usage } from '../shared/workbench.ts'
import { modelKey, modelPreset } from './modelCredentials.ts'
import { AppError } from './validation.ts'
const urls = {
  deepseek: 'https://api.deepseek.com/chat/completions',
  openai: 'https://api.openai.com/v1/responses',
  openaiImage: 'https://api.openai.com/v1/images/generations',
  seedream: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
}
export const defaults = modelDefaults
const label = { openai: 'OpenAI', deepseek: 'DeepSeek', seedream: 'Seedream' }

export function connections(): Record<Provider, boolean> {
  return { openai: !!modelKey('openai'), deepseek: !!modelKey('deepseek'), seedream: !!modelKey('seedream') }
}

export function requireConnection(provider: Provider, node?: string) {
  if (!connections()[provider]) throw new AppError(`${node ? '「' + node + '」使用 ' + label[provider] + '，请先配置该供应商' : '尚未配置 ' + label[provider]}。请在「设置 → 模型接入」保存该供应商的密钥。`, 422)
}

const asObject = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
const asArray = (value: unknown): Data[] => Array.isArray(value) ? value.map(asObject) : []
const number = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
const usageBase = (provider: Provider, model: string, start: number): Usage => ({ provider, model, elapsed: Date.now() - start, input: null, output: null, total: null, cached: null, images: null })
const textFrom = (value: unknown) => typeof value === 'string' ? value : ''

async function modelRequest(url: string, provider: Provider, body: Data, model: string, start: number, onUsage: (usage: Usage) => void, onDraft?: (draft: string) => void) {
  requireConnection(provider)
  try { return await post(url, provider, body, onDraft) }
  catch (cause) {
    onUsage({ ...usageBase(provider, model, start), failed: true })
    throw cause
  }
}

async function post(url: string, provider: Provider, body: Data, onDraft?: (draft: string) => void): Promise<Data> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(170_000),
      headers: { Authorization: `Bearer ${modelKey(provider)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new AppError(`${label[provider]} 请求失败或超时。`, 502)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    const reason = provider === 'seedream' && response.status === 404 ? '当前账号无法调用选定模型，请检查火山方舟模型开通状态或更换模型 ID' :
      response.status === 401 || response.status === 403 ? '凭证或模型访问权限无效' : response.status === 402 ? '账户余额不足' : response.status === 429 ? '额度或请求频率受限' : `请求失败（HTTP ${response.status}）`
    throw new AppError(`${label[provider]} ${reason}。`, 502)
  }
  if (onDraft && response.headers.get('content-type')?.includes('text/event-stream') && response.body) {
    return streamText(response.body, provider, onDraft)
  }
  try { return asObject(await response.json()) }
  catch { throw new AppError(`${label[provider]} 返回了无法读取的响应。`, 502) }
}

async function streamText(body: ReadableStream<Uint8Array>, provider: Provider, onDraft: (draft: string) => void): Promise<Data> {
  let buffer = '', text = ''
  let usage: unknown
  let lastPreview = 0
  const reader = body.getReader()
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop() ?? ''
      for (const event of events) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (!data) continue
        if (data === '[DONE]' && provider === 'deepseek') return { choices: [{ message: { content: text } }], usage }
        const payload = asObject(JSON.parse(data))
        if (payload.error || ['error', 'response.failed'].includes(String(payload.type))) throw new Error('provider error')
        if (payload.type === 'response.completed' || payload.type === 'response.incomplete') return asObject(payload.response)
        if (payload.usage) usage = payload.usage
        const delta = provider === 'deepseek' ? asObject(asArray(payload.choices)[0]?.delta).content :
          payload.type === 'response.output_text.delta' ? payload.delta : undefined
        if (typeof delta !== 'string' || !delta) continue
        text += delta
        if (Date.now() - lastPreview >= 600) {
          onDraft(text.slice(-1000))
          lastPreview = Date.now()
        }
      }
    }
  } catch {
    throw new AppError(`${label[provider]} 流式文本中断。`, 502)
  } finally {
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  throw new AppError(`${label[provider]} 文本响应在完成前断开。`, 502)
}

export async function textCompletion(options: {
  provider: 'openai' | 'deepseek'; model?: string; instructions: string; input: string;
  maxOutput: number; json?: boolean; web?: boolean; onUsage: (usage: Usage) => void; onDraft?: (draft: string) => void;
}) {
  const { provider, instructions, input, maxOutput, json, web, onUsage, onDraft } = options
  const model = options.model?.trim() || modelPreset(provider === 'deepseek' ? 'deepseekText' : 'openaiText')
  const start = Date.now()
  if (provider === 'deepseek') {
    const reasoningModel = /(?:reasoner|r1|v4-pro)/i.test(model)
    const result = await modelRequest(urls.deepseek, provider, {
      model, max_tokens: maxOutput, messages: [{ role: 'system', content: instructions }, { role: 'user', content: input }],
      ...(!reasoningModel && { thinking: { type: 'disabled' } }),
      ...(onDraft ? { stream: true, stream_options: { include_usage: true } } : {}),
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    }, model, start, onUsage, onDraft)
    const usage = asObject(result.usage)
    onUsage({ ...usageBase(provider, model, start), input: number(usage.prompt_tokens), output: number(usage.completion_tokens),
      total: number(usage.total_tokens), cached: number(asObject(usage.prompt_tokens_details).cached_tokens ?? usage.prompt_cache_hit_tokens) })
    const text = textFrom(asObject(asArray(result.choices)[0]?.message).content).trim()
    if (asArray(result.choices)[0]?.finish_reason === 'length') throw new AppError('DeepSeek 响应达到输出上限，请提高节点的输出 Token 上限或减少输入。', 502)
    if (!text) throw new AppError('DeepSeek 没有返回可用文本。', 502)
    return { text, sources: [] as string[] }
  }
  const result = await modelRequest(urls.openai, provider, {
    model, instructions, input, store: false, ...(onDraft ? { stream: true } : {}), max_output_tokens: Math.max(16, maxOutput),
    ...(json ? { text: { format: { type: 'json_object' } } } : {}),
    ...(web ? { tools: [{ type: 'web_search' }], tool_choice: 'required' } : {}),
  }, model, start, onUsage, onDraft)
  const usage = asObject(result.usage)
  onUsage({ ...usageBase(provider, model, start), input: number(usage.input_tokens), output: number(usage.output_tokens),
    total: number(usage.total_tokens), cached: number(asObject(usage.input_tokens_details).cached_tokens) })
  const content = asArray(result.output).flatMap(item => asArray(item.content))
  const text = content.filter(item => item.type === 'output_text').map(item => textFrom(item.text)).join('\n').trim()
  if (!text) throw new AppError('OpenAI 没有返回可用文本。', 502)
  const sources = [...new Set(content.flatMap(item => asArray(item.annotations)).map(item => textFrom(item.url)).filter(url => /^https?:\/\//i.test(url)))]
  return { text, sources }
}

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  throw new AppError('模型返回的图片格式暂不支持。', 502)
}

export async function imageCompletion(options: {
  provider: 'openai' | 'seedream'; model?: string; prompt: string; directory: string; onUsage: (usage: Usage) => void; landscape?: boolean; portrait?: boolean
}) {
  const { provider, prompt, directory, onUsage } = options
  const model = options.model?.trim() || modelPreset(provider === 'seedream' ? 'seedreamImage' : 'openaiImage')
  const start = Date.now()
  const imagePrompt = prompt.slice(0, provider === 'seedream' ? 12_000 : 32_000)
  const result = provider === 'seedream'
    ? await modelRequest(urls.seedream, provider, { model, prompt: imagePrompt, size: options.landscape ? '2048x1152' : options.portrait ? '1152x2048' : '2K', response_format: 'b64_json',
      ...(!/^(?:doubao-seedream-5-|ep-)/.test(model) && { sequential_image_generation: 'disabled' }), watermark: false }, model, start, onUsage)
    : await modelRequest(urls.openaiImage, provider, { model, prompt: imagePrompt, n: 1, size: options.landscape ? '1536x1024' : options.portrait ? '1024x1536' : '1024x1024' }, model, start, onUsage)
  const usage = asObject(result.usage)
  const results = asArray(result.data)
  onUsage({ ...usageBase(provider, model, start), input: number(usage.input_tokens), output: number(usage.output_tokens), total: number(usage.total_tokens), images: number(usage.generated_images) ?? (results.length || null) })
  const base64 = textFrom(results[0]?.b64_json)
  if (!base64 || base64.length > 20_000_000) throw new AppError(`${label[provider]} 没有返回可保存的图片内容。`, 502)
  const bytes = Buffer.from(base64, 'base64')
  const filename = `${randomUUID()}.${imageType(bytes)}`
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(join(directory, filename), bytes, { mode: 0o600, flag: 'wx' })
  return { url: `/api/artifacts/${filename}`, alt: '模型生成的配图' }
}
