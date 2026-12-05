import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { modelCatalog, modelSlots, type ModelSlot } from '../shared/modelCatalog.ts'
import type { Provider } from '../shared/workbench.ts'
import { AppError } from './validation.ts'

const variables = { 'model-presets': 'MODEL_PRESETS.json', openai: 'OPENAI_API_KEY', deepseek: 'DEEPSEEK_API_KEY', seedream: 'ARK_API_KEY', instagram: 'INSTAGRAM_CONNECTION', douyin: 'DOUYIN_APP', 'douyin-account': 'DOUYIN_ACCOUNT',
  xiaohongshu: 'XIAOHONGSHU_APP', 'xiaohongshu-account': 'XIAOHONGSHU_ACCOUNT', wechat: 'WECHAT_APP',
  x: 'X_CONNECTION', facebook: 'FACEBOOK_CONNECTION', tiktok: 'TIKTOK_CONNECTION' } as const
const providerIds: Provider[] = ['openai', 'deepseek', 'seedream']
type Credential = keyof typeof variables
const credentialIds = Object.keys(variables) as Credential[]
let credentialDirectory: string | undefined
let stored = new Map<Credential, string>()

export function loadModelCredentials(directory?: string) {
  const keys = new Map<Credential, string>()
  if (directory) for (const provider of credentialIds) {
    try {
      const key = readFileSync(join(directory, variables[provider]), 'utf8').trim()
      if (key) keys.set(provider, key)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
    }
  }
  credentialDirectory = directory
  stored = keys
}

const environmentKey = (provider: Provider) => process.env[variables[provider]]?.trim()
export const modelKey = (provider: Provider) => environmentKey(provider) || stored.get(provider)

function instagramEnvironment() {
  const user = process.env.INSTAGRAM_USER_ID?.trim()
  const token = process.env.INSTAGRAM_ACCESS_TOKEN?.trim()
  return user && token && /^\d{1,25}$/.test(user) ? { user, token } : undefined
}

export function instagramCredential(): { user: string; token: string } | undefined {
  const content = stored.get('instagram')
  return instagramEnvironment() ?? (content ? JSON.parse(content) : undefined)
}

export function saveInstagramCredential(user: string, token: string) {
  if (instagramEnvironment()) throw new AppError('Instagram 由服务端环境变量管理。', 409)
  saveCredential('instagram', JSON.stringify({ user, token }))
}

export function modelPreset(slot: ModelSlot) {
  const saved = stored.get('model-presets')
  return (saved ? (JSON.parse(saved) as Partial<Record<ModelSlot, string>>)[slot] : undefined) || modelCatalog[slot].fallback
}

export function saveModelPreset(slot: ModelSlot, model: string) {
  const saved = stored.get('model-presets')
  saveCredential('model-presets', JSON.stringify({ ...(saved ? JSON.parse(saved) : {}), [slot]: model }))
}

export function modelCredentialSettings() {
  return {
    editable: !!credentialDirectory,
    models: Object.fromEntries(modelSlots.map(slot => [slot, modelPreset(slot)])) as Record<ModelSlot, string>,
    instagram: instagramEnvironment() ? 'environment' as const : stored.has('instagram') ? 'workspace' as const : 'missing' as const,
    sources: Object.fromEntries(providerIds.map(provider => [provider, environmentKey(provider) ? 'environment' : stored.has(provider) ? 'workspace' : 'missing'])) as
      Record<Provider, 'environment' | 'workspace' | 'missing'>,
  }
}

export function saveModelKey(provider: Provider, key: string) {
  if (environmentKey(provider)) throw new AppError('此供应商已由服务端环境变量管理，请在那里更换密钥。', 409)
  saveCredential(provider, key)
}

export type PlatformCredential = Exclude<Credential, Provider | 'instagram' | 'model-presets'>

export function savedPlatform<T>(id: PlatformCredential): T | undefined {
  const value = stored.get(id)
  return value ? JSON.parse(value) as T : undefined
}

export function savePlatform(id: PlatformCredential, value: object) {
  saveCredential(id, JSON.stringify(value))
}

function saveCredential(provider: Credential, key: string) {
  if (!credentialDirectory) throw new AppError('此部署通过服务端环境变量管理密钥。', 409)
  mkdirSync(credentialDirectory, { recursive: true, mode: 0o700 })
  const target = join(credentialDirectory, variables[provider])
  const temporary = target + '.' + randomUUID()
  try {
    writeFileSync(temporary, key + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temporary, target)
  } catch (cause) {
    rmSync(temporary, { force: true })
    throw cause
  }
  stored.set(provider, key)
}
