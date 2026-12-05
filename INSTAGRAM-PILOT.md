# Instagram 首周运营校验

在协作台选择「Instagram 运营组」，点「开始运营」，选择执行模式、细分领域和每天 1–2 条。可以先用内置示例验证审批和导出。真实运行选择公开搜索、授权账号读取或手动导入。

同一次运行可以在协作现场查看交接，在工作流画布查看依赖，在运行记录检查用量和下载产物。固定分工包括调研、文案、Canva 视觉、Later 排期和互动与变现复盘。调研后，互动与文案可以并行。文案交付后，设计和排期并行。各路产物齐备才进入人工审批。

## 证据

- **自动搜索公开来源**。只需输入细分领域，使用已配置的 DeepSeek Search API 获取索引结果并归档。Instagram 帖子、账号和第三方网页分别计数。公开搜索排序不能用作 Instagram 播放或互动排名。
- **读取自己的 Instagram**。到右上角「模型接入」配置 Meta Instagram Login 专业账号的用户 ID 和访问令牌。需具备 `instagram_business_basic` 权限；同步评论还需要 `instagram_business_manage_comments`。也可在部署侧配置 `INSTAGRAM_USER_ID` 和 `INSTAGRAM_ACCESS_TOKEN`。读取帖子和部分评论时会写入本次运行记录。评论正文会由互动 Agent 处理。
- **手动导入**。已有 ViralFindr 数据时可导入 10 条帖子和 10 个页面。按下列步骤整理。


1. 在 ViralFindr 用细分词、标签和相关账号搜索。先限定内容语言、观察窗口和内容格式。对同类内容按可获得的播放或互动指标比较，记录指标日期与口径。
2. 保存本次样本里表现突出的 10 条帖子和 10 个相关页面。记录链接、可观察到的表现和结构，缺少指标时留空。工作台的「下载空白证据表」提供 JSON 字段。也可粘贴两组用制表符分隔的链接、观察和指标。
3. 真实模式会检查两组数量、链接类型、重复链接、观察内容和样例占位。下载的 ZIP 里有独立的帖子、页面和调研文件，审批完成后还会包含交付包，并可下载排期 CSV。该表用于审核和交接，可根据使用的 Canva 或 Later 流程选择字段。

## 内容、发布与反馈

| 环节 | 工作台交付 | 服务端接力 |
| --- | --- | --- |
| 研究与创作 | 账号简介、七天原创文案、每条内容的 Canva 版式说明 | 先核对每个事实和素材来源，再根据版式说明制作原创媒体 |
| Canva | 标题、文案和设计说明 | 需要有权使用的模板和 Canva 授权。官方 Connect API 可给模板填充，经预览后导出媒体 |
| Later | 每天的条目和可选日期 | 在 Later 选择已授权的专业账号，上传已批准媒体和文案，检查支持 Auto Publish 的格式及具体时段 |
| 评论 | 有实际评论输入时提供不重复的逐条回复草稿 | 在 Later Social Inbox 或 Instagram 审核后回复。后续热门内容可另存证据并在下次运行复盘 |
| 变现 | 列出受众需求、原创内容验证和变现思路 | 先用 Instagram 专业面板检查地区、账号和年龄资格。有年龄要求的支付、结算或商业协议由合资格的账号负责人处理 |

工作台首测使用已配置的文本模型生成结构化内容，人工审批后产生交付包。Instagram 官方账号读取需要本人授权。Canva 实际出图、Later 排期提交、评论发送、持续监测和收款仍需接入。审批后的交付页可以直接打开各平台。

## 官方文档

- [DeepSeek Search API](https://api-docs.deepseek.com/api/search/)
- [Meta Instagram Login 权限](https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/)
- [ViralFindr](https://viralfindr.com/faq)
- [Canva Autofill](https://www.canva.dev/docs/apps/rest-apis/autofill-guide/)
- [Later 发布限制](https://help.later.com/hc/en-us/articles/36919457087639-Instagram-Publishing-Restrictions-in-Later)
- [Later Social Inbox](https://help.later.com/hc/en-us/articles/31010972850199-Manage-DMs-Comments-in-Later-with-Social-Inbox)
- [Instagram Gifts 资格入口](https://about.fb.com/news/2023/02/earn-money-on-instagram-with-gifts/)
