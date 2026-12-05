import { Play, Save } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { profileFor } from '../shared/personas.ts'
import { agentDefaults, attemptOf, providers, statuses, type RunDetail, type Data, type AgentProfile, type SavedAgent, type Skill, type Workspace } from '../shared/workbench.ts'
import { AvatarEditor } from './AvatarEditor.tsx'
import { Character } from './Character.tsx'
import { AgentForm } from './Inspector.tsx'
import { Disclosure } from './visual.tsx'
import { NodeEvidence } from './NodeEvidence.tsx'
import { api } from './api.ts'
import { Dialog } from './WorkspaceViews.tsx'

export function AgentEditor({ agent, skills, connections, onSave, onClose }: {
  agent?: SavedAgent; skills: Skill[]; connections: Workspace['connections']; onSave: (asset: Omit<SavedAgent, 'id'>) => Promise<void>; onClose: () => void
}) {
  const [name, setName] = useState(agent?.name ?? '')
  const [description, setDescription] = useState(agent?.description ?? '')
  const [config, setConfig] = useState(agent?.config ?? agentDefaults())
  const [profile, setProfile] = useState<AgentProfile>(() => agent ? profileFor(agent.config, agent.name) : { name: '', personality: '', specialty: '', handoff: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'profile' | 'test'>('profile')
  const [input, setInput] = useState<Record<string, string>>({})
  const [detail, setDetail] = useState<RunDetail>()
  const testRun = detail?.run
  const testing = testRun?.status === 'running' || testRun?.status === 'queued'
  const connection = connections[config.provider]
  const debugFields = config.inputs.length ? config.inputs : [{ name: 'prompt', required: true }]
  const testStep = testRun?.graph.nodes[0]
  const testAttempt = testStep && attemptOf(testRun?.nodes[testStep.id])

  useEffect(() => {
    if (!testing || !testRun) return
    let active = true
    const poll = setInterval(() => {
      void api<RunDetail>(`/runs/${testRun.id}`).then(value => { if (active) setDetail(value) },
        cause => { if (active) setError(cause.message) })
    }, 800)
    return () => { active = false; clearInterval(poll) }
  }, [testing, testRun?.id])

  async function testAgent(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true); setDetail(undefined)
    try {
      const values: Data = Object.fromEntries(debugFields.map(({ name }) => [name, input[name]?.trim() ?? '']))
      setDetail(await api<RunDetail>('/agents/test', 'POST', {
        name: name.trim() || profile.name.trim() || '未命名 Agent', description,
        config: { ...config, ...(profile.name.trim() && { profile }) }, input: values,
      }))
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法启动调试。') }
    finally { setBusy(false) }
  }
  const field = <K extends keyof AgentProfile>(key: K, value: AgentProfile[K]) => setProfile(current => ({ ...current, [key]: value }))

  async function submit(event: FormEvent) {
    event.preventDefault(); setError('')
    if (!profile.name.trim() || !config.role.trim() || !config.instructions.trim()) {
      setError('请填写角色名、职责和系统指令。')
      return
    }
    setBusy(true)
    try { await onSave({ name: name.trim() || profile.name.trim(), description, config: { ...config, profile: { ...profile, name: profile.name.trim() } } }) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存角色。') }
    finally { setBusy(false) }
  }

  return <Dialog title={agent ? '角色档案' : '创建 Agent'} detail="设定角色外观、负责的工作，以及可以使用的方法和工具。" onClose={onClose} wide>
    <div className="settings-tabs" aria-label="Agent 操作">
      <button type="button" className="button" aria-pressed={tab === 'profile'} onClick={() => { setError(''); setTab('profile') }}>角色配置</button>
      <button type="button" className="button" aria-pressed={tab === 'test'} onClick={() => { setError(''); setTab('test') }}>调试 Agent</button>
    </div>
    {tab === 'test' ? <div className="stack">
      <form className="form-stack stack" onSubmit={testAgent}>
        <p className="muted">用当前配置独立调用 {providers[config.provider]}，结果收录到运行记录。{config.skills.length ? ` 已选 ${config.skills.length} 个 Skill。` : ''}</p>
        {debugFields.map(({ name, required }, index) => <label key={index}>{name === 'prompt' ? '给它一项任务' : name}
          <textarea rows={3} required={required} value={input[name] ?? ''} maxLength={14000} onChange={event => setInput(current => ({ ...current, [name]: event.target.value }))}/>
        </label>)}
        {!connection && <p className="form-error">请在「设置 → 模型接入」连接 {providers[config.provider]}，或在角色配置更换模型。</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions"><button type="submit" className="button button--primary" disabled={busy || testing || !connection}><Play size={15}/>{testing || busy ? '正在调试…' : '开始调试'}</button>
          {testRun && <span role="status">{statuses[testRun.status]}</span>}</div>
      </form>
      {testRun && testStep && testAttempt && <><p className="form-error" hidden={!testAttempt.error}>{testAttempt.error}</p>
        <NodeEvidence key={testRun.id} run={testRun} step={testStep} attempt={testAttempt} events={detail.events}/></>}
    </div> :     <form className="crew-profile-editor" onSubmit={submit}>
      <div className="crew-profile-editor-head"><Character flavor={config.avatar} look={config.look}/><div><strong>{profile.name || '新成员'}</strong><small>{config.role || '填写角色的职责'}</small></div></div>
      <div className="form-row">
        <label>角色名<input value={profile.name} onChange={event => field('name', event.target.value)} required maxLength={100} placeholder="例如阿寻"/></label>
        <label>资产名称<input value={name} onChange={event => setName(event.target.value)} maxLength={100} placeholder="例如趋势研究 Agent"/></label>
      </div>
      <label>性格与工作方式<textarea rows={2} value={profile.personality} onChange={event => field('personality', event.target.value)} maxLength={600} placeholder="它以什么方式处理问题？"/></label>
      <label>擅长的任务<textarea rows={2} value={profile.specialty} onChange={event => field('specialty', event.target.value)} maxLength={400} placeholder="队长会根据这段说明派工"/></label>
      <label>交接约定<textarea rows={2} value={profile.handoff} onChange={event => field('handoff', event.target.value)} maxLength={500} placeholder="交给队友时要提供什么？"/></label>
      <label>资产简介<input value={description} onChange={event => setDescription(event.target.value)} maxLength={1000}/></label>
      <AvatarEditor preset={config.avatar} value={config.look} onChange={look => setConfig(current => ({ ...current, look }))}/>
      <Disclosure title="职责、模型、工具与资料" open><AgentForm agent={config} skills={skills} connections={connections} onChange={setConfig} showAvatar={false}/></Disclosure>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="submit" className="button button--primary" disabled={busy}><Save size={15}/>{busy ? '保存中…' : '保存 Agent'}</button></div>
    </form>}
  </Dialog>
}
