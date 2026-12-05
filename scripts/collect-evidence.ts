import { resolve } from 'node:path'
import { config } from 'dotenv'
import { loadModelCredentials } from '../server/modelCredentials.ts'
import { prepareOperationResearch, researchInput } from '../server/research.ts'
import { Store } from '../server/store.ts'

config({ path: ['.env.local', '.env'], quiet: true })
const [platform, metric, niche] = process.argv.slice(2)
const input = researchInput.safeParse({ platform, metric, niche })
if (!input.success) {
  process.stderr.write('用法：npm run --silent collect-evidence -- <平台> <likes|views|comments|saves> "<领域>"\n')
  process.exitCode = 1
} else {
  const store = new Store(':memory:')
  try {
    loadModelCredentials(resolve(process.env.WORKBENCH_DATA || 'data', 'model-credentials'))
    const result = await prepareOperationResearch(store, input.data, true)
    if (result.sourceNote) process.stderr.write(result.sourceNote + '\n')
    process.stdout.write(JSON.stringify(result.asset, null, 2) + '\n')
  } catch (cause) {
    process.stderr.write((cause instanceof Error ? cause.message : '公开来源采集失败。') + '\n')
    process.exitCode = 1
  } finally { store.close() }
}
