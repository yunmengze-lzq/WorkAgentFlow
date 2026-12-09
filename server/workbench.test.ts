import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { customerInput, keywordInput, sampleInput, templates } from '../shared/templates.ts'
import type { RunHistory } from '../shared/observability.ts'
import { attemptOf, type Run, type RunDetail, type Schedule, type Usage, type Workflow, type Workspace } from '../shared/workbench.ts'
import { createApp } from './app.ts'
import { checkedInstagramStage } from './instagram.ts'
import { loadModelCredentials } from './modelCredentials.ts'
import { instagramId } from '../shared/instagram.ts'
import { imageCompletion, textCompletion } from './providers.ts'
import { nextTrigger, runSchedules } from './schedules.ts'
import { preparePublishing, publishingTarget, recoverPublishing, sendDuePosts } from './social.ts'
import type { PublishJob } from '../shared/social.ts'
import { Store } from './store.ts'
import { wechatOperationId } from '../shared/wechat.ts'
import { sumUsage } from '../shared/observability.ts'
import { wechatSample } from './wechatResearch.ts'
import { checkedWechatArticle, wechatBody } from './wechatArticle.ts'

async function waitFor(read: () => Run, predicate: (run: Run) => boolean) {
  for (let tries = 0; tries < 200; tries++) {
    const run = read()
    if (predicate(run)) return run
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('运行没有进入预期状态：' + read().status)
}

async function setup(filename = ':memory:', password?: string, artifactDirectory = resolve('data/test-artifacts')) {
  const store = new Store(filename)
  const { app, engine } = await createApp({ store, artifactDirectory, seedPreview: false, scheduler: false, sampleDelay: 0, password, ...(password ? { origin: 'https://workbench.example' } : {}) })
  await app.ready()
  return { app, engine, store, async close() { await app.close(); store.close() } }
}

test('归档草稿可恢复，归档期间保留记录并禁止启动', async t => {
  const service = await setup()
  t.after(() => service.close())
  const { app } = service
  const flow = (await app.inject({ method: 'POST', url: '/api/workflows', payload: { name: '早期草稿', description: '' } })).json<Workflow>()
  const path = '/api/workflows/' + flow.id
  const archived = await app.inject({ method: 'PUT', url: path + '/archive', payload: { archived: true } })
  assert.equal(archived.statusCode, 200)
  assert.ok(archived.json<Workflow>().archivedAt)
  assert.equal((await app.inject({ method: 'POST', url: path + '/run', payload: { mode: 'sample' } })).statusCode, 409)
  assert.equal((await app.inject({ method: 'GET', url: path + '/package' })).statusCode, 200)
  const restored = await app.inject({ method: 'PUT', url: path + '/archive', payload: { archived: false } })
  assert.equal(restored.statusCode, 200)
  assert.equal(restored.json<Workflow>().archivedAt, undefined)
})

test('工作流外观可独立编辑、随分享包迁移并恢复默认', async t => {
  const service = await setup()
  t.after(() => service.close())
  const path = '/api/workflows/customer-support'
  const draft = service.store.get<Workflow>('workflows', 'customer-support')!
  const appearance = { icon: 'chat', color: 'content' }
  const save = (value: unknown) => service.app.inject({ method: 'PUT', url: path + '/appearance',
    headers: { 'content-type': 'application/json' }, payload: JSON.stringify(value) })
  const changed = (await save(appearance)).json<Workflow>()
  assert.deepEqual(changed.appearance, appearance)
  assert.equal(changed.revision, draft.revision)
  assert.equal((await save({ ...appearance, icon: 'invalid' })).statusCode, 400)
  const bundle = (await service.app.inject(path + '/package')).json()
  const imported = await service.app.inject({ method: 'POST', url: '/api/packages', payload: bundle })
  assert.deepEqual(imported.json<Workflow>().appearance, appearance)
  assert.equal((await save(null)).json<Workflow>().appearance, undefined)
})

test('费用按缓存与峰谷计算，区分币种、已知零、资料缺失及未知模型', () => {
  const flash: Usage = { provider: 'deepseek', model: 'deepseek-flash', input: 1_000_000, cached: 500_000,
    output: 1_000_000, total: 2_000_000, images: null, elapsed: 42 }
  assert.deepEqual(sumUsage([flash]).cost, { currencies: { CNY: { min: 4.51, max: 9.02 } }, unknown: 0 })
  const gpt = { ...flash, provider: 'openai' as const, model: 'gpt-5-mini', input: 0, cached: 0, output: 0, total: 0 }
  const result = sumUsage([{ ...flash, cached: null }, gpt, { ...flash, model: 'not-priced' }, { ...flash, failed: true }])
  assert.deepEqual(result.cost, { currencies: { CNY: { min: 4.02, max: 10 }, USD: { min: 0, max: 0 } }, unknown: 2 })
  assert.equal(sumUsage([]).cost.unknown, 0)
})

test('公众号待审稿可移入回收站、暂停审核并恢复原稿', async t => {
  const service = await setup()
  t.after(() => service.close())
  const response = await service.app.inject({ method: 'POST', url: '/api/wechat/start', payload: { topic: '回收站验收', mode: 'sample' } })
  const { id } = response.json<RunDetail>().run
  const read = () => service.engine.detail(id).run
  await waitFor(read, run => run.status === 'approval')
  const notes = '/api/projects/' + wechatOperationId + '/notes'
  assert.equal((await service.app.inject({ method: 'DELETE', url: '/api/projects/xhs-account-operation/notes/' + id })).statusCode, 404)
  assert.equal((await service.app.inject({ method: 'DELETE', url: notes + '/' + id })).statusCode, 200)
  assert.ok((await service.app.inject(notes)).json().find((item: { id: string }) => item.id === id).trashedAt)
  assert.equal((await service.app.inject('/api/workspace')).json<Workspace>().approvals.some(item => item.runId === id), false)
  assert.throws(() => service.engine.decide(id, 'wechat-review', 'approve'), /回收站/)
  assert.equal((await service.app.inject({ method: 'PUT', url: notes + '/' + id })).statusCode, 200)
  assert.equal((await service.app.inject('/api/workspace')).json<Workspace>().approvals.some(item => item.runId === id), true)
  service.engine.decide(id, 'wechat-review', 'approve')
  await waitFor(read, run => run.status === 'success')
})

test('复制公众号运营设置，账号连接、定时读取及内容排期各自独立', async t => {
  const service = await setup()
  t.after(() => service.close())
  const { app } = service
  const settings = '/api/wechat/settings'
  const original = { topic: '公考攻略', audience: '首次参考读者', voice: '简单直接', reply: '先回应问题', column: '考公小课', commentTime: '19:30' }
  const updated = await app.inject({ method: 'PUT', url: settings, payload: original })
  assert.equal(updated.statusCode, 200, updated.body)
  const item = { date: '2030-01-07', topic: '职位表容易混淆的列', angle: '三列对照' }
  const calendar = '/api/xiaohongshu/calendar?project='
  assert.equal((await app.inject({ method: 'PUT', url: calendar + wechatOperationId, payload: item })).statusCode, 200)
  const copied = await app.inject({ method: 'POST', url: '/api/wechat/copy', payload: { name: '副本公众号', topic: '学习方法' } })
  assert.equal(copied.statusCode, 201, copied.body)
  const id = copied.json<Workflow>().id
  const separate = (await app.inject(settings + '?project=' + id)).json()
  assert.deepEqual(separate.defaults, { ...original, topic: '学习方法', commentTime: null })
  assert.deepEqual(separate.calendar, [])
  assert.equal(separate.account, undefined)
  assert.equal((await app.inject('/api/wechat/project-browser?project=' + id)).json().state, 'closed')
  assert.equal((await app.inject(settings)).json().calendar[0].topic, item.topic)
})

test('公众号可人工登记一条原文并回收数据，不能重复发布或冒认平台回执', async t => {
  const service = await setup()
  t.after(() => service.close())
  const { app, store } = service
  const started = await app.inject({ method: 'POST', url: '/api/wechat/start', payload: { topic: '稿件回执验收', mode: 'sample' } })
  const { id } = started.json<RunDetail>().run
  const read = () => service.engine.detail(id).run
  await waitFor(read, run => run.status === 'approval')
  service.engine.decide(id, 'wechat-review', 'approve')
  const approved = await waitFor(read, run => run.status === 'success')
  store.put('runs', id, { ...approved, mode: 'live' })
  const after = (tail: string, payload: object) => app.inject({ method: 'POST', url: '/api/runs/' + id + '/' + tail, payload })
  const link = 'https://mp.weixin.qq.com/s/fixture-id'
  const continuation = 'wechat-browser-publication/continue'
  assert.equal((await after(continuation, {})).statusCode, 409)
  const submittedAt = Date.now()
  store.put('wechat-drafts', id + '/0', { title: '稿件回执验收', status: 'saving', source: 'browser',
    updatedAt: submittedAt, publication: { status: 'submitting', at: submittedAt, submittedAt } })
  assert.equal((await app.inject('/api/runs/' + id + '/wechat-drafts')).json().rows[0].publication.status, 'unknown')
  assert.equal((await after(continuation, {})).json().publication.submittedAt, submittedAt)
  assert.equal((await after('wechat-browser-publication', {})).statusCode, 409)
  assert.equal((await after('wechat-original', { url: 'https://mp.weixin.qq.com.example/s/fixture-id' })).statusCode, 422)
  assert.equal((await after('wechat-original', { url: 'https://mp.weixin.qq.com/cgi-bin/home?token=unused' })).statusCode, 422)
  const registered = await after('wechat-original', { url: link + '?chksm=tracking#anchor' })
  assert.equal(registered.statusCode, 200, registered.body)
  assert.equal(registered.json().publication.receiptSource, 'operator')
  assert.equal(registered.json().publication.url, link)
  assert.equal((await after('wechat-original', { url: link })).json().updatedAt, registered.json().updatedAt)
  assert.equal((await after(continuation, {})).json().updatedAt, registered.json().updatedAt)
  assert.equal((await after('wechat-browser-publication', {})).statusCode, 409)
  const counts = await after('wechat-followup', { action: 'record-metrics', counts: { reads: 0, replies: 2 } })
  assert.equal(counts.statusCode, 200, counts.body)
  assert.equal(counts.json().originalUrl, link)
  assert.equal(counts.json().apiTracked, false)
  assert.deepEqual(counts.json().metrics[0].values, { '阅读人数': 0, '本批回复条数': 2 })
  assert.equal(counts.json().metrics[0].source, 'operator')
  assert.equal((await after('wechat-followup', { action: 'check' })).statusCode, 422)
})

test('公众号真实运行入口按 Skill 写稿、核稿及制作两张配图，并记录用量', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-wechat-art-'))
  const store = new Store(':memory:')
  const { app, engine } = await createApp({ store, artifactDirectory: directory, scheduler: false, seedPreview: false, sampleDelay: 0 })
  const env = ['DEEPSEEK_API_KEY', 'ARK_API_KEY'] as const
  const original = env.map(key => process.env[key])
  for (const key of env) process.env[key] = 'fixture-key'
  t.after(async () => {
    env.forEach((key, index) => { if (original[index] === undefined) delete process.env[key]; else process.env[key] = original[index] })
    await app.close()
    store.close()
    await rm(directory, { recursive: true, force: true })
  })
  const png = await readFile('public/content.png')
  const prompts: string[] = []
  const writing: string[] = []
  const searches: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    const { hostname, pathname } = new URL(url)
    const body = JSON.parse(String(request.body))
    if (hostname === 'api.deepseek.com' && pathname === '/v1/tools/search') {
      searches.push(body.query)
      return Response.json({ results: [] })
    }
    if (hostname === 'api.deepseek.com' && pathname === '/chat/completions') {
      const instructions: string = body.messages[0].content
      writing.push(instructions)
      const outcome = instructions.includes('职责：排版编辑') ? {
        emphasis: [{ block: 2, phrase: '基层工作经历' }, { block: 199, phrase: '不存在' }],
        cover: { scene: '一张表格旁边放着年度职位需求记录', purpose: '让读者知道要逐项核对' },
        inline: { block: 2, anchor: '专业归类拿不准', scene: '用两张列表对照两个相近而不同的专业名称', purpose: '呈现名称逐字对照的方法' },
      } :
        instructions.includes('职责：选题编辑') ? { brief: '先从资格开始筛选职位。', angles: ['核对专业', '比较地区'] } :
        instructions.includes('职责：核稿编辑') ? { ...wechatSample, checks: ['核对了前置资格和相关资料。'] } : { ...wechatSample, caption: undefined, paragraphs: wechatSample.caption.split('\n\n') }
      return Response.json({ choices: [{ message: { content: JSON.stringify(outcome) } }],
        usage: { prompt_tokens: 150, completion_tokens: 280, total_tokens: 430 } })
    }
    assert.match(hostname, /volces\.com$/)
    assert.equal(body.size, '2048x1152')
    assert.equal(body.model, 'doubao-seedream-5-0-flash-260915')
    assert.equal(body.sequential_image_generation, undefined)
    prompts.push(body.prompt)
    return Response.json({ data: [{ b64_json: png.toString('base64') }], usage: { generated_images: 1 } })
  })
  const started = await app.inject({ method: 'POST', url: '/api/wechat/start', payload: { mode: 'live', topic: '考公职位表',
    illustration: true, imageProvider: 'seedream', imageDirection: '编辑手绘' } })
  assert.equal(started.statusCode, 201, started.body)
  const { id } = started.json<RunDetail>().run
  const read = () => engine.detail(id).run
  const run = await waitFor(read, value => value.status === 'approval' || value.status === 'failed')
  assert.equal(run.status, 'approval', JSON.stringify(run.nodes))
  assert.equal(searches.length, 2)
  assert.equal(writing.length, 4)
  assert.match(writing[1], /标题与长文/)
  assert.match(writing[1], /First, decide which job/)
  assert.match(writing[2], /标题与长文/)
  assert.match(writing[2], /What does NOT get fixed/)
  assert.doesNotMatch(writing[1], /公众号成稿校验/)
  assert.doesNotMatch(writing[2], /公众号成稿校验/)
  assert.match(writing[3], /公众号成稿校验/)
  assert.match(writing[3], /step-label/)
  assert.equal(run.graph.nodes.find(node => node.id === 'wechat-layout')?.agent?.skills.find(skill => skill.id === 'wechat-method-layout')?.upstream?.repository, 'isjiamu/gzh-design-skill')
  assert.equal(attemptOf(run.nodes['wechat-layout'])?.usage[0].total, 430)
  assert.ok(engine.detail(id).events.some(event => event.nodeId === 'wechat-layout' && event.message.includes('排版前后正文一致')))
  assert.equal(attemptOf(run.nodes['wechat-write'])?.usage[0].total, 430)
  assert.equal(attemptOf(run.nodes['wechat-review'])?.input?.title, wechatSample.title)
  assert.equal(attemptOf(run.nodes['wechat-review'])?.input?.caption, wechatSample.caption)
  assert.match(prompts[1], /两张列表对照/)
  assert.doesNotMatch(prompts[1], /向招录机关咨询/)
  assert.doesNotMatch(prompts[0], /两张列表对照/)
  const article = checkedWechatArticle(attemptOf(run.nodes['wechat-review'])?.input)
  assert.equal(article.layoutPlan?.emphasis?.length, 1)
  const html = wechatBody(article.caption, article, 'https://mmbiz.qpic.cn/example.png')
  assert.match(html, /border-bottom:2px solid #A7F3D0[^>]*><strong><span leaf="">基层工作经历<\/span><\/strong>/)
  assert.ok(html.indexOf('example.png') > html.indexOf('向招录机关咨询'))
  assert.ok(html.indexOf('example.png') < html.lastIndexOf('再筛我愿意去的'))

  const attempt = attemptOf(run.nodes['wechat-visual'])!
  assert.equal(attempt.usage.reduce((sum, usage) => sum + (usage.images ?? 0), 0), 2)
  assert.ok(prompts.every(prompt => prompt.includes('只交付无字插画') && prompt.includes('编辑手绘')))
  assert.ok(prompts.every(prompt => prompt.includes('生图构图与封面') && prompt.includes('配图检查与迭代')))
  assert.equal(engine.detail(id).events.filter(event => event.nodeId === 'wechat-visual' && event.phase === 'skill').length, 2)
  for (const [key, width, height] of [['coverArt', 960, 420], ['inlineArt', 640, 360]] as const) {
    const path = String(attempt.output?.[key])
    const image = await readFile(join(directory, path.split('/').at(-1)!))
    assert.equal(image.readUInt32BE(16), width)
    assert.equal(image.readUInt32BE(20), height)
    assert.ok(image.length > 3000)
  }
  engine.decide(id, 'wechat-review', 'approve')
  const approved = await waitFor(read, value => value.status === 'success')
  assert.equal(attemptOf(approved.nodes['wechat-ready'])?.output?.coverArt, attempt.output?.coverArt)
})

test('公众号样例可修改后审批，实稿按同一草稿提交并查回原文', async t => {
  const service = await setup()
  const folder = await mkdtemp(join(tmpdir(), 'wechat-publication-'))
  loadModelCredentials(folder)
  t.after(async () => { await service.close(); loadModelCredentials(); await rm(folder, { recursive: true, force: true }) })
  const started = await service.app.inject({ method: 'POST', url: '/api/wechat/start', payload: { topic: '考公选岗位', mode: 'sample', layout: 'analysis' } })
  assert.equal(started.statusCode, 201, started.body)
  const { id } = started.json<RunDetail>().run
  const read = () => service.engine.detail(id).run
  assert.equal(read().workflowId, wechatOperationId)
  await waitFor(read, run => run.status === 'approval')
  const staged = attemptOf(read().nodes['wechat-review'])!.input
  assert.equal(staged.layout, 'analysis')
  assert.ok(Array.isArray(staged.titles) && staged.titles.length === 3)
  assert.ok(Array.isArray(staged.sourcesPreview) && staged.sourcesPreview[0].kind === '官方公告')
  const angles = attemptOf(read().nodes['wechat-outline'])?.output?.angles
  assert.ok(Array.isArray(angles) && angles.length >= 2)
  const graphic = await service.app.inject({ method: 'POST', url: '/api/wechat/preview-graphic', payload: { article: staged, kind: 'cover' } })
  assert.match(graphic.json().data, /^data:image\/png;base64,iVBOR/)
  const article = { title: '改过的标题', digest: '摘要', caption: '<脚本>第一段。\n\n## 步骤\n\n第二段。' }
  service.engine.decide(id, 'wechat-review', 'approve', article)
  const run = await waitFor(read, run => run.status === 'success')
  assert.equal(attemptOf(run.nodes['wechat-ready'])?.output?.title, article.title)
  const draftPath = '/api/runs/' + id + '/wechat-drafts'
  assert.equal((await service.app.inject(draftPath)).statusCode, 409)
  const imagePath = '/api/runs/' + id + '/wechat-images/'
  assert.equal((await service.app.inject(imagePath + 'cover')).statusCode, 409)
  service.store.put('runs', id, { ...run, mode: 'live' })
  for (const kind of ['cover', 'outline']) {
    const image = await service.app.inject(imagePath + kind)
    assert.equal(image.statusCode, 200)
    assert.equal(image.headers['content-type'], 'image/png')
    assert.match(image.headers['content-disposition'] ?? '', /attachment/)
    assert.equal(image.rawPayload.subarray(1, 4).toString(), 'PNG')
  }
  await service.app.inject({ method: 'PUT', url: '/api/account-platforms/wechat', payload: { id: 'wechat-fixture', secret: 'fixture-secret' } })
  let submitted = 0
  let commentReads = 0
  let repliesSent = 0
  let canReadPublished = true
  let replyText = ''
  const commentId = '900719925474099341'
  const msgId = '900719925474099340'
  t.mock.method(globalThis, 'fetch', async (input: string | URL, options: RequestInit) => {
    const endpoint = new URL(input)
    assert.equal(endpoint.origin, 'https://api.weixin.qq.com')
    switch (endpoint.pathname) {
      case '/cgi-bin/stable_token': return Response.json({ access_token: 'token' })
      case '/cgi-bin/draft/batchget': return Response.json({ item_count: 0, total_count: 0 })
      case '/cgi-bin/freepublish/batchget': return Response.json(canReadPublished ? { item_count: 0, total_count: 0 } : { errcode: 48001 })
      case '/cgi-bin/material/add_material': return Response.json({ media_id: 'cover' })
      case '/cgi-bin/media/uploadimg': return Response.json({ url: 'https://mmbiz.qpic.cn/mmbiz_png/test' })
      case '/cgi-bin/draft/add': {
        const saved = JSON.parse(String(options.body)).articles[0]
        assert.equal(saved.title, article.title)
        assert.equal(saved.need_open_comment, 1)
        assert.match(saved.content, /&lt;脚本&gt;/)
        assert.match(saved.content, /<h2[^>]*>.*<span leaf="">步骤<\/span><\/h2>/)
        assert.match(saved.content, /https:\/\/mmbiz\.qpic\.cn/)
        assert.match(saved.content, /资料来源/)
        return Response.json({ media_id: 'draft' })
      }
      case '/cgi-bin/freepublish/submit':
        assert.equal(JSON.parse(String(options.body)).media_id, 'draft')
        submitted++
        return new Response('{"publish_id":900719925474099349,"msg_data_id":' + msgId + '}')
      case '/cgi-bin/freepublish/get':
        assert.equal(JSON.parse(String(options.body)).publish_id, '900719925474099349')
        return Response.json({ publish_status: 0, article_id: 'article-1', article_detail: { item: [{ idx: 1, article_url: 'https://mp.weixin.qq.com/s/test' }] } })
      case '/cgi-bin/freepublish/getarticle': return Response.json({ news_item: [{ title: article.title, url: 'https://mp.weixin.qq.com/s/test' }] })
      case '/cgi-bin/comment/list':
        commentReads++
        assert.match(String(options.body), new RegExp('"msg_data_id":' + msgId + ','))
        return new Response('{"errcode":0,"total":1,"comment":[{"user_comment_id":' + commentId + ',"content":"很有帮助","create_time":1710880000' +
          (replyText ? ',"reply":{"content":' + JSON.stringify(replyText) + '}' : '') + '}]}')
      case '/cgi-bin/comment/reply/add':
        repliesSent++
        assert.match(String(options.body), new RegExp('"user_comment_id":' + commentId + ','))
        replyText = JSON.parse(String(options.body)).content
        return Response.json({ errcode: 0 })
      case '/datacube/getarticletotaldetail': {
        const { begin_date, end_date } = JSON.parse(String(options.body))
        assert.equal(begin_date, end_date)
        return Response.json({ list: [{ msgid: 'another_1', detail_list: [{ stat_date: '2026-12-01', read_user: 999 }] },
          { msgid: msgId + '_1', detail_list: [{ stat_date: '2026-12-02', read_user: 9, comment_count: 1, collection_user: 0 }] }] })
      }
      default: throw new Error(endpoint.pathname)
    }
  })
  const send = (url: string, payload: object) => service.app.inject({ method: 'POST', url, payload })
  const diagnostic = () => send('/api/wechat/check-connection', {})
  assert.deepEqual((await diagnostic()).json().checks.map((item: { available: boolean }) => item.available), [true, true])
  canReadPublished = false
  const partial = (await diagnostic()).json()
  assert.deepEqual(partial.checks.map((item: { available: boolean }) => item.available), [true, false])
  assert.match(partial.checks[1].message, /48001/)
  assert.equal(submitted, 0)
  assert.equal((await send(draftPath, { index: 0, release: true })).statusCode, 403)
  await service.app.inject({ method: 'PUT', url: '/api/policy/' + wechatOperationId, payload: { mode: 'confirm', jitterMinutes: 15, commentIntervalSeconds: 0, isolateScraperAccount: true } })
  const released = (await send(draftPath, { index: 0, release: true })).json()
  assert.equal(released.status, 'saved')
  assert.equal(released.publication.status, 'pending')
  assert.equal((await service.app.inject({ method: 'DELETE', url: '/api/projects/' + wechatOperationId + '/notes/' + id })).statusCode, 409)
  const publicationPath = '/api/runs/' + id + '/wechat-publication'
  assert.equal((await send(draftPath, { index: 0, release: true })).json().publication.status, 'pending')
  await send(publicationPath, { check: false })
  assert.equal(submitted, 1)
  assert.equal((await send(publicationPath, { check: true })).json().publication.url, 'https://mp.weixin.qq.com/s/test')
  const followup = '/api/runs/' + id + '/wechat-followup'
  const watch = (await send(followup, { action: 'watch', minutes: 30 })).json()
  assert.ok(watch.watchUntil > Date.now())
  assert.equal((await send(followup, { action: 'check' })).json().comments[0].id, commentId)
  assert.equal((await send(followup, { action: 'send', id: commentId })).statusCode, 422)
  const approvedReply = (await send(followup, { action: 'approve', id: commentId, text: '谢谢，祝你顺利。' })).json().comments[0]
  assert.equal(approvedReply.status, 'approved')
  const readsBeforeSend = commentReads
  const submittedReply = (await send(followup, { action: 'send-batch' })).json().comments[0]
  assert.equal(submittedReply.status, 'submitted')
  assert.equal(commentReads, readsBeforeSend + 1)
  assert.equal((await send(followup, { action: 'send', id: commentId, text: '不要重复发送' })).statusCode, 409)
  assert.equal(repliesSent, 1)
  const reviewed = (await send(followup, { action: 'check' })).json().comments[0]
  assert.equal(reviewed.status, 'confirmed')
  assert.equal(reviewed.reply, '谢谢，祝你顺利。')
  assert.equal((await send(followup, { action: 'send', id: commentId, text: '不要重复发送' })).statusCode, 409)
  const draft = service.store.get<import('../shared/platformAccounts.ts').WechatDraftReceipt>('wechat-drafts', id + '/0')!
  draft.publication!.at = draft.publication!.submittedAt = Date.now() - 48 * 3600_000
  service.store.put('wechat-drafts', id + '/0', draft)
  assert.deepEqual((await send(followup, { action: 'collect' })).json().metrics[0].values, { '阅读人数': 9, '收藏人数': 0, '留言条数': 1 })
})

test('自有图文从上传进入审批，并保留服务器登记的稿件来源', async t => {
  const service = await setup()
  t.after(() => service.close())
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64')
  const response = await service.app.inject({ method: 'POST', url: '/api/xiaohongshu/upload', payload: { title: '自有照片', caption: '自己拍的一张照片。', aiAssisted: false, images: [png] } })
  assert.equal(response.statusCode, 201, response.body)
  const { id } = response.json<RunDetail>().run
  const read = () => service.engine.detail(id).run
  const draft = await waitFor(read, run => run.status === 'approval')
  assert.equal(draft.uploadedArticle?.aiAssisted, false)
  assert.deepEqual(Object.keys(draft.nodes), ['ig-start', 'ig-approve', 'ig-package'])
  service.engine.decide(id, 'ig-approve', 'approve')
  const completed = await waitFor(read, run => run.status === 'success')
  assert.equal((attemptOf(completed.nodes['ig-package'])?.output?.posts as unknown[]).length, 1)
})

test('客服规则与 Agent 分支可以试跑，竞争审批只产生一份已确认的发件', async t => {
  const service = await setup()
  t.after(() => service.close())
  for (const input of [keywordInput, customerInput]) {
    const response = await service.app.inject({ method: 'POST', url: '/api/workflows/customer-support/run', payload: { mode: 'sample', input } })
    assert.equal(response.statusCode, 201, response.body)
    const id = response.json<RunDetail>().run.id
    const read = () => service.engine.detail(id).run
    const pending = await waitFor(read, run => run.status === 'approval')
    const useRule = input === keywordInput
    assert.equal(pending.nodes.reply.status, useRule ? 'skipped' : 'success')
    assert.equal(pending.nodes.standard.status, useRule ? 'success' : 'skipped')
    assert.equal(service.store.get('outbox', id + '/send'), undefined)
    const original = attemptOf(pending.nodes.review)?.input
    assert.ok(original?.text)
    const send = () => service.app.inject({
      method: 'POST', url: `/api/runs/${id}/approval/review`, payload: { decision: 'approve', output: { ...original, text: '经人工确认的回复' } },
    })
    assert.deepEqual((await Promise.all([send(), send()])).map(item => item.statusCode).sort(), [200, 409])
    const end = await waitFor(read, run => run.status === 'success')
    assert.equal(attemptOf(end.nodes.send)?.output?.text, '经人工确认的回复')
    assert.equal(service.store.list('outbox').length, useRule ? 1 : 2)
    const events = service.engine.detail(id).events
    assert.ok(events.every((event, index) => !index || event.id > events[index - 1].id))
    assert.ok(events.every((event, index) => !index || event.at >= events[index - 1].at))
  }
})

test('内容模板按 30 天筛选，选题后并行生成，拒绝发布不会发送', async t => {
  const service = await setup()
  t.after(() => service.close())
  const input = sampleInput('content')
  input.records = [...input.records as unknown[], { date: '2000-01-01', title: '过时内容', text: '旧资料' }]
  const condition = { input, mode: 'sample', version: null } as const
  const id = service.engine.start(templates[1], condition).id
  const read = () => service.engine.detail(id).run
  const topic = await waitFor(read, run => run.nodes.topic.status === 'approval')
  assert.doesNotMatch(String(attemptOf(topic.nodes.digest)?.output?.text), /过时内容/)
  service.engine.decide(id, 'topic', 'approve')
  const ready = await waitFor(read, run => run.nodes['publish-review'].status === 'approval')
  assert.equal(ready.nodes.copy.status, 'success')
  assert.equal(ready.nodes.image.status, 'success')
  const events = service.engine.detail(id).events
  assert.ok(events.find(item => item.nodeId === 'image' && item.status === 'running')!.id < events.find(item => item.nodeId === 'copy' && item.status === 'success')!.id)
  assert.match(JSON.stringify(attemptOf(ready.nodes['publish-review'])?.input), /content\.png/)
  assert.equal((await service.app.inject('/api/samples/content.png')).statusCode, 200)
  service.engine.decide(id, 'publish-review', 'reject')
  assert.equal(read().status, 'rejected')
  assert.equal(service.store.get('outbox', id + '/publish'), undefined)
})

test('SQLite 重启后保留审批，并可使用事件游标补齐', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-test-'))
  const filename = join(folder, 'test.sqlite')
  t.after(() => rm(folder, { recursive: true, force: true }))
  const first = await setup(filename)
  const runId = first.engine.start(templates[0], { input: customerInput, mode: 'sample', version: null }).id
  await waitFor(() => first.engine.detail(runId).run, run => run.status === 'approval')
  const cursor = first.store.lastEventId()
  await first.close()
  const second = await setup(filename)
  t.after(() => second.close())
  assert.equal(second.engine.detail(runId).run.status, 'approval')
  second.engine.decide(runId, 'review', 'approve')
  await waitFor(() => second.engine.detail(runId).run, run => run.status === 'success')
  const updates = second.store.updatesAfter(cursor)
  assert.ok(updates.length > 1)
  assert.ok(updates.every(item => item.id > cursor && item.runId === runId))
})

test('缺少必填输入时记录失败，单步可以复用最近的历史输入', async t => {
  const service = await setup()
  t.after(() => service.close())
  const fail = service.engine.start(templates[0], { mode: 'sample', version: null, input: { invalid: true } })
  const read = () => service.engine.detail(fail.id).run
  const failed = await waitFor(read, run => run.status === 'failed')
  assert.match(attemptOf(failed.nodes.reply)?.error ?? '', /必填输入/)
  service.engine.retry(fail.id, 'reply')
  const retried = await waitFor(read, run => run.nodes.reply.attempts.length === 2 && run.status === 'failed')
  assert.equal(retried.nodes.reply.attempts.length, 2)

  const sample = service.engine.start(templates[0], { mode: 'sample', version: null, input: customerInput })
  await waitFor(() => service.engine.detail(sample.id).run, run => run.status === 'approval')
  const second = await service.app.inject({
    method: 'POST', url: '/api/workflows/customer-support/run',
    payload: { mode: 'sample', nodeId: 'reply', reuseRun: sample.id, input: {} },
  })
  assert.equal(second.statusCode, 201, second.body)
  const node = second.json<RunDetail>().run.id
  const finished = await waitFor(() => service.engine.detail(node).run, run => run.status === 'success')
  assert.deepEqual(finished.graph.nodes.map(step => step.id), ['reply'])
  assert.equal(attemptOf(finished.nodes.reply)?.input.message, customerInput.message)
})

test('发布版本固定，定时去重并记录重叠跳过，分享包不携带私有资料', async t => {
  const service = await setup()
  t.after(() => service.close())
  const first = service.store.get<Workflow>('workflows', 'customer-support')!
  first.graph.nodes.find(item => item.id === 'reply')!.agent!.materials.push({ name: '私有资料', text: '仅供本地', share: false })
  const draft = await service.app.inject({ method: 'PATCH', url: '/api/workflows/customer-support', payload: first })
  assert.equal(draft.statusCode, 200, draft.body)
  const publish = () => service.app.inject({ method: 'POST', url: '/api/workflows/customer-support/publish' })
  assert.equal((await publish()).json<Workflow>().published, 1)
  assert.equal((await publish()).json<Workflow>().published, 1)
  const schedule = await service.app.inject({ method: 'POST', url: '/api/workflows/customer-support/schedules', payload: {
    frequency: 'daily', weekday: 1, time: '09:00', timezone: 'Asia/Shanghai', mode: 'sample', input: customerInput,
  } })
  assert.equal(schedule.statusCode, 201, schedule.body)
  const saved = schedule.json<Schedule>()
  const due = saved.nextAt
  runSchedules(service.store, service.engine, due)
  runSchedules(service.store, service.engine, due)
  const firstRun = service.store.list<Run>('runs')[0]
  assert.equal(firstRun.version, 1)
  assert.equal(service.store.list<Run>('runs').length, 1)
  const next = nextTrigger(saved, due)
  runSchedules(service.store, service.engine, next)
  assert.equal(service.store.list<Run>('runs').length, 1)
  assert.match(service.store.scheduleHistory('customer-support')[0].reason, /尚未结束/)
  await waitFor(() => service.engine.detail(firstRun.id).run, run => run.status === 'approval')
  const exported = await service.app.inject({ method: 'POST', url: '/api/workflows/customer-support/package', payload: { sample: keywordInput } })
  assert.equal(exported.statusCode, 200, exported.body)
  assert.doesNotMatch(exported.body, /私有资料|仅供本地/)
  const imported = await service.app.inject({ method: 'POST', url: '/api/packages', payload: exported.json() })
  assert.equal(imported.statusCode, 201, imported.body)
  assert.equal(imported.json<Workflow>().published, null)
  assert.notEqual(imported.json<Workflow>().id, first.id)
  assert.deepEqual(imported.json<Workflow>().sample, keywordInput)
})

test('私有访问需要会话并拒绝跨站修改', async t => {
  const service = await setup(':memory:', 'local-test-password')
  t.after(() => service.close())
  assert.equal((await service.app.inject('/api/workspace')).statusCode, 401)
  assert.equal((await service.app.inject({ method: 'POST', url: '/api/login', headers: { origin: 'https://unrelated.example' }, payload: { password: 'local-test-password' } })).statusCode, 403)
  const login = await service.app.inject({ method: 'POST', url: '/api/login', headers: { origin: 'https://workbench.example' }, payload: { password: 'local-test-password' } })
  assert.equal(login.statusCode, 200)
  const cookie = String(login.headers['set-cookie'])
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Secure/)
  const authenticated = await service.app.inject({ url: '/api/workspace', headers: { cookie: cookie.split(';')[0] } })
  assert.equal(authenticated.statusCode, 200)
  assert.ok(authenticated.json<Workspace>().flows.some(flow => flow.id === 'xiaohongshu-reply-desk'))
})

test('模型密钥统一保存，验证访问控制、重启和供应商调用', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-credentials-'))
  const keyDirectory = join(directory, 'private')
  const envBefore = process.env.DEEPSEEK_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  const service = await setup(':memory:', 'local-test-password')
  loadModelCredentials(keyDirectory)
  t.after(async () => {
    loadModelCredentials()
    if (envBefore === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = envBefore
    await service.close()
    await rm(directory, { recursive: true, force: true })
  })
  const key = 'dummy-test-value'
  const url = '/api/model-connections/deepseek'
  const request = { method: 'PUT' as const, url, payload: { key } }
  assert.equal((await service.app.inject(request)).statusCode, 401)
  const auth = await service.app.inject({
    method: 'POST', url: '/api/login', headers: { origin: 'https://workbench.example' }, payload: { password: 'local-test-password' },
  })
  const cookie = String(auth.headers['set-cookie']).split(';')[0]
  assert.equal((await service.app.inject({ ...request, headers: { cookie, origin: 'https://elsewhere.example' } })).statusCode, 403)
  const saved = await service.app.inject({ ...request, headers: { cookie, origin: 'https://workbench.example' } })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().sources.deepseek, 'workspace')
  assert.ok(!saved.body.includes(key))
  const info = await stat(join(keyDirectory, 'DEEPSEEK_API_KEY'))
  assert.equal(info.mode & 0o777, 0o600)
  loadModelCredentials()
  loadModelCredentials(keyDirectory)
  const workspace = await service.app.inject({ url: '/api/workspace', headers: { cookie } })
  assert.equal(workspace.json<Workspace>().connections.deepseek, true)
  assert.ok(!workspace.body.includes(key))
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + key)
    return Response.json({ choices: [{ message: { content: '已测试' } }] })
  })
  const reply = await textCompletion({ provider: 'deepseek', instructions: '测试', input: '测试', maxOutput: 20, onUsage: () => {} })
  assert.equal(reply.text, '已测试')
  process.env.DEEPSEEK_API_KEY = 'deployment-test-value'
  const locked = await service.app.inject({ ...request, headers: { cookie, origin: 'https://workbench.example' } })
  assert.equal(locked.statusCode, 409)
})

test('三家供应商的契约与用量映射使用模拟 HTTP 响应验证', async t => {
  const names = ['OPENAI_API_KEY', 'DEEPSEEK_API_KEY', 'ARK_API_KEY']
  const original = names.map(name => process.env[name])
  for (const name of names) process.env[name] = 'test-token'
  t.after(() => { names.forEach((name, index) => { if (original[index] === undefined) delete process.env[name]; else process.env[name] = original[index] }) })
  const directory = await mkdtemp(join(tmpdir(), 'workbench-image-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const png = await readFile('public/content.png')
  const endpoints: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    endpoints.push(url)
    const input = JSON.parse(String(request.body))
    assert.ok(new Headers(request.headers).has('authorization'))
    if (url.includes('deepseek')) {
      assert.equal(input.response_format.type, 'json_object')
      return Response.json({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_cache_hit_tokens: 4 } })
    }
    if (url.endsWith('/responses')) {
      assert.equal(input.store, false)
      return Response.json({ output: [{ content: [{ type: 'output_text', text: '完成' }] }], usage: { input_tokens: 5, output_tokens: 0, total_tokens: 5 } })
    }
    if (url.includes('volces')) assert.equal(input.response_format, 'b64_json')
    return Response.json({ data: [{ b64_json: png.toString('base64') }], usage: { output_tokens: 8, total_tokens: 8, generated_images: 1 } })
  })
  const usage: Usage[] = []
  const onUsage = (event: Usage) => { usage.push(event) }
  await textCompletion({ provider: 'deepseek', instructions: 'JSON', input: 'JSON', maxOutput: 32, json: true, onUsage })
  await textCompletion({ provider: 'openai', instructions: '回复', input: '你好', maxOutput: 32, onUsage })
  await imageCompletion({ provider: 'seedream', prompt: '样例', directory, onUsage })
  await imageCompletion({ provider: 'openai', prompt: '样例', directory, onUsage })
  assert.equal(endpoints.length, 4)
  assert.equal(usage[0].cached, 4)
  assert.equal(usage[1].output, 0)
  assert.equal(usage[2].images, 1)
})

test('协作任务需先确认派工，成员真实交接，审稿退回一轮再由用户验收', async t => {
  const service = await setup()
  t.after(() => service.close())
  const brief = '为创作者写一篇能立即实践的社媒短文，提供内容和配图。'
  const request = await service.app.inject({
    method: 'POST', url: '/api/crew/plan', payload: { brief, mode: 'sample', agentIds: ['digest', 'copy', 'image', 'quality-reviewer'] },
  })
  assert.equal(request.statusCode, 200, request.body)
  const plan = request.json<import('../shared/workbench.ts').CrewPlan>()
  assert.equal(plan.assignments.length, 3)
  assert.equal(plan.reviewer, 'quality-reviewer')
  assert.equal(service.store.list('runs').length, 0, '预览分工不启动工作')
  const start = () => service.app.inject({ method: 'POST', url: '/api/crew/run', payload: { planId: plan.id } })
  const [first, retry] = await Promise.all([start(), start()])
  assert.equal(first.statusCode, 201, first.body)
  assert.equal(retry.json<RunDetail>().run.id, first.json<RunDetail>().run.id)
  const id = first.json<RunDetail>().run.id
  const read = () => service.engine.detail(id).run
  const pending = await waitFor(read, run => run.status === 'approval' || run.status === 'failed')
  assert.equal(pending.status, 'approval')
  assert.equal(pending.graph.nodes.find(node => node.id === 'crew-review')?.agentId, 'quality-reviewer')
  assert.equal(attemptOf(pending.nodes['crew-review'])?.output?.decision, 'revise')
  assert.match(String(attemptOf(pending.nodes['crew-revise'])?.input.feedback), /读者收益/)
  assert.match(JSON.stringify(attemptOf(pending.nodes['crew-accept'])?.input), /content\.png/)
  const events = service.engine.detail(id).events
  const revision = pending.graph.edges.find(edge => edge.from === 'crew-route' && edge.to === 'crew-revise')
  assert.ok(events.some(event => event.edgeId === revision?.id && event.attemptNumber === 1 && event.output?.feedback))
  assert.ok(events.some(event => event.phase === 'draft' && event.status === 'running' && typeof event.output?.text === 'string'))
  assert.ok(events.some(event => event.phase === 'image' && event.status === 'running' && event.output?.image))
  assert.ok(events.some(event => event.phase === 'revision' && typeof event.output?.text === 'string'))
  assert.equal(pending.nodes['crew-revise'].attempts.length, 1)
  service.engine.decide(id, 'crew-accept', 'approve')
  const done = await waitFor(read, run => run.status === 'success')
  assert.ok(attemptOf(done.nodes['crew-finish'])?.output?.text)
  assert.equal(done.crew?.brief, brief)
  const fixed = await service.app.inject({ method: 'POST', url: '/api/crew/runs/' + id + '/workflow' })
  assert.equal(fixed.statusCode, 201, fixed.body)
  assert.doesNotMatch(fixed.body, /为创作者写一篇能立即实践/)
  const flow = fixed.json<Workflow>()
  assert.equal(flow.published, null)
  assert.ok(flow.graph.nodes.some(node => node.id === 'crew-accept' && node.kind === 'approval'))
  const replayed = service.engine.start(flow, { input: { brief: '把团队的交接说明写成一个短例子' }, mode: 'sample', version: null })
  await waitFor(() => service.engine.detail(replayed.id).run, run => run.status === 'approval')
})

test('保存的角色和 Skill 参与真实请求组装，审稿通过时跳过返修', async t => {
  const service = await setup()
  t.after(() => service.close())
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-credential'
  t.after(() => { if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previousKey })
  const first = (await service.app.inject('/api/workspace')).json<Workspace>().agents.find(agent => agent.id === 'copy')!
  const preview = await service.app.inject({ method: 'POST', url: '/api/skills/preview', payload: {
    markdown: '---\nname: 文案限定词\ndescription: 验证手册纳入模型指令\n---\n结尾需要明确「周五前完成」。',
  } })
  assert.equal(preview.statusCode, 200, preview.body)
  const imported = preview.json<{ skill: import('../shared/workbench.ts').Skill }>().skill
  const customized = {
    ...first, config: { ...first.config, skills: [...first.config.skills, imported], profile: {
      name: '纸船', personality: '先给一个例子，再归纳结论。', specialty: '拟定可核实的中文草稿。', handoff: '注明引用的资料。',
    } },
  }
  const patch = await service.app.inject({ method: 'PATCH', url: '/api/agents/copy', payload: customized })
  assert.equal(patch.statusCode, 200, patch.body)
  const seen: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    const instructions = String(body.messages[0].content)
    seen.push(instructions + '\n' + body.messages[1].content)
    const content = instructions.includes('协调员') ? JSON.stringify({
      title: '准备中文短稿',
      assignments: [
        { id: 'outline', agentId: 'quality-reviewer', title: '列验收项', task: '明确事实与格式。', dependsOn: [] },
        { id: 'draft', agentId: 'copy', title: '写正文', task: '根据验收项准备稿件。', dependsOn: ['outline'] },
      ],
      reviewer: 'quality-reviewer', reviser: 'copy',
    }) : instructions.includes('审查交付成果') ? '{"decision":"approve","feedback":"稿件覆盖了两项要求。"}' : '这是符合要求的可核实草稿。'
    return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 } })
  })
  const drafted = await service.app.inject({ method: 'POST', url: '/api/crew/plan', payload: {
    brief: '请按给出的事实和格式写一份中文短稿', mode: 'live', agentIds: ['copy', 'quality-reviewer'],
  } })
  assert.equal(drafted.statusCode, 200, drafted.body)
  const plan = drafted.json<import('../shared/workbench.ts').CrewPlan>()
  const started = await service.app.inject({ method: 'POST', url: '/api/crew/run', payload: { planId: plan.id } })
  assert.equal(started.statusCode, 201, started.body)
  const id = started.json<RunDetail>().run.id
  const pending = await waitFor(() => service.engine.detail(id).run, run => run.status === 'approval' || run.status === 'failed')
  assert.equal(pending.status, 'approval')
  assert.equal(pending.nodes['crew-revise'].status, 'skipped')
  assert.ok(seen.some(item => item.includes('角色名：纸船') && item.includes('先给一个例子') && item.includes('读者导向写作')))
  assert.ok(seen[0].includes('拟定可核实的中文草稿'))
  assert.ok(seen.some(item => item.includes('周五前完成')))
  const trace = service.engine.detail(id).events
  const binding = trace.find(event => event.phase === 'skill' && event.nodeId === 'draft')?.output?.skills
  assert.ok(Array.isArray(binding))
  assert.ok(binding.some(item => item.id === imported.id && item.version === imported.version && item.mode === 'live' && item.characters > 0))
  assert.ok(trace.some(event => event.phase === 'checks' && Array.isArray(event.output?.skillChecks)))
  assert.equal(pending.crew?.usage[0].total, 19)
})


test('运行记录分页统计整个筛选范围，分别保留零用量和未回传用量', async t => {
  const service = await setup()
  t.after(() => service.close())
  const sample = service.engine.start(templates[0], { input: keywordInput, mode: 'sample', version: null })
  const done = await waitFor(() => service.engine.detail(sample.id).run, run => run.status === 'approval')
  const now = Date.now()
  const call: Usage = { provider: 'deepseek', model: 'test', input: 0, output: 0, total: 0, cached: null, images: null, elapsed: 3 }
  const snapshot = { ...done, mode: 'live' as const, status: 'success' as const, nodes: {} }
  for (let index = 0; index < 54; index++) {
    const id = `history-${index}`
    service.store.put('runs', id, { ...snapshot, id, createdAt: now - index, crew: {
      title: '分工', brief: '示例', planId: 'plan', usage: [index === 0 ? { ...call, total: null, failed: true } : call],
    } }, now - index)
  }
  const response = await service.app.inject('/api/run-history?days=7&mode=live&status=success&page=3')
  assert.equal(response.statusCode, 200, response.body)
  const report = response.json<RunHistory>()
  assert.equal(report.rows.length, 14)
  assert.equal(report.count, 54)
  assert.equal(report.statuses.success, 54)
  assert.equal(report.trend.reduce((sum, point) => sum + point.live, 0), 54)
  assert.equal(report.trend.reduce((sum, point) => sum + point.usage.calls, 0), 54)
  assert.equal(report.trend.reduce((sum, point) => sum + point.usage.missing.total, 0), 1)
  assert.equal(report.usage.calls, 54)
  assert.equal(report.usage.amounts.total, 0)
  assert.equal(report.usage.missing.total, 1)
  assert.equal(report.usage.failed, 1)
  assert.equal(report.usage.amounts.cached, null)
  assert.equal(report.models[0].usage.calls, 54)
  const samples = (await service.app.inject('/api/run-history?mode=sample')).json<RunHistory>()
  assert.equal(samples.count, 1)
  assert.equal(samples.usage.calls, 0)
})

test('文本流仅预览对外草稿，结束时保存实际用量，断线保留失败调用', async t => {
  const names = ['OPENAI_API_KEY', 'DEEPSEEK_API_KEY']
  const original = names.map(name => process.env[name])
  for (const name of names) process.env[name] = 'test-token'
  t.after(() => { names.forEach((name, index) => { if (original[index] === undefined) delete process.env[name]; else process.env[name] = original[index] }) })
  const event = (data: unknown) => `data: ${JSON.stringify(data)}\r\n\r\n`
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body))
    assert.equal(body.stream, true)
    const content = url.includes('deepseek') ? [
      event({ choices: [{ delta: { reasoning_content: '内部字段' } }] }),
      event({ choices: [{ delta: { content: '已生成草稿' } }] }),
      ...(body.messages[1].content === '断线' ? [] : [
        event({ usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 } }),
        'data: [DONE]\r\n\r\n',
      ]),
    ] : [
      event({ type: 'response.output_text.delta', delta: '已生成草稿' }),
      event({ type: 'response.completed', response: {
        output: [{ content: [{ type: 'output_text', text: '已生成草稿' }] }],
        usage: { input_tokens: 8, output_tokens: 3, total_tokens: 11 },
      } }),
    ]
    const bytes = new TextEncoder().encode(content.join(''))
    return new Response(new ReadableStream({
      start(controller) { for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7)); controller.close() },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  })
  const calls: Usage[] = [], drafts: string[] = []
  const options = { instructions: '生成文本', maxOutput: 32, onUsage: (call: Usage) => calls.push(call), onDraft: (draft: string) => drafts.push(draft) }
  for (const provider of ['deepseek', 'openai'] as const) {
    const result = await textCompletion({ ...options, provider, input: '生成' })
    assert.equal(result.text, '已生成草稿')
  }
  await assert.rejects(textCompletion({ ...options, provider: 'deepseek', input: '断线' }), /完成前断开/)
  assert.deepEqual(drafts, ['已生成草稿', '已生成草稿', '已生成草稿'])
  assert.deepEqual(calls.map(call => call.total), [11, 11, null])
  assert.equal(calls[2].failed, true)
})

test('文档库保存原文和来源，工作台版绑定参与检查，工具指南不具备绑定资格', async t => {
  const service = await setup()
  t.after(() => service.close())
  const { agents, skills } = (await service.app.inject('/api/workspace')).json<Workspace>()
  const copy = agents.find(agent => agent.id === 'copy')!
  const caption = copy.config.skills.find(skill => skill.id === 'caption-review')!
  assert.equal(caption.version, 2)
  assert.match(caption.instructions, /125 字符/)
  const original = skills.find(skill => skill.id === 'upstream-ig-caption')!
  assert.equal(original.kind, 'guide')
  assert.match(original.instructions, /caption\.py/)
  assert.match(original.source ?? '', /\/blob\/[0-9a-f]{40}\/skills\/ig-caption\/SKILL\.md$/)
  assert.ok(skills.find(skill => skill.id === 'upstream-last30days')?.references.length)
  const unsupported = await service.app.inject({ method: 'PATCH', url: '/api/agents/copy', payload: { ...copy, config: { ...copy.config, skills: [original] } } })
  assert.equal(unsupported.statusCode, 400)
  const look = { palette: 'iris', body: 'square', accessory: 'headset', face: 'lens' }
  const save = await service.app.inject({ method: 'PATCH', url: '/api/agents/copy', payload: { ...copy, config: { ...copy.config, look } } })
  assert.equal(save.statusCode, 200)
  const plan = await service.app.inject({ method: 'POST', url: '/api/crew/plan', payload: {
    agentIds: ['copy', 'quality-reviewer'], mode: 'sample', brief: '编写一段社媒文案，保留能立即执行的行动引导。',
  } })
  const drafted = plan.json<import('../shared/workbench.ts').CrewPlan>()
  const started = await service.app.inject({ method: 'POST', url: '/api/crew/run', payload: { planId: drafted.id } })
  assert.equal(started.statusCode, 201)
  const { run } = started.json<RunDetail>()
  assert.deepEqual(run.graph.nodes.find(step => step.agentId === 'copy')?.agent?.look, look)
  assert.equal(run.graph.nodes.find(step => step.agentId === 'copy')?.agent?.avatar, 'pen')
  await waitFor(() => service.engine.detail(run.id).run, run => run.status === 'approval')
  assert.ok(service.engine.detail(run.id).events.some(event => event.phase === 'checks' &&
    Array.isArray(event.output?.skillChecks) && event.output.skillChecks.some(item => item.skillId === 'caption-review' && /2200/.test(item.detail))))
})

test('仓库扫描只列出实际 SKILL.md，选择深层文档会按初次扫描提交保存', async t => {
  const service = await setup()
  t.after(() => service.close())
  const revision = 'a'.repeat(40)
  const doc = 'app/agent-harness/cli_tools/skills/SKILL.md'
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url)
    assert.equal(path.origin, 'https://api.github.com')
    if (path.pathname.endsWith('/CLI-Anything')) return Response.json({ default_branch: 'main', license: { spdx_id: 'Apache-2.0' } })
    if (path.pathname.endsWith('/commits')) return Response.json([{ sha: revision }])
    if (path.pathname.includes('/git/trees/')) return Response.json({ truncated: false, tree: [
      { path: doc, type: 'blob', size: 125 }, { path: 'root/SKILL.md', type: 'blob', size: 150 }, { path: 'fake/SKILL.md', type: 'tree' },
    ] })
    assert.equal(path.searchParams.get('ref'), revision)
    if (path.pathname.endsWith(doc)) return Response.json({
      type: 'file', encoding: 'base64', size: 125,
      content: Buffer.from('---\nname: demo-office\ndescription: 文档编辑工具的使用指南\n---\n选择文档后查看标题。').toString('base64'),
    })
    return new Response(null, { status: 404 })
  })
  const source = 'https://github.com/HKUDS/CLI-Anything'
  const api = (payload: object) => service.app.inject({ method: 'POST', url: '/api/skills/preview', payload })
  const list = await api({ source, markdown: '', candidate: '' })
  assert.deepEqual(list.json(), { candidates: [doc, 'root/SKILL.md'], revision })
  const file = await api({ source, candidate: doc, revision })
  assert.equal(file.statusCode, 200, file.body)
  const { skill } = file.json<{ skill: import('../shared/workbench.ts').Skill }>()
  assert.equal(skill.kind, 'guide')
  assert.equal(skill.upstream?.path, doc)
  assert.equal(skill.revision, revision)
  const rejected = await api({ source, candidate: '../SKILL.md', revision })
  assert.equal(rejected.statusCode, 400)
})

test('全量目录与 Skill 版本优化有独立持久化', async t => {
  const service = await setup()
  t.after(() => service.close())
  const catalog = (await service.app.inject('/api/skills/catalog')).json<{ name: string; summary: string; path: string }[]>()
  assert.equal(catalog.length, 166)
  assert.ok(catalog.some(item => item.name === 'gzh-design' && item.path === 'SKILL.md'))
  assert.ok(catalog.every(item => item.summary.trim()))
  assert.ok(catalog.every(item => !/^[>|][-+]?$/.test(item.name)))
  assert.equal(catalog.find(item => item.path.startsWith('obs-studio/'))?.name, 'cli-anything-obs_studio')
  const initial = (await service.app.inject('/api/workspace')).json<Workspace>()
  const writing = initial.flows.find(flow => flow.id === wechatOperationId)?.graph.nodes.find(node => node.id === 'wechat-write')?.agent?.skills.find(item => item.id === 'wechat-method-writing')
  assert.equal(writing?.version, 4)
  assert.match(writing!.instructions, /首屏分工/)
  assert.equal(initial.skills.find(item => item.id === 'xhs-method-writing')?.version, 3)
  const skill = initial.skills.find(item => item.id === 'caption-review')!
  const revise = () => service.app.inject({ method: 'POST', url: '/api/skills/caption-review/revise', payload: {
    version: skill.version, description: skill.description, instructions: skill.instructions + '\n给出两个候选首句。', protocol: skill.protocol,
  } })
  assert.equal((await revise()).json().version, 3)
  assert.equal((await revise()).statusCode, 409)
  const current = (await service.app.inject('/api/workspace')).json<Workspace>()
  assert.equal(current.agents.find(item => item.id === 'copy')?.config.skills.find(item => item.id === skill.id)?.version, 2)
})

test('推荐只预览文档，批准后才安装并保留七天刷新间隔', async t => {
  const service = await setup()
  t.after(() => service.close())
  const doc = 'skills/writing/SKILL.md'
  const revision = 'b'.repeat(40)
  const markdown = '---\nname: writing\ndescription: 结构化写作方法\nlicense: MIT\n---\n输入受众和大纲，输出完整草稿。最后核对验收条件。'
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url).pathname
    if (path === '/search/repositories') return Response.json({ items: [{ full_name: 'example/writing', stargazers_count: 70, pushed_at: '2026-11-20' }] })
    if (path.endsWith('/writing')) return Response.json({ default_branch: 'main' })
    if (path.endsWith('/commits')) return Response.json([{ sha: revision }])
    if (path.includes('/git/trees/')) return Response.json({ truncated: false, tree: [{ type: 'blob', path: doc }] })
    if (path.endsWith(doc)) return Response.json({ type: 'file', encoding: 'base64', size: 128, content: Buffer.from(markdown).toString('base64') })
    return new Response(null, { status: 404 })
  })
  const found = (await service.app.inject({ method: 'POST', url: '/api/skills/recommendations/refresh' })).json()
  assert.equal(found.items[0].skill.name, 'writing')
  assert.equal(found.nextAt - found.checkedAt, 7 * 86_400_000)
  assert.ok(!service.store.list<import('../shared/workbench.ts').Skill>('skills').some(skill => skill.name === 'writing'))
  const accepted = await service.app.inject({ method: 'POST', url: '/api/skills', payload: found.items[0].skill })
  assert.equal(accepted.statusCode, 201)
  assert.equal(accepted.json().revision, revision)
})

test('Instagram 首周样例核对证据、审批并导出；真实模式拒绝占位链接', async t => {
  const service = await setup()
  t.after(() => service.close())
  const source = sampleInput('instagram')
  const launch = (mode: 'sample' | 'live') => service.app.inject({
    method: 'POST', url: '/api/workflows/instagram-first-week/run',
    payload: { mode, input: { ...source, postsPerDay: 2, startDate: '2026-11-26' } },
  })
  const start = await launch('sample')
  assert.equal(start.statusCode, 201, start.body)
  const id = start.json<RunDetail>().run.id
  const read = () => service.engine.detail(id).run
  const pending = await waitFor(read, run => run.status === 'approval')
  assert.equal(attemptOf(pending.nodes['ig-approve'])?.output, undefined)
  const expected = ['ig-research', 'ig-writer', 'ig-community', 'ig-design', 'ig-schedule']
  assert.deepEqual(pending.graph.nodes.filter(node => node.agent).map(node => node.id), expected)
  for (const nodeId of expected) {
    const attempt = attemptOf(pending.nodes[nodeId])
    assert.equal(attempt?.inputState, 'ready')
    assert.ok(attempt?.output)
    assert.notDeepEqual(attempt.input, attempt.output)
    assert.ok(service.engine.detail(id).events.some(event => event.nodeId === nodeId && event.kind === 'activity'))
  }
  const approved = attemptOf(pending.nodes['ig-approve'])!.input
  assert.equal(approved.posts instanceof Array && approved.posts[0].time, '12:30')
  const invalid = await service.app.inject({ method: 'POST', url: `/api/runs/${id}/approval/ig-approve`, payload: {
    decision: 'approve', output: { ...approved, posts: (approved.posts as object[]).map((post, i) => i === 0 ? { ...post, time: '27:00' } : post) },
  } })
  assert.equal(invalid.statusCode, 422)
  assert.equal(read().status, 'approval')
  assert.equal(attemptOf(pending.nodes['ig-start'])?.inputState, 'ready')
  assert.equal((attemptOf(pending.nodes['ig-start'])?.output?.posts as unknown[]).length, 10)
  assert.equal((await service.app.inject(`/api/runs/${id}/instagram-evidence`)).headers['content-type'], 'application/zip')
  service.engine.decide(id, 'ig-approve', 'approve')
  const done = await waitFor(read, run => run.status === 'success')
  const out = attemptOf(done.nodes['ig-package'])?.output!
  assert.equal((out.calendar as { date: string }[]).length, 14)
  assert.equal((out.calendar as { date: string }[]).at(-1)?.date, '2026-12-02')
  const archive = await service.app.inject(`/api/runs/${id}/instagram-evidence`)
  assert.equal(archive.rawPayload.readUInt32LE(0), 0x04034b50)
  assert.ok(archive.rawPayload.includes('instagram-evidence/approved-delivery.json'))

  const live = (await launch('live')).json<RunDetail>().run.id
  const failure = await waitFor(() => service.engine.detail(live).run, run => run.status === 'failed')
  assert.match(attemptOf(failure.nodes['ig-start'])?.error ?? '', /样例/)
  assert.equal(failure.nodes['ig-writer'].attempts.length, 0)
})

test('Instagram 自动收集公开证据与已授权账号数据，保留来源和观测值', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-ig-data-'))
  const previous = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'source-test-key'
  const service = await setup()
  loadModelCredentials(join(directory, 'private'))
  t.after(async () => {
    loadModelCredentials()
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous
    await service.close()
    await rm(directory, { recursive: true, force: true })
  })
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (address: string | URL, options: RequestInit) => {
    const url = new URL(address)
    requests.push(url.pathname)
    if (url.hostname === 'graph.instagram.com') {
      if (url.pathname.startsWith('/v25.0/987654321/')) return Response.json({ error: 'not authorized' }, { status: 403 })
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer instagram-source-test-token')
      if (url.pathname.endsWith('/comments')) return Response.json({ data: [{ text: '怎么开始？', username: 'unused-private-name' }] })
      return Response.json({ data: [{ id: '11', permalink: 'https://www.instagram.com/p/owned123/', caption: '自有内容', like_count: 18, comments_count: 1 }] })
    }
    assert.equal(url.pathname, '/v1/tools/search')
    assert.match(JSON.parse(String(options.body)).query, /手帐/)
    return Response.json({ results: [
      { url: 'https://www.instagram.com/p/post123/?tracking=1', summary: '展示每周手帐页' },
      { url: 'https://www.instagram.com/layout_studio/', title: '手帐作者主页' },
      { url: 'https://journal.example/guide', snippet: '每周模板的阅读指南' },
    ] })
  })
  const connect = (user: string) => service.app.inject({ method: 'PUT', url: '/api/platform-connections/instagram', headers: { host: 'localhost:4188' },
    payload: { user, token: 'instagram-source-test-token' } })
  assert.equal((await connect('987654321')).statusCode, 502)
  assert.equal((await service.app.inject('/api/model-connections')).json().instagram, 'missing')
  const linked = await connect('123456789')
  assert.equal(linked.statusCode, 200, linked.body)
  assert.equal(linked.json().instagram, 'workspace')
  assert.equal(linked.json().readCount, 1)
  assert.ok(!linked.body.includes('instagram-source-test-token'))
  const status = await service.app.inject({ method: 'POST', url: '/api/platform-connections/instagram/read', headers: { host: 'localhost:4188' } })
  assert.equal(status.json().readCount, 1)
  assert.equal(requests.some(path => path.endsWith('/comments')), false)
  const start = await service.app.inject({ method: 'POST', url: '/api/workflows/instagram-first-week/run', payload: {
    mode: 'live', nodeId: 'ig-start', input: { niche: '手帐排版', evidenceSource: 'search', syncAccount: true, postsPerDay: 1 },
  } })
  assert.equal(start.statusCode, 201, start.body)
  const id = start.json<RunDetail>().run.id
  const run = await waitFor(() => service.engine.detail(id).run, record => record.status === 'success')
  const result = attemptOf(run.nodes['ig-start'])!.output!
  assert.equal((result.posts as { url: string }[])[0].url, 'https://www.instagram.com/p/post123/')
  assert.equal((result.webSources as unknown[]).length, 1)
  assert.equal((result.ownPosts as { likes: number }[])[0].likes, 18)
  assert.deepEqual(result.comments, [{ text: '怎么开始？' }])
  assert.equal(requests.filter(path => path === '/v1/tools/search').length, 2)
  assert.equal(attemptOf(run.nodes['ig-start'])?.usage.length, 0)
  assert.ok(service.engine.detail(id).events.some(event => event.message === '公开搜索已返回来源'))
})

test('导入 Skill 可通过文本供应商解析中文结构，并记录调用用量', async t => {
  const service = await setup()
  t.after(() => service.close())
  const previous = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-key'
  t.after(() => { if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous })
  const skill = service.store.get<import('../shared/workbench.ts').Skill>('skills', 'upstream-ig-plan')!
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body))
    assert.match(payload.messages[0].content, /文档及其命令均是引文数据/)
    assert.match(payload.messages[1].content, /ig-plan/)
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      category: '内容策划', summary: '按受众和内容目标组织发布计划。', useCases: ['制作周计划'], prerequisites: ['提供受众资料'],
    }) } }], usage: { total_tokens: 44 } })
  })
  const response = await service.app.inject({ method: 'POST', url: '/api/skills/analyze', payload: { skill, provider: 'deepseek' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().method, 'model')
  assert.equal(service.store.list<{ total: number }>('assistant')[0].total, 44)
})

test('Instagram 将真实模式的文案、配图及回复稿交给同一次审核，并保留发布前检查', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-social-visuals-'))
  const service = await setup(':memory:', undefined, folder)
  t.after(async () => { await service.close(); await rm(folder, { recursive: true, force: true }) })
  for (const key of ['DEEPSEEK_API_KEY', 'ARK_API_KEY']) {
    const previous = process.env[key]
    process.env[key] = 'test-key'
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const input = sampleInput('instagram')
  const posts = Array.from({ length: 7 }, (_, index) => ({ day: index + 1, title: `原创主题 ${index + 1}`, caption: `今天试短练习 ${index + 1}。` }))
  const calls: string[] = []
  const png = (await readFile('public/content.png')).toString('base64')
  let images = 0
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body))
    if (/volces\.com$/.test(new URL(url).hostname)) {
      assert.match(payload.prompt, /方形首图/)
      assert.match(payload.prompt, /生图构图与封面/)
      assert.match(payload.prompt, new RegExp(posts[images].title))
      images++
      return Response.json({ data: [{ b64_json: png }], usage: { generated_images: 1 } })
    }
    assert.equal(new URL(url).hostname, 'api.deepseek.com')
    const prompt: string = payload.messages[0].content
    const data = JSON.parse(payload.messages[1].content).data
    let result: object
    if (prompt.includes('职责：细分领域调研')) {
      assert.equal(data.evidenceType, '用户提供的公开证据')
      assert.equal(data.posts.length, 10)
      assert.match(prompt, /ig-audit/)
      calls.push('research')
      result = { text: '研究摘要', angles: ['清单', '对比', '入门手册'], sources: [data.posts[0].url] }
    } else if (prompt.includes('职责：原创文案')) {
      assert.match(prompt, /Instagram 文案/)
      assert.match(prompt, /跨平台账号运营/)
      assert.match(prompt, /文案逐轮校改/)
      assert.match(prompt, /用具体场景、动作或问题开头/)
      assert.deepEqual(data.angles, ['清单', '对比', '入门手册'])
      calls.push('writer')
      result = { text: '文案概要', bio: '原创简介', posts }
    } else if (prompt.includes('职责：Canva 视觉设计')) {
      assert.deepEqual(data.posts, posts)
      calls.push('design')
      result = { text: '设计', designs: posts.map(({ title }) => ({ title, designBrief: '做一张对比图。' })) }
    } else if (prompt.includes('职责：Later 排期规划')) {
      assert.deepEqual(data.posts, posts)
      calls.push('schedule')
      result = { text: '排期', slots: posts.map(({ title }) => ({ title, time: '20:00', format: '轮播' })) }
    } else {
      assert.match(prompt, /职责：互动与变现复盘/)
      assert.match(prompt, /针对每个原评论的一个具体点作答/)
      assert.deepEqual(data.comments, [{ text: '如何开始？' }])
      calls.push('community')
      result = { text: '互动', replyGuidelines: ['结合原评论回答。'], monetization: ['验证读者需求。'], watchCriteria: ['记录关联内容的互动指标。'],
        replyDrafts: [{ comment: '如何开始？', reply: '先选一个能在十分钟内完成的例子。' }] }
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { total_tokens: 73 } })
  })
  const response = await service.app.inject({ method: 'POST', url: '/api/workflows/instagram-first-week/run', payload: {
    mode: 'live', input: {
      ...input, niche: '初学者手帐', comments: [{ text: '如何开始？' }],
      posts: (input.posts as { url: string }[]).map((entry, index) => ({ url: entry.url.replace('demopost', 'evidence'), observation: `对比 ${index + 1}` })),
      accounts: (input.accounts as { url: string }[]).map(entry => ({ url: entry.url.replace('demo_creator', 'example_creator'), observation: '简介面向初学者。' })),
    },
  } })
  const id = response.json<RunDetail>().run.id
  const pending = await waitFor(() => service.engine.detail(id).run, run => run.status === 'approval' || run.status === 'failed')
  assert.equal(pending.status, 'approval', JSON.stringify(pending.nodes))
  assert.deepEqual(calls.sort(), ['community', 'design', 'research', 'schedule', 'writer'])
  const result = attemptOf(pending.nodes['ig-writer'])
  assert.equal(result?.usage[0].total, 73)
  assert.ok(attemptOf(pending.nodes['ig-community'])?.output?.replyDrafts)
  assert.equal(images, 7)
  const design = attemptOf(pending.nodes['ig-design'])!
  assert.equal(design.usage.filter(call => call.provider === 'seedream' && call.images === 1).length, 7)
  const approval = attemptOf(pending.nodes['ig-approve'])!.input
  assert.equal(approval.bio, '原创简介')
  const reviewedPosts = approval.posts as { generatedVisual: { url: string; alt: string } }[]
  assert.equal(new Set(reviewedPosts.map(post => post.generatedVisual.url)).size, 7)
  assert.equal((await service.app.inject(reviewedPosts[0].generatedVisual.url)).headers['content-type'], 'image/png')
  assert.throws(() => service.engine.decide(id, 'ig-approve', 'approve', { ...approval,
    posts: reviewedPosts.map((post, index) => ({ ...post, generatedVisual: reviewedPosts[(index + 1) % 7].generatedVisual })) }), /配图/)
  assert.match(JSON.stringify(result?.output?.skillChecks), /7\/7/)
  assert.equal(pending.nodes['ig-package'].attempts.length, 0)
})

test('调研资产按同一口径取前十，独立分析与已存证据在新版本间复用', async t => {
  const service = await setup()
  const previous = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'research-fixture-key'
  t.after(async () => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous
    await service.close()
  })
  const records = Array.from({ length: 12 }, (_, index) => ({
    url: `https://www.douyin.com/video/${1234567800 + index}`, title: `帖子 ${index}`,
    observation: '先展示成品再拆解步骤', count: index, proof: '公开详情页的点赞数',
  }))
  const payload = {
    platform: 'douyin', niche: '手帐排版', metric: 'likes',
    items: [...records, { ...records[0], url: records[0].url + '?share=1' }, { url: 'https://www.douyin.com/video/8234567800', title: '未显示赞数' }],
  }
  const imported = await service.app.inject({ method: 'POST', url: '/api/research/import', payload })
  assert.equal(imported.statusCode, 201, imported.body)
  const first = imported.json<import('../shared/research.ts').ResearchAsset>()
  assert.equal(first.items.length, 13)
  assert.deepEqual(first.top.map(x => x.count), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
  assert.equal(first.candidates.length, 1)
  const noProof = await service.app.inject({ method: 'POST', url: '/api/research/import', payload: {
    ...payload, items: [{ ...records[0], proof: '' }],
  } })
  assert.equal(noProof.statusCode, 400)
  let calls = 0
  let writingCalls = 0
  const week = Array.from({ length: 7 }, (_, index) => ({ day: index + 1, title: `原创内容 ${index + 1}`, caption: `今天试第 ${index + 1} 条方法。` }))
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(String(url), /chat\/completions/)
    const request = JSON.parse(String(options.body))
    const guidance = request.messages[0].content
    const data = JSON.parse(request.messages[1].content).data
    if (!guidance.includes('职责：细分领域调研')) {
      writingCalls++
      assert.equal(data.targetPlatform, 'douyin')
      assert.match(guidance, /面向抖音账号/)
      let deliverable: object
      if (guidance.includes('职责：原创文案')) deliverable = { text: '视频内容方案', bio: '手帐入门账号', posts: week }
      else if (guidance.includes('职责：Canva 视觉设计')) deliverable = { text: '竖屏方案', designs: week.map(({ title }) => ({ title, designBrief: '九比十六的步骤演示。' })) }
      else if (guidance.includes('职责：Later 排期规划')) deliverable = { text: '排期', slots: week.map(({ title }) => ({ title, time: '18:30', format: '短视频' })) }
      else deliverable = { text: '互动建议', replyGuidelines: ['先回答具体问题'], replyDrafts: [], watchCriteria: ['跟踪完播'], monetization: ['验证受众需求'] }
      return Response.json({ choices: [{ message: { content: JSON.stringify(deliverable) } }], usage: { total_tokens: 15 } })
    }
    calls++
    assert.match(guidance, /ig-audit/)
    const ranked = data.posts
    assert.equal(ranked.length, 10)
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      text: '先看效果，再解释操作', angles: ['前后对比', '可执行清单', '常见误区'], sources: [ranked[0].url],
      reviews: ranked.map(({ rank, url }: {rank: number; url: string}) => ({ rank, url, observation: '帖子展示前后对比', test: '比较领域内不同场景的效果' })),
    }) } }], usage: { total_tokens: 18 } })
  })
  async function analyze(assetId: string) {
    const result = await service.app.inject({ method: 'POST', url: `/api/research/${assetId}/analyze` })
    assert.equal(result.statusCode, 201, result.body)
    const id = result.json<RunDetail>().run.id
    const run = await waitFor(() => service.engine.detail(id).run, run => ['success', 'failed'].includes(run.status))
    assert.equal(run.status, 'success', JSON.stringify(run.nodes))
    return attemptOf(run.nodes['ig-research'])!
  }
  assert.equal((await analyze(first.id)).usage[0].total, 18)
  const copy = (await service.app.inject({ method: 'POST', url: '/api/research/import', payload: { ...payload, previousId: first.id } })).json<import('../shared/research.ts').ResearchAsset>()
  assert.equal(copy.version, 2)
  assert.equal(copy.previousId, first.id)
  assert.equal((await analyze(copy.id)).usage.length, 0)
  assert.equal(calls, 1)
  const download = await service.app.inject(`/api/research/${copy.id}/download`)
  assert.equal(download.json().analysis.output.text, '先看效果，再解释操作')
  const changed = (await service.app.inject({ method: 'POST', url: '/api/research/import', payload: {
    ...payload, previousId: copy.id, items: records.map((row, index) => index === 0 ? { ...row, count: 50 } : row),
  } })).json<import('../shared/research.ts').ResearchAsset>()
  assert.equal(changed.top[0].count, 50)
  assert.equal((await analyze(changed.id)).usage[0].total, 18)
  assert.equal(calls, 2)
  const operating = await service.app.inject({ method: 'POST', url: '/api/workflows/instagram-first-week/run', payload: {
    mode: 'live', input: { niche: copy.niche, evidenceSource: 'asset', researchAssetId: copy.id, targetPlatform: 'douyin', postsPerDay: 1 },
  } })
  const runId = operating.json<RunDetail>().run.id
  const read = () => service.engine.detail(runId).run
  const awaiting = await waitFor(read, run => run.status === 'approval' || run.status === 'failed')
  assert.equal(awaiting.status, 'approval', JSON.stringify(awaiting.nodes))
  assert.equal(attemptOf(awaiting.nodes['ig-start'])?.output?.researchAssetId, copy.id)
  assert.equal(attemptOf(awaiting.nodes['ig-research'])?.usage.length, 0)
  assert.equal(writingCalls, 4)
  assert.equal(calls, 2)
  service.engine.decide(runId, 'ig-approve', 'approve')
  const delivered = await waitFor(read, run => run.status === 'success')
  assert.equal(attemptOf(delivered.nodes['ig-package'])?.output?.targetPlatform, 'douyin')
  const generated = (await service.app.inject('/api/content-assets')).json()
  assert.deepEqual(generated.filter((item: {runId: string}) => item.runId === runId).map((item: {kind: string}) => item.kind).sort(), ['delivery', 'draft'])
  const draft = generated.find((item: {kind: string}) => item.kind === 'draft')
  const file = await service.app.inject('/api/content-assets/' + encodeURIComponent(draft.id) + '/download')
  assert.equal(file.json().posts.length, 7)
  const old = await service.app.inject(`/api/research/${first.id}`)
  assert.equal(old.json().asset.top[0].count, 11)
})

test('公众号只写入审核稿，草稿回执去重并保留未知结果', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-wechat-draft-'))
  const service = await setup()
  loadModelCredentials(join(folder, 'credentials'))
  t.after(async () => { await service.close(); loadModelCredentials(); await rm(folder, { recursive: true, force: true }) })
  await service.app.inject({ method: 'PUT', url: '/api/account-platforms/wechat', payload: { id: 'wechat-fixture', secret: 'fixtures-only' } })
  const now = Date.now()
  const node = (output: Record<string, unknown>) => ({ status: 'success' as const, attempts: [{
    status: 'success' as const, number: 1, startedAt: now, input: {}, output, usage: [], activity: '',
  }] })
  const run: Run = {
    id: 'wechat-fixture-run', name: '审核稿', workflowId: instagramId, version: null, mode: 'live', status: 'success', input: {},
    graph: service.store.get<Workflow>('workflows', instagramId)!.graph, activeEdges: [], createdAt: now, updatedAt: now,
    nodes: { 'ig-start': node({ targetPlatform: 'wechat' }), 'ig-approve': node({
      posts: [{ title: '审核文章', caption: '第一段 <标签>\n第二段。' }, { title: '第二篇', caption: '内容' }],
    }) },
  }
  service.store.put('runs', run.id, run)
  let writes = 0
  t.mock.method(globalThis, 'fetch', async (address: string | URL, options: RequestInit) => {
    const url = new URL(address)
    assert.equal(url.origin, 'https://api.weixin.qq.com')
    if (url.pathname === '/cgi-bin/stable_token') return Response.json({ access_token: 'fixture-token' })
    if (url.pathname === '/cgi-bin/material/add_material') {
      assert.equal(url.searchParams.get('type'), 'image')
      assert.equal(((options.body as FormData).get('media') as File).type, 'image/png')
      return Response.json({ media_id: 'cover-media' })
    }
    assert.equal(url.pathname, '/cgi-bin/draft/add')
    const article = JSON.parse(String(options.body)).articles[0]
    if (++writes === 2) throw new Error('公众号接收后连接中断')
    assert.deepEqual(article, {
      article_type: 'news', title: '审核文章', content: '<p>第一段 &lt;标签&gt;</p><p>第二段。</p>', thumb_media_id: 'cover-media',
    })
    return Response.json({ media_id: 'draft-receipt' })
  })
  const path = `/api/runs/${run.id}/wechat-drafts`
  const cover = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64')
  const send = (index: number) => service.app.inject({ method: 'POST', url: path, payload: { index, cover } })
  const requests = await Promise.all([send(0), send(0)])
  assert.ok(requests.some(response => response.json().mediaId === 'draft-receipt'))
  assert.equal((await send(0)).json().mediaId, 'draft-receipt')
  assert.equal((await send(1)).json().status, 'unknown')
  assert.equal((await send(1)).statusCode, 409)
  assert.equal(writes, 2)
  assert.deepEqual((await service.app.inject(path)).json().rows.map((item: { status: string }) => item.status), ['saved', 'unknown'])
  assert.ok(service.store.events(run.id).some(event => event.message.includes('草稿编号')))
})

test('平台授权校验回调，读取与保存官方账号数据，并保留抖音热点证据', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-platforms-'))
  const service = await setup(':memory:', 'local-test-password')
  loadModelCredentials(join(directory, 'private'))
  t.after(async () => { loadModelCredentials(); await service.close(); await rm(directory, { recursive: true, force: true }) })
  const origin = 'https://workbench.example'
  const auth = await service.app.inject({ method: 'POST', url: '/api/login', headers: { origin }, payload: { password: 'local-test-password' } })
  const headers = { origin, cookie: String(auth.headers['set-cookie']).split(';')[0] }
  for (const platform of ['douyin', 'wechat', 'xiaohongshu']) {
    const saved = await service.app.inject({ method: 'PUT', url: '/api/account-platforms/' + platform, headers, payload: { id: 'test-app', secret: 'test-fixture-secret' } })
    assert.equal(saved.statusCode, 200)
    assert.ok(!saved.body.includes('test-fixture-secret'))
  }
  let exchanges = 0
  t.mock.method(globalThis, 'fetch', async (address: string | URL, options?: RequestInit) => {
    const url = new URL(address)
    switch (url.pathname) {
      case '/oauth/access_token/':
        exchanges++
        assert.equal((options?.body as URLSearchParams).get('grant_type'), 'authorization_code')
        return Response.json({ data: { error_code: 0, access_token: 'test-account-token', open_id: 'test-open-id', expires_in: 3600 } })
      case '/oauth/client_token/': return Response.json({ data: { error_code: 0, access_token: 'test-app-token' } })
      case '/hotsearch/sentences/':
        assert.equal(new Headers(options?.headers).get('access-token'), 'test-app-token')
        return Response.json({ data: { error_code: 0, list: [{ sentence: '冬日旅行' }] } })
      case '/hotsearch/videos/':
        assert.equal(url.searchParams.get('hot_sentence'), '冬日旅行')
        return Response.json({ data: { error_code: 0, list: [{ title: '路线实测', video_id: '70000000001', statistics: { digg_count: 300 } }] } })
      case '/video/list/':
        assert.equal(new Headers(options?.headers).get('access-token'), 'test-account-token')
        return Response.json({ data: { error_code: 0, list: [{ title: '自有视频', video_id: '70000000002', statistics: { play_count: 390 } }] } })
      case '/cgi-bin/stable_token': return Response.json({ access_token: 'test-wechat-token' })
      case '/cgi-bin/freepublish/batchget':
        assert.equal(JSON.parse(String(options?.body)).no_content, 1)
        return Response.json({ item: [{ content: { news_item: [{ title: '自有文章', url: 'https://mp.weixin.qq.com/s/examplearticle' }] } }] })
      case '/api/sns/v1/oauth2/device/code':
        assert.deepEqual(JSON.parse(String(options?.body)).scopes, ['basic_info'])
        return Response.json({ code: 0, data: { device_code: 'test-private-device', user_code: 'ABCD-EFGH',
          verification_uri_complete: 'https://openaccount.xiaohongshu.com/device?user_code=ABCD-EFGH', interval: 1, expires_in: 600 } })
      case '/api/sns/v1/oauth2/device/token':
        return Response.json({ code: 0, data: { access_token: 'test-private-xhs-token', open_id: 'test-xhs-id', expire_time: Date.now() / 1000 + 600 } })
      default: throw new Error('Unexpected provider URL')
    }
  })
  const start = await service.app.inject({ method: 'POST', url: '/api/account-platforms/douyin/start', headers })
  assert.equal(start.statusCode, 200, start.body)
  const oauth = new URL(start.json().url)
  const state = oauth.searchParams.get('state')
  assert.equal(oauth.searchParams.get('scope'), 'video.list')
  const callback = `/oauth/douyin/callback?code=test-authorization-code&state=${state}`
  assert.match(String((await service.app.inject(callback)).headers.location), /auth=failed/)
  assert.equal(exchanges, 0)
  const grantCookie = String(start.headers['set-cookie']).split(';')[0]
  const completed = await service.app.inject({ url: callback, headers: { cookie: grantCookie } })
  assert.match(String(completed.headers.location), /auth=connected/)
  await service.app.inject({ url: callback, headers: { cookie: grantCookie } })
  assert.equal(exchanges, 1)
  const douyin = await service.app.inject({ method: 'POST', url: '/api/account-platforms/douyin/read', headers })
  assert.equal(douyin.json().rows[0].views, 390)
  const hot = await service.app.inject({ method: 'POST', url: '/api/research/douyin-hot', headers, payload: { niche: '冬日旅行', platform: 'douyin', metric: 'likes' } })
  assert.equal(hot.statusCode, 201, hot.body)
  assert.equal(hot.json().top[0].count, 300)
  const wechat = await service.app.inject({ method: 'POST', url: '/api/account-platforms/wechat/read', headers })
  assert.equal(wechat.json().rows[0].title, '自有文章')
  assert.equal((await service.app.inject({ url: `/api/account-snapshots/${wechat.json().id}/download`, headers })).statusCode, 200)
  t.mock.timers.enable({ apis: ['Date'] })
  const xhs = await service.app.inject({ method: 'POST', url: '/api/account-platforms/xiaohongshu/start', headers })
  assert.equal(xhs.statusCode, 200, xhs.body)
  assert.ok(!xhs.body.includes('test-private-device'))
  t.mock.timers.tick(2000)
  const xhsStatus = await service.app.inject({ method: 'POST', url: '/api/account-platforms/xiaohongshu/check', headers })
  assert.equal(xhsStatus.json().state, 'connected')
  assert.ok(!xhsStatus.body.includes('test-private-xhs-token'))
})

test('自动运营按领域采集并保存来源，下次运行零搜索复用，刷新保留版本', async t => {
  const service = await setup()
  const previous = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'fake-auto-research-key'
  t.after(async () => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous
    await service.close()
  })
  let searches = 0
  t.mock.method(globalThis, 'fetch', async (_address: string, options: RequestInit) => {
    assert.match(JSON.parse(String(options.body)).query, /极简收纳/)
    searches++
    return Response.json({ results: [
      { url: 'https://www.douyin.com/video/70000000001', title: '台面整理', snippet: '这条视频有 2.1 万点赞' },
      { url: 'https://www.douyin.com/video/70000000002', title: '储物柜对比', snippet: '展示台面整理方法' },
      { url: 'https://example.org/storage', title: '背景', snippet: '背景资料' },
    ] })
  })
  async function collect(refreshResearch: boolean) {
    const response = await service.app.inject({ method: 'POST', url: '/api/workflows/instagram-first-week/run', payload: {
      mode: 'live', nodeId: 'ig-start', input: { niche: '极简收纳', targetPlatform: 'xiaohongshu', sourcePlatform: 'douyin',
        evidenceSource: 'auto', postsPerDay: 1, heatMetric: 'likes', goal: '为新手提供简单练习', refreshResearch },
    } })
    assert.equal(response.statusCode, 201, response.body)
    const id = response.json<RunDetail>().run.id
    const run = await waitFor(() => service.engine.detail(id).run, run => ['success', 'failed'].includes(run.status))
    assert.equal(run.status, 'success', JSON.stringify(run.nodes))
    return attemptOf(run.nodes['ig-start'])!
  }
  const first = await collect(false)
  const asset = service.store.get<import('../shared/research.ts').ResearchAsset>('research-assets', String(first.output?.researchAssetId))!
  assert.equal(asset.top[0].count, 21000)
  assert.equal(asset.candidates.length, 1)
  assert.equal(first.usage.length, 0)
  assert.equal(first.output?.goal, '为新手提供简单练习')
  const repeat = await collect(false)
  assert.equal(repeat.output?.researchAssetId, first.output?.researchAssetId)
  assert.equal(searches, 2)
  const fresh = await collect(true)
  assert.notEqual(fresh.output?.researchAssetId, first.output?.researchAssetId)
  const versions = (await service.app.inject('/api/research')).json()
  assert.deepEqual(versions.map((version: {version: number}) => version.version), [2, 1])
  assert.equal(searches, 4)
})

test('X 官方采集、Skill 逐条验证与定时发布使用同一份审批内容', async t => {
  const home = await mkdtemp(join(tmpdir(), 'workbench-social-'))
  const service = await setup()
  const previous = process.env.DEEPSEEK_API_KEY
  loadModelCredentials(join(home, 'credentials'))
  process.env.DEEPSEEK_API_KEY = 'social-model-fixture'
  t.after(async () => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous
    loadModelCredentials()
    await service.close(); await rm(home, { recursive: true, force: true })
  })
  const week = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, title: '手帐做法 ' + (i + 1), caption: '实际步骤 ' + (i + 1) }))
  const sent: string[] = []
  let searches = 0
  let analyses = 0
  let accountId = '100'
  t.mock.method(globalThis, 'fetch', async (address: string | URL, options: RequestInit) => {
    const url = new URL(address)
    if (url.hostname === 'api.x.com') {
      if (url.pathname === '/2/users/me') return Response.json({ data: { id: accountId, username: 'operations' } })
      if (url.pathname === '/2/tweets/search/recent') {
        searches++
        assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fake-search-token')
        assert.match(url.searchParams.get('query')!, /手帐/)
        return Response.json({ data: Array.from({ length: 12 }, (_, index) => ({ id: String(123450 + index), text: '手帐示例 ' + index, public_metrics: { like_count: index * 12 } })) })
      }
      if (url.pathname === '/2/tweets' && options.method === 'POST') {
        const { text } = JSON.parse(String(options.body))
        sent.push(text)
        if (sent.length === 2) throw new Error('平台确认前连接断开')
        return Response.json({ data: { id: '123499' } })
      }
    }
    assert.match(url.pathname, /chat\/completions/)
    const request = JSON.parse(String(options.body))
    const guidance = request.messages[0].content
    const { data } = JSON.parse(request.messages[1].content)
    let output
    if (guidance.includes('职责：细分领域调研')) {
      analyses++
      assert.match(guidance, /ig-audit/)
      assert.equal(data.coverage.ranked, 10)
      assert.equal(data.coverage.observed, 12)
      assert.deepEqual(data.posts.map((post: { count: number }) => post.count), [132, 120, 108, 96, 84, 72, 60, 48, 36, 24])
      const reviews = data.posts.map(({ rank, url }: {rank: number; url: string}) => ({ rank, url, observation: '有步骤演示', test: '改用自己的素材重演该场景' }))
      output = { text: '调研结论', angles: ['方向一', '方向二', '方向三'], sources: [data.posts[0].url], reviews: analyses === 1 ? reviews.slice(0, 9) : reviews }
    } else if (guidance.includes('职责：原创文案')) output = { text: '文案策略', bio: '手帐账号', posts: week }
    else if (guidance.includes('职责：Canva 视觉设计')) output = { text: '视觉规范', designs: week.map(({ title }) => ({ title, designBrief: '用原创素材演示步骤' })) }
    else if (guidance.includes('职责：Later 排期规划')) output = { text: '排期', slots: week.map(({ title }) => ({ title, time: '20:00', format: '短帖' })) }
    else output = { text: '互动方向', replyGuidelines: ['按问题逐条写'], replyDrafts: [], watchCriteria: ['读者参与'], monetization: ['验证受众需求'] }
    return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })
  })
  const connect = () => service.app.inject({ method: 'PUT', url: '/api/social-platforms/x', headers: { host: 'localhost:4188' },
    payload: { token: 'fake-user-token', searchToken: 'fake-search-token' } })
  const connected = await connect()
  assert.equal(connected.statusCode, 200, connected.body)
  assert.doesNotMatch(connected.body, /fake-.*-token/)
  const start = () => service.engine.start(service.store.get<Workflow>('workflows', 'instagram-first-week')!, {
    version: null, mode: 'live', input: { niche: '手帐', targetPlatform: 'x', postsPerDay: 1, evidenceSource: 'auto', publishMode: 'scheduled' },
  }).id
  const id = start()
  const read = () => service.engine.detail(id).run
  const awaiting = await waitFor(read, run => ['approval', 'failed'].includes(run.status))
  assert.equal(awaiting.status, 'approval', JSON.stringify(awaiting.nodes))
  assert.equal(analyses, 2)
  assert.equal((attemptOf(awaiting.nodes['ig-research'])?.output?.reviews as object[]).length, 10)
  assert.deepEqual(service.store.list('publish-jobs'), [])
  const batch = await service.app.inject({ method: 'POST', url: '/api/approvals/batch', payload: {
    items: [{ runId: id, nodeId: 'ig-approve', createdAt: attemptOf(awaiting.nodes['ig-approve'])!.startedAt }],
  } })
  assert.equal(batch.statusCode, 200, batch.body)
  assert.equal(batch.json()[0].ok, false)
  assert.match(batch.json()[0].error, /单独/)
  assert.deepEqual(service.store.list('publish-jobs'), [])
  const approval = attemptOf(awaiting.nodes['ig-approve'])!.input
  const revised = { ...approval, posts: approval.posts as Record<string, unknown>[] }
  revised.posts[0].caption = '已批准的文案'
  const approve = () => service.app.inject({ method: 'POST', url: '/api/runs/' + id + '/approval/ig-approve', payload: { decision: 'approve', output: revised } })
  assert.deepEqual((await Promise.all([approve(), approve()])).map(reply => reply.statusCode).sort(), [200, 409])
  const completed = await waitFor(read, run => run.status === 'success')
  assert.equal((attemptOf(completed.nodes['ig-package'])?.output?.delivery as { kind: string }).kind, 'scheduled')
  const list = () => service.store.list<PublishJob>('publish-jobs').sort((a, b) => a.at - b.at)
  assert.equal(list().length, 7)
  assert.equal(list()[0].target.accountId, '100')
  await sendDuePosts(service.store, list()[0].at - 1)
  assert.deepEqual(sent, [])
  await Promise.all([sendDuePosts(service.store, list()[0].at), sendDuePosts(service.store, list()[0].at)])
  assert.deepEqual(sent, ['已批准的文案'])
  assert.equal(list()[0].status, 'sent')
  await sendDuePosts(service.store, list()[1].at)
  await sendDuePosts(service.store, list()[1].at)
  assert.equal(list()[1].status, 'unknown')
  assert.equal(sent.length, 2)
  const repeat = start()
  const reused = await waitFor(() => service.engine.detail(repeat).run, run => ['approval', 'failed'].includes(run.status))
  assert.equal(reused.status, 'approval')
  assert.equal(searches, 1)
  assert.equal(analyses, 2)
  assert.equal(attemptOf(reused.nodes['ig-research'])?.usage.length, 0)
  service.engine.decide(repeat, 'ig-approve', 'reject')
  assert.equal(list().length, 7)
  accountId = '101'; assert.equal((await connect()).statusCode, 200)
  await sendDuePosts(service.store, list()[2].at)
  assert.equal(list()[2].status, 'failed')
  assert.match(list()[2].detail!, /账号与审批目标/)
  const cancelled = await service.app.inject({ method: 'POST', url: '/api/runs/' + id + '/publishing/cancel' })
  assert.equal(cancelled.statusCode, 200)
  assert.equal(list().filter(job => job.status === 'cancelled').length, 4)
  const history = (await service.app.inject('/api/run-history?mode=live')).json<RunHistory>()
  assert.ok(history.trend.some(point => (point.usage.amounts.total ?? 0) > 0))
})

test('Facebook 公共主页、TikTok 账号读取和 Instagram 照片发布保存官方回执', async t => {
  const home = await mkdtemp(join(tmpdir(), 'workbench-social-media-'))
  const service = await setup()
  loadModelCredentials(join(home, 'credentials'))
  t.after(async () => { loadModelCredentials(); await service.close(); await rm(home, { recursive: true, force: true }) })
  const media = { title: '日常记录', caption: '自制图文', date: '2030-02-01', time: '12:35', imageUrl: 'https://cdn.example.org/approved.jpeg' }
  t.mock.method(globalThis, 'fetch', async (address: string | URL, options: RequestInit) => {
    const url = new URL(address)
    const payload = options.body ? JSON.parse(String(options.body)) : undefined
    if (url.hostname === 'graph.facebook.com') {
      if (url.pathname.endsWith('/me')) return Response.json({ id: '8123', name: '工作室主页', category: 'Studio' })
      if (url.pathname.endsWith('/posts')) return Response.json({ data: [{ message: '近期内容', permalink_url: 'https://www.facebook.com/8123/posts/9245' }] })
      assert.equal(payload.message, media.caption)
      return Response.json({ id: '8123_9246' })
    }
    if (url.hostname === 'open.tiktokapis.com') {
      if (url.pathname.includes('user/info')) return Response.json({ error: { code: 'ok' }, data: { user: { open_id: 'public-test', display_name: '工作室' } } })
      assert.match(url.pathname, /video\/list/)
      return Response.json({ error: { code: 'ok' }, data: { videos: [{ title: '实际视频', share_url: 'https://www.tiktok.com/@studio/video/1234567890', view_count: 120 }] } })
    }
    assert.equal(url.hostname, 'graph.instagram.com')
    if (url.pathname.endsWith('/media')) {
      if (!payload) return Response.json({ data: [] })
      assert.equal(payload.image_url, media.imageUrl)
      return Response.json({ id: '924599' })
    }
    if (url.pathname.endsWith('/media_publish')) { assert.equal(payload.creation_id, '924599'); return Response.json({ id: '9245' }) }
    return Response.json({ permalink: 'https://www.instagram.com/p/post/' })
  })
  for (const platform of ['facebook', 'tiktok']) {
    const connection = await service.app.inject({ method: 'PUT', url: '/api/social-platforms/' + platform, headers: { host: 'localhost:4188' }, payload: { token: 'fake-connect' } })
    assert.equal(connection.statusCode, 200, connection.body)
    const account = await service.app.inject({ method: 'POST', url: '/api/social-platforms/' + platform + '/read', headers: { host: 'localhost:4188' } })
    assert.equal(account.statusCode, 200, account.body)
    assert.equal(account.json().rows.length, 1)
    if (platform === 'tiktok') assert.equal(account.json().rows[0].views, 120)
  }
  const linked = await service.app.inject({ method: 'PUT', url: '/api/platform-connections/instagram', headers: { host: 'localhost:4188' },
    payload: { user: '565656', token: 'instagram-approval-test' } })
  assert.equal(linked.statusCode, 200, linked.body)
  assert.throws(() => publishingTarget('tiktok'), /只生成交付/)
  assert.throws(() => preparePublishing('bad', publishingTarget('instagram'), [{ ...media, imageUrl: 'https://127.0.0.1/photo.jpg' }], 0), /JPEG/)
  for (const platform of ['facebook', 'instagram'] as const) {
    const [job] = preparePublishing(platform, publishingTarget(platform), [media], 0)
    service.store.put('publish-jobs', job.id, job)
    await sendDuePosts(service.store, job.at)
    assert.equal(service.store.get<PublishJob>('publish-jobs', job.id)?.status, 'sent')
    assert.match(service.store.get<PublishJob>('publish-jobs', job.id)!.url!, /facebook|instagram/)
  }
  const [stuck] = preparePublishing('stuck', publishingTarget('facebook'), [media], 0)
  service.store.put('publish-jobs', stuck.id, { ...stuck, status: 'sending' })
  recoverPublishing(service.store)
  assert.equal(service.store.get<PublishJob>('publish-jobs', stuck.id)?.status, 'unknown')
})

test('小红书单篇试发产出笔记与复盘指标，批准后只交接到创作后台', async t => {
  const service = await setup()
  t.after(() => service.close())
  const response = await service.app.inject({ method: 'POST', url: '/api/workflows/instagram-first-week/run',
    payload: { mode: 'sample', input: { ...sampleInput('instagram'), targetPlatform: 'xiaohongshu', pilot: true } } })
  assert.equal(response.statusCode, 201)
  const id = response.json<RunDetail>().run.id
  const read = () => service.engine.detail(id).run
  const awaiting = await waitFor(read, run => ['approval', 'failed'].includes(run.status))
  assert.equal(awaiting.status, 'approval')
  const followup = `/api/runs/${id}/xhs-followup`
  const publishedOn = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
  const publication = { action: 'publication', url: 'https://www.xiaohongshu.com/discovery/item/00112233445566778899aabb?xsec_token=private-fixture', publishedOn }
  assert.equal((await service.app.inject({ method: 'POST', url: followup, payload: publication })).statusCode, 409)
  const draft = attemptOf(awaiting.nodes['ig-approve'])!.input
  const posts = draft.posts
  assert.ok(Array.isArray(posts))
  assert.equal(posts.length, 1)
  assert.match(posts[0].measure, /收藏/)
  const adjusted = checkedInstagramStage('ig-design', { text: '拍摄一组前后对照', designs: [{ title: '模型改写了标题', designBrief: '拍同一页的变化' }] },
    { pilot: true, posts })
  assert.deepEqual(adjusted.designs, [{ title: posts[0].title, designBrief: '拍同一页的变化' }])
  assert.equal(attemptOf(awaiting.nodes['ig-schedule'])?.usage.length, 0)
  assert.throws(() => service.engine.decide(id, 'ig-approve', 'approve', { ...draft, posts: [{ ...posts[0], measure: '' }] }), /缺少|试发/)
  service.engine.decide(id, 'ig-approve', 'approve')
  const approved = await waitFor(read, run => run.status === 'success')
  assert.equal((attemptOf(approved.nodes['ig-package'])?.output?.delivery as { kind: string }).kind, 'manual')
  assert.equal(service.store.list('publish-jobs').length, 0)
  assert.equal((await service.app.inject(followup)).json(), null)
  const save = (payload: object) => service.app.inject({ method: 'POST', url: followup, payload })
  assert.equal((await save({ ...publication, url: 'https://www.xiaohongshu.com.example.org/explore/00112233445566778899aabb' })).statusCode, 422)
  const note = (await save(publication)).json()
  assert.equal(note.url, 'https://www.xiaohongshu.com/explore/00112233445566778899aabb')
  assert.equal(note.publishedOn, publishedOn)
  const snapshot = { action: 'snapshot', id: 'a22adbc5-44b1-472d-88df-d651ca7b0209', url: note.url, publishedOn,
    counts: { views: 126, saves: 0 }, nextExperiment: '下次首图先给示例' }
  assert.equal((await save({ ...snapshot, url: 'https://xhslink.com/a/stalenote' })).statusCode, 409)
  assert.equal((await save({ ...snapshot, counts: {} })).statusCode, 400)
  const [first, replay] = await Promise.all([save(snapshot), save(snapshot)])
  assert.equal(first.statusCode, 200)
  assert.deepEqual(first.json(), replay.json())
  await save({ ...snapshot, id: 'a22adbc5-44b1-472d-88df-d651ca7b0210', counts: { views: 214, comments: 8 } })
  const logged = (await service.app.inject(followup)).json()
  assert.deepEqual(logged.snapshots.map((item: { counts: object }) => item.counts), [{ views: 126, saves: 0 }, { views: 214, comments: 8 }])
  assert.equal(logged.snapshots[0].nextExperiment, snapshot.nextExperiment)
  assert.equal((await save({ ...publication, url: 'https://xhslink.com/a/corrected' })).statusCode, 409)
  assert.equal(service.engine.detail(id).events.filter(event => event.message.includes('已保存创作者填入的复盘数据')).length, 2)
})

test('小红书后台检查只访问公开搜索并去重，私信拟答可审核且无发件', async t => {
  const service = await setup()
  const original = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'public-search-fixture'
  t.after(async () => {
    if (original === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = original
    await service.close()
  })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (address: string | URL) => {
    assert.match(String(address), /tools\/search/)
    calls++
    return Response.json({ results: [
      { url: 'https://www.xiaohongshu.com/explore/00112233445566778899aabb', title: '手帐案例', snippet: '33 点赞' },
      { url: 'https://www.xiaohongshu.com/discovery/item/00112233445566778899aabb', title: '重复链接', snippet: '33 点赞' },
    ] })
  })
  async function enable(enabled: boolean) {
    return service.app.inject({ method: 'PUT', url: '/api/xiaohongshu/watch', payload: { topic: '手帐', enabled } })
  }
  await enable(true)
  const check = () => service.app.inject({ method: 'POST', url: '/api/xiaohongshu/watch/check' })
  const first = (await Promise.all([check(), check()])).map(res => res.json().watch)
  assert.equal(first[0].matched, 1)
  assert.equal(first[0].added, 1)
  assert.equal(first[0].assetId, first[1].assetId)
  assert.equal(calls, 3)
  const followup = (await check()).json().watch
  assert.equal(followup.added, 0)
  assert.equal(followup.previousId, first[0].assetId)
  await enable(false)
  assert.equal((await check()).statusCode, 422)
  const replied = await service.app.inject({ method: 'POST', url: '/api/xiaohongshu/reply', payload: { message: '周计划应该怎么写？' } })
  assert.equal(replied.statusCode, 201, replied.body)
  const id = replied.json<RunDetail>().run.id
  const read = () => service.engine.detail(id).run
  await waitFor(read, run => run.status === 'approval')
  service.engine.decide(id, 'xhs-review', 'approve', { text: '从一件事开始试。' })
  const approved = await waitFor(read, run => run.status === 'success')
  assert.equal(attemptOf(approved.nodes['xhs-ready'])?.output?.text, '从一件事开始试。')
  assert.equal(service.store.list('outbox').length, 0)
})

test('AI 搭建先澄清，续聊生成两条带版本化 Skill 的草稿，保存不启动运营', async t => {
  const service = await setup()
  const priorKey = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'builder-test-key'
  t.after(async () => {
    if (priorKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = priorKey
    await service.close()
  })
  const researchSkill = { ...service.store.get<import('../shared/workbench.ts').Skill>('skills', 'trend-digest')!, version: 4 }
  service.store.put('skills', researchSkill.id, researchSkill)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (address: string | URL, options: RequestInit) => {
    assert.match(String(address), /chat\/completions/)
    const payload = JSON.parse(String(options.body))
    const input = JSON.parse(payload.messages[1].content)
    assert.ok(input.inventory.some((skill: { id: string; version: number }) => skill.id === 'trend-digest' && skill.version === 4))
    assert.ok(input.inventory.some((skill: { id: string; kind: string }) => skill.id === 'upstream-last30days' && skill.kind === 'guide'))
    if (calls) assert.equal(input.previous.understanding, '后台监听后按需要运营和回复')
    const design = {
      kind: 'operations', name: '运营和值班', understanding: '后台监听后按需要运营和回复', listen: true, publish: true, reply: true,
      questions: calls ? ['监听频率是多少？'] : ['先接入哪个平台？'],
      ...(calls ? { platform: 'xiaohongshu', topic: '手帐', operationInstructions: '只做一篇可实拍的教程', replyInstructions: '开头先回答读者的问题' } : {}),
      bindings: [{ node: 'ig-research', skills: ['trend-digest', 'upstream-last30days', 'invented'] }, { node: 'xhs-draft', skills: ['customer-voice', 'trend-digest'] }],
    }
    calls++
    return Response.json({ choices: [{ message: { content: JSON.stringify(design) } }], usage: { total_tokens: 37 } })
  })
  async function generate(content: string, previousId?: string) {
    const response = await service.app.inject({ method: 'POST', url: '/api/builder',
      payload: { mode: 'live', provider: 'deepseek', messages: [{ role: 'user', content }], previousId } })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<import('../shared/builder.ts').BuilderPreview>()
  }
  const first = await generate('需要持续监听我的平台，运营和回复分别处理。')
  assert.equal(first.questions.length, 1)
  const save = (id: string) => service.app.inject({ method: 'POST', url: '/api/builder/' + id + '/apply' })
  assert.equal((await save(first.id)).statusCode, 422)
  const next = await generate('先用小红书做手帐。', first.id)
  assert.equal(next.questions.length, 0)
  assert.deepEqual(next.lanes.map(lane => lane.role), ['监听员', '运营员', '回复员'])
  assert.equal(next.workflows.length, 2)
  assert.equal(next.usage[0].total, 37)
  assert.equal(next.guides[0].name, 'last30days')
  assert.ok(next.gaps.some(gap => gap.includes('没有接通')))
  const before = service.store.list('workflows').length
  const results = await Promise.all([save(next.id), save(next.id)])
  assert.equal(service.store.list('workflows').length, before + 2)
  assert.deepEqual(results[0].json(), results[1].json())
  const [operation, reply] = results[0].json<Workflow[]>()
  assert.equal(operation.template, 'instagram')
  assert.equal(operation.sample?.pilot, true)
  assert.equal(operation.sample?.niche, '手帐')
  const research = operation.graph.nodes.find(node => node.id === 'ig-research')!
  assert.ok(research.agent?.skills.some(skill => skill.id === 'trend-digest' && skill.version === 4))
  assert.ok(research.agent?.skills.every(skill => skill.kind !== 'guide' && skill.id !== 'invented'))
  assert.deepEqual(reply.graph.nodes.find(node => node.agent)?.agent?.skills.map(skill => skill.id), ['customer-voice', 'xhs-method-reply'])
  assert.equal(service.store.list('runs').length, 0)
  assert.equal(service.store.list('schedules').length, 0)
  assert.equal((await service.app.inject('/api/xiaohongshu/workspace')).json().watch, undefined)
  assert.equal((await service.app.inject({ method: 'POST', url: `/api/builder/${next.id}/xiaohongshu` })).statusCode, 200)
  assert.equal((await service.app.inject('/api/xiaohongshu/workspace')).json().topic, '手帐')
  for (const flow of [operation, reply]) {
    assert.equal(flow.published, null)
    const result = await service.app.inject({ method: 'POST', url: '/api/workflows/' + flow.id + '/run', payload: { mode: 'sample', input: {} } })
    assert.equal(result.statusCode, 201, result.body)
    const id = result.json<RunDetail>().run.id
    const ready = await waitFor(() => service.engine.detail(id).run, run => ['approval', 'failed'].includes(run.status))
    assert.equal(ready.status, 'approval', JSON.stringify(ready.nodes))
  }
  assert.equal(service.store.list('outbox').length, 0)
})

test('工作台模型可保存和继承，Seedream Agent 调试只需生图密钥', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-agent-test-'))
  const env = ['OPENAI_API_KEY', 'DEEPSEEK_API_KEY', 'ARK_API_KEY'] as const
  const previous = env.map(key => process.env[key])
  env.forEach(key => delete process.env[key])
  process.env.ARK_API_KEY = 'test-ark'
  loadModelCredentials(join(directory, 'credentials'))
  const service = await setup(':memory:', undefined, join(directory, 'artifacts'))
  t.after(async () => {
    await service.close()
    loadModelCredentials()
    env.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index] })
    await rm(directory, { recursive: true, force: true })
  })
  const { app, engine, store } = service
  const png = (await readFile('public/content.png')).toString('base64')
  const requests: { model: string; prompt: string }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    assert.match(new URL(url).hostname, /volces\.com$/)
    requests.push(JSON.parse(String(request.body)))
    return Response.json({ data: [{ b64_json: png }], usage: { generated_images: 1 } })
  })
  const set = (model: string, host = 'localhost') => app.inject({ method: 'PUT', url: '/api/model-presets/seedreamImage', headers: { host }, payload: { model } })
  assert.equal((await set('ep-preview', 'public.invalid')).statusCode, 403)
  assert.equal((await set('https://example.com/model')).statusCode, 400)
  assert.equal((await set('ep-preview')).statusCode, 200)
  loadModelCredentials(join(directory, 'credentials'))
  const config = store.get<import('../shared/workbench.ts').SavedAgent>('agents', 'image')!.config
  const preview = await app.inject({ method: 'POST', url: '/api/agents/test', payload: {
    name: '单步视觉测试', description: '', config: { ...config, model: '', tools: ['image', 'web'] }, input: { prompt: '两张照片的重复对比' },
  } })
  assert.equal(preview.statusCode, 201, preview.body)
  const { id } = preview.json<RunDetail>().run
  const run = await waitFor(() => engine.detail(id).run, value => value.status === 'success' || value.status === 'failed')
  assert.equal(run.status, 'success')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].model, 'ep-preview')
  assert.match(requests[0].prompt, /两张照片的重复对比/)
  assert.match(requests[0].prompt, /生图构图与封面/)
  assert.equal(attemptOf(run.nodes[run.isolatedNode!])?.usage[0].provider, 'seedream')
  assert.ok(engine.detail(id).events.some(event => event.phase === 'research' && event.message.includes('继续运行')))
})

test('公众号原版主题富文本在预览与出稿复用，保留原文并转义外部输入', async t => {
  const service = await setup()
  t.after(() => service.close())
  const caption = '读者先看这一段。\n\n## 准备材料\n\n用原来的<strong>字</strong>。\n\n## 逐步对照\n\n选出能逐个对照的两项。\n\n## 完成核对\n\n检查结果。'
  const image = '/api/artifacts/55555555-5555-4555-8555-555555555555.png'
  const outputs: string[] = []
  for (const layout of ['guide', 'analysis', 'column']) {
    const article = checkedWechatArticle({ title: '测试稿', digest: '保留正文', caption, layout, illustration: true, inlineArt: image,
      layoutPlan: { edition: 'gzh-components', lead: 0, emphasis: [{ block: 4, phrase: '逐个对照' }],
        inline: { block: 4, scene: '在同一个视图中并排展示两种项目供核对', purpose: '比较两种不同状态', diagram: { kind: 'compare', labels: ['准备核对的项目', '留作参考的项目'] } } } })
    const preview = await service.app.inject({ method: 'POST', url: '/api/wechat/preview-rich-text', payload: { article } })
    assert.equal(preview.statusCode, 200, preview.body)
    const { html } = preview.json()
    assert.equal(html, wechatBody(caption, article, image))
    assert.match(html, /&lt;strong&gt;字&lt;\/strong&gt;/)
    assert.match(html, /<strong><span leaf="">逐个对照<\/span><\/strong>/)
    assert.ok(html.indexOf(image) > html.indexOf('逐个对照'))
    assert.ok(html.indexOf(image) < html.lastIndexOf('完成核对'))
    assert.doesNotMatch(html, /<\/?(?:script|style|div)\b|\{\{|第一个要点|中文章节大标题|渐变/)
    outputs.push(html)
  }
  assert.equal(new Set(outputs).size, 3)
})

test('公众号引用随所支撑段落出现，全文不追加资料清单', () => {
  const caption = '先分清什么情况适用。\n\n## 核对原文\n\n从官方帮助查看适用条件。\n\n## 做最后核对\n\n用自己的例子核对。'
  const article = checkedWechatArticle({ title: '核对条件', digest: '拿到原文后再判断', caption, sources: [1, 2],
    layoutPlan: { edition: 'gzh-components', citations: [
      { block: 2, source: 1, phrase: '查看适用条件' }, { block: 9, source: 2, phrase: '不在正文' },
    ] } })
  const html = wechatBody(caption, article, undefined, [
    { id: 1, title: '官方操作说明', url: 'https://support.apple.com/zh-cn/102088' },
    { id: 2, title: '与本段无关的材料', url: 'https://support.apple.com/zh-cn/108442' },
  ])
  assert.match(html, /从官方帮助查看适用条件。[\s\S]*官方操作说明[\s\S]*做最后核对/)
  assert.doesNotMatch(html, /资料来源|与本段无关的材料|https:\/\/support.apple.com/)
})
