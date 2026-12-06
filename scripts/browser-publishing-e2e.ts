import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import { chromium, type Browser, type BrowserContext } from 'playwright'
import { build } from 'vite'
import type { BrowserPublication, BrowserPublishJob } from '../shared/browserPublishing.ts'
import { attemptOf, type Run, type RunDetail } from '../shared/workbench.ts'
import { wechatOperationId } from '../shared/wechat.ts'
import { createApp } from '../server/app.ts'
import { continueWechatArticle, findWechatPublication, submitSavedWechatArticle, submitWechatArticle } from '../server/wechatBrowserPublication.ts'
import { wechatBody } from '../server/wechatArticle.ts'
import { browserPublisher } from '../server/browserPublishing.ts'
import { platformBrowser } from '../server/platformBrowser.ts'
import { browserPlatformLinks, type BrowserPlatform } from '../shared/platformAccounts.ts'
import { Store } from '../server/store.ts'
import { xhsCommentMonitor } from '../server/xhsCommentInbox.ts'
import { xhsReplyWorkflow } from '../shared/xiaohongshu.ts'
import { fillXhsCaption, markXhsGenerated, readXhsPublicMetrics, readyXhsSubmit, verifyXhsEditor, verifyXhsPublication, waitForXhsSubmission, xhsEditor, xhsRecipe, xhsResource } from '../server/xhsBrowser.ts'

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, timeout = 3000) {
  const expires = Date.now() + timeout
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() >= expires) assert.fail(JSON.stringify(value))
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

test('平台官网浏览器隔离登录，关闭后续用本地会话，失效时退回待确认', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-platform-session-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const channel: 'chrome' | undefined = process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ? 'chrome' : undefined
  const dashboards = {
    wechat: '<span class="weui-desktop-account__nickname">公众号样例</span><b>内容与互动</b>',
    douyin: '<b>作品管理</b><b>数据中心</b>',
    instagram: '<a href="/direct/inbox/">消息</a><a href="/accounts/edit/">资料</a>',
    tiktok: '<b>Upload video</b><b>Analytics</b>',
    facebook: '<b>Create post</b><b>Planner</b>',
    x: '<button data-testid="SideNav_AccountSwitcher_Button"><span>@desk_fixture</span></button>',
  } satisfies Record<BrowserPlatform, string>
  const platformList = Object.keys(dashboards) as BrowserPlatform[]
  const launch = chromium.launchPersistentContext.bind(chromium)
  let browser: Awaited<ReturnType<typeof launch>>
  t.mock.method(chromium, 'launchPersistentContext', async (...args: Parameters<typeof launch>) => {
    const [directory, options] = args
    const platform = platformList.find(id => directory.endsWith('/' + id))!
    const url = new URL(browserPlatformLinks[platform])
    const verifyPath = platform === 'wechat' ? '/cgi-bin/home' : url.pathname
    // Install the fixture before the first navigation, including on profile reopen.
    browser = await launch(directory, { ...options, headless: true, args: [] })
    await browser.route(url.origin + '/**', async route => {
      const address = new URL(route.request().url())
      const loggedIn = (await browser.cookies(url.origin)).some(cookie => cookie.name === 'fixture_login' && cookie.value === '1')
      if (loggedIn && address.pathname !== verifyPath) {
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<script>location.replace(' + JSON.stringify(verifyPath) + ')</script>' })
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: loggedIn ? dashboards[platform] : '<form><input type="password"><button>扫码登录</button></form>' })
    })
    return browser
  })

  for (const id of platformList) {
    const options = { directory: join(folder, id), channel }
    const first = platformBrowser(id, options)
    try {
      assert.equal((await first.check(true)).state, 'closed')
      assert.equal((await first.open()).state, 'waiting', id)
      const page = browser!.pages()[0]
      await browser!.addCookies([{ name: 'fixture_login', value: '1', url: new URL('/', browserPlatformLinks[id]).href,
        secure: true, httpOnly: true, expires: Math.floor(Date.now() / 1000) + 3600 }])
      await page.goto(id === 'wechat' ? new URL('/cgi-bin/home', browserPlatformLinks[id]).href : browserPlatformLinks[id])
      await until(async () => ({ id, ...(await first.check(true)) }), status => status.state === 'connected')
      assert.equal(browser!.pages().length, 1)
    } finally { await first.close() }

    const restored = platformBrowser(id, options)
    try {
      assert.equal((await restored.check(true)).state, 'saved', id)
      await restored.open()
      assert.equal((await until(() => restored.check(true), status => status.state === 'connected')).state, 'connected', id)
      await browser!.clearCookies()
      const login = new URL('/login', browserPlatformLinks[id])
      await browser!.pages().find(page => page.url().startsWith(login.origin))!.goto(login.href)
      assert.equal((await restored.check(true)).state, 'waiting', id)
    } finally { await restored.close() }
  }
})

test('原帖评论只拟答一次，审批前零发送，修改通过后按原评论发送并回查', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-comments-test-'))
  const store = new Store(':memory:')
  const channel = process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ? 'chrome' : undefined
  const chrome = await chromium.launch({ channel, chromiumSandbox: true })
  const workspace = await createApp({ store, artifactDirectory: folder, scheduler: false, seedPreview: false, sampleDelay: 0 })
  t.after(async () => { await chrome.close(); await workspace.app.close(); store.close(); await rm(folder, { recursive: true, force: true }) })
  const started = await workspace.app.inject({ method: 'POST', url: '/api/xiaohongshu/start', payload: { mode: 'sample' } })
  const runId = started.json<RunDetail>().run.id
  const run = () => workspace.engine.detail(runId).run
  await until(run, value => value.status === 'approval')
  workspace.engine.decide(runId, 'ig-approve', 'approve')
  const parent = { ...await until(run, value => value.status === 'success'), mode: 'live' } satisfies Run
  store.put('runs', parent.id, parent)
  const posts = attemptOf(parent.nodes['ig-approve'])!.output!.posts
  const title = Array.isArray(posts) ? posts[0].title as string : ''
  const url = 'https://www.xiaohongshu.com/explore/' + 'a'.repeat(24)
  store.put('xhs-followups', parent.id, { url, publishedOn: '2026-12-03', snapshots: [], verification: { status: 'matched', at: Date.now() } })

  const owner = 'b'.repeat(24), reader = 'c'.repeat(24), commentId = 'd'.repeat(24)
  let hasComments = false
  let signedIn = true
  let lazyLoad = false
  let navigations = 0
  const sent: string[] = []
  const browserContext = await chrome.newContext()
  await browserContext.route(url + '/reply', async route => {
    const { text } = route.request().postDataJSON()
    sent.push(text)
    await route.fulfill({ body: 'OK' })
  })
  await browserContext.route(url, route => {
    navigations++
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <div class="user side-bar-component"><a href="/user/profile/${signedIn ? owner : reader}">已登录</a></div>
    <article id="noteContainer"><div class="author-container"><a class="name" href="/user/profile/${owner}">作者</a></div><h1 id="detail-title">${title}</h1>
    ${hasComments ? `<div class="comments-container" ${lazyLoad ? 'style="min-height:100px" data-lazy="true"' : ''}><div class="parent-comment" ${lazyLoad ? 'hidden' : ''}>
      <div class="comment-item" id="comment-${commentId}">
        <div class="author-wrapper"><span class="author"><a class="name" href="/user/profile/${reader}">读者</a></span></div>
        <div class="content"><span class="note-text">配图很清楚。</span></div>
        <div class="reply" onclick="document.querySelector('.engage-bar').classList.add('active');document.querySelector('.reply-content .reply').textContent='回复 读者'">回复</div>
      </div>
      ${sent.map(text => `<div class="comment-item-sub"><div class="author-wrapper"><span class="author"><a class="name" href="/user/profile/${owner}">作者</a></span></div>
        <div class="content"><span class="note-text">${text}</span></div></div>`).join('')}
      </div></div>` : '<div class="no-comments">这是一片荒地</div>'}
      <div class="engage-bar"><div class="reply-content"><span class="reply"></span><div>配图很清楚。</div></div><p id="content-textarea" contenteditable="true"></p>
      <button>发送</button></div></article>
    <script>if (document.querySelector('[data-lazy]')) setTimeout(() => document.querySelector('.parent-comment').hidden = false, 250);
    document.querySelector('button').onclick = async () => {
      await fetch(location.pathname + '/reply', {method:'POST',body:JSON.stringify({text:document.querySelector('#content-textarea').innerText})});
      document.querySelector('.engage-bar').classList.remove('active')
    }</script>` })
  })
  const publisher = browserPublisher(store, folder)
  const adapter = { ...publisher, async withDiscussion<T>(fn: Parameters<typeof publisher.withDiscussion<T>>[0]) {
    const page = await browserContext.newPage()
    try { return await fn(page) } finally { await page.close() }
  } }
  const monitor = xhsCommentMonitor(store, adapter, (run, comment, record) => workspace.engine.start(xhsReplyWorkflow(), {
    input: { parentRunId: run.id, commentId: comment.id, originalUrl: record.url, message: comment.text }, mode: 'sample', version: null,
  }))
  assert.deepEqual((await monitor.check(parent)).comments, [])
  signedIn = false
  assert.match((await monitor.check(parent)).error ?? '', /账号/)
  signedIn = true
  hasComments = true
  lazyLoad = true
  const first = (await monitor.check(parent)).comments[0]
  assert.equal(first.text, '配图很清楚。')
  assert.ok(monitor.read(parent.id)?.lastReadAt)
  assert.equal((await monitor.check(parent)).comments[0].runId, first.runId)
  const replyId = first.runId!
  const getReply = () => workspace.engine.detail(replyId).run
  await until(getReply, value => value.status === 'approval')
  monitor.tick()
  assert.deepEqual(sent, [])
  const edited = '谢谢你留意到配图！'
  monitor.configure({ enabled: false, intervalMinutes: 15 })
  assert.equal(monitor.status(true).state, 'paused')
  workspace.engine.decide(replyId, 'xhs-review', 'approve', { text: edited })
  const completed = await until(getReply, value => value.status === 'success')
  // The fixture ran the drafting engine in sample mode. Only live runs may deliver.
  monitor.tick()
  await monitor.pending()
  assert.deepEqual(sent, [])
  store.put('runs', replyId, { ...completed, mode: 'live' })
  monitor.tick()
  await monitor.pending()
  assert.deepEqual(sent, [])
  const beforeReply = navigations
  await monitor.retry(parent, first.id)
  assert.deepEqual(sent, [edited])
  assert.equal(navigations, beforeReply + 1)
  assert.equal(monitor.read(parent.id)?.comments[0].delivery?.status, 'unknown')
  await monitor.check(parent)
  monitor.configure({ enabled: true, intervalMinutes: 15, until: Date.now() - 1000 })
  assert.equal(monitor.status(true).state, 'expired')
  assert.equal(monitor.status(true).nextAt, undefined)
  assert.equal(monitor.read(parent.id)?.comments[0].delivery?.status, 'sent')
  monitor.tick()
  await monitor.pending()
  assert.deepEqual(sent, [edited])
  const beforeDaily = navigations
  monitor.configure({ enabled: true, times: ['09:30', '20:00'] })
  const tick = async (time: string) => { monitor.tick(Date.parse('2026-12-04T' + time + '+08:00')); await monitor.pending() }
  await tick('09:29:59')
  await tick('09:30:00')
  await tick('09:30:05')
  await tick('10:00:00')
  await tick('20:00:00')
  await tick('20:00:08')
  assert.equal(navigations, beforeDaily + 2)
  assert.deepEqual(sent, [edited])
})

test('协作台全程运行公众号案例，卡住时保留编辑器，继续发表并回收数据', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-wechat-browser-'))
  const store = new Store(':memory:')
  const frontendDirectory = join(folder, 'dist')
  await build({ logLevel: 'silent', build: { outDir: frontendDirectory } })
  const channel = process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ? 'chrome' : undefined
  const workspace = await createApp({ store, frontendDirectory, artifactDirectory: join(folder, 'images'), scheduler: false,
    seedPreview: false, sampleDelay: 0, platformBrowser: { directory: folder, channel } })
  const env = ['DEEPSEEK_API_KEY', 'ARK_API_KEY'] as const
  const original = env.map(key => process.env[key])
  for (const key of env) process.env[key] = 'fixture-key'
  t.after(async () => {
    env.forEach((key, i) => { if (original[i] === undefined) delete process.env[key]; else process.env[key] = original[i] })
    await workspace.app.close(); store.close(); await rm(folder, { recursive: true, force: true })
  })
  const topic = '第一次考公，怎么筛选职位表？'
  const title = '第一次考公，职位表先核对哪几栏？'
  const url = 'https://mp.weixin.qq.com/s/workbench-fixture'
  const article = { title, digest: '先核对条件，再看岗位表。',
    caption: '先做一张筛选表。\n\n## 核对资格\n\n### 核对专业\n\n按 **专业全称** 找对照项。\n\n## 最后再核对一遍',
    checks: ['只保留核对流程，具体报名要求以公告为准。'], sources: [1] }
  const png = (await readFile('public/content.png')).toString('base64')
  const textPrompts: string[] = [], imagePrompts: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL, request: RequestInit) => {
    const { hostname, pathname } = new URL(input)
    const data = JSON.parse(String(request.body))
    if (hostname === 'api.deepseek.com' && pathname === '/v1/tools/search') return Response.json({ results: [] })
    if (hostname === 'api.deepseek.com' && pathname === '/chat/completions') {
      const instructions: string = data.messages[0].content
      textPrompts.push(instructions)
      return Response.json({ choices: [{ message: { content: JSON.stringify(instructions.includes('职责：选题编辑') ? {
        brief: '按实际填表顺序讲解，聚焦新手第一遍筛选。', angles: ['核对岗位资格', '比较地点与偏好'],
      } : instructions.includes('职责：排版编辑') ? { lead: 0, emphasis: [{ block: 3, phrase: '专业全称' }],
        cover: { scene: '两份用于核对专业名称的独立资料页', purpose: '说明准备对照资料' },
        inline: { block: 3, scene: '一只笔对照两个容易混淆的近似名称', purpose: '说明按原字逐一对照' },
      } : article) } }], usage: { prompt_tokens: 150, completion_tokens: 280, total_tokens: 430 } })
    }
    assert.match(hostname, /volces\.com$/)
    imagePrompts.push(data.prompt)
    return Response.json({ data: [{ b64_json: png }], usage: { generated_images: 1 } })
  })
  const launch = chromium.launchPersistentContext.bind(chromium)
  let platformContext: BrowserContext | undefined
  t.mock.method(chromium, 'launchPersistentContext', async (...args: Parameters<typeof launch>) => {
    assert.equal(platformContext, undefined, '从第一次进编辑器到取回回执，应始终复用一个浏览器')
    const context = platformContext = await launch(args[0], { ...args[1], headless: true, args: [] })
    await context.route('**/*', route => route.abort())
    await context.route('https://mp.weixin.qq.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      new URL(route.request().url()).pathname === '/' ? `<script>location.replace('/cgi-bin/home')</script>` :
      new URL(route.request().url()).pathname === '/cgi-bin/home' ?
        `<span class="weui-desktop-account__nickname">测试公众号</span><button onclick="window.open('/cgi-bin/appmsg?action=edit')"><span>文章</span></button>` :
        new URL(route.request().url()).pathname === '/cgi-bin/appmsg' ?
        `<textarea id="title"></textarea><div contenteditable="true" class="ProseMirror" style="min-height:70px"><p><br></p></div>
        <textarea id="js_description"></textarea><button>图片</button>
        <button class="js_share_type_none_image">拖拽或选择封面</button>
        <button hidden id="library">从图片库选择</button>
        <div hidden class="weui-desktop-dialog_img-picker">
          <div class="js_upload_btn_container"><input type="file" hidden></div>
          <button id="choose" disabled>下一步</button>
        </div>
        <div class="select-cover"></div><div class="js_img_dropdown_menu"><input type="file" hidden></div>
        <button class="mass_send">发表</button><div id="result"></div>
        <template id="confirmation"><div class="weui-desktop-dialog" role="dialog" aria-modal="true"><h2>发表</h2>
          <label><span>群发通知</span><input type="checkbox" checked><small>今天还有1次通知次数</small></label>
          <div><span>定时发表</span><button type="button" role="switch" aria-checked="true" aria-label="定时发表"></button></div>
          <button id="confirm-publication">发表</button><button>取消</button></div></template><div id="workbench-preview" role="dialog">旧的编辑弹窗</div>
        <div id="overlay" role="dialog" aria-modal="true" hidden style="position:fixed;inset:0;background:white">
          <h2>请检查文章设置</h2><button id="close-overlay">关闭</button>
        </div>
        <script>
        const editor = document.querySelector('.ProseMirror');
        const picture = '<img width="15" height="15" src="https://mmbiz.qpic.cn/fixture">';
        editor.onpaste = event => { editor.innerHTML = event.clipboardData.getData('text/html'); };
        let imageRange;
        document.querySelector('.js_img_dropdown_menu input').onchange = () => {
          const template = document.createElement('template'); template.innerHTML = picture;
          if (imageRange) imageRange.insertNode(template.content.cloneNode(true));
          else editor.insertAdjacentHTML('beforeend', picture);
        };
        [...document.querySelectorAll('button')].find(button => button.textContent === '图片').onpointerdown = () => {
          const selection = document.getSelection();
          if (selection.rangeCount) imageRange = selection.getRangeAt(0).cloneRange();
        };
        document.querySelector('.js_share_type_none_image').onclick = () => document.querySelector('#library').hidden = false;
        document.querySelector('#library').onclick = () => document.querySelector('.weui-desktop-dialog_img-picker').hidden = false;
        document.querySelector('.js_upload_btn_container input').onchange = () => document.querySelector('#choose').disabled = false;
        document.querySelector('#choose').onclick = () => {
          document.querySelector('.weui-desktop-dialog_img-picker').hidden = true;
          document.querySelector('.select-cover').innerHTML = picture;
          document.querySelector('#overlay').hidden = false;
        };
        document.querySelector('#close-overlay').onclick = () => {
          document.querySelector('#overlay').hidden = true;
          document.body.dataset.overlayDismissed = String(Number(document.body.dataset.overlayDismissed || 0) + 1);
        };
        document.querySelector('.mass_send').onclick = () => {
          setTimeout(() => {
            document.querySelector('#result').innerHTML = '<div role="dialog"><h2>扫码确认</h2></div>';
          }, 100);
          document.body.dataset.submits = String(Number(document.body.dataset.submits || 0) + 1);
        };
        </script>` : `<h1>${title}</h1><p>按专业全称找对照项。</p>`,
    }))
    return context
  })
  const { app, engine } = workspace
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ channel, chromiumSandbox: true })
  try {
    const context = await browser.newContext({ viewport: { width: 1350, height: 880 } })
    await context.route('**/*', route => route.abort())
    await context.route(origin + '/**', route => route.continue())
    await context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<h1>${title}</h1>` }))
    const desk = await context.newPage()
    desk.setDefaultTimeout(8000)
    await desk.goto(origin + '/?screen=crew&project=' + wechatOperationId)
    await desk.getByRole('heading', { name: '创作计划' }).waitFor()
    assert.equal(await desk.getByLabel('图片来源').count(), 0)
    await desk.setViewportSize({ width: 390, height: 844 })
    await desk.getByRole('button', { name: '稿件库', exact: true }).click()
    await desk.getByRole('heading', { name: '文章管理' }).waitFor()
    await desk.getByRole('button', { name: '创作计划', exact: true }).click()
    await desk.getByRole('heading', { name: '创作计划' }).waitFor()
    assert.ok(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await desk.setViewportSize({ width: 1350, height: 880 })
    await desk.getByRole('button', { name: '新增选题' }).click()
    await desk.getByLabel('这篇写什么').fill(topic)
    await desk.getByRole('button', { name: '保存选题' }).click()
    await desk.getByRole('button', { name: '准备文章' }).click()
    await desk.getByLabel('图片来源').selectOption('seedream')
    await desk.getByLabel('图片风格').fill('编辑手绘')
    const start = desk.waitForResponse(response => response.url().includes('/api/wechat/start'))
    await desk.getByRole('button', { name: '开始制作文章' }).click()
    const started = await start
    assert.equal(started.status(), 201, await started.text())
    const { id } = (await started.json() as RunDetail).run
    const read = () => engine.detail(id).run
    const paused = await until(read, run => run.status === 'approval')
    assert.equal(paused.mode, 'live')
    assert.equal(textPrompts.length, 4)
    assert.match(textPrompts[3], /公众号成稿校验/)
    assert.equal(imagePrompts.length, 2)
    assert.ok(imagePrompts.every(prompt => prompt.includes('编辑手绘') && prompt.includes('生图构图与封面')))
    await desk.getByRole('button', { name: '通过', exact: true }).click()
    await until(read, value => value.status === 'success')
    await desk.getByRole('region', { name: '内容运营进度' }).getByText('排版前后正文一致，已检查引言、重点和配图位置', { exact: true }).waitFor()
    await desk.getByRole('button', { name: '选题与资料', exact: true }).click()
    await desk.getByText('本次 Skill 加载回执', { exact: true }).click()
    await desk.getByText('排版编辑 · 公众号 · 长文排版 v8', { exact: true }).waitFor()
    await desk.getByRole('button', { name: '发布回执', exact: true }).click()
    const endpoint = origin + '/api/runs/' + id + '/wechat-browser-publication'
    const press = async (name: string, tail = '') => {
      const waiting = desk.waitForResponse(response => response.url() === endpoint + tail && response.request().method() === 'POST', { timeout: 18000 })
      await desk.getByRole('button', { name, exact: true }).click()
      const response = await waiting
      assert.equal(response.status(), 200, await response.text())
      return response.json()
    }
    const blocked = await press('用已登录网页发布')
    const platform = platformContext!
    const editor = platform.pages().find(page => page.url().includes('/cgi-bin/appmsg'))!
    assert.ok(editor, blocked.message)
    const editorContent = await editor.locator('.ProseMirror').innerHTML()
    assert.ok(editorContent.indexOf('src="https://mmbiz.qpic.cn/fixture"') > editorContent.indexOf('找对照项'), blocked.publication?.message + ' ' + editorContent)
    assert.ok(editorContent.indexOf('src="https://mmbiz.qpic.cn/fixture"') < editorContent.indexOf('最后再核对一遍'))
    const pageCount = platform.pages().length
    const editorURL = editor.url()
    let editorNavigations = 0
    editor.on('framenavigated', frame => { if (frame === editor.mainFrame()) editorNavigations++ })
    assert.equal(blocked.publication?.status, 'failed')
    assert.equal(blocked.publication.submittedAt, undefined)
    assert.equal(blocked.publication.browserStep, undefined)
    assert.ok(blocked.publication.editorOpenedAt)
    assert.match(blocked.publication.message, /弹窗.*请检查文章设置/)
    assert.equal(await editor.locator('body').getAttribute('data-submits'), null)
    assert.equal(await editor.locator('body').getAttribute('data-overlay-dismissed'), null)
    await desk.getByText(/公众号弹窗「请检查文章设置」挡住了/).waitFor()
    await desk.getByRole('button', { name: '返回创作计划' }).click()
    await desk.getByRole('button', { name: '继续发布', exact: true }).click()
    await press('查看本次编辑器', '/focus')
    assert.equal(platform.pages().length, pageCount)
    assert.equal(editor.url(), editorURL)
    await editor.getByRole('heading', { name: '请检查文章设置' }).evaluate(el => { el.textContent = '功能推荐' })
    const waiting = await press('继续发布原稿')
    assert.equal(textPrompts.length, 4)
    assert.equal(imagePrompts.length, 2)
    assert.equal(waiting.publication?.attention, 'verify')
    assert.equal(waiting.publication.browserStep, 'opened')
    assert.ok(waiting.publication.submittedAt)
    assert.equal(platform.pages().length, pageCount)
    assert.equal(await editor.locator('body').getAttribute('data-overlay-dismissed'), '1')
    assert.equal(await editor.locator('body').getAttribute('data-submits'), '1')
    assert.equal(await editor.locator('.ProseMirror h4').innerText(), '核对专业')
    assert.equal(await editor.locator('.ProseMirror strong').innerText(), '专业全称')
    assert.equal(await editor.locator('.ProseMirror strong [leaf]').innerText(), '专业全称')
    assert.equal(await editor.locator('.ProseMirror p').filter({ hasText: '找对照项。' }).innerText(), '按 专业全称 找对照项。')
    assert.equal(await editor.locator('.ProseMirror p').filter({ hasText: '找对照项。' }).evaluate(el => getComputedStyle(el).fontSize), '14px')
    assert.equal((await press('继续核对发布回执', '/continue')).publication?.attention, 'verify')
    await editor.locator('#result').evaluate(el => {
      el.append(document.querySelector<HTMLTemplateElement>('#confirmation')!.content.cloneNode(true))
      el.firstElementChild?.remove()
      el.querySelector<HTMLButtonElement>('#confirm-publication')!.onclick = () => {
        document.body.dataset.finalSubmits = String(Number(document.body.dataset.finalSubmits || 0) + 1)
        if (el.querySelector<HTMLInputElement>('input')!.checked) document.body.dataset.massSend = 'true'
      }
    })
    assert.equal((await continueWechatArticle(platform, { ...article, runId: 'untracked' }, false, () => assert.fail('不应确认其他稿件'))).attention, 'confirm')
    assert.equal(await editor.locator('body').getAttribute('data-final-submits'), null)
    assert.equal((await press('继续核对发布回执', '/continue')).publication?.attention, 'confirm')
    assert.equal(await editor.locator('body').getAttribute('data-final-submits'), null)
    await editor.locator('#result input').evaluate((el: HTMLInputElement) => { el.checked = false })
    assert.equal((await press('继续核对发布回执', '/continue')).publication?.attention, 'confirm')
    assert.equal(await editor.locator('body').getAttribute('data-final-submits'), null)
    await editor.getByRole('switch', { name: '定时发表' }).evaluate(el => el.removeAttribute('aria-checked'))
    assert.match((await press('继续核对发布回执', '/continue')).publication?.message, /无法核实/)
    await editor.getByRole('switch', { name: '定时发表' }).evaluate(el => el.setAttribute('aria-checked', 'false'))
    await editor.locator('textarea#title').fill('另一篇文章')
    assert.equal((await press('继续核对发布回执', '/continue')).publication?.attention, 'editor')
    assert.equal(await editor.locator('body').getAttribute('data-final-submits'), null)
    await editor.locator('textarea#title').fill(title)
    const confirmed = await press('继续核对发布回执', '/continue')
    assert.ok(confirmed.publication?.confirmedAt)
    assert.equal(confirmed.publication.browserStep, 'confirmed')
    assert.equal(await editor.locator('body').getAttribute('data-final-submits'), '1')
    assert.equal((await press('核对原文回执', '/continue')).publication?.confirmedAt, confirmed.publication.confirmedAt)
    assert.equal(await editor.locator('body').getAttribute('data-final-submits'), '1')
    assert.equal(await editor.locator('body').getAttribute('data-mass-send'), null)
    await editor.locator('#result').evaluate((el, url) => {
      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'dialog')
      dialog.innerHTML = '<h2>发表成功</h2><input readonly>'
      dialog.querySelector('input')!.value = url
      el.replaceChildren(dialog)
    }, url)
    const receipt = await press('核对原文回执', '/continue')
    assert.equal(receipt.publication?.url, url)
    assert.equal(receipt.publication?.status, 'published')
    assert.equal((await app.inject(`/api/runs/${id}/wechat-followup`)).json().originalUrl, url)
    const originalArticle = context.waitForEvent('page')
    await desk.getByRole('link', { name: '打开原文', exact: true }).click()
    const originalPage = await originalArticle
    await originalPage.getByRole('heading', { name: title, exact: true }).waitFor()
    await desk.getByRole('button', { name: '处理留言' }).click()
    await desk.getByRole('heading', { name: '留言收件箱' }).waitFor()
    await desk.getByRole('button', { name: '数据复盘', exact: true }).click()
    await desk.getByLabel('阅读人数').fill('8')
    await desk.getByLabel('本批回复条数').fill('1')
    await desk.getByRole('button', { name: '保存实际数据' }).click()
    await desk.getByText('人工登记', { exact: true }).waitFor()
    const metrics = await app.inject(`/api/runs/${id}/wechat-followup`)
    assert.deepEqual(metrics.json().metrics[0].values, { '阅读人数': 8, '本批回复条数': 1 })
    assert.equal(platform.pages().length, pageCount)
    assert.equal(editorNavigations, 0)
    assert.equal(editor.isClosed(), false)
    assert.equal(await editor.locator('body').getAttribute('data-submits'), '1')
    assert.equal(await editor.locator('textarea#title').inputValue(), title)
  } finally { await browser.close() }
})

test('公众号从草稿箱沿用审核稿，随后以发表记录核对原文', async () => {
  const channel = process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ? 'chrome' : undefined
  const browser = await chromium.launch({ channel, chromiumSandbox: true })
  const origin = 'https://mp.weixin.qq.com'
  const url = origin + '/s/saved-draft-fixture'
  const approved = { title: '核对基层工作经历', digest: '先核对经历口径。', caption: '> 先找公告。\n\n## 核对经历\n\n- 查看 **当年公告**。', layout: 'guide' as const }
  const html = wechatBody(approved.caption, approved)
  const tabs = '<nav><a href="/cgi-bin/records">发表记录</a><a href="/cgi-bin/drafts">草稿箱</a></nav>'
  const article = { ...approved, html, cover: Buffer.alloc(0) }
  let edited = true
  let listed = false
  let savedDraft = true
  let cards = false
  try {
    const context = await browser.newContext()
    await context.route('**/*', route => route.abort())
    await context.route(origin + '/**', route => {
      const address = new URL(route.request().url())
      const path = address.pathname
      if (path === '/cgi-bin/fixture-save') {
        savedDraft = true
        return route.fulfill({ body: 'ok' })
      }
      const fresh = address.searchParams.has('new')
      const content = path === '/cgi-bin/records' ? `<h1>发表记录</h1>${listed ? `<a href="${url}">${approved.title}</a>` : '<p>暂无发表记录</p>'}` :
        path === '/cgi-bin/drafts' ? `<h1>草稿箱</h1>${savedDraft ? cards ?
          `<style>article .actions { visibility: hidden } article:hover .actions { visibility: visible }</style>
          <article><a href="/cgi-bin/appmsg" target="_blank">${approved.title}</a><div class="actions">
          <button onclick="window.open('/cgi-bin/appmsg?from-card')">发表</button></div></article>` :
          `<a href="/cgi-bin/appmsg" target="_blank">${approved.title}</a>` : ''}<a href="/cgi-bin/other">相似标题</a>` :
          path === '/cgi-bin/appmsg' ? `<textarea id="title">${approved.title}</textarea><textarea id="js_description">${approved.digest}</textarea>
          <div contenteditable="true" class="ProseMirror">${html}${edited ? '<p>外部新增文字</p>' : ''}</div>
          <div class="js_cover_preview_new">原封面</div><button id="publish">发表</button><div id="result"></div>
          ${fresh ? `<button class="js_share_type_none_image">选择封面</button><button>从图片库选择</button>
          <div class="weui-desktop-dialog_img-picker"><span>workbench-cover.png</span><button>下一步</button></div>
          <button id="save-draft">保存为草稿</button>` : ''}
          <script>document.querySelector('.ProseMirror').onpaste = event => { event.currentTarget.innerHTML = event.clipboardData.getData('text/html') };
            if (document.querySelector('#save-draft')) document.querySelector('#save-draft').onclick=async()=>{
              await fetch('/cgi-bin/fixture-save'); document.querySelector('#result').textContent='草稿保存成功'; };
            document.querySelector('#publish').onclick=()=>{document.querySelector('#result').innerHTML=
            '<div role="dialog"><h2>发表确认</h2><button>仅发表</button></div>';
            document.querySelector('#result button').onclick=()=>{document.body.dataset.submitted='yes';document.querySelector('#result').innerHTML='<h2>发表成功</h2>'}};
            if (location.search.includes('from-card')) {
              document.querySelector('#result').innerHTML='<div role="dialog"><h2>发表</h2><div><span>群发通知</span><input type="checkbox" checked></div><div><span>分组通知</span><input type="checkbox"></div><div><span>定时发表</span><input type="checkbox"></div><button>发表</button></div>';
              document.querySelector('#result button').onclick=()=>{document.body.dataset.group='yes'};
            }</script>` :
          '<a href="/cgi-bin/appmsg?new" target="_blank">文章</a>'
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: tabs + content })
    })
    const home = await context.newPage()
    await home.goto(origin + '/cgi-bin/home')
    await assert.rejects(submitSavedWechatArticle(home, article, () => {}), /与审核稿不符/)
    assert.equal(await context.pages()[1].locator('body').getAttribute('data-submitted'), null)
    await context.pages()[1].close()
    edited = false
    const result = await submitSavedWechatArticle(home, article, () => {})
    assert.equal(result.pending, true)
    assert.equal(await context.pages()[1].locator('body').getAttribute('data-submitted'), 'yes')
    assert.equal(await context.pages()[1].locator('.ProseMirror blockquote').innerText(), '先找公告。')
    listed = true
    await home.getByRole('link', { name: '发表记录', exact: true }).click()
    assert.equal(await findWechatPublication(home, article), url)
    assert.equal(await submitSavedWechatArticle(home, article, () => assert.fail('已有发表记录不应重新提交')).then(item => item.url), url)
    assert.equal(context.pages().length, 2)
    await context.pages()[1].close()
    listed = false
    savedDraft = false
    await home.goto(origin + '/cgi-bin/home')
    const stages: string[] = []
    const saveFirst = await submitWechatArticle(home, article, (_, step) => { if (step) stages.push(step) }, true)
    assert.equal(saveFirst.pending, true)
    assert.deepEqual(stages, ['editor', 'draft-saving', 'editor', 'opening', 'opened', 'confirming', 'confirmed'])
    assert.equal(await context.pages()[1].locator('body').getAttribute('data-submitted'), null)
    assert.equal(await context.pages()[2].locator('body').getAttribute('data-submitted'), 'yes')
    await context.pages()[2].close()
    await context.pages()[1].close()
    cards = true
    const cardResult = await submitSavedWechatArticle(home, { ...article, runId: 'card-run' }, () => {})
    assert.equal(cardResult.attention, 'confirm')
    const active = context.pages()[1]
    assert.match(active.url(), /from-card/)
    assert.equal(await active.locator('body').getAttribute('data-group'), null)
    await active.locator('#result').evaluate(el => {
      el.innerHTML = '<div role="dialog"><h2>发表</h2><p>已开启群发通知</p><button>继续发表</button></div>'
      el.querySelector('button')!.onclick = () => { document.body.dataset.group = 'yes' }
    })
    const group = await continueWechatArticle(context, { ...article, runId: 'card-run' }, false, () => {})
    assert.equal(group.attention, 'confirm')
    assert.match(group.message, /群发通知/)
    assert.equal(await active.locator('body').getAttribute('data-group'), null)
    await active.locator('#result').evaluate(el => { el.innerHTML = '<div role="dialog"><h2>请使用微信扫一扫</h2></div>' })
    assert.equal((await continueWechatArticle(context, { ...article, runId: 'card-run' }, false, () => {})).attention, 'verify')
    await active.locator('#result').evaluate((el, address) => {
      el.innerHTML = '<h2>发表成功</h2><a>查看原文</a>'
      el.querySelector('a')!.href = address
    }, url)
    assert.equal((await continueWechatArticle(context, { ...article, runId: 'card-run' }, true, () => {})).url, url)
  } finally { await browser.close() }
})

test('小红书编辑步骤保存 AI 声明，只有原帖图文一致才通过核对', async () => {
  const browser = await chromium.launch({
    channel: process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ? 'chrome' : undefined, chromiumSandbox: true,
  })
  try {
    const page = await browser.newPage()
    const title = '本地验证笔记'
    const note = 'https://www.xiaohongshu.com/explore/000000000000000000000001'
    const photo = '<img src="data:image/png;base64,AA==">'
    let valid = true
    await page.route('https://www.xiaohongshu.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: `<h1 id="detail-title">${title}</h1><p id="detail-desc">${valid ? '两段正文' : '正文不符'}</p><div class="media-container">${[1, 2, 3, 4].map(index =>
        `<div class="swiper-slide">${photo.replace('AA==', index + 'A==')}</div>`).join('')}</div>
        <div class="engage-bar-container"><div class="like-wrapper"><span class="count">1,018</span></div>
        <div class="collect-wrapper"><span class="count">0</span></div><div class="chat-wrapper"><span class="count">评论</span></div></div>`,
    }))
    const manager = 'https://creator.xiaohongshu.com/new/note-manager'
    await page.route(manager, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: `<article><h3>${title}</h3><a href="${note}">查看原帖</a></article>` }))
    await page.route(xhsRecipe.editor, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <input type="file" accept="image/*" multiple onchange="document.querySelector('main').hidden=false">
      <main hidden>
        <input placeholder="填写标题会有更多赞哦">
        <div class="tiptap ProseMirror" contenteditable="true"><p><br></p></div>
        <div data-editor="unrelated" contenteditable="true">保持原样</div>
        <button onclick="this.nextElementSibling.hidden=false">添加内容类型声明</button>
        <div hidden><button onclick="this.parentNode.previousElementSibling.textContent=this.textContent; this.parentNode.hidden=true">笔记含AI合成内容</button></div>
        <div class="menu-panel" onclick="document.body.dataset.wrong='sidebar'"><div class="btn-inner"><span class="btn-text">发布笔记</span></div></div>
        <div class="publish-page-content"><xhs-publish-btn submit-text="发布" save-text="暂存离开" submit-disabled="false" submit-loading="false"></xhs-publish-btn></div>
      </main>
      <article hidden><span>发布成功</span><a data-href="${note}" title="${title}">原帖</a></article>
      <script>
        customElements.define('xhs-publish-btn', class extends HTMLElement {
          connectedCallback() {
            this.style.display = 'block'
            const root = this.attachShadow({mode:'closed'})
            root.innerHTML = '<button>暂存离开</button><button>发布</button>'
            root.firstElementChild.onclick = () => document.body.dataset.wrong = 'draft'
            root.lastElementChild.onclick = () => {
              const article = document.querySelector('article')
              article.querySelector('a').href = article.querySelector('a').dataset.href
              article.hidden = false
            }
          }
        })
      </script>`,
    }))
    await page.goto(xhsRecipe.editor)
    assert.equal(await xhsEditor(page, [resolve('public/content.png')]), 'ready')
    await page.locator(xhsRecipe.title).fill(title)
    await fillXhsCaption(page, '两段\n\n正文')
    assert.match(await page.locator(xhsRecipe.body).innerText(), /^两段\n{2,}正文$/)
    assert.equal(await page.locator('[data-editor="unrelated"]').innerText(), '保持原样')
    await markXhsGenerated(page)
    assert.equal(await page.getByText('笔记含AI合成内容', { exact: true }).filter({ visible: true }).count(), 1)
    await verifyXhsEditor(page, { title, caption: '两段\n\n正文' })
    await assert.rejects(verifyXhsEditor(page, { title, caption: '两段\n\n正文' }, 'original'), /AI 声明/)
    await assert.rejects(verifyXhsEditor(page, { title, caption: '正文被改' }), /尚未提交/)
    const submit = await readyXhsSubmit(page)
    assert.equal(await page.getByText('发布成功').isVisible(), false)
    await submit.click()
    assert.equal(await page.locator('body').getAttribute('data-wrong'), null)
    assert.equal((await waitForXhsSubmission(page)).accepted, true)
    assert.equal(await verifyXhsPublication(page, title, '两段正文', 4), note)
    assert.deepEqual(await readXhsPublicMetrics(page, note, title), { likes: 1018, saves: 0 })
    await page.goto('about:blank')
    assert.equal(await verifyXhsPublication(page, title, '两段正文', 4), note)
    await page.unroute(manager)
    await page.route(manager, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: `<article><h3>${title}</h3><span>审核中</span></article>` }))
    await page.goto('about:blank')
    await assert.rejects(verifyXhsPublication(page, title, '两段正文', 4), /「审核中」/)
    valid = false
    await page.goto(xhsRecipe.editor)
    await xhsEditor(page, [resolve('public/content.png')])
    await page.locator(xhsRecipe.title).fill(title)
    await (await readyXhsSubmit(page)).click()
    await assert.rejects(verifyXhsPublication(page, title, '两段正文', 4), /图文和审核稿未核对一致/)
    await page.route(xhsRecipe.editor, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<script>setTimeout(() => location.assign("/login"), 100)</script>',
    }))
    await page.route('https://creator.xiaohongshu.com/login', route => route.fulfill({ body: '登录' }))
    await page.goto(xhsRecipe.editor)
    assert.equal(await xhsEditor(page, []), 'login')
    assert.equal(xhsResource(new URL('https://creator.xiaohongshu.com.evil.example'), true), false)
    assert.equal(xhsResource(new URL('https://img.xhscdn.com/a'), true), false)
  } finally { await browser.close() }
})

test('协作台通过真实浏览器提交已审图文并核对回执，异常时避免重复发布', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'workbench-browser-test-'))
  const store = new Store(':memory:')
  const cms = Fastify({ bodyLimit: 8_000_000 })
  const published: { title: string; body: string; files: number }[] = []
  let loginRequired = true
  let showReceipt = true
  const html = 'text/html; charset=utf-8'
  cms.get('/login', async (_, reply) => reply.type(html).send('<label>账号 <input></label>'))
  cms.get('/editor', async (_, reply) => {
    if (loginRequired) return reply.redirect('/login')
    return reply.type(html).send(`<!doctype html><form method="post" action="/submit">
      <label>标题 <input id="title" name="title" required></label>
      <label>正文 <textarea id="body" name="body" required></textarea></label>
      <label>图卡 <input id="images" name="images" type="file" multiple required></label>
      <button id="submit">发布</button></form>
      <script>
        document.querySelector('form').addEventListener('submit', async event => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const files = await Promise.all(form.getAll('images').map(async file => ({
            type: file.type, header: Array.from(new Uint8Array(await file.slice(0, 8).arrayBuffer()))
          })))
          const response = await fetch('/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: form.get('title'), body: form.get('body'), files }) })
          if (response.ok) { const { href } = await response.json(); if (href) {
            const link = document.createElement('a')
            link.id = 'receipt'; link.href = href; link.textContent = '查看原文'; document.body.append(link)
          } }
        })
      </script>`)
  })
  cms.post<{ Body: { title: string; body: string; files: { type: string; header: number[] }[] } }>('/submit', async request => {
    for (const file of request.body.files) {
      assert.equal(file.type, 'image/png')
      assert.deepEqual(file.header, [137, 80, 78, 71, 13, 10, 26, 10])
    }
    published.push({ title: request.body.title, body: request.body.body, files: request.body.files.length })
    return { href: showReceipt ? '/articles/' + published.length : null }
  })
  cms.get<{ Params: { id: string } }>('/articles/:id', async (request, reply) => {
    const article = published[Number(request.params.id) - 1]
    const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    return article ? reply.type(html).send(`<h1>${escape(article.title)}</h1><article>${escape(article.body)}</article>`) : reply.code(404).send()
  })
  const origin = await cms.listen({ host: '127.0.0.1', port: 0 })
  const config = {
    name: '内部文章站', editor: origin + '/editor', login: origin + '/login',
    title: '#title', body: '#body', images: '#images', submit: '#submit',
    receipt: '#receipt', receiptTitle: 'h1', receiptPath: '/articles/',
  }
  let app: Awaited<ReturnType<typeof createApp>>['app'] | undefined
  let viewer: Browser | undefined
  t.after(async () => {
    await viewer?.close()
    await app?.close()
    await cms.close()
    store.close()
    await rm(folder, { recursive: true, force: true })
  })
  const channel = process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ? 'chrome' : undefined
  const workspace = await createApp({
    store, artifactDirectory: folder, frontendDirectory: resolve('dist'), scheduler: false, seedPreview: false, sampleDelay: 0,
    browserPublisher: { recipe: config, profileDirectory: join(folder, 'browser'), headless: true, channel },
  })
  app = workspace.app
  const desk = await app.listen({ host: '127.0.0.1', port: 0 })
  const inject = app.inject.bind(app)
  const start = await inject({ method: 'POST', url: '/api/xiaohongshu/start', payload: { mode: 'sample' } })
  assert.equal(start.statusCode, 201)
  const sample = start.json<RunDetail>().run
  const getRun = () => workspace.engine.detail(sample.id).run
  const approved = await until(getRun, run => run.status === 'approval')
  const { input } = attemptOf(approved.nodes['ig-approve'])!
  assert.ok(Array.isArray(input.posts))
  const post = input.posts[0]
  const edited = '审核后的正文。\n第二行。'
  const approve = await inject({ method: 'POST', url: `/api/runs/${sample.id}/approval/ig-approve`,
    payload: { decision: 'approve', output: { ...input, posts: [{ ...post, caption: edited }] } } })
  assert.equal(approve.statusCode, 200, approve.body)
  const run = await until(getRun, item => item.status === 'success')
  const live = { ...run, mode: 'live', id: randomUUID() } satisfies Run
  store.put('runs', live.id, live)
  const path = (id: string) => `/api/runs/${id}/browser-publication`
  const target = (await inject(path(live.id))).json<BrowserPublication>().target!
  assert.equal(target.origin, origin)
  const publish = (id: string, targetId = target.id) => inject({ method: 'POST', url: path(id), payload: { targetId } })
  assert.equal((await publish(sample.id)).statusCode, 409)
  assert.equal((await publish(live.id, 'a'.repeat(64))).statusCode, 409)
  const pending = { ...live, id: randomUUID(), status: 'approval' } satisfies Run
  store.put('runs', pending.id, pending)
  assert.equal((await publish(pending.id)).statusCode, 409)
  const job = async (id: string) => (await inject(path(id))).json<BrowserPublication>().job
  assert.equal((await publish(live.id)).statusCode, 202)
  await until(() => job(live.id), item => item?.status === 'needs-login', 20_000)
  assert.equal(published.length, 0)
  loginRequired = false
  viewer = await chromium.launch({ channel, chromiumSandbox: true })
  const page = await viewer.newPage({ viewport: { width: 390, height: 844 } })
  const duplicateKeys: string[] = []
  page.on('console', message => { if (message.text().includes('same key')) duplicateKeys.push(message.text()) })
  await page.goto(`${desk}/?screen=crew&project=xhs-account-operation&run=${live.id}`)
  await page.getByRole('button', { name: '发布回执', exact: true }).click()
  await page.getByText('网页发布', { exact: true }).click()
  const publishButton = page.getByRole('button', { name: '重试发布到内部文章站' })
  const [requested] = await Promise.all([
    page.waitForResponse(response => response.url() === desk + path(live.id) && response.request().method() === 'POST', { timeout: 10_000 }),
    publishButton.click({ timeout: 10_000 }),
  ])
  assert.equal(requested.status(), 202)
  assert.equal((await publish(live.id)).statusCode, 202)
  const receipt = await until(() => job(live.id), item => item?.status === 'published', 20_000)
  assert.equal(receipt?.url, origin + '/articles/1')
  const proof = page.getByRole('link', { name: '打开网站原文' })
  await proof.waitFor({ timeout: 10_000 })
  assert.equal(await proof.getAttribute('href'), receipt?.url)
  assert.equal(await page.getByRole('heading', { name: '发布与原帖回执', exact: true }).count(), 1)
  assert.deepEqual(duplicateKeys, [])
  assert.ok(await page.getByRole('region', { name: '网页发布' }).evaluate(section => section.scrollWidth <= section.clientWidth))
  assert.deepEqual(published, [{ title: post.title, body: edited, files: 4 }])
  assert.equal((await publish(live.id)).json<BrowserPublishJob>().status, 'published')
  assert.ok(store.events(live.id).some(event => event.message.includes('核对标题')))

  const second = { ...live, id: randomUUID() }
  store.put('runs', second.id, second)
  showReceipt = false
  await until(() => publish(second.id), response => response.statusCode === 202)
  const unknown = await until(() => job(second.id), item => item?.status === 'unknown', 20_000)
  assert.equal(unknown?.url, undefined)
  assert.equal((await publish(second.id)).json<BrowserPublishJob>().status, 'unknown')
  assert.equal(published.length, 2)

  const interrupted = { ...unknown!, status: 'running', runId: randomUUID() } satisfies BrowserPublishJob
  store.put('browser-publish-jobs', interrupted.runId, interrupted)
  const restored = browserPublisher(store, folder)
  assert.equal(restored.read({ ...live, id: interrupted.runId }).job?.status, 'unknown')
  assert.throws(() => browserPublisher(store, folder, {
    recipe: { ...config, editor: 'https://creator.xiaohongshu.com./editor', login: undefined }, profileDirectory: folder,
  }), /允许自动化/)
})
