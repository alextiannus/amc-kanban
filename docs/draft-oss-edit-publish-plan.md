# AI Marketing Crew 看板「草稿编辑 + OSS 图片管理 + 基于草稿发布」产品设计计划

## 1. 文档目标
本计划用于指导 AI Marketing Crew 看板新增并标准化以下闭环能力：
1. 连接 OSS 保存图片。
2. 在线查看和编辑草稿。
3. 用户对 AI Bot 输入的图片统一上传到 OSS。
4. 基于草稿进行发布（立即发布或定时发布）。

该文档面向产品、前端、后端、测试共同执行，强调“可上线、可审计、可回滚”。

## 2. 现状与复用基础
### 2.1 已有可复用能力（当前仓库）
1. 已有草稿主模型：`ContentDraft`、素材模型：`MediaAsset`、草稿-素材关联：`ContentAssetRef`（见 Prisma schema）。
2. 已有资产上传接口：`POST /api/brands/[id]/assets/upload`（已实现签名上传流程并支持 PostFast 作为 OSS 后端）。
3. 已有发布能力：`postfastPublish(...)` 以及人工审批后触发发布的链路（`/api/brands/[id]/actions/[aid]/approve`）。
4. 已有发布状态字段：`ContentDraft.status / platformPostId / publishedAt`。

### 2.2 当前缺口
1. 缺少面向业务用户的“草稿详情页 + 在线编辑器”完整交互。
2. 缺少“AI Bot 输入图片必须先落 OSS 再引用”的强约束规则与统一接口契约。
3. 缺少草稿版本历史（revision）和回滚能力。
4. 缺少“从草稿直接发起发布任务”的统一发布编排接口（当前较分散）。

## 3. 产品范围
### 3.1 本期范围（In Scope）
1. 草稿创建、查看、编辑、保存、版本记录。
2. 图片上传至 OSS，并在草稿中引用 OSS 资产。
3. 新增“素材库”模块：沉淀、检索、复用品牌素材。
4. 新增“草稿库”模块：统一承载草稿生命周期管理。
5. AI Bot 图片输入统一走 OSS 入库（禁止直接外链发布）。
6. 基于草稿发起发布：立即发布 / 定时发布 / 审核后发布。
7. 发布结果回写草稿状态及任务卡片。

### 3.2 非本期范围（Out of Scope）
1. 视频剪辑与封面智能生成。
2. 多人实时协同编辑（CRDT）。
3. 复杂内容模板市场。

### 3.3 产品模块定义
1. 素材库（Asset Library）
   - 定义：品牌级 OSS 素材中心，管理图片资产的上传、分类、检索、复用、状态与来源。
   - 主体对象：`MediaAsset`。
2. 草稿库（Draft Library）
   - 定义：品牌级内容草稿中心，管理草稿创建、编辑、审核、发布、归档全过程。
   - 主体对象：`ContentDraft` + `ContentDraftRevision`（建议新增）。

## 4. 角色与权限
1. 品牌主理人（Human Admin/Owner）：可查看、编辑、审核、发布所有品牌草稿。
2. 品牌协作者（Human User）：可在授权范围内查看/编辑草稿，发布权限可配置。
3. AI Bot（AI_AGENT）：可创建草稿、上传图片、更新草稿内容，不可越权发布。

权限原则：
1. 草稿可见性继承品牌权限（brand scope）。
2. 发布动作为高风险动作，默认需 Human 审核通过。
3. AI 上传的图片资产必须可追踪上传者（uploadedBy=agentId）。

## 5. 核心流程设计

### 5.1 流程 A：连接 OSS 保存图片
1. 管理员在品牌设置页配置 OSS 参数（优先复用 PostFast API Key）。
2. 前端调用统一接口申请签名上传地址。
3. 客户端直传文件到 OSS（降低服务端带宽压力）。
4. 服务端写入 `MediaAsset` 元数据并返回 `assetId + assetUrl + storageKey`。
5. 草稿仅保存资产引用（`ContentAssetRef` + `mediaUrls` 补充兼容）。

成功标准：
1. 上传后在素材库可检索。
2. 图片 URL 可访问且鉴权策略符合预期。
3. 失败有明确错误码与重试提示。

### 5.2 流程 B：在线查看和编辑草稿
1. 用户进入“草稿详情”页，加载草稿正文、标签、排期、素材。
2. 编辑器支持自动保存（2 秒 debounce）与手动保存。
3. 每次保存写入 `updatedAt`，并生成 revision（本期建议新增版本表）。
4. 支持草稿状态：`draft`、`pending_review`、`publishing`、`published`、`failed`。
5. 支持“查看历史版本”和“一键回滚到某版本”。

成功标准：
1. 页面刷新后编辑内容不丢失。
2. 并发冲突可提示（基于 `updatedAt` 或版本号）。
3. 可追踪谁在何时改了什么。

### 5.3 流程 C：AI Bot 输入图片统一上传 OSS
1. AI Bot 在创建/更新草稿时，若包含图片输入，必须先调用上传接口。
2. 接口返回 `assetId/storageKey` 后，AI Bot 再写入草稿。
3. 禁止 AI 直接写第三方临时 URL 作为最终发布素材。
4. 若 AI 传入外链，服务端执行“下载->转存 OSS->替换引用”兜底策略。

成功标准：
1. 所有 AI 相关草稿均可追溯到 `MediaAsset` 记录。
2. 发布链路只消费 OSS 资产标识（`mediaStorageKeys` 优先）。
3. 审计日志可区分“人类上传”与“AI 上传”。

### 5.4 流程 D：基于草稿做发布
1. 用户在草稿页点击“发布”或“提交审核”。
2. 服务端校验草稿完整性（caption、平台、账号、素材可用性、排期合法性）。
3. 若需要审核：创建/更新 `ActionItem(content_approval)`，状态转 `pending_review`。
4. 审核通过后进入发布执行：调用 `postfastPublish`（或平台直连）。
5. 发布结果回写草稿：
   - 成功：立即发布写入 `published`，定时发布写入 `scheduled`；两者都必须从 PostFast `{ postIds: [...] }` 响应提取并写入非空 `platformPostId`。
   - 失败：`failed`，记录错误并可“一键重试发布”。
6. 进入“已排期”列表前调用状态对账：PostFast 列表从请求 `page=0` 开始翻页，优先按 `platformPostId` 精确匹配并将最终状态回写为 `published/failed`。
7. 对历史缺失 `platformPostId` 的已到期记录，只允许按账号、文案和排期时间唯一匹配后回填；歧义结果必须跳过。

成功标准：
1. 发布结果与看板任务状态一致。
2. 定时发布可正确反映 `in_progress` 与最终 `done`。
3. 失败可追踪并可重试。
4. PostFast 已发布内容刷新后不再显示在“已排期”，且新排期不存在空 `platformPostId`。

## 6. 信息架构与页面
1. 素材库页：
   - 视图：瀑布流/网格切换。
   - 能力：上传、预览、重命名、标签、分类、来源过滤（人类/AI）、被引用次数排序。
2. 草稿库列表页：筛选（状态、平台、账号、创建人、时间）、搜索、批量操作。
3. 草稿详情页：
   - 左侧：正文编辑、标签、排期、发布设置。
   - 右侧：素材库引用区、上传区、历史版本、发布日志。
4. 发布确认弹窗：显示账号、时间、素材数量、风控提示。
5. 审核中心：待审核草稿列表、通过/驳回、驳回意见。

### 6.1 素材库核心能力
1. 资产入库
   - 支持拖拽/选择上传，上传后必须落 OSS 并写入 `MediaAsset`。
2. 资产检索
   - 按文件名、标签、MIME、上传者、时间范围过滤。
3. 资产复用
   - 在草稿详情页直接引用已存在素材（创建 `ContentAssetRef`）。
4. 资产治理
   - 显示 `usedCount`、`lastUsedAt`，支持软删除/归档。

### 6.2 草稿库核心能力
1. 草稿分层
   - 我的草稿、品牌草稿、待审核、发布失败。
2. 草稿版本
   - 每次保存形成 revision，可对比和回滚。
3. 草稿操作
   - 提交审核、发布、定时发布、复制草稿、归档。
4. 草稿关联
   - 展示引用素材清单、发布记录、审核意见和任务链接。

## 7. 数据设计（增量）

## 7.1 复用现有表
1. `ContentDraft`：保留作为主实体。
2. `MediaAsset`：保留作为 OSS 资产索引。
3. `ContentAssetRef`：保留作为草稿与资产关联。
4. `ActionItem`：复用审核流。

## 7.2 建议新增表
1. `ContentDraftRevision`
   - 字段：`id, draftId, snapshot(json), editedBy, editedByType, createdAt, reason`。
   - 用途：版本历史、回滚、审计。
2. `PublishJob`（可选但推荐）
   - 字段：`id, draftId, status, provider, requestPayload, responsePayload, error, retryCount, createdAt, updatedAt`。
   - 用途：发布任务可观测、可重试、可排障。

## 8. API 设计（目标态）
1. `POST /api/brands/:id/assets/upload`
   - 用途：统一上传图片到 OSS（已存在，需补齐返回字段规范）。
2. `GET /api/brands/:id/assets`
   - 用途：素材库分页查询（支持搜索、分类、来源过滤）。
3. `PATCH /api/brands/:id/assets/:assetId`
   - 用途：更新素材元信息（标签、分类、命名、归档状态）。
4. `DELETE /api/brands/:id/assets/:assetId`
   - 用途：素材软删除/归档。
5. `GET /api/brands/:id/drafts`
   - 用途：草稿分页列表；支持 `status` 服务端筛选，并返回品牌全量状态计数。
6. `POST /api/brands/:id/drafts`
   - 用途：新建草稿（支持 AI Bot）。
   - 已排期帖子添加目标账号时，传 `status: draft`、`scheduleFromDraftId`、`accountId` 和 `scheduledAt`。按品牌、原帖、账号和排期时间返回同一草稿 ID。直接创建 `scheduled` 要求已有 `platformPostId`。
7. `GET /api/brands/:id/drafts/:draftId`
   - 用途：草稿详情。
8. `PATCH /api/brands/:id/drafts/:draftId`
   - 用途：在线编辑草稿（正文、素材、排期）。
   - 保存排期时间可用于准备提交。直接将草稿切换为 `scheduled` 要求已有 `platformPostId`。
9. `GET /api/brands/:id/drafts/:draftId/revisions`
   - 用途：版本历史。
10. `POST /api/brands/:id/drafts/:draftId/revert`
   - 用途：回滚到指定版本。
11. `POST /api/brands/:id/drafts/:draftId/publish`
   - 用途：从草稿发起发布（立即/定时/审核）。
   - Kanban 和 MM 首次提交指定排期使用 `PATCH /api/brands/:id/drafts/:draftId/submit`，传 `initialSchedule: true`。复用已有提交结果及有效队列任务。时间过近或过期返回 `POST_SCHEDULE_EXPIRED`，由操作人选新时间。
12. `POST /api/brands/:id/drafts/:draftId/retry-publish`
   - 用途：失败重试。
13. `POST /api/brands/:id/drafts/sync-statuses`
   - 用途：按 PostFast 实际状态对账已排期草稿，并安全修复可唯一确认的历史缺失帖子 ID。

## 9. 状态机设计
草稿状态建议统一为：
1. `draft`：编辑中。
2. `pending_review`：已提交待审核。
3. `approved`：审核通过待执行（可选）。
4. `publishing`：发布中。
5. `scheduled`：已排期。
6. `published`：已发布。
7. `failed`：发布失败。
8. `archived`：归档。

状态迁移示例：
1. `draft -> pending_review -> publishing -> published`
2. `draft -> publishing -> failed -> publishing -> published`
3. `draft -> scheduled -> publishing -> published`

## 10. 非功能与安全要求
1. 上传文件限制：大小、MIME、扩展名白名单。
2. 病毒扫描（可延后）：上传后异步扫描并打标。
3. 并发编辑保护：版本号冲突提示。
4. 审计：所有发布动作记录操作者、时间、参数摘要。
5. 数据保留：revision 默认保留 180 天，可配置。
6. 回滚策略：发布失败不影响草稿可编辑性。

## 11. 分阶段实施计划

### Phase 1（1 周）- 打通最小闭环
1. 固化 OSS 上传契约（统一响应结构）。
2. 新增素材库列表 API（最小查询能力：分页+关键词）。
3. 新增草稿库 CRUD API（不含版本历史）。
4. 增加草稿详情编辑页（正文+素材引用+排期）。
5. 新增“从草稿发布”入口并复用现有发布能力。

交付验收：四条主流程可跑通。

### Phase 2（1 周）- 稳定性与可审计
1. 新增素材库治理能力（标签、分类、软删除、使用统计）。
2. 新增 revision 表与历史回滚。
3. 新增 PublishJob 与失败重试面板。
4. 完善 AI 图片上传强约束与外链兜底转存。
5. 增加告警和日志看板（失败率、耗时、重试次数）。

交付验收：可追溯、可重试、可回滚。

### Phase 3（可选）- 体验增强
1. 富文本增强（模板、变量、@素材引用）。
2. 双人协同编辑（锁机制或实时协同）。
3. 智能发布建议（最佳发布时间、标签建议）。

## 12. 验收标准（对应你的 4 条流程）
1. 连接 OSS 保存图片：
   - 可在品牌配置后成功上传并获得可复用资产 ID。
2. 在线查看和编辑草稿：
   - 草稿可打开、修改、保存、刷新不丢失。
3. AI Bot 图片统一上传 OSS：
   - AI 草稿中的图片均来自 `MediaAsset` 记录，抽检通过率 100%。
4. 基于草稿发布：
   - 支持立即发布/定时发布/审核后发布，状态与结果可追踪。

## 12.1 素材库与草稿库专项验收
1. 素材库
   - 可按品牌范围展示素材，支持检索、筛选、预览、复用。
   - 素材被草稿引用后，`usedCount` 可准确增加。
2. 草稿库
   - 可按状态完整查看草稿生命周期（draft -> pending_review -> publishing/published/failed）。
   - 草稿详情可看到关联素材、审核记录、发布记录。
3. 库间联动
   - 在草稿页引用素材库资源后，发布链路优先使用 OSS 资产标识。
   - 删除素材时若仍被草稿引用，系统需阻断硬删除并给出提示。

## 13. 风险与应对
1. 风险：外部 OSS/发布平台偶发失败。
   - 应对：幂等键 + 重试队列 + 发布任务记录。
2. 风险：AI 上传外链不可访问。
   - 应对：服务端拉取失败时明确报错并回到待处理。
3. 风险：多人改稿覆盖。
   - 应对：版本冲突校验 + revision 回滚。
4. 风险：素材权限泄漏。
   - 应对：签名 URL 时效控制 + 资源访问鉴权。

## 14. 研发任务拆解（可直接开工）
1. 后端
   - 统一上传响应协议与错误码。
   - 素材库查询/编辑/归档接口。
   - 草稿库 CRUD + 发布接口。
   - AI 图片外链转存 OSS 兜底逻辑。
   - revision / PublishJob 数据表与服务层。
2. 前端
   - 素材库页面（列表/筛选/预览/复用）。
   - 草稿库列表、草稿详情编辑器、发布弹窗、历史版本抽屉。
   - 自动保存、冲突提示、失败重试入口。
3. 测试
   - 素材库入库/检索/复用/归档链路。
   - 草稿库编辑/审核/发布/失败重试链路。
   - 权限测试（owner/user/agent）。
4. 运维
   - OSS 配置项模板化。
   - 发布失败告警与日志归档。

---

此方案是“基于你当前仓库能力的增量设计”，目标是在不推翻现有模型与发布链路的前提下，最短路径完成草稿编辑与 OSS 发布闭环。

## 15. 增量迭代与优化记录 (2026-06-23)

为了防止生成空草稿、提升内容质量、改善媒体排序体验，系统进行了以下增强：

### 15.1 空草稿预防机制 (Failure Prevention)
- **发布渠道不确定校验**：在 `CoordinatorNode` 中，如果任务标题、描述或标签中未匹配到明确的发布渠道关键字 (`instagram`, `facebook`, `google_business`, `red` / `xiaohongshu`, `tiktok`)，工作流将直接挂起，将任务状态设为 `pending` 并返回 `requiredInput` 提示用户指定渠道，避免生成空的/不确定平台的 Post Draft。
- **素材不全校验**：在 `AssetCuratorNode` 中，如果品牌素材库没有任何媒体资产，工作流将直接挂起，状态设为 `pending` 并返回 `requiredInput` 引导用户上传素材。
- **工作流链路阻断**：`CopywriterNode`、`DesignerNode`、`ComplianceNode`、`PublisherNode` 等后续节点在执行前会校验状态，若状态为 `pending` 则自动跳过，实现彻底的空草稿预防。

### 15.2 拖拽媒体排序体验 (Drag-and-Drop Reordering)
- **统一媒体状态管理**：前端将数据库资产 (`assetRefs`) 与外部媒体外链 (`mediaUrls`) 统一为 `attachedMedia` 列表状态。
- **HTML5 Drag-and-Drop**：前端预览网格支持实时拖拽交互，拖拽时即时更新 `attachedMedia` 的位置和排序。
- **后端按序持久化**：在 `PATCH` 和 `POST` 草稿 API 中，后端尊重传入的 `assetIds` 顺序，使用 map 按对应索引顺序逐一插入 `ContentAssetRef`，从而在数据库层面完美还原用户排序。
- **外链快捷添加**：使用全新的 URL 追加输入框和 "添加" 按钮，取代之前不便的英文逗号分隔输入框。

### 15.3 多平台发布预览 (Multi-Platform Previews)
- **一键预览**：在草稿编辑抽屉底部新增 "预览效果" 按钮，可触发沉浸式全屏毛玻璃平台预览弹窗。
- **高保真 Mockup 效果**：
  - **Instagram**: 高保真移动端布局，支持多图滑动轮播切换、点赞数、加粗 Handle 及正文、蓝色 Hashtag。
  - **小红书**: 精美双栏卡片移动端布局，右上角展示 `1/3` 图片指示器，支持首行标题提取、正文、关注按钮、点赞收藏数。
  - **Facebook**: 桌面端 News Feed 卡片布局，支持根据附加媒体数量自动生成智能拼接栅格 (1图/2图/3图/4+图拼图)。
  - **TikTok**: 沉浸式暗黑风格视频/图文满屏渲染，右侧侧边栏互动按钮，底部 Handle 及两行截断文本，以及旋转的黑胶唱片动效。
  - **Google Business**: Google 搜索/地图卡片式更新样式，支持封面图、更新时间、了解更多 (Learn More) 操作按钮。

### 15.4 未联通账号的手动发布引导 (Unlinked Platform Publishing)
- 对于小红书等尚未开通 API 自动对接的平台，或者在缺少 API Key 的情况下：
  - 生成 `status: "draft"` 的 ContentDraft 卡片。
  - 在卡片内写入明确的手动发布备注 and 复制指引。
  - 将看板卡片状态置为 `done`，提示主理人手动复制发布。

### 15.5 定时发布回滚草稿取消机制 (Scheduled Post Reversion and Cancellation)
- **取消定时任务**：如果一个 Post 已经提交到 PostFast 且处于 `scheduled` 状态（已生成 `platformPostId`），一旦用户或 AI 在编辑后点击保存，导致其状态变更回 `draft`、`pending_review` 或 `rejected`：
  - 系统在 `PATCH` 接口中自动调用 `postfastDeletePost` API，删除 PostFast 端的定时发布计划。
  - 成功取消后，系统会将该 Post 的 `platformPostId` 设为 `null`，确保该 Post **不会**再如期发布，实现两端状态完全同步。

### 15.6 草稿编辑抽屉状态同步与关闭重置机制 (Editor Drawer State Synchronization and Reset)
- **关闭抽屉重置 ID**：引入 `closeEditor` 统一关闭方法，在关闭抽屉（点击遮罩层、点击 X 按钮、保存成功、提交成功、审核成功）时，同时将 `selectedId` 设为 `null`。
- **防止状态缓存冲突**：当用户修改同一篇草稿并保存后，能够正常清空选中的 CUID；下次再次点击该卡片时，`selectedId` 从 `null` 顺利过渡到对应的草稿 ID，从而强制触发 React `useEffect` 重新拉取并填充最新保存的数据，彻底解决“修改内容没有保存或再次打开依然显示旧数据”的缓存 Bug。
