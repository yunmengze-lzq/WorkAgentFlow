import type { Skill } from './workbench.ts'
import { wechatDesignSource } from './skillSources.ts'

const instagram: Record<string, string> = {
  'ig-audit': '用已有账号数据复盘触达、互动和转化，并整理下一轮实验。',
  'ig-caption': '检查帖文开头、行动引导、自然搜索词和标签。',
  'ig-carousel': '把一个主题编成多页轮播稿，规划封面、逐页信息和结尾。',
  'ig-comment': '规划有针对性的公开评论活动，需要结合账号策略和人工审核。',
  'ig-dm': '起草私信内容和跟进话术，需要独立的账号授权及审核。',
  'ig-human': '识别模板化措辞并改写，完整检查依赖上游脚本。',
  'ig-plan': '根据受众、素材和时间安排内容日历与验证实验。',
  'ig-profile': '梳理简介、定位与置顶内容，让访客快速理解账号。',
  'ig-reel': '编写短视频开场与脚本，规划镜头、画面文字和行动提示。',
  'ig-reply': '按真实评论语境起草有针对性的回复，并引用原评论。',
  'ig-repurpose': '将已有原创素材改编为不同内容形式。',
  'ig-story': '规划快拍顺序、每屏信息和互动设计。',
  'ig-viral': '研究有明显表现的帖子，整理公开来源、内容结构和可验证的线索。',
}
const cliUses: Record<string, [string, string]> = {
  '3mf': ['3MF 三维模型', '检查、修复和比较用于 3D 打印的网格文件。'],
  qgis: ['QGIS 地图', '管理地图图层，运行地理处理并导出地图。'],
  adguardhome: ['AdGuard Home', '管理 DNS 过滤规则与网络级广告拦截。'],
  anygen: ['AnyGen', '通过命令行生成演示稿、文档等内容。'],
  audacity: ['Audacity 音频', '编辑音轨、应用音频处理并导出成品。'],
  blender: ['Blender 三维', '创建或调整场景、材质、镜头和渲染。'],
  calibre: ['Calibre 电子书', '整理电子书库、元数据与电子书格式。'],
  chromadb: ['ChromaDB', '管理向量集合、写入文本并查找相似内容。'],
  comfyui: ['ComfyUI 生图', '管理生图工作流并向已运行的 ComfyUI 提交任务。'],
  drawio: ['Draw.io 流程图', '创建、编辑和导出流程图或架构图。'],
  gimp: ['GIMP 修图', '编辑图片图层、应用变换并导出图像。'],
  inkscape: ['Inkscape 矢量图', '编辑 SVG 和导出矢量设计。'],
  'obs-studio': ['OBS Studio', '编辑直播或录屏的场景配置与来源。'],
  obsidian: ['Obsidian 笔记', '管理 Markdown 笔记、链接和知识库目录。'],
  ollama: ['Ollama 模型', '查看和调用本机模型运行服务。'],
  libreoffice: ['LibreOffice 办公', '处理文档、表格或幻灯片。'],
  zotero: ['Zotero 文献', '管理文献条目与参考书目。'],
}

export function catalogTitle(name: string, repository: string, path: string) {
  return repository.toLowerCase().endsWith('/cli-anything') ? cliUses[path.split('/')[0].toLowerCase()]?.[0] ?? name : name
}

export function catalogKind(repository: string, path: string) {
  if (repository.toLowerCase() === wechatDesignSource.repository) return '工具指南'
  return /\/(?:cli-anything|last30days-skill)$/i.test(repository) || /\/instagram-agent-skill$/i.test(repository) && /\/ig-(caption|human)\/SKILL\.md$/.test(path)
    ? '工具指南' : '可绑定文档'
}

export function catalogAnalysis(name: string, repository = '', path = ''): Skill['analysis'] {
  if (repository.toLowerCase() === wechatDesignSource.repository) return {
    category: '微信公众号排版', summary: '为 Markdown 稿件选择文章结构和主题，生成公众号富文本，并检查排版兼容性。',
    useCases: ['公众号长文排版', '查看上游主题与校验规则'], prerequisites: ['完整上游排版流程依赖其主题文件和校验脚本'], method: 'catalog',
  }
  if (repository.endsWith('/instagram-agent-skill') && instagram[name]) return {
    category: 'Instagram 运营', summary: instagram[name], useCases: ['内容调研、策划或交付'],
    prerequisites: /caption|human/.test(name) ? ['原版运行需要脚本'] : ['提供与任务相关的内容或账号数据'], method: 'catalog',
  }
  if (repository.endsWith('/last30days-skill')) return {
    category: '趋势研究', summary: '从近 30 天的多个来源采集线索，整理近期主题、证据与参考出处。',
    useCases: ['热点验证', '研究简报'], prerequisites: ['原版采集依赖 Python 运行时和可用数据源'], method: 'catalog',
  }
  if (repository.toLowerCase().endsWith('/cli-anything')) {
    const app = path.split('/')[0].toLowerCase()
    return {
      category: '应用工具指南', summary: cliUses[app]?.[1] ?? (app === 'cli-hub-matrix'
        ? '按任务类型查找可以搭配使用的应用和命令行工具。'
        : `查看 ${app || name} 支持的命令、适用任务和运行要求。`),
      useCases: ['评估软件能否接入工作流'], prerequisites: ['需要该指南要求的软件和命令行运行环境'], method: 'catalog',
    }
  }
}
