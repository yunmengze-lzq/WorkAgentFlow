import { modelDefaults, type AgentConfig, type Provider } from './workbench.ts'

export const modelSlots = ['deepseekText', 'openaiText', 'openaiImage', 'seedreamImage'] as const
export type ModelSlot = typeof modelSlots[number]
export const modelIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/
export const modelCatalog: Record<ModelSlot, { fallback: string; models: string[] }> = {
  deepseekText: { fallback: modelDefaults.deepseek, models: ['deepseek-flash', 'deepseek-v4-pro'] },
  openaiText: { fallback: modelDefaults.openai, models: ['gpt-5-mini', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.2-astra'] },
  openaiImage: { fallback: modelDefaults.openaiImage, models: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-1.5', 'gpt-image-1-mini'] },
  seedreamImage: { fallback: 'doubao-seedream-5-0-flash-260915', models: ['doubao-seedream-5-0-flash-260915', 'doubao-seedream-5-5-261028', 'doubao-seedream-5-0-pro-260628', 'doubao-seedream-4-0-260415'] },
}
export const modelSlot = (provider: Provider, image: boolean): ModelSlot => provider === 'seedream' ? 'seedreamImage'
  : provider === 'deepseek' ? 'deepseekText' : image ? 'openaiImage' : 'openaiText'
export const agentMakesImage = (agent: AgentConfig) => agent.format === 'image' || agent.tools.includes('image')
