import type { Skill } from './workbench.ts'

export interface SkillCriterion {
  label: string
  passed: boolean
  evidence: string
  action: string
}

export function assessSkill(skill: Skill): SkillCriterion[] {
  const body = skill.instructions
  return [
    { label: '任务边界', passed: Boolean(skill.description.trim()), evidence: skill.description || '缺少功能摘要。', action: '补充适用任务和使用场景。' },
    { label: '输入要求', passed: !!skill.protocol?.input.trim() || /(?:输入|前置条件|prerequisites|inputs?\b|required context)/i.test(body), evidence: skill.protocol?.input || '按正文中的输入和前置条件标记检查。', action: '列出必需输入及缺失时的处理。' },
    { label: '交付格式', passed: !!skill.protocol?.output.trim() || /(?:输出|交付|output|deliverable|response format)/i.test(body), evidence: skill.protocol?.output || '按正文中的输出或交付标记检查。', action: '补充交付结构、长度或示例。' },
    { label: '验收标准', passed: !!skill.protocol?.checks.some(value => value.trim()) || /(?:检查清单|验收|checklist|validation|verify)/i.test(body), evidence: skill.protocol?.checks.join('、') || '按正文中的检查或验收标记检查。', action: '添加可用具体样例判定的检查项。' },
    { label: '版本来源', passed: !!skill.revision || !skill.source, evidence: skill.revision ? `固定提交 ${skill.revision.slice(0, 10)}` : skill.source ? '来源链接未固定提交。' : `本地资产 v${skill.version}`, action: '保存对应的仓库提交。' },
    { label: '运行依赖', passed: skill.kind === 'guide' ? !!skill.integration : !/(?:python3?\s+[^\n]+\.py|npm install|pip install|bash\s+[^\n]+\.sh)/i.test(body), evidence: skill.integration || '扫描正文中常见的脚本与安装命令。', action: '将工具依赖单独标注，或提供可直接使用的文档版本。' },
  ]
}
