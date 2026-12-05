import type { Data, Skill } from '../shared/workbench.ts'

export function nextAction(text: string) {
  return /(?:今天就|下一步|请(?:先|把|提|告)|现在就|试着|马上(?:试|做)|先.{0,14}(?:记录|提供|选择))/.test(text)
}

export function checkSkillOutput(skills: Skill[], output: Data) {
  return skills.flatMap(skill => {
    const finding = inspect(skill, output)
    return finding ? [{ skillId: skill.id, skill: skill.name, version: skill.version, ...finding }] : []
  })
}

function inspect(skill: Skill, output: Data): { passed: boolean; detail: string } | undefined {
  const skillId = skill.id
  if (skillId === 'caption-review' && skill.version >= 2) {
    const captions: string[] = Array.isArray(output.posts) ? output.posts.flatMap(post => typeof post?.caption === 'string' ? [post.caption] : [])
      : typeof output.text === 'string' ? [output.text] : []
    if (!captions.length) return
    const results = captions.map(caption => {
      const text = caption.trim()
      const length = Array.from(text).length
      const opening = Array.from(text.split(/\r?\n/)[0]).length
      const hashtags = [...text.matchAll(/(?:^|\s)#[\p{L}\p{M}\p{N}_]+/gu)].length
      return { passed: length > 0 && length <= 2200 && opening <= 125 && hashtags <= 5,
        detail: `正文 ${length}/2200 字符，开头 ${opening}/125 字符，标签 ${hashtags}/5 个。` }
    })
    if (results.length === 1) return results[0]
    const failed = results.flatMap((result, index) => result.passed ? [] : [String(index + 1)])
    return { passed: !failed.length, detail: `${results.length - failed.length}/${results.length} 条符合文案、首行和标签限制。${failed.length ? ' 请检查第 ' + failed.join('、') + ' 条。' : ''}` }
  }
  if (skillId === 'trend-digest' && skill.version >= 2) {
    const passed = Array.isArray(output.sources) && output.sources.some(source => typeof source === 'string' && source.trim())
    return { passed, detail: passed ? '产物保留了来源条目。' : '当前产物缺少来源条目。' }
  }
  if (skillId === 'source-check') {
    const passed = Array.isArray(output.sources) && output.sources.some(source => typeof source === 'string' && source.trim())
    return { passed, detail: passed ? '产物保留了来源条目。' : '产物目前没有可核对的来源条目。' }
  }
  if (skillId === 'reader-first') {
    const passed = typeof output.text === 'string' && nextAction(output.text)
    return { passed, detail: passed ? '检测到一个可执行的下一步提示。' : '没有检测到清晰的下一步提示，可在审稿时补充。' }
  }
  if (skillId === 'delivery-review' && ('decision' in output || 'feedback' in output)) {
    const passed = ['approve', 'revise'].includes(String(output.decision)) && typeof output.feedback === 'string' && Boolean(output.feedback.trim())
    return { passed, detail: passed ? '审稿产物包含决定与反馈。' : '审稿产物需包含决定及反馈。' }
  }
}
