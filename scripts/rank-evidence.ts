import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { rankEvidence } from '../shared/rankEvidence.ts'

const input = z.object({ items: z.array(z.object({
  url: z.url({ protocol: /^https$/ }), title: z.string(), observation: z.string(),
  date: z.string().optional(), count: z.number().int().nonnegative().safe().optional(), proof: z.string().optional(),
})) })
try {
  const { items } = input.parse(JSON.parse(readFileSync(process.argv[2] || 0, 'utf8')))
  process.stdout.write(JSON.stringify(rankEvidence(items), null, 2) + '\n')
} catch {
  process.stderr.write('需要包含 items 数组的研究资产 JSON，每条需要链接、标题和观察。\n')
  process.exitCode = 1
}
