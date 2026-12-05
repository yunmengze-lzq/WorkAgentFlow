export const wechatDesignSource = { repository: 'isjiamu/gzh-design-skill', revision: '750a50dffdc4abb5e853b98136dad13a57e64ce3', label: '微信公众号排版', count: 1, detail: '文章结构、版式和公众号富文本校验', path: 'SKILL.md' } as const

export const skillSources = [
  { repository: 'Jakeschincariol/instagram-agent-skill', revision: 'd03c56bb598be770c60b201f94237e5d1a4268a6', label: 'Instagram Agent Skills', count: 13, detail: '文案、选题、复盘与运营文档' },
  { repository: 'mvanhorn/last30days-skill', revision: 'ed7ec6752b766ea3eb62239b374900764e9b5453', label: 'last30days', count: 1, detail: '近 30 天专题研究方法和运行指南' },
  { repository: 'HKUDS/CLI-Anything', revision: '34f519533bc175d2fe287ab8316b0dd99bb9cc43', label: 'CLI-Anything', count: 151, detail: '各应用的命令行工具指南' },
  wechatDesignSource,
] as const
