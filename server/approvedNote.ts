import { z } from 'zod'
import { attemptOf, type Run } from '../shared/workbench.ts'
import { isXhsOperation } from '../shared/xiaohongshu.ts'
import { AppError } from './validation.ts'

const artifactPath = '/api/artifacts/'
const noteText = z.string().refine(value => value.trim().length > 0)
const noteSchema = z.array(z.object({
  title: noteText,
  caption: noteText,
  images: z.array(z.object({ url: z.string().regex(/^\/api\/artifacts\/[a-f0-9-]{36}\.(?:png|jpeg)$/) })).min(1).max(4),
})).length(1)

export function approvedNote(run: Run) {
  const approval = attemptOf(run.nodes['ig-approve'])
  const post = noteSchema.safeParse(approval?.output?.posts)
  if (!isXhsOperation(run.workflowId) || approval?.status !== 'success' || !post.success || (!run.uploadedArticle && post.data[0].images.length !== 4)) {
    throw new AppError('请先确认标题、正文和成品图。', 409)
  }
  const [note] = post.data
  return { ...note, images: note.images.map(image => image.url.slice(artifactPath.length)) }
}
