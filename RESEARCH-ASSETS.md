# 调研资产与运营平台

在「协作台 → 内容运营组 → 固定流程 → 开始运营」填写主题和目标平台，即可自动采集、保存研究资料、执行 Skill 分析和产出草稿。已核对稿件在人工审批后成为交付资产。日常可以在「团队资产」或阿寻的「查看研究资料」查看来源、版本和分析。需要手动补充时，在研究资料选择来源平台、细分领域和热度指标。可搜索公开内容，或导入已经核对的 JSON 资料。当前支持 Instagram、小红书、抖音和微信公众号。指标须使用同一口径，数值随来源和采集时间保存，资料库只取其中可比较的前十条，样本覆盖量会单独显示。缺少榜单数据时可使用候选或背景资料继续，结论会标明依据。最近 7 天可自动复用，勾选刷新会重新采集。微信公众号的数据缺口可用已获授权的数据或来源明确的导出补充。

## 搜集、分析与复用

- 公开搜索使用 DeepSeek Search API。程序核验链接归属、去重并抽取索引里明确对应的数值。索引值可能滞后，只有排名范围与指标口径一致时才适合比较。可以把内容链接、观察、数值和证据来源导入，补全无法获得的指标。
- 抖音官方热点支持当前榜单中的精确热点词，需要开发应用获批 `hotsearch`。无需对账号扫码。普通垂直领域关键词可先公开搜索或导入样本。
- 「用 Skill 分析此版本」单独运行调研 Agent。验证后的产物随证据保存，保留分析所用 Skill 版本。下载 JSON 包含证据和已有分析。
- 「刷新并保存新版本」重新采集。「修订证据」保存该领域的新版本。运营时选择目标账号的平台和任一旧版本。证据、模型、角色设定和 Skill 等分析条件相同，复用已有分析，不发起本次调研模型调用。文案、设计等新任务继续按调用计量。
- 有需要时可把授权账号快照一并给创作 Agent。自己账号的数据和用于比较的公开样本各自保存。运营输出通过人工审核后可下载和打开对应官方后台。

导入既可以上传这个资料库导出的 JSON，也可以填一个条目数组。每条内容至少有原帖链接。参与排名需要填写数字 `count`，以及记录数字出处的 `proof`。

## 账号接入

平台授权位于「设置 → 平台接入」。模型接入与可用数据来源有独立分类。应用凭证与授权令牌仅保存在服务器。

| 平台 | 当前用法 | 当前输出 |
| --- | --- | --- |
| 小红书 | 用已获批的 App ID、App Secret 启动官方设备扫码授权 | 基础账号身份。公开内容继续用搜索或导入 |
| 抖音 | 保存 Client Key、Client Secret，在抖音开发者后台登记工作台显示的 HTTPS 回调，申请 `video.list` 后扫码 | 读取授权账号视频及公开返回的互动数据。另有独立的官方热点数据入口 |
| 微信公众号 | 保存公众号 AppID、AppSecret，配置服务器 IP 白名单 | 读取有权限的已发布文章记录 |
| Instagram | 在「模型接入」配置 Instagram Login 的专业账号授权 | 读取授权账号帖子和可用评论 |

授权过期时可重新扫码。上述平台读取与发布是独立权限。审批后的包用于运营交接，当前没有向三个新增平台自动发布或回复。

## 官方文档

- [DeepSeek Search](https://api-docs.deepseek.com/api/search/)
- [小红书官方授权能力](https://openaccount.xiaohongshu.com/docs/scope)
- [抖音 OAuth 授权](https://open.douyin.com/platform/resource/docs/develop/permission/web/oauth2)
- [抖音授权账号视频列表](https://open.douyin.com/platform/resource/docs/openapi/video-management/douyin/search-video/account-video-list/)
- [抖音热点词聚合视频](https://open.douyin.com/platform/resource/docs/openapi/data-open-service/hot-video-data/get-hot-words-polymerization-video/)
- [微信公众平台](https://mp.weixin.qq.com/)
