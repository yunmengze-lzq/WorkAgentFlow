import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { attemptOf, type Data, type RunDetail, type Workflow } from '../shared/workbench.ts'
import { xhsOperationId } from '../shared/xiaohongshu.ts'
import { xhsRuntimeWorkflow } from './xiaohongshu.ts'
import { editorialRunInput } from './operationProjects.ts'
import type { Engine } from './engine.ts'
import { createApp } from './app.ts'
import { Store } from './store.ts'
import { checkXhsNote, xhsNoteLink } from './xhsReceipt.ts'

test('小红书图卡使用项目视觉要求和生图 Skill，保存封面及四张成品', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'xhs-ai-cover-'))
  const store = new Store(':memory:')
  const { app, engine } = await createApp({ store, artifactDirectory: folder, scheduler: false, seedPreview: false })
  t.after(async () => { await app.close(); store.close(); await rm(folder, { recursive: true, force: true }) })
  for (const key of ['DEEPSEEK_API_KEY', 'ARK_API_KEY']) {
    const previous = process.env[key]
    process.env[key] = 'fixture-key'
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const png = (await readFile('public/content.png')).toString('base64')
  const sizes: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    if (new URL(url).hostname === 'api.deepseek.com') {
      const story = String(body.messages[0].content).includes('本篇体裁已由文案确定为「娱乐故事」')
      return Response.json({ choices: [{ message: { content: JSON.stringify(story ? {
        text: '两幕同一个房间',
        cards: [{ title: '杯子动了', body: '' }, { title: '假装在工作', body: '猫按住了影子。' }],
        visualPlans: [
          { card: 0, anchor: '杯子动了', scene: '猫用前爪把白瓷杯慢慢推向浅色桌面的边缘', purpose: '拍到杯子失去平衡的第一幕' },
          { card: 1, anchor: '假装在工作', scene: '同一只猫按住地毯上的影子，白瓷杯倒在地面', purpose: '用一本正经的样子表现反差' },
        ],
      } : {
      text: '桌面上的真实收纳场景', cards: Array.from({ length: 4 }, (_, i) => ({ title: '桌面收纳 ' + i, body: '先整理桌面。' })),
      visualPlans: [{ card: 0, anchor: '桌面收纳', scene: '一只手将桌上的记事本和散开的文具移动到分隔格', purpose: '看出文具和纸本的不同分区' }],
      }) } }] })
    }
    assert.match(new URL(url).hostname, /volces\.com$/)
    const { prompt } = body
    assert.match(prompt, /生图构图与封面/)
    assert.match(prompt, /暖色剪纸/)
    if (body.size === '1152x2048') assert.match(prompt, /白瓷杯倒在地面/)
    else assert.match(prompt, /桌面收纳[\s\S]*|一只手将桌上的记事本/)
    assert.match(prompt, /定制线稿/)
    sizes.push(body.size)
    return Response.json({ data: [{ b64_json: png }], usage: { generated_images: 1 } })
  })
  const workflow = xhsRuntimeWorkflow(store, store.get<Workflow>('workflows', xhsOperationId)!).flow
  const node = workflow.graph.nodes.find(step => step.id === 'ig-design')!
  node.agent!.instructions = '使用暖色剪纸风。'
  node.agent!.skills.push({ id: 'test-art', name: '自定义图像手册', description: '项目指定的插画方法',
    version: 1, kind: 'document', instructions: '图中物件使用定制线稿。', references: [] })
  node.agent!.inputs = []
  const input: Data = { ...editorialRunInput(store, xhsOperationId, '桌面收纳', false), noteCards: true, posts: [{ title: '桌面收纳' }] }
  assert.equal(input.imageProvider, 'seedream')
  const { id } = engine.start(workflow, { input, mode: 'live', version: null, nodeId: node.id })
  for (let i = 0; i < 150 && !['success', 'failed'].includes(engine.detail(id).run.status); i++) await new Promise(resolve => setTimeout(resolve, 10))
  const attempt = attemptOf(engine.detail(id).run.nodes[node.id])!
  assert.equal(attempt.status, 'success', attempt.error)
  assert.deepEqual(sizes, ['2048x1152'])
  assert.equal(attempt.usage.find(u => u.provider === 'seedream')?.images, 1)
  assert.equal(typeof attempt.output?.coverArt, 'string')
  assert.equal((attempt.output?.images as unknown[]).length, 4)
  const events = engine.detail(id).events
  assert.ok(events.some(event => event.phase === 'skill' && event.output?.destination === '首图 · 图片请求' &&
    Array.isArray(event.output.skills) && event.output.skills.some(skill => skill.id === 'test-art')))
  assert.ok(events.some(event => event.phase === 'image' && event.output?.anchor === '桌面收纳' &&
    typeof event.output.prompt === 'string' && event.output.prompt.includes('定制线稿')))
  const story = engine.start(workflow, { input: { ...input, posts: [{ title: '猫在假装工作', editorialFormat: 'story' }] }, mode: 'live', version: null, nodeId: node.id })
  for (let i = 0; i < 150 && !['success', 'failed'].includes(engine.detail(story.id).run.status); i++) await new Promise(resolve => setTimeout(resolve, 10))
  const staged = attemptOf(engine.detail(story.id).run.nodes[node.id])!
  assert.equal(staged.status, 'success', staged.error)
  assert.equal(staged.output?.editorialFormat, 'story')
  assert.equal((staged.output?.images as unknown[]).length, 2)
  assert.deepEqual(sizes, ['2048x1152', '1152x2048', '1152x2048'])
})

test('小红书笔记、图卡、审批、回复和复盘共享原帖，运行固定本次方法', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'xhs-operation-test-'))
  const store = new Store(':memory:')
  const { app, engine } = await createApp({ store, artifactDirectory: folder, scheduler: false, seedPreview: false, sampleDelay: 0 })
  t.after(async () => { await app.close(); store.close(); await rm(folder, { recursive: true, force: true }) })
  const post = (url: string, payload?: Data) => app.inject({ method: 'POST', url, payload })
  const start = () => post('/api/xiaohongshu/start', { mode: 'sample' })
  async function done(id: string, status: string) {
    for (let i = 0; i < 200; i++) {
      const { run } = engine.detail(id)
      if (run.status === status) return run
      assert.notEqual(run.status, 'failed', JSON.stringify(run.nodes))
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('运行未进入 ' + status)
  }
  const response = await start()
  assert.equal(response.statusCode, 201, response.body)
  const { id } = response.json<RunDetail>().run
  assert.equal((await start()).json<RunDetail>().run.id, id)
  const pending = await done(id, 'approval')
  assert.equal(pending.input.playbookRevision, 1)
  assert.equal(pending.graph.nodes.find(node => node.id === 'ig-research')?.agent?.skills[0]?.id, 'xhs-method-research')
  assert.match(pending.graph.nodes.find(node => node.id === 'ig-research')!.agent!.skills[0].instructions, /last30days/)
  assert.match(pending.graph.nodes.find(node => node.id === 'ig-writer')!.agent!.skills[0].instructions, /首屏分工/)
  const review = attemptOf(pending.nodes['ig-approve'])!.input
  const notes = review.posts as Data[]
  const images = notes[0].images as { url: string }[]
  assert.equal(images.length, 4)
  for (const image of images) {
    const picture = await app.inject(image.url)
    assert.equal(picture.statusCode, 200)
    assert.equal(picture.headers['content-type'], 'image/png')
    assert.equal(picture.rawPayload.readUInt32BE(16), 1080)
    assert.equal(picture.rawPayload.readUInt32BE(20), 1440)
  }
  const approval = `/api/runs/${id}/approval/ig-approve`
  const zip = `/api/runs/${id}/xhs-note.zip`
  assert.equal((await app.inject(zip)).statusCode, 409)
  assert.equal((await post(approval, { decision: 'approve', output: { ...review, posts: [{ ...notes[0], images: [] }] } })).statusCode, 422)
  const approvedCaption = String(notes[0].caption) + '\n如果你愿意，从一件小事开始。'
  assert.equal((await post(approval, { decision: 'approve', output: { ...review, posts: [{ ...notes[0], caption: approvedCaption }] } })).statusCode, 200)
  await done(id, 'success')
  const bundle = await app.inject(zip)
  assert.equal(bundle.statusCode, 200, bundle.body)
  assert.equal(bundle.headers['content-type'], 'application/zip')
  assert.ok(bundle.rawPayload.includes('04.png') && bundle.rawPayload.includes(approvedCaption))
  const url = 'https://www.xiaohongshu.com/explore/100000000000000000000001'
  const publishedOn = '2026-01-01'
  const followup = `/api/runs/${id}/xhs-followup`
  assert.equal((await post(followup, { action: 'publication', url, publishedOn })).statusCode, 200)
  const initial = (await app.inject('/api/xiaohongshu/playbook')).json().current
  const saved = await app.inject({ method: 'PUT', url: '/api/xiaohongshu/playbook', payload: { ...initial,
    reply: '先回应具体留言。', visual: '用一个具体场景做封面。', methods: { ...initial.methods, research: 'trend-digest' } } })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().current.revision, 2)
  const reply = await post('/api/xiaohongshu/reply', { parentRunId: id, message: '喜欢散步这张图。', live: false })
  assert.equal(reply.statusCode, 201, reply.body)
  const replyRun = reply.json<RunDetail>().run
  assert.equal(replyRun.input.playbookRevision, 2)
  assert.equal((replyRun.input.originalPost as Data).caption, approvedCaption)
  assert.match(replyRun.graph.nodes.find(node => node.id === 'xhs-draft')!.agent!.instructions, /先回应具体留言/)
  const snapshot = await post(followup, { action: 'snapshot', id: 'eae0a22e-e021-455a-a3f6-282f50a4fdeb', url, publishedOn, counts: { views: 3, saves: 0 } })
  assert.equal(snapshot.statusCode, 200, snapshot.body)
  const analysis = await post(`/api/runs/${id}/xhs-review`)
  assert.equal(analysis.statusCode, 201, analysis.body)
  await done(analysis.json<RunDetail>().run.id, 'success')
  const related = (await app.inject(`/api/runs/${id}/xhs-related`)).json()
  assert.deepEqual(related.map((item: Data) => item.kind).sort(), ['reply', 'review'])
  const second = (await start()).json<RunDetail>().run
  assert.equal(second.input.playbookRevision, 2)
  assert.equal(second.graph.nodes.find(node => node.id === 'ig-research')?.agent?.skills[0]?.id, 'trend-digest')
  assert.equal(second.graph.nodes.find(node => node.id === 'ig-writer')?.agent?.skills[0]?.id, 'xhs-method-writing')
  assert.match(second.graph.nodes.find(node => node.id === 'ig-design')!.agent!.instructions, /用一个具体场景做封面/)
  assert.equal(engine.detail(id).run.input.playbookRevision, 1)
  const secondPending = await done(second.id, 'approval')
  const batchPath = '/api/approvals/batch'
  const item = { runId: second.id, nodeId: 'ig-approve', createdAt: attemptOf(secondPending.nodes['ig-approve'])!.startedAt }
  const workspace = (await app.inject('/api/workspace')).json()
  assert.equal(workspace.runs.find((entry: Data) => entry.id === replyRun.id).parentRunId, id)
  assert.equal(workspace.approvals.find((entry: Data) => entry.runId === second.id).createdAt, item.createdAt)
  assert.equal(typeof workspace.approvals.find((entry: Data) => entry.runId === second.id).title, 'string')
  const stale = { runId: id, nodeId: 'ig-approve', createdAt: attemptOf(pending.nodes['ig-approve'])!.startedAt }
  assert.equal((await post(batchPath, { items: [{ ...item, createdAt: item.createdAt - 1 }] })).json()[0].ok, false)
  assert.equal((await post(batchPath, { items: [item, item] })).statusCode, 422)
  const batch = await post(batchPath, { items: [stale, item] })
  assert.deepEqual(batch.json().map((entry: Data) => entry.ok), [false, true])
  await done(second.id, 'success')

  const liveId = randomUUID()
  const preparedRun = engine.detail(id).run
  store.put('runs', liveId, { ...preparedRun, id: liveId, mode: 'live' })
  const livePath = `/api/runs/${liveId}/xhs-followup`
  let html = '<head><meta property="og:title" content="另一篇笔记"></head>'
  t.mock.method(globalThis, 'fetch', async () => new Response(html, { headers: { 'content-type': 'text/html' } }))
  const receipt = { action: 'publication', url, publishedOn }
  assert.equal((await post(livePath, receipt)).statusCode, 422)
  assert.equal((await app.inject(livePath)).json(), null)
  html = '<head><title>登录</title></head>'
  assert.equal((await post(livePath, receipt)).json().verification.status, 'unavailable')
  const title = String(notes[0].title)
  html = `<head><meta property="og:title" content="${title} - 小红书"></head>`
  assert.equal((await post(livePath, receipt)).json().verification.status, 'matched')
  assert.equal((await app.inject(livePath)).json().verification.status, 'matched')
})

test('小红书原帖核对仅访问官方笔记页面，区分标题不符和暂时不可读取', async t => {
  const note = 'https://www.xiaohongshu.com/explore/100000000000000000000001'
  const short = xhsNoteLink('https://xhslink.com/a/abcdef')
  const title = '给吃饭留点时间'
  let target = note + '?xsec_token=public-share-demo&xsec_source=app_share'
  let visibleTitle = title + ' - 小红书'
  const addresses: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: URL, options: RequestInit) => {
    addresses.push(input.href)
    assert.equal(options.redirect, 'manual')
    if (input.hostname === 'xhslink.com') return new Response(null, { status: 302, headers: { Location: target } })
    assert.equal(input.origin, 'https://www.xiaohongshu.com')
    return new Response(`<head><meta content="${visibleTitle}" property="og:title"></head>`, { headers: { 'content-type': 'text/html' } })
  })
  assert.equal(xhsNoteLink(target).canonical, note)
  assert.equal((await checkXhsNote(short, title)).status, 'matched')
  assert.deepEqual(addresses, [short.canonical, target])
  visibleTitle = '另一篇笔记'
  assert.equal((await checkXhsNote(xhsNoteLink(note), title)).status, 'mismatch')
  visibleTitle = '小红书'
  assert.equal((await checkXhsNote(xhsNoteLink(note), title)).status, 'unavailable')
  target = 'https://127.0.0.1/explore/100000000000000000000001'
  addresses.length = 0
  assert.equal((await checkXhsNote(short, title)).status, 'unavailable')
  assert.deepEqual(addresses, [short.canonical])
})

test('复制项目隔离账号、排期、互动和工作流交付，定时只消费一条到期选题', async t => {
  const { operationDate, windowStatus } = await import('../shared/operations.ts')
  const { runSchedules } = await import('./schedules.ts')
  const { xhsOperationId, xhsReplyWorkflow } = await import('../shared/xiaohongshu.ts')
  const { xhsRuntimeWorkflow } = await import('./xiaohongshu.ts')
  const folder = await mkdtemp(join(tmpdir(), 'operation-project-'))
  const store = new Store(':memory:')
  const prior = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-editorial-key'
  const xhsBrowserPublisher = { recipe: undefined, profileDirectory: join(folder, 'browser'), xiaohongshu: true }
  const { app } = await createApp({ store, artifactDirectory: folder, scheduler: false, seedPreview: false, xhsBrowserPublisher })
  t.after(async () => {
    if (prior === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = prior
    await app.close(); store.close(); await rm(folder, { recursive: true, force: true })
  })
  const route = (tail: string, id?: string) => '/api/xiaohongshu/' + tail + (id ? '?project=' + id : '')
  const save = (tail: string, payload: Data, project?: string) => app.inject({ method: 'PUT', url: route(tail, project), payload })
  const post = (tail: string, payload: Data, project?: string) => app.inject({ method: 'POST', url: route(tail, project), payload })
  const today = operationDate(Date.now())
  await save('profile', { topic: '通勤摄影', audience: '手机拍照新手', goal: '提升收藏' })
  const saved = await save('calendar', { date: today, topic: '逆光时怎么拍人像', angle: '横向对比' })
  assert.equal(saved.statusCode, 200, saved.body)
  const original = saved.json()[0]
  store.put('metadata', 'xhs-account/' + xhsOperationId, { id: 'a'.repeat(24), name: '原账号' })
  await save('comments/settings', { enabled: true, intervalMinutes: 15, durationMinutes: 60, style: 'warm' })
  const copy = await post('copy', { name: '读书笔记实验室', topic: '读书笔记' })
  assert.equal(copy.statusCode, 201, copy.body)
  const id = copy.json().id
  assert.notEqual(id, xhsOperationId)
  assert.equal(copy.json().published, null)
  const empty = (await app.inject(route('workspace', id))).json()
  assert.equal(empty.profile.topic, '读书笔记')
  assert.equal(empty.profile.audience, '手机拍照新手')
  assert.equal(empty.browserAccount, undefined)
  assert.deepEqual(empty.calendar, [])
  assert.deepEqual(empty.runs, [])
  assert.equal(empty.comments.enabled, false)
  const copyPlan = await app.inject({ method: 'POST', url: route('calendar/confirm', id), payload: [
    { date: today, topic: '三行记录法', angle: '三个字段加上示例' },
    { date: '2030-01-02', topic: '归档怎么做', angle: '做一张清单' },
  ] })
  assert.equal(copyPlan.statusCode, 200, copyPlan.body)
  const [first, future] = copyPlan.json()
  assert.equal((await save('calendar', { date: today, topic: '三行 记录法', angle: '' }, id)).statusCode, 409)
  assert.equal((await post('start', { mode: 'live', itemId: original.id }, id)).statusCode, 404)
  const prefs = await save('comments/settings', { enabled: true, intervalMinutes: 30, style: 'playful', daily: { start: '22:00', end: '02:00' } }, id)
  assert.equal(prefs.statusCode, 200, prefs.body)
  assert.equal(prefs.json().comments.style, 'playful')
  assert.equal((await app.inject(route('workspace'))).json().comments.style, 'warm')
  assert.match(xhsRuntimeWorkflow(store, xhsReplyWorkflow(), id, prefs.json().comments.style).flow.graph.nodes.find(node => node.id === 'xhs-draft')?.agent?.instructions ?? '', /轻松的口语/)
  assert.deepEqual(windowStatus('22:00', '02:00', Date.parse('2026-12-04T01:00:00+08:00')), { until: Date.parse('2026-12-04T02:00:00+08:00') })
  assert.deepEqual(windowStatus('22:00', '02:00', Date.parse('2026-12-04T02:00:00+08:00')), { next: Date.parse('2026-12-04T22:00:00+08:00') })
  assert.deepEqual(windowStatus('10:00', '12:00', Date.parse('2026-12-04T10:00:00+08:00')), { until: Date.parse('2026-12-04T12:00:00+08:00') })

  let context: Data | undefined
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    const prompts = JSON.parse(String(init?.body)).messages
    context = JSON.parse(prompts[1].content)
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items: [
      { topic: '复述练习', angle: '用一个工作场景演示' },
      { topic: '标注方法', angle: '比较两种笔记格式' },
      { topic: '一周复盘', angle: '用问题清单回顾' },
    ] }) } }], usage: { prompt_tokens: 100, completion_tokens: 75, total_tokens: 175 } })
  })
  const suggestion = await post('calendar/suggest', { date: today, count: 3 }, id)
  assert.equal(suggestion.statusCode, 200, suggestion.body)
  assert.equal(suggestion.json()[0].date, today)
  assert.match(JSON.stringify(context), /三行记录法/)
  assert.doesNotMatch(JSON.stringify(context), /逆光/)
  assert.equal((await app.inject(route('workspace', id))).json().calendar.length, 2)

  const schedule = await save('schedule', { enabled: true, weekday: -1, time: '20:00' }, id)
  assert.equal(schedule.statusCode, 200, schedule.body)
  const due = schedule.json().schedule.nextAt
  const scheduled = { start: t.mock.fn((_flow: unknown, _options: unknown) => ({ id: randomUUID() })) }
  runSchedules(store, scheduled as unknown as Engine, due)
  runSchedules(store, scheduled as unknown as Engine, due)
  assert.equal(scheduled.start.mock.callCount(), 1)
  const options = scheduled.start.mock.calls[0].arguments[1] as { input: Data }
  assert.deepEqual(options.input.editorial, { topic: '读书笔记', audience: '手机拍照新手', goal: '提升收藏',
    subject: '三行记录法', angle: '三个字段加上示例', recent: [] })
  const workspace = (await app.inject(route('workspace', id))).json()
  assert.ok(workspace.calendar.find((row: Data) => row.id === first.id).runId)
  assert.equal(workspace.calendar.find((row: Data) => row.id === future.id).runId, undefined)
  runSchedules(store, scheduled as unknown as Engine, workspace.schedule.nextAt)
  assert.equal(store.scheduleHistory(id)[0].reason, '跳过：没有到期的排期选题')
  assert.equal((await app.inject(route('workspace'))).json().calendar[0].id, original.id)
  assert.equal((await app.inject(route('discussions', id))).json().discussions.length, 0)
})

test('小红书同一项目可制作不同选题，同一排期重复启动复用原运行', async t => {
  const store = new Store(':memory:')
  const previous = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'fixture-key'
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  t.mock.method(globalThis, 'fetch', async () => { await hold; return Response.json({ results: [] }) })
  const { app } = await createApp({ store, artifactDirectory: 'data/test-artifacts', scheduler: false, seedPreview: false })
  t.after(async () => {
    release()
    await new Promise(resolve => setTimeout(resolve, 60))
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previous
    await app.close()
    store.close()
  })
  const plan = await app.inject({ method: 'POST', url: '/api/xiaohongshu/calendar/confirm', payload: [
    { date: '2030-01-01', topic: '第一篇选题', angle: '' }, { date: '2030-01-02', topic: '第二篇选题', angle: '' },
  ] })
  assert.equal(plan.statusCode, 200, plan.body)
  const [first, second] = plan.json()
  const start = (itemId: string) => app.inject({ method: 'POST', url: '/api/xiaohongshu/start', payload: { itemId } })
  const firstResponse = await start(first.id)
  assert.equal(firstResponse.statusCode, 201, firstResponse.body)
  const firstRun = firstResponse.json<RunDetail>().run
  assert.ok(store.runsWith(['queued', 'running', 'approval']).includes(firstRun.id))
  const otherResponse = await start(second.id)
  assert.equal(otherResponse.statusCode, 201, otherResponse.body)
  assert.notEqual(otherResponse.json<RunDetail>().run.id, firstRun.id)
  assert.equal((await start(first.id)).json<RunDetail>().run.id, firstRun.id)
})
