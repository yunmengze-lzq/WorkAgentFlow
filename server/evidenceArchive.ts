import { crc32 } from 'node:zlib'
import type { Data } from '../shared/workbench.ts'

export function evidenceArchive(evidence: Data, deliverable?: Data) {
  const folder = 'instagram-evidence'
  const entries: [string, unknown][] = [
    [`${folder}/research.json`, evidence],
    [`${folder}/posts.json`, evidence.posts],
    [`${folder}/accounts.json`, evidence.accounts],
  ]
  if (Array.isArray(evidence.webSources)) entries.push([`${folder}/web-sources.json`, evidence.webSources])
  if (Array.isArray(evidence.ownPosts)) entries.push([`${folder}/own-posts.json`, evidence.ownPosts])
  if (deliverable) entries.push([`${folder}/approved-delivery.json`, deliverable])
  return fileArchive(entries.map(([name, value]) => [name, Buffer.from(JSON.stringify(value, null, 2) + '\n')]))
}

export function fileArchive(entries: [string, Buffer][]) {
  const files: Buffer[] = [], index: Buffer[] = []
  let offset = 0
  for (const [name, content] of entries) {
    const filename = Buffer.from(name)
    const crc = crc32(content)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(content.length, 18)
    header.writeUInt32LE(content.length, 22)
    header.writeUInt16LE(filename.length, 26)
    files.push(header, filename, content)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(content.length, 20)
    record.writeUInt32LE(content.length, 24)
    record.writeUInt16LE(filename.length, 28)
    record.writeUInt32LE(offset, 42)
    index.push(record, filename)
    offset += header.length + filename.length + content.length
  }
  const ending = Buffer.alloc(22)
  ending.writeUInt32LE(0x06054b50)
  ending.writeUInt16LE(entries.length, 8)
  ending.writeUInt16LE(entries.length, 10)
  ending.writeUInt32LE(index.reduce((total, item) => total + item.length, 0), 12)
  ending.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, ...index, ending])
}
