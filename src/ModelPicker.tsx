import { useState } from 'react'
import { modelCatalog, modelIdPattern, type ModelSlot } from '../shared/modelCatalog.ts'

export function ModelPicker({ slot, value, onChange, inherit, label = '具体模型' }: {
  label?: string; slot: ModelSlot; value: string; onChange: (value: string) => void; inherit?: boolean
}) {
  const { models, fallback } = modelCatalog[slot]
  const [custom, setCustom] = useState(!models.includes(value) && !!value)
  return <>
    <label>{label}<select value={custom ? ':custom:' : value || (inherit ? '' : fallback)} onChange={event => {
      const next = event.target.value
      setCustom(next === ':custom:')
      if (next !== ':custom:') onChange(next)
      else if (models.includes(value)) onChange('')
    }}>
      {inherit && <option value="">使用工作台默认模型</option>}
      {models.map(model => <option key={model} value={model}>{model}</option>)}
      <option value=":custom:">填写模型 ID / 接入点</option>
    </select></label>
    {custom && <label>模型 ID<input value={value} required maxLength={120} spellCheck={false} placeholder={slot === 'seedreamImage' ? '例如 ep-…' : fallback}
      onChange={event => { const next = event.target.value; event.target.setCustomValidity(next && !modelIdPattern.test(next) ? '请输入有效的模型 ID。' : ''); onChange(next) }}/></label>}
  </>
}
