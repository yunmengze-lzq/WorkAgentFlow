import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, createServer } from 'node:net'
import { once } from 'node:events'

const windows = process.platform === 'win32'
const base = process.env.LOCALAPPDATA
if (!base) throw new Error('找不到当前 Windows 用户的数据目录。')
const data = join(base, 'AgentWorkbench', 'data')
const profile = createHash('sha256').update(windows ? data.toLowerCase() : data).digest('hex').slice(0, 20)
const endpoint = windows ? '\\\\.\\pipe\\AgentWorkbench-' + profile : join(tmpdir(), 'workbench-' + profile + '.sock')
const noOpen = process.argv.includes('--no-open')

function show(address) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(address)) throw new Error('工作台返回了无效的本机地址。')
  if (noOpen) return
  execFile(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'),
    ['url.dll,FileProtocolHandler', address], error => {
      if (error) console.log(`请在浏览器打开 ${address}`)
    })
}

let running
const instance = createServer(socket => {
  socket.on('error', () => socket.destroy())
  socket.setTimeout(15_000, () => socket.destroy())
  void running.then(address => socket.end(address), () => socket.destroy())
}).unref()

try {
  instance.listen(endpoint)
  await once(instance, 'listening')
  mkdirSync(data, { recursive: true })
  Object.assign(process.env, {
    WORKBENCH_HOST: '127.0.0.1',
    WORKBENCH_PORT: '0',
    WORKBENCH_DATA: data,
    WORKBENCH_ORIGIN: '',
    WORKBENCH_PASSWORD: '',
    WORKBENCH_LOCAL_DESKTOP: 'true',
    WORKBENCH_SEED_PREVIEW: 'false',
    WORKBENCH_BROWSER_CHANNEL: '',
    WORKBENCH_BROWSER_PUBLISH_RECIPE: '',
    ...(windows ? { PLAYWRIGHT_BROWSERS_PATH: join(process.cwd(), 'browsers') } : {}),
  })
  running = import('./server/main.ts').then(({ address }) => address)
  const address = await running
  console.log('工作台正在本机运行。按 Ctrl+C 可以停止。')
  show(address)
} catch (error) {
  if (error.code !== 'EADDRINUSE') throw error
  const socket = connect(endpoint).setEncoding('utf8')
  socket.setTimeout(16_000, () => socket.destroy(new Error('工作台正在启动，请稍后打开。')))
  let address = ''
  socket.on('data', value => { address += value })
  await once(socket, 'end')
  show(address)
  console.log(`已打开现有工作台 ${address}`)
}
