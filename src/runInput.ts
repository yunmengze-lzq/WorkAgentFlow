import type { Data } from '../shared/workbench.ts'
import { parseData } from './WorkspaceViews.tsx'

function csvRows(text: string) {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++ }
      else if (quoted || !field) quoted = !quoted
      else throw new Error('CSV 引号格式无效。')
    } else if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      row.push(field); field = ''
      if (char !== ',') {
        rows.push(row); row = []
        if (char === '\r' && text[index + 1] === '\n') index++
      }
    } else field += char
  }
  if (quoted) throw new Error('CSV 有未结束的带引号字段。')
  if (field || row.length) rows.push([...row, field])
  return rows.filter(fields => fields.some(value => value.trim()))
}

export async function readRecords(file: File, topic: string): Promise<Data> {
  if (file.size > 450_000) throw new Error('请选择 450 KB 以内的 JSON 或 CSV 文件。')
  const text = (await file.text()).replace(/^\uFEFF/, '')
  if (!/\.csv$/i.test(file.name)) {
    const json: unknown = JSON.parse(text)
    if (Array.isArray(json)) return { topic, records: json }
    const object = parseData(text)
    if (!Array.isArray(object.records)) throw new Error('JSON 文件须为数组，或包含 records 数组。')
    return { ...object, topic: typeof object.topic === 'string' ? object.topic : topic }
  }
  const [header, ...rows] = csvRows(text)
  const names = (header ?? []).map(name => name.trim().toLowerCase())
  const date = names.findIndex(name => name === 'date' || name === '日期')
  const title = names.findIndex(name => name === 'title' || name === '标题')
  const body = names.findIndex(name => ['text', '内容', '消息'].includes(name))
  const source = names.findIndex(name => name === 'source' || name === '来源')
  if (date < 0 || body < 0 || !rows.length) throw new Error('CSV 需要日期与内容两列。可以附上标题和来源。')
  return { topic, records: rows.map(row => ({
    date: row[date]?.trim(), text: row[body]?.trim(),
    title: row[title]?.trim() || row[body]?.trim().slice(0, 60), source: row[source]?.trim() || '导入的消息',
  })) }
}
