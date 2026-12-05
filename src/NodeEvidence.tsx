import { useState } from 'react'
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, ArrowUpRight, BookOpen, Check, CircleAlert, Clock3, GitBranch, ListTree } from 'lucide-react'
import { attemptEvents, sumUsage } from '../shared/observability.ts'
import { phases, formatSpan, type Attempt, type Data, type NodeState, type Run, type RunEvent, type Skill, type Step } from '../shared/workbench.ts'
import { DataView } from './visual.tsx'
import { CallTable, TokenBars, UsageBreakdown } from './RunEvidence.tsx'
import { XhsImageDeck } from './XhsPlaybook.tsx'

interface SkillRecord { id?: string; name: string; version: number; mode?: string; characters?: number; truncated?: boolean }
interface Finding { skillId?: string; skill: string; version: number; passed: boolean; detail: string }

function skillSource(skill: Skill) {
  return skill.revision ? `${skill.upstream ? skill.upstream.repository.split('/')[1] + ' · ' : ''}${skill.revision.slice(0, 10)}` : skill.license === '方法参考' ? '内置方法参考' : skill.source ? '导入文档' : skill.license === '内置' ? '内置 Skill' : '本地 Skill'
}

export function SkillBindings({ skills, events = [], attempt, mode, onSkill, onEdit }: {
  skills: Skill[]; events?: RunEvent[]; attempt?: Attempt; mode?: Run['mode']; onSkill?: (skill: Skill) => void; onEdit?: () => void
}) {
  const context = (events.findLast(event => event.phase === 'skill')?.output?.skills ?? []) as SkillRecord[]
  const findings = (events.findLast(event => event.phase === 'checks')?.output?.skillChecks ?? []) as Finding[]
  return <section className="skill-bindings">
    <header><BookOpen size={17}/><h3>Skill 与角色</h3>{onEdit && <button className="button button--small" onClick={onEdit}>管理绑定<ArrowRight size={14}/></button>}</header>
    <p className="muted">{mode === 'sample' ? '这次使用样例产物，规则检查照常执行。' : mode === 'live' ? '这里显示这次整理进模型请求的指令和程序检查结果。' : 'Skill 的指令与参考文本会随任务提供给模型。内置程序检查会单独显示结果。'}</p>
    {!skills.length && <p className="muted">这个角色还没有绑定 Skill。</p>}
    {skills.map(skill => {
      const included = context.find(item => item.id ? item.id === skill.id : item.name === skill.name && item.version === skill.version)
      const check = findings.find(item => item.skillId ? item.skillId === skill.id : item.skill === skill.name && item.version === skill.version)
      return <article className="skill-binding" key={skill.id}>
        <div><strong>{skill.name}</strong><small>v{skill.version} · {skillSource(skill)}{skill.references.length > 0 ? ` · ${skill.references.length} 份参考` : ''}</small></div>
        {onSkill && <button className="button button--small" onClick={() => onSkill(skill)} aria-label={`打开 ${skill.name}`}>查看内容</button>}
        <p>{skill.description || skill.protocol?.output}</p>
        <p className="skill-receipt">{included?.mode === 'sample' ? '已读取绑定版本 · 样例模式' :
          included?.mode === 'live' ? included.characters ? `请求配置包含 ${included.characters.toLocaleString('zh-CN')} 字符${included.truncated ? ' · 已截断' : ''}` : '达到请求长度上限，本项未纳入' :
          included ? '历史运行记录了加载事件' : attempt ? '本次暂未记录加载' : '已绑定，等待运行'}</p>
        {check ? <p className={check.passed ? 'check-receipt check-receipt--pass' : 'check-receipt check-receipt--flag'}>{check.passed ? <Check size={15}/> : <CircleAlert size={15}/>}<span>{check.passed ? '检查通过' : '需要补充'} · {check.detail}</span></p> :
          attempt?.output && <p className="muted">此产物暂无程序检查记录。</p>}
      </article>
    })}
  </section>
}

const fields: Record<string, string> = {
  brief: '任务目标', text: '文本', feedback: '审稿意见', message: '收到的消息', channel: '来源渠道',
  topic: '主题', records: '内容记录', sources: '来源', provider: '供应商', model: '模型', query: '检索词',
  rank: '样本排名', count: '热度指标值', proof: '数值证据', researchAssetId: '调研资产', targetPlatform: '运营目标平台',
  webSources: '公开网页来源', ownPosts: '授权账号帖子', commentCount: '评论数', likes: '点赞数', queries: '实际检索词', fetchedAt: '采集时间',
  niche: '细分领域', angles: '选题方向', designs: '视觉说明', slots: '排期建议', time: '建议时段', format: '内容形式', watchCriteria: '热门帖收藏标准',
  posts: '帖子', bio: '账号简介', day: '第几天', date: '日期', caption: '帖文文案', designBrief: '视觉制作说明', replyGuidelines: '评论回复准则', replyDrafts: '待审评论草稿', monetization: '变现思路', accounts: '页面', evidence: '调研证据', calendar: '发布日历', concept: '内容方向',
  reviews: '逐条分析', test: '可验证做法', coverage: '证据覆盖', imageUrl: '发布用图', images: '成品图卡', cards: '图卡文字', originalPost: '原笔记确认稿', playbookRevision: '运营手册版本',
  instagram: '运营方案', delta: '变更', before: '筛选前条数', after: '筛选后条数', target: '目标', branches: '分支产物', decision: '审稿决定',
}
function sourceLink(value: unknown) {
  try {
    const url = new URL(String(value))
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}
function Records({ rows }: { rows: Data[] }) {
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))].slice(0, 8)
  return <div className="report-table-scroll"><table className="report-table evidence-records"><thead><tr>{columns.map(key =>
    <th scope="col" key={key}>{Object.hasOwn(fields, key) ? fields[key] : key}</th>)}</tr></thead><tbody>
    {rows.slice(0, 12).map((row, index) => <tr key={index}>{columns.map(key => <td key={key}>{row[key] == null ? '—' :
      key === 'url' && sourceLink(row[key]) ?
      <a href={sourceLink(row[key])} target="_blank" rel="noreferrer">打开来源<ArrowUpRight size={12}/></a> :
      typeof row[key] === 'object' ? <details className="data-details"><summary>查看</summary><DataView value={row[key]}/></details> : String(row[key])}</td>)}</tr>)}
  </tbody></table>{rows.length > 12 && <p className="muted">显示前 12 条，共 {rows.length} 条。可查看完整数据。</p>}</div>
}

export function Payload({ value }: { value: Data }) {
  const keys = Object.keys(value)
  if (!keys.length) return <p className="muted">此步骤未收到字段。</p>
  if (value.image) return <div className="payload-with-image">
    {typeof value.feedback === 'string' && <div className="payload-feedback"><strong>审稿意见</strong><p className="artifact-text">{value.feedback}</p></div>}
    <DataView value={value}/>
  </div>
  return <dl className="payload-fields">{keys.map(key => {
    const item = value[key]
    if (key === 'skillChecks') return null
    return <div key={key}><dt>{Object.hasOwn(fields, key) ? fields[key] : key}</dt><dd>
      {key === 'images' ? <XhsImageDeck value={item}/> : typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || item == null
        ? <p className="artifact-text">{item == null ? '空' : key === 'decision' && item === 'revise' ? '返修' : key === 'decision' && item === 'approve' ? '通过' : String(item)}</p>
        : Array.isArray(item) && item.every(entry => typeof entry === 'string') ? <ul>{item.map((entry, index) => <li key={index}>{entry}</li>)}</ul>
        : Array.isArray(item) && item.length && item.every(entry => entry && typeof entry === 'object' && !Array.isArray(entry)) ?
          <details className="data-details"><summary>查看 {item.length} 条记录</summary><Records rows={item as Data[]}/></details>
        : <details className="data-details"><summary>{Array.isArray(item) ? `${item.length} 条记录` : '展开字段'}</summary><DataView value={item}/></details>}
    </dd></div>
  })}</dl>
}

function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Data, right = b as Data
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameData(left[key], right[key]))
}

export function PendingEvidence({ run, step, state, fallback }: { run?: Run; step?: Step; state?: NodeState; fallback?: string }) {
  const upstream = run?.graph.edges.filter(edge => edge.to === step?.id).flatMap(edge => {
    const node = run.graph.nodes.find(candidate => candidate.id === edge.from)
    return node && !['success', 'skipped'].includes(run.nodes[node.id]?.status) ? [node.name] : []
  }) ?? []
  const process = state?.reason ?? (state?.status === 'queued' ? '已进入执行队列。' :
    upstream.length ? `等待「${upstream.join('、')}」交接。` : fallback ?? (run ? '本次运行尚未开始这个节点。' : '当前没有选中的运行。'))
  return <div className="pending-evidence">
    <section><h3><ArrowUpFromLine size={15}/>输入</h3><p>{state?.status === 'skipped' ? '此步骤没有接收输入。' : '开始执行后显示读取到的数据。'}</p></section>
    <section><h3><GitBranch size={15}/>过程</h3><p>{process}</p></section>
    <section><h3><ArrowDownToLine size={15}/>输出</h3><p>{state?.status === 'skipped' ? '此步骤没有生成产物。' : '交付后显示产物和交接去向。'}</p></section>
  </div>
}

export function NodeEvidence({ run, step, attempt, events, onSkill, onEdit, initialView = 'flow' }: {
  run: Run; step: Step; attempt: Attempt; events: RunEvent[]; onSkill?: (skill: Skill) => void; onEdit?: () => void; initialView?: 'flow' | 'usage'
}) {
  const [view, setView] = useState<'flow' | 'skills' | 'usage'>(initialView)
  const [selected, setSelected] = useState<number>()
  const [mobileArea, setMobileArea] = useState<'input' | 'process' | 'output'>('process')
  const timeline = attemptEvents(events, step, attempt)
  const artifacts = timeline.filter(event => event.output && event.phase !== 'skill' && !event.output?.skillChecks)
  const chosen = artifacts.find(event => event.id === selected) ?? artifacts.at(-1)
  const provided = events.filter(event => event.kind === 'edge' && event.nodeId === step.id && event.at <= attempt.startedAt)
  const inputReady = attempt.inputState ? attempt.inputState === 'ready' : timeline.some(event => event.phase === 'input') || !!Object.keys(attempt.input).length || attempt.status === 'success' || attempt.status === 'approval'
  const incoming = provided.flatMap(event => {
    const from = run.graph.edges.find(edge => edge.id === event.edgeId)?.from
    const node = run.graph.nodes.find(item => item.id === from)
    return node ? [node.name] : []
  })
  const handoffs = attempt.status === 'success' ? run.graph.edges.filter(edge => edge.from === step.id &&
    events.some(event => event.edgeId === edge.id && (event.attemptNumber ?? attempt.number) === attempt.number && event.at >= (attempt.endedAt ?? attempt.startedAt)))
    .map(edge => run.graph.nodes.find(item => item.id === edge.to)?.name ?? edge.to) : []
  const output = attempt.output
  const [showRaw, setShowRaw] = useState(false)
  const [showInherited, setShowInherited] = useState(false)
  const result = output ? Object.fromEntries(Object.entries(output).filter(([key, value]) => !sameData(attempt.input[key], value))) : undefined
  const changed = (key: string) => Object.hasOwn(attempt.input, key)
  const inherited = output ? Object.keys(output).filter(key => !Object.hasOwn(result!, key)) : []
  const removed = output ? Object.keys(attempt.input).filter(key => !Object.hasOwn(output, key)) : []
  const changeCount = result ? Object.keys(result).length : 0
  return <div className="node-evidence">
    <div className="evidence-switch" aria-label="详情视图">
      <button aria-pressed={view === 'flow'} onClick={() => setView('flow')}><ListTree size={15}/>执行数据</button>
      {!!step.agent && <button aria-pressed={view === 'skills'} onClick={() => setView('skills')}><BookOpen size={15}/>Skill 回执</button>}
      <button aria-pressed={view === 'usage'} onClick={() => setView('usage')}><Clock3 size={15}/>模型用量</button>
    </div>
    {view === 'skills' && <SkillBindings skills={step.agent?.skills ?? []} events={timeline} attempt={attempt} mode={run.mode} onSkill={onSkill} onEdit={onEdit}/>}
    {view === 'usage' && (attempt.usage.length ? <div className="node-usage-report">
      <UsageBreakdown usage={sumUsage(attempt.usage)}/>
      <TokenBars rows={attempt.usage.map((call, index) => ({ title: `调用 ${index + 1} · ${call.model}`, usage: sumUsage([call]) }))}/>
      <CallTable calls={attempt.usage}/>
    </div> : <p className="muted">{run.mode === 'sample' ? '这次是样例执行，未调用模型。' : '这次尝试尚无模型调用记录。检索、规则和审批单独记录。'}</p>)}
    {view === 'flow' && <>
      <div className="evidence-delta"><span>{attempt.status === 'approval' ? '输入已送交审批，确认后生成输出。' : output ?
        changeCount || removed.length ? `${changeCount} 项新增或更新 · ${inherited.length} 项沿用 · ${removed.length} 项未传出` : '原样传递 · 本步骤未改动数据' : '输出将在步骤完成后出现'}</span>
        {output && <button className="button button--small" aria-pressed={showRaw} onClick={() => setShowRaw(value => !value)}>{showRaw ? '返回数据变化' : '查看完整数据'}</button>}
      </div>
      <div className="evidence-switch evidence-switch--mobile" aria-label="执行数据分区">
        <button aria-pressed={mobileArea === 'input'} onClick={() => setMobileArea('input')}>输入</button>
        <button aria-pressed={mobileArea === 'process'} onClick={() => setMobileArea('process')}>过程</button>
        <button aria-pressed={mobileArea === 'output'} onClick={() => setMobileArea('output')}>输出</button>
      </div>
      <div className="evidence-columns" data-mobile-area={mobileArea}>
        <section data-area="input">
          <h3><ArrowUpFromLine size={15}/>输入</h3>
          <small>{step.agent?.inputs.length ? '按节点输入映射取值' : incoming.length ? `来自 ${[...new Set(incoming)].join('、')}` : '来自本次运行表单'}</small>
          {!!step.agent?.inputs.length && <div className="evidence-map">{step.agent.inputs.map(mapping => <small key={mapping.name}>{mapping.name} ← {mapping.source === 'input' ? '运行表单' : '上游'} / {mapping.path}{mapping.required ? ' · 必填' : ''}</small>)}</div>}
          {!inputReady ? <p className="muted">{attempt.error ?? '输入尚在解析，完成后会显示实际数据。'}</p> : showRaw ? <pre className="data-json">{JSON.stringify(attempt.input, null, 2)}</pre> : <Payload value={attempt.input}/>}
        </section>
        <section data-area="process">
          <h3><GitBranch size={15}/>过程 <small>{timeline.length} 项记录</small></h3>
          {chosen?.output && <div className="evidence-snapshot evidence-snapshot--preview"><strong>{chosen.phase ? phases[chosen.phase] : '阶段结果'}</strong><Payload value={chosen.output}/></div>}
          {!timeline.length && <p className="muted">本次尝试没有保存阶段事件。</p>}
          <ol className="trace-steps">{timeline.map(event => <li key={event.id}>
            {event.output && event.phase !== 'skill' && !event.output?.skillChecks ?
              <button aria-pressed={selected === event.id} onClick={() => setSelected(id => id === event.id ? undefined : event.id)}><span>{event.message}</span><ArrowRight size={14}/></button> :
              <span>{event.message}{(event.phase === 'skill' || event.output?.skillChecks) && step.agent ? <button className="trace-skill-link" onClick={() => setView('skills')}>看回执</button> : null}</span>}
            <small>+{formatSpan(event.at - attempt.startedAt)}</small>
            {selected === event.id && event.output && <div className="evidence-snapshot evidence-snapshot--inline">
              <strong>{event.phase ? phases[event.phase] : '阶段结果'}</strong><Payload value={event.output}/>
            </div>}
          </li>)}</ol>
        </section>
        <section data-area="output">
          <h3><ArrowDownToLine size={15}/>输出</h3>
          <small>{handoffs.length ? `交给 ${handoffs.join('、')}` : attempt.status === 'approval' ? '待确认的产物' : output ? '节点产物' : '等待产物就绪'}</small>
          {output ? showRaw ? <pre className="data-json">{JSON.stringify(output, null, 2)}</pre> : <>
            {changeCount ? <>
              <ul className="delta-labels">{Object.keys(result!).map(key => <li key={key}>{changed(key) ? '更新' : '新增'} · {Object.hasOwn(fields, key) ? fields[key] : key}</li>)}</ul>
              <Payload value={result!}/>
            </> : <p className="muted">沿用左侧输入，供下一步继续处理。</p>}
            {!!removed.length && <p className="muted">未传出 {removed.map(key => Object.hasOwn(fields, key) ? fields[key] : key).join('、')}</p>}
            {!!inherited.length && <button className="button button--small" aria-expanded={showInherited} onClick={() => setShowInherited(value => !value)}>{showInherited ? '收起沿用字段' : `展开 ${inherited.length} 项沿用字段`}</button>}
            {showInherited && <Payload value={Object.fromEntries(inherited.map(key => [key, output[key]]))}/>}
          </> : <p className="muted">{attempt.error ?? (attempt.status === 'approval' ? '待审内容在输入区，确认后才会交接。' : attempt.status === 'skipped' ? '这次尝试已结束，未交付产物。' : '执行结束后，最终文本、结构化数据或配图会显示在这里。')}</p>}
          {typeof attempt.input.text === 'string' && typeof output?.text === 'string' && typeof attempt.input.feedback === 'string' && attempt.input.text !== output.text && <details className="data-details"><summary>返修前的原稿</summary><DataView value={attempt.input.text}/></details>}
        </section>
      </div>
    </>}
  </div>
}
