import { Activity, ArrowRight, BookOpen, ChevronRight, CircleAlert, Clock3, FileText, GitBranch, ListTree, Play, Save, Settings2, ShieldCheck, Trash2, Upload, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { attemptOf, formatSpan, kinds, providers, type AgentConfig, type NodeState, type Run, type RunEvent, type Skill, type Step, type Workspace } from '../shared/workbench.ts'
import { agentMakesImage, modelSlot } from '../shared/modelCatalog.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { avatarIcon, Badge, Empty, Glyph } from './visual.tsx'

export type InspectorTab = 'config' | 'run'
import { NodeEvidence, PendingEvidence } from './NodeEvidence.tsx'
import { stateLabel } from '../shared/observability.ts'

export function Inspector({ run, onSkill, step, state, tab, onTab, onClose, onChange, onTest, onRetry, onApprove, onAsset, onDelete, skills, connections, onConnections, onImportSkill, editable, events }: {
  run?: Run; onSkill: (skill: Skill) => void; step?: Step; state?: NodeState; tab: InspectorTab; onTab: (tab: InspectorTab) => void; onClose: () => void;
  onChange: (step: Step) => void; onTest: () => void; onRetry: () => void; onApprove: () => void;
  onAsset: () => void; onDelete: () => void; skills: Skill[]; connections: Workspace['connections']; onConnections: () => void; editable: boolean; events: RunEvent[];
  onImportSkill: (nodeId: string) => void
}) {
  const [attemptNumber, setAttemptNumber] = useState<number>()
  useEffect(() => setAttemptNumber(undefined), [step?.id])
  const attempt = state?.attempts.find(value => value.number === attemptNumber) ?? attemptOf(state)
  if (!step) return <aside className="inspector"><Empty title="选择一个节点" detail="节点的配置、输入和执行结果会显示在此处。"/></aside>
  const elapsed = attempt?.endedAt ? formatSpan(attempt.endedAt - attempt.startedAt) : undefined
  return <aside className="inspector" aria-label="节点详情">
    <div className="pane-label"><span><ListTree size={15}/> 节点详情</span><button className="icon-button" title="收起节点详情" aria-label="收起节点详情" onClick={onClose}><X size={16}/></button></div>
    <div className="inspector-title"><Glyph kind={step.kind} avatar={step.agent?.avatar} size="large"/><div><span>{kinds[step.kind]}</span><h2>{step.name}</h2></div></div>
    <p className="inspector-description">{step.description}</p>
    <div className="inspector-tabs" role="tablist" aria-label="节点详情页签">
      <button role="tab" aria-selected={tab === 'run'} onClick={() => onTab('run')}><Activity size={15}/>执行详情</button>
      <button role="tab" aria-selected={tab === 'config'} onClick={() => onTab('config')}><Settings2 size={15}/>节点配置</button>
    </div>
    <div className="inspector-scroll" role="tabpanel">
      {tab === 'run' ? <>
        <div className="run-summary">
          <span>{state ? <Badge status={state.status}>{stateLabel(attempt && attempt !== attemptOf(state) ? { status: attempt.status, attempts: [attempt] } : state)}</Badge> : <span className="muted">尚未运行</span>}</span>
          {elapsed && <span><Clock3 size={14}/>{elapsed}</span>}
          {state?.attempts && state.attempts.length > 1 && <select aria-label="执行尝试" value={attempt?.number} onChange={event => setAttemptNumber(Number(event.target.value))}>{state.attempts.map(item => <option key={item.number} value={item.number}>尝试 {item.number}</option>)}</select>}
        </div>
        {(attempt?.error || state?.reason && ['skipped', 'idle', 'interrupted'].includes(state.status)) && <div className="notice"><CircleAlert size={15}/>{attempt?.error ?? state?.reason}</div>}
        {state?.status === 'approval' && <button className="button button--approve full" onClick={onApprove}><ShieldCheck size={16}/>打开审批<ArrowRight size={15}/></button>}
        {(state?.status === 'failed' || state?.status === 'interrupted') && <button className="button full" onClick={onRetry}><Play size={15}/>重试此节点</button>}
        {run && attempt ? <NodeEvidence key={step.id + '/' + attempt.number} run={run} step={step} attempt={attempt} events={events} onSkill={onSkill}/> :
          <PendingEvidence run={run} step={step} state={state}/>}
      </> : <div className="configuration">
        {!editable && <div className="notice"><CircleAlert size={15}/>当前显示运行快照。切换到编辑即可修改草稿。</div>}
        <fieldset disabled={!editable}>
          <label>节点名称<input value={step.name} onChange={event => onChange({ ...step, name: event.target.value })}/></label>
          <label>描述<input value={step.description} onChange={event => onChange({ ...step, description: event.target.value })}/></label>
          {step.agent && <AgentForm agent={step.agent} skills={skills} connections={connections} onConnections={onConnections} onImportSkill={() => onImportSkill(step.id)} visualRoute={step.sampleTask === 'wechat-visual'} onChange={agent => onChange({ ...step, agent })}/>}
          {step.rule && <><label>输入字段<input value={step.rule.field} onChange={event => onChange({ ...step, rule: { ...step.rule!, field: event.target.value } })}/></label>
            <label>关键词<textarea value={step.rule.keywords.join(',')} onChange={event => onChange({ ...step, rule: { ...step.rule!, keywords: event.target.value.split(/[,，]/) } })} rows={3}/></label>
            <label>命中时使用的模板<textarea value={step.rule.template} onChange={event => onChange({ ...step, rule: { ...step.rule!, template: event.target.value } })} rows={4}/></label></>}
          {(step.kind === 'approval' || step.kind === 'output') && <label>目标渠道<input value={step.target ?? ''} placeholder="例如模拟发件箱" onChange={event => onChange({ ...step, target: event.target.value })}/></label>}
          {step.contract && <div className="config-group">
            <h3><ShieldCheck size={15}/>契约节点（ContractNode）</h3>
            <div className="detail-box">
              <div><strong>契约标识：</strong>{step.contract.id}{step.contract.platform ? ` · ${step.contract.platform}` : ''}</div>
              {step.contract.validators.length > 0 && <div><strong>校验器：</strong>{step.contract.validators.join('、')}</div>}
              {(step.contract.requiredSkillId || step.contract.lockedSkill?.id) && <div><strong>必选绑定 Skill：</strong>{step.contract.requiredSkillId ?? step.contract.lockedSkill?.id}</div>}
              {step.contract.trendEngine && <div><strong>趋势引擎：</strong>{step.contract.trendEngine}（最低放行信号：{step.contract.minSignal ?? step.contract.thresholds?.minSignal ?? 'medium'}）</div>}
              {step.contract.channels && step.contract.channels.length > 0 && <div><strong>深读渠道：</strong>{step.contract.channels.join('、')}</div>}
              {typeof (step.contract.aiScoreThreshold ?? step.contract.thresholds?.aiScoreMin) === 'number' && <div><strong>人味放行阈值：</strong>≥ {step.contract.aiScoreThreshold ?? step.contract.thresholds?.aiScoreMin} / 50</div>}
              <div><strong>重跑与拦截：</strong>最多自动重跑 {step.contract.maxRetries ?? 1} 次 · {step.contract.onExhausted === 'human_review' ? '耗尽后转人工复核' : '校验未过阻断放行'}</div>
            </div>
          </div>}
        </fieldset>
        <div className="stack">
          {step.agent && editable && <button className="button full" onClick={onAsset}><Save size={15}/>另存为 Agent</button>}
          {editable && <button className="button button--danger full" onClick={onDelete}><Trash2 size={15}/>移除节点</button>}
        </div>
      </div>}
    </div>
    <div className="inspector-footer"><button className="button full" onClick={onTest}><Play size={14}/>单步试跑<ChevronRight size={15}/></button></div>
  </aside>
}

export function AgentForm({ agent, skills, connections, onConnections, onImportSkill, onChange, showAvatar = true, visualRoute = false }: { visualRoute?: boolean; agent: AgentConfig; skills: Skill[]; connections: Workspace['connections']; onConnections?: () => void; onImportSkill?: () => void; onChange: (value: AgentConfig) => void; showAvatar?: boolean }) {
  const image = agentMakesImage(agent)
  function change<K extends keyof AgentConfig>(key: K, value: AgentConfig[K]) { onChange({ ...agent, [key]: value }) }
  return <>
    <div className="form-row"><label>职责<input value={agent.role} onChange={event => change('role', event.target.value)}/></label>
      {showAvatar && <label>基础角色<select value={agent.avatar} onChange={event => change('avatar', event.target.value)}>
        {Object.keys(avatarIcon).map((key, index) => <option key={key} value={key}>{['通用', '客服', '研究', '写作', '图像', '排版'][index]}</option>)}
      </select></label>}</div>
    <label>系统指令<textarea rows={5} value={agent.instructions} onChange={event => change('instructions', event.target.value)}/></label>
    {visualRoute ? <p className="muted">生图供应商和模型在公众号项目的「封面与配图」选择。此处控制视觉指令和 Skill。</p> : <>
    <div className="form-row"><label>模型供应商<select value={agent.provider} onChange={event => onChange({ ...agent, provider: event.target.value as AgentConfig['provider'], model: '' })}>{(Object.keys(providers) as AgentConfig['provider'][]).filter(provider =>
        provider === agent.provider || (image ? provider !== 'deepseek' : provider !== 'seedream')).map(provider =>
        <option key={provider} value={provider}>{providers[provider]} · {connections[provider] ? '已配置' : '未配置'}</option>)}</select></label>
      <label>输出类型<select value={agent.format} onChange={event => {
        const format = event.target.value as AgentConfig['format']
        const provider = format === 'image' && agent.provider === 'deepseek' ? 'seedream' : format !== 'image' && agent.provider === 'seedream' ? 'deepseek' : agent.provider
        onChange({ ...agent, format, provider, model: provider !== agent.provider || format === 'image' || agent.format === 'image' ? '' : agent.model, tools: format === 'image' ? [...new Set([...agent.tools, 'image' as const])] : agent.tools.filter(tool => tool !== 'image') })
      }}><option value="text">文本</option><option value="json">结构化数据</option><option value="image">图片</option></select></label></div>
    <div className="form-row"><ModelPicker key={modelSlot(agent.provider, image)} slot={modelSlot(agent.provider, image)} value={agent.model} onChange={value => change('model', value)} inherit/>
      {!image && <label>输出 token 上限<input type="number" min={1} max={32000} value={agent.maxOutput} onChange={event => change('maxOutput', Number(event.target.value))}/></label>}</div>
    <div className="agent-connection-note"><p className="muted">{connections[agent.provider] ? '使用工作台的共享接入。' : `请先在右上角「设置 → 模型接入」配置 ${providers[agent.provider]}，再运行真实模型。`}</p>
      {onConnections && <button type="button" className="button button--small" onClick={onConnections}>管理模型接入</button>}</div>
    </>}
    {!visualRoute && <div className="config-group"><h3><Settings2 size={15}/>可用工具</h3><p className="muted">工具负责读取资料、检索或生成图片。文档 Skill 提供使用方法。</p>{(['materials', 'web'] as const).map((tool, index) => <label className="check-row" key={tool}><input type="checkbox" checked={agent.tools.includes(tool)} onChange={event => change('tools', event.target.checked ? [...agent.tools, tool] : agent.tools.filter(value => value !== tool))}/>{['资料读取', '公开网页检索（可选）'][index]}</label>)}</div>}
    <div className="config-group"><h3><GitBranch size={15}/>输入映射</h3>
      {agent.inputs.map((input, index) => {
        const edit = (value: Partial<typeof input>) => change('inputs', agent.inputs.map((item, position) => index === position ? { ...item, ...value } : item))
        return <div className="inset-group" key={index}><div className="form-row"><label>字段<input value={input.name} onChange={event => edit({ name: event.target.value })}/></label><label>来源<select value={input.source} onChange={event => edit({ source: event.target.value as typeof input.source })}><option value="input">运行输入</option><option value="upstream">上游输出</option></select></label></div>
          <label>数据路径<input value={input.path} onChange={event => edit({ path: event.target.value })} placeholder="例如 message"/></label>
          <div className="split"><label className="check-row"><input type="checkbox" checked={input.required} onChange={event => edit({ required: event.target.checked })}/>必填</label><button type="button" className="icon-button" aria-label="移除此映射" onClick={() => change('inputs', agent.inputs.filter((_, position) => position !== index))}><Trash2 size={14}/></button></div>
        </div>
      })}
      <button type="button" className="button button--small" onClick={() => change('inputs', [...agent.inputs, { name: '', path: '', source: 'input', required: true }])}>添加映射</button>
    </div>
    <div className="config-group"><h3><BookOpen size={15}/>工作方法</h3><p className="muted">为角色选用文档 Skill。保存后，绑定版本的指令与参考文本会用于后续执行。</p>
      {agent.skills.map(skill => {
        const latest = skills.find(item => item.id === skill.id && item.version > skill.version && item.kind !== 'guide')
        return <div className="asset-chip" key={skill.id}><BookOpen size={14}/><span>{skill.name} <small>v{skill.version}</small></span>
          {latest && <button type="button" className="button button--small" onClick={() => change('skills', agent.skills.map(item => item.id === skill.id ? latest : item))}>更新到 v{latest.version}</button>}
          <button type="button" className="icon-button" aria-label={`移除 ${skill.name}`} onClick={() => change('skills', agent.skills.filter(value => value.id !== skill.id))}><X size={13}/></button>
        </div>
      })}
      <label className="sr-only" htmlFor="skill-choice">绑定 Skill</label><select id="skill-choice" value="" onChange={event => { const skill = skills.find(item => item.id === event.target.value); if (skill) change('skills', [...agent.skills, skill]) }}><option value="">选择 Skill</option>{skills.filter(skill => skill.kind !== 'guide' && !agent.skills.some(value => value.id === skill.id)).map(skill => <option key={skill.id} value={skill.id}>{skill.name}</option>)}</select>
      {onImportSkill && <button type="button" className="button button--small" onClick={onImportSkill}><Upload size={14}/>导入新 Skill</button>}
    </div>
    <div className="config-group"><h3><FileText size={15}/>参考资料</h3>
      {agent.materials.map((material, index) => {
        const edit = (value: Partial<typeof material>) => change('materials', agent.materials.map((item, position) => index === position ? { ...item, ...value } : item))
        return <div className="inset-group" key={index}><label>资料名称<input value={material.name} onChange={event => edit({ name: event.target.value })}/></label>
          <label>正文<textarea rows={4} value={material.text} onChange={event => edit({ text: event.target.value })}/></label>
          <div className="split"><label className="check-row"><input type="checkbox" checked={material.share} onChange={event => edit({ share: event.target.checked })}/>允许随包分享</label><button type="button" className="icon-button" aria-label="移除此资料" onClick={() => change('materials', agent.materials.filter((_, position) => position !== index))}><Trash2 size={14}/></button></div>
        </div>
      })}
      <button type="button" className="button button--small" onClick={() => change('materials', [...agent.materials, { name: '', text: '', share: false }])}>添加资料</button>
    </div>
  </>
}
