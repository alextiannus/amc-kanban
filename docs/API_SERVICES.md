# AI Marketing Crew API Services

## Baidu Qianfan Seedance: S2.5 V2; Fire2 historical queries only (implemented locally; deployment and live acceptance pending)

All new Qianfan video submissions use V2. S2.5 new catalog versions explicitly require `qianfanApi: 'v2_fire'` and preset name Seedance S2.5 V2; S2.0, Fast and Mini remain V2. Keep protocol `baidu_qianfan_seedance`, optional immutable API marker and the existing encrypted origin-only connection. Missing markers in historical snapshots still mean V2, including S2.5, but unmarked S2.5 entries require a new explicit V2 version before new submissions/publication. Fire2 catalog versions cannot start new jobs or pass publication validation.

V2 creates via POST `https://qianfan.baidubce.com/v2/mm/fire/generations/tasks` (top-level `id`), queries GET `/v2/mm/fire/generations/tasks/{id}` (`queued`/`running`/`succeeded`, `content.video_url`, `model`, token usage), and preflights read-only via GET `/v2/mm/fire/generations/tasks?page_size=1&filter.model=S2.5` (requires an `items` array). Content returns the actually probed API marker; Kanban requires matching `v2_fire` confirmation for every selected S2.5 candidate in validation and final publication, including shadowed defaults. No Fire2 create/list preflight remains. Historical Fire2 tasks still query `/beta/video/generations/qianfan-video/fireseries?task_id=...` and parse `success`, `result.content.video_url` and `result.model`. Queries follow the submission snapshot, never the current catalog or model name. No automatic interface fallback.

Keep 720p MP4, fixed integer 4-30 second S2.5 output, ordinary image/video references and native audio. S2.5 retains 30 images, 10 videos, individual/total reference video duration at most 30 seconds and existing dimension/size safeguards; real maximum combinations still require acceptance. S2.0 retains 4-15 seconds, 9 images and 3 videos totaling at most 15 seconds. MM's three-video product limit, continuation-image slot and existing prompt limits remain. Portrait certification, asset://, audio references, explicit frame roles, edit/extend and search remain unavailable. Reuse preparation, OBS, audio checks and segmentation. Already accepted Fire2 tasks may finish and transfer; unsubmitted Fire2 successor segments fail with an instruction to create a new V2 plan, preserving paid media without automatic cross-API continuation.

Zero submission retries. Transport timeouts, 5xx, 408, malformed success or missing task IDs preserve unknown acceptance; 401/403 fail without automatic retries. Keep existing failed jobs. Extract nested `error.code/message` and request IDs; error diagnostics include sanitized method, endpoint URL, model and API marker, never credentials, request headers or reference URLs. Existing response diagnostics remain redacted.

No schema migration or new business API. Deploy Content before Kanban and verify deployed SHAs separately. Then edit the latest S2.5 through existing model management, select its V2 preset, reuse the encrypted connection and save an immutable replacement with draft revision checks and audit. Recheck references before saving; do not overwrite SQL rows or automatically publish defaults/exceptions. Candidate preflight, new paid-generation acceptance through the existing confirmation flow and activation are separate steps. Do not rerun old failed jobs. [V2 create](https://cloud.baidu.com/doc/qianfan-multimodal/s/xmvhvbxmw), [query](https://cloud.baidu.com/doc/qianfan-multimodal/s/mmvhwfh9d), [list](https://cloud.baidu.com/doc/qianfan-multimodal/s/Vmvhyw5xc).

## 发布日历日期备注

`GET /api/brands/:id/calendar-notes?month=YYYY-MM` returns title/body/color; `PUT /api/brands/:id/calendar-notes/:date` accepts optional title and color (`yellow | green | blue | purple | orange | pink`) with atomic title/body/color versions. Omitted color preserves existing values, creates default yellow, and clears reset yellow; invalid color returns 400 `invalid_calendar_note_color`. Colors are shared display metadata and do not imply production or publishing state. Conversation requests accept optional `calendarContext`; `amc.context.calendarPlanning` and read-only paginated `amc.calendar_notes` share current database note text without color semantics. Compatibility, errors, context limits and migration/deployment order: [calendar-notes.md](calendar-notes.md). Production migration, deployment and real-account acceptance pending.

版本日期：2026-07-04

## 1. 服务总览

当前系统采用 Next.js Route Handlers 提供 REST API，并通过 `/api/mcp`、`/api/meta/openapi`、`/api/meta/sop`、`/api/meta/skills/amc-integrations` 对外暴露 Agent 接入能力。

本文前半部分按业务域说明稳定接口；第 8 节是由 Route Handler 源码自动生成的完整清单。`/api/meta/openapi` 仅描述允许外部 Agent 使用的子集，不代表全部内部 API。

Agent 视角的连接与工作流手册见：[AGENT_CONNECTIVITY.md](AGENT_CONNECTIVITY.md)。

品牌账号的单独解绑、排期阻塞与显式重绑契约见：[社交账号单独解绑](social-account-unbinding.md)。该操作保留第三方授权和历史记录，与旧的账号 DELETE 接口分开。

AMCMM AI 工作台接口、MCP、个人偏好、额度与恢复契约见 [IAIC 改造实施设计](amcmm-iaic-implementation.md)。

内容创意工作区当前契约（2026-10-16，本地已实现、未部署）见 [创意追溯](creative-lineage.md)：月度频率只形成无日期创意目标；来源与媒体走品牌/月授权商户接口；先推荐 SKU、人工确认，再生成及采用脚本候选；共享修订和反馈；只有显式 schedule/unschedule 改变关联草稿。视频创建、保存及素材库重开固定创意版本和来源/SKU/镜头映射。迁移默认只读，未知证据不补造，见 [迁移手册](creative-workspace-migration.md)。旧版上线记录不是本轮发布证据。

品牌策划四步接口（2026-10-18，本地实现，未发布）：`GET/POST /api/brands/{id}/insight`、`POST /api/brands/{id}/planning-document` 及 `/attachments`；申请、报告来源、文档确认和附件限制见 [品牌策划工作区](amc-planning-workspace.md)。

设计原则：

1. AMCMM 持久 AI 工作使用独立 IAIC Core；现有 Dify/业务作业保留原职责，不与 Core 任务混为一套状态。
2. API layer 负责认证、权限、数据持久化、第三方集成、fallback 和审计。
3. 所有品牌级 API 必须执行品牌资源级授权。
4. AMC Agent 使用绑定自身 User 的 Bearer API Key；人类用户使用 Cookie session。
5. 所有品牌运营数据都以 `brandId` 作为隔离边界。
6. 人类与 Agent 使用同一 Capability + Crew 授权；ADMIN Agent 与人类 ADMIN 权限一致。
7. 业务结果仍由业务资源与 ActionItem 表达；Core Task 记录 AI 执行、等待与恢复，不新建 WorkUnit/泳道副本。

## 2. 认证模型

### 2.1 Human Session

用于 Web UI 和人类管理操作。

- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/auth/register`

### 2.2 Agent API Key

用于 AMC Agent、Openclaw、Dify 或外部 Agent 调用。

请求头：

```http
Authorization: Bearer <AGENT_API_KEY>
Content-Type: application/json
```

API Key 必须映射到 active AMC Agent User。新 Key 只存 Hash，并检查 `expiresAt` 与 `revokedAt`。品牌级请求同时要求显式角色 Capability 和有效 Crew 范围；组织成员可继承 Organization Owner 的 Crew 范围。

旧 Human Key + `x-agent-id` 仅在部署 T0 后 24 小时兼容，之后自动拒绝。新调用不得发送 `x-agent-id`。

## 3. API Service Domains

### 品牌运营看板（已部署，2026-09-20）

- GET /api/brand-operations：仅登录会话；ADMIN 查看有订阅且选定订阅未免收费用的非归档品牌，AMC_PRINCIPAL 需 brand.read + analytics.read 并按有效 Crew/组织继承范围筛选。查询参数 q、status、principalId（支持 unassigned）、sort（expiry/published/name）、page；每页 25 行。返回 rows、total、page、pageSize、summary、period、canManage、principalOptions；candidates 仅管理员返回。每个 row 包含当前绑定 socialAccounts 及 accountSummary；账号字段限定为公开运营指标和资料（平台、handle、displayName、profileUrl、连接状态、粉丝、净增、评分、快照、本月发布和最近发布），不返回 token 或登录凭据。
- 订阅优先选当前生效合约，否则最近创建记录；选定合约 feeWaived=true 的品牌从列表、汇总及筛选候选中排除，不回退历史收费记录。待激活、失败、取消和到期的非免收订阅仍保留。字段只含套餐与合约摘要，不返回支付链接、账单或服务凭据。
- monthlyPublished 为新加坡时间本月 1 日零点至查询时刻的成功发布 ContentDraft 数，各平台独立记录分别计数、包含人工补录；不统计排期、失败或编辑。
- accountSummary 提供 totalAccounts、linkedAccounts、followers、followerDelta、disabledAccounts、healthScore 与 healthStatus。健康分由连接正常率 30%、链接完整率 15%、每账号本月 4 条发布目标 40%、粉丝趋势 15% 构成；无账号为 0 分。summary 额外提供 accounts、linkedAccounts、attentionBrands、followers 与 followerDelta。
- PATCH /api/brands/{brandId}/accounts/{accountId}：现有品牌账号编辑接口用于管理员在运营看板补充 handle、displayName、profileUrl；继续执行品牌写权限，并校验可信 Origin。空 displayName/profileUrl 写为 null，handle 不允许空白；响应不向看板暴露登录凭据。
- PATCH /api/brand-operations/{brandId}/principal：当前看板隐藏修改入口；接口保留，仅 ADMIN 会话，校验 Origin；请求 principalId、expectedVersion。启用且显式 AMC_PRINCIPAL 的候选可设为唯一当前主理人，OWNER 不可被覆盖；旧主理人降为 EDITOR 并保留团队关系，其他成员不变。事务内写入 BRAND_PRINCIPAL_CHANGED 审计，Crew.updatedAt 由现有 ERP worker 扫描。并发成员变更返回 409，资格无效 400，无目标品牌 404，未登录 401，越权 403，服务异常 503。响应 no-store，不新增 API Key/MCP 能力，也不依赖 AI 文本策略服务。

### Admin 品牌主理人指派（已部署，2026-09-21）

主理人统一保存（2026-09-21 已发布，版本 `5a2ecf4f`）：选择只更新品牌表单草稿，不调用独立指派接口。PATCH /api/admin/brands/{id} 接受可选 principalId 与 principalVersion，在品牌、团队、订阅和审计的同一串行化事务中校验并保存；缺少版本、候选无效或冲突均不允许部分提交。旧独立接口仅兼容保留，界面没有指派按钮。

- GET /api/admin/brands/{id}/principal：管理员会话，返回真实 Crew 的当前主理人、启用人类非 OWNER 候选与成员版本。
- PATCH 同路径：请求 principalId、expectedVersion；校验管理员会话、Origin、真实团队成员资格、用户状态和类型及成员版本，原子更新唯一 PRINCIPAL、降级原负责人为 EDITOR 并审计。无订阅或免收品牌同样支持。错误 400/401/403/404/409，异常 503，响应 no-store。客户页面不变。
- Admin 品牌列表以 Crew 成员作为团队名单；普通品牌保存保留现有团队角色，移除当前主理人返回 409，先指派替代者再移除。

## 3.1 Auth Service

职责：登录、登出、当前用户、注册。

接口：

- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/auth/register`

主要消费者：Web UI。

## 3.2 Profile Service

职责：人类用户资料、组织成员、主理人 dashboard 数据。

接口：

- `GET/PATCH /api/profile`
- `GET/POST /api/profile/organization-members`
- `GET /api/profile/principal-dashboard`

主要消费者：品牌主、AMC 主理人、Admin。

## 3.3 Agent Identity Service

职责：Agent 注册、名片维护、API Key 生成、Agent 列表和详情。

接口：

- `GET /api/agents`
- `GET/PATCH/DELETE /api/agents/:id`
- `GET/POST /api/agents/profile`
- `POST /api/agents/register`
- `POST /api/agents/keys`
- `GET/PATCH /api/agent/profile`
- `PATCH /api/agent/accounts`
- `PATCH /api/agent/insights`

说明：

- `/api/agents/profile` 是 Agent 初始化的主入口。
- `/api/agents/keys` 用于人类生成新的 Agent 连接密钥。
- Agent profile 应包含 nickname、introduction、workflow、insights、themeColor 和 avatar。

## 3.4 Brand Service

职责：品牌 CRUD、品牌详情、设置、Crew 成员、品牌凭证与 workspace 初始化。

接口：

- `GET/POST /api/brands`
- `GET/PATCH/DELETE /api/brands/:id`
- `POST /api/brands/:id/logo`
- `GET/PATCH /api/brands/:id/settings`
- `GET/PATCH /api/brands/:id/profile`
- `GET/POST /api/brands/:id/owners`
- `PATCH/DELETE /api/brands/:id/owners/:userId`
- `GET/POST/DELETE /api/brands/:id/agents`
- `GET/POST/PATCH /api/agent/brand-config`
- `GET /api/agent/admin/brands`
- `GET/PATCH /api/agent/admin/brands/:id`

权限：所有身份统一通过显式 Capability + Crew 校验；ADMIN 全局放行，非 ADMIN 必须处于目标品牌 Crew 范围。

说明：

- 品牌创建应由订阅流程支撑。
- 创建品牌后会 best-effort 初始化 workspace：Huawei OBS 优先，Lark 可选。

## 3.5 Subscription Service

MM 成功提交订阅后统一发送 Quotation，替代旧附服务条款的品牌创建/订阅成功通知。`POST /api/mm/subscription` 支持可选 `quotationCompanyName` / `quotationUen`，返回 `quotation: {number,status,message}`。报价及收件人固定到 SubscriptionQuotation；SMTP 明确未受理才重试，UNKNOWN 待核对，不盲目重发。Stripe 确认复用同一报价，非 MM 客户端保持现有通知行为。

职责：订阅计划、支付确认、品牌绑定、Admin 订阅管理。

接口：

- `GET/POST /api/subscription`
- `POST /api/subscription/confirm`
- `GET/POST/PATCH /api/brands/:id/subscription`
- `POST /api/brands/:id/subscription/confirm`
- `PATCH /api/admin/subscriptions/:id`
- `POST /api/integrations/stripe/webhook`

业务规则：

- 每个品牌绑定一个订阅套餐。
- 用户可创建多个品牌，每个新增品牌都需要购买或绑定订阅。
- 订阅权益包括内容运营、探店活动、品牌主理人支持和 add-ons。

## 3.6 Task Service

职责：看板任务、状态流转、评论、重试发布、未分配任务。

接口：

- `GET/POST /api/tasks`
- `GET/PATCH/DELETE /api/tasks/:id`
- `PATCH /api/tasks/:id/status`
- `GET/POST /api/tasks/:id/comments`
- `POST /api/tasks/:id/retry-publish`
- `DELETE /api/tasks/unassigned`

状态：

- `todo`
- `in_progress`
- `pending`
- `done`
- `void`

使用规则：

- Agent 工作必须上板。
- 遇到阻塞时置为 `pending` 并写清 `requiredInput`。
- 完成时写入交付摘要并置为 `done`。

## 3.7 Action Item Service

职责：面向人类的审批、确认、待处理事项。

接口：

- `GET /api/brands/:id/actions`
- `PATCH /api/brands/:id/actions/:aid/approve`
- `PATCH /api/brands/:id/actions/:aid/reject`
- `POST/PATCH /api/agent/action-items`
- `GET/POST /api/agent/pending-approvals`

典型场景：

- 老板审批模式下的草稿审批。
- 评论回复建议确认。
- 人类输入请求。
- PostFast Social Inbox 的评论回复、Instagram 私信回复与评论审核确认。

## 3.7.1 PostFast Operations Service

职责：同步账号连接健康度、粉丝历史、社媒评论会话和平台分析指标，并在已有 ActionItem 流程中执行人工确认的互动操作。

接口：

- `POST /api/integrations/postfast` actions: `list_accounts`、`list_posts`、`get_gbp_locations`、`search_places`、`get_follower_history`、`get_tiktok_sounds`、`list_inbox_conversations`、`get_inbox_items`
- `POST /api/brands/:id/social-inbox/:conversationId/reply`
- `POST /api/brands/:id/social-inbox/:conversationId/private-reply`
- `POST /api/brands/:id/social-inbox/:conversationId/state`

规则：所有写操作要求品牌写权限、PostFast 服务端能力字段和稳定幂等键；路径中的 `conversationId` 必须是当前品牌已同步的 PostFast 会话 ID，所有写入请求体还必须提供属于该会话的 `itemId`。`reply` 与 `private-reply` 还要求非空 `text` 和 `confirmed: true`；`state` 要求 `state`、`confirmed: true`，且 `state: DELETE` 时额外要求 `confirmDelete: true`。幂等键可通过 `Idempotency-Key` 请求头或 `idempotencyKey` 请求体字段提供。删除评论要求显式二次确认。Cron 同步只创建或刷新运营数据与 ActionItem，不自动执行外部互动。

## 3.8 Draft Service

职责：草稿创建、读取、编辑、提交、审批、驳回、发布/排期。

轮播发布契约（2026-11-17，本地实现及验证，未部署）：沿用草稿 `mediaUrls` 完整顺序、`assetIds` 素材引用和 `instagramPublishType`；Instagram 支持 2–10 项图片、视频或混排 TIMELINE，TikTok 支持 2–10 张纯图片轮播且拒绝多视频/混排。单视频及显式 REEL/STORY 规则见 [轮播发布](carousel-publishing.md)。无新增数据库字段；结构化发布校验在所有提交与重试链路一致执行。

接口：

- `GET/POST /api/brands/:id/drafts`
- `GET/PATCH /api/brands/:id/drafts/:draftId`
- `GET /api/brands/:id/accounts/:accountId/gbp-locations`
- `PATCH /api/brands/:id/drafts/:draftId/submit`
- `PATCH /api/brands/:id/drafts/:draftId/approve`
- `PATCH /api/brands/:id/drafts/:draftId/reject`

核心规则：

1. `Brand.autoPilot = true`：submit 后直接发布或排期。
2. `Brand.autoPilot = false`：submit 后进入 `pending_review`，生成 ActionItem。
3. approve 会触发发布或排期。
4. 已排期草稿更新时，如果已有 `platformPostId` 且未发布，先调用 PostFast 删除旧排期，再重建新排期。
5. 带有至少一个 50,000,000 字节以上视频的 approve/submit 返回 HTTP 202 和 `{ queued: true, jobId, status, draft }`；图片和较小视频保持现有同步响应。
6. 活动的大视频任务锁定正文、账号、媒体、封面和排期字段；重复审批返回同一个任务，不创建重复帖子。
7. Google Business 草稿通过 `gbpLocationId` 固定一个发布门店：单门店自动绑定，多门店必须人工选择；门店缺失、不可用或已失效时禁止提交，且不得回退到第一个门店。
8. `gbpLocationId` 随草稿进入审核、重新排期、立即发布和后台发布任务；非 Google 草稿保存为 `null`。
9. 草稿快照会 best-effort 持久化到 Huawei OBS。

请求体示例：

```json
{
  "caption": "New brunch menu this weekend.",
  "hashtags": ["brunch", "weekend"],
  "accountId": "social_account_id",
  "gbpLocationId": "locations/123456789",
  "scheduledAt": "2026-06-10T15:00:00.000Z",
  "agentNote": "Updated based on owner feedback."
}
```

## 3.9 Asset Library Service

职责：品牌素材库上传、读取、整理、归档。

接口：

- `GET/POST /api/brands/:id/assets`
- `GET/POST /api/brands/:id/assets/upload`
- `PATCH/DELETE /api/brands/:id/assets/:assetId`
- `GET /api/dashboard/assets`

上传优先级：

1. Huawei OBS
2. PostFast
3. Lark
4. Local filesystem fallback

字段：

- `url`
- `filename`
- `mimeType`
- `aiTags`
- `aiCategory`
- `aiCaption`
- `aiReady`
- `sourceType`

视频生产原片扩展：

- 固定系统目录：`视频原片`，不可删除或移动，允许改显示名称（固定标识不变）；拍摄批次以 `VideoShootBatch` 业务分组，不自动创建二级目录。主理人可人工新建子目录，最多三级。
- Content 通过 `POST /api/internal/content-assets` 调用 `createShootBatch|updateShootBatch|listShootBatches|list|presign|confirm`。
- `list` 增加 `mediaKind=image|video`（缺省为 `image`）、`assetIds`、`shootBatchId`、`videoProjectId`；返回批次、项目、创意/拆解版本、拍摄日期、原始文件名和权利状态。
- 视频 `presign/confirm` 要求 `videoProjectId + shootBatchId`，真实媒体校验通过后写入 `aiCategory=视频原片`、`sourceType=video_production_upload`，单文件最大 `250_000_000` 字节。
- 项目删除不级联删除 `MediaAsset`；素材库永久删除后，Content 项目按失效素材处理并要求重新选择或补拍。

## 3.10 Research TopicFeed Service

职责：品牌 research topics 的 Markdown 文档读写。

接口：

- `GET /api/brands/:id/topics`
- `POST /api/brands/:id/topics`
- `GET /api/brands/:id/topics/:topicId`
- `PATCH /api/brands/:id/topics/:topicId`
- `DELETE /api/brands/:id/topics/:topicId`

查询参数：

- `q`：搜索 title、summary、markdown、tag。
- `tag`：按单个 tag 过滤。
- `status`：`active`、`archived`、`all`。
- `limit`：默认 50，最大 100。

写入示例：

```json
{
  "title": "Weekend brunch content angles",
  "summary": "本周末 brunch 推广可用的本地趋势与内容角度。",
  "tags": ["brunch", "local-trend", "content-angle"],
  "sourceUrl": "https://example.com/source",
  "markdown": "# Weekend brunch content angles\n\n## Findings\n- ...\n\n## Content Angles\n- ..."
}
```

说明：

- DELETE 是软归档，设置 `status = archived`。
- AMC Agent 可写入和读取被绑定品牌的 TopicFeed。
- 后续建议同步到 Dify dataset，作为品牌研究知识库。

## PostFast key 池管理员解绑（已部署，2026-09-20）

`PATCH /api/admin/postfast-keys`：`{ "id": "<keyId>", "action": "release", "expectedBrandId": "<brandId>", "expectedUpdatedAt": "<key.updatedAt>" }`。
沿用管理员 Session 授权（401/403）；成功返回脱敏 `{key}`，库存变为 `AVAILABLE`。已回池重试成功；分配关系变更、工作区仍有社媒账号、本地发布任务或远端排期返回 409；PostFast 状态无法确认返回 503。清空品牌 key 和 Connect Link/同步缓存并原子记录审计，保留历史数据。不调用 PostFast 删除或撤销授权接口。通用 `status` 更新不能代替解绑，也不能制造无品牌的 `ASSIGNED` 状态。

## 3.11 Social Account Service

职责：品牌社媒账号连接、补录、管理。

接口：

- `GET/POST /api/brands/:id/accounts`
- `PATCH/DELETE /api/brands/:id/accounts/:aid`
- `PATCH /api/agent/accounts`

字段：

- `platformId`
- `handle`
- `displayName`
- `profileUrl`
- `loginUsername`
- `loginPassword`
- `autoPilot`
- `accessToken` / `refreshToken`

说明：

- 非 Admin 响应中登录密码应被 mask。
- 草稿发布必须选择有效 account。

## 3.12 Publishing and Content Service

### Content Dashboard creative-library metrics

`POST /api/internal/creative-library-metrics` accepts the Content service token and a JSON body with `startAt` (inclusive UTC ISO), `endAt` (exclusive UTC ISO), and `brandIds` (authorized brand IDs, or `null` for an unscoped administrator). The response contains `likes`, `dislikes`, `replications`, `imports`, `brands`, `sources`, and `favorites`. Usage brand and original counts are distinct across replication and import events. An empty brand list returns zero counts. Audit events use their operation timestamps, and favorites count records created in the range that remain saved.

Run the endpoint regression with `node --import tsx scripts/test-creative-library-metrics.mts`.

With `feedback: "like" | "dislike"` and a 1-based `page`, the same endpoint returns `{ items, total, page, pageSize, totalPages }` under the same date and brand filters. Each item contains the audit ID, brand name, original creative ID when available, and UTC action time. Feedback is ordered by action time and audit ID, newest first, with 20 events per page.

职责：社媒发布、排期、帖子列表、PostFast/Google 直连路径。

接口：

- `GET/POST /api/brands/:id/posts`
- `GET/POST /api/brands/:id/posts/publish`
- `POST /api/integrations/postfast`
- `GET /api/integrations/status`

底层能力：

- `postfastPublish`
- `postfastDeletePost`
- Google GBP Local Post direct publish

说明：

- `POST /api/integrations/postfast` 的 `generate_connect_link` 动作在 PostFast 成功返回链接后，必须同时更新当前品牌的 `postfastConnectLink` 与 `postfastConnectLinkUpdatedAt`；失败时保留旧链接。品牌集成配置面板提供“生成链接/重新生成”按钮并立即显示新链接。
- `POST /api/brands/:id/postfast-connect` requires a human session and brand write permission (`brand.update`). For `{action: 'start', platform: 'INSTAGRAM' | 'TIKTOK'}`, returns `{connectUrl}` for the configured MM HTTPS dashboard. The link is scoped to the selected platform and uses `skipConnectPage`.
- The PostFast return includes `status`, `platform`, `accountId` and `externalId` plus the original `postfastState`. MM calls the same API with `{action: 'confirm', state, externalId, platform, accountId}` after a successful return. Kanban verifies the signed state, verifies the connected PostFast account in the brand workspace, and returns `{account: {id, handle}}`. `SYNC_PENDING` or `SYNC_FAILED` can retry confirmation. The attempt expires within one day. The stored general-purpose link and provider credentials are reused independently of single-platform links.
- PostFast 当前没有本地封装的 scheduled post update；更新排期采用 delete + recreate。
- 发布服务应保持 transport/integration/fallback 角色，不承载 Dify 工作流编排。

## 3.13 Social Insight and Review Service

职责：评论、点评、社媒洞察、竞品/ROI 分析。

接口：

- `GET /api/brands/:id/social-insight`
- `GET /api/brands/:id/reviews`
- `GET /api/integrations/google/reviews`
- `GET /api/integrations/google/oauth`
- `GET /api/integrations/google/oauth/callback`
- `POST /api/integrations/google/oauth/disconnect`
- `GET /api/integrations/google/oauth/mock-consent`

说明：

- Google OAuth 用于评论、地点与 GBP 能力。
- Yelp/Google 回复能力优先通过统一 board reply 或 PostFast fallback。

## 3.14 Game Marketing Service

Permanent QR contract:

- Each brand uses only `https://amc-kanban.immedi.ai/game/{brandId}`. The QR payload never includes a prize/configuration ID, timestamp, or version.
- Prize, probability, inventory, poster-copy, and theme saves take effect for new visits without invalidating printed QR stickers.
- `GameSpinLog` snapshots the winning prize name, type, and image. Status and redemption responses use the snapshots so later configuration changes cannot alter issued rewards.
- Changing a prize name or type creates a new prize identity with fresh counters; probability or inventory-limit-only changes retain the identity.

职责：店内扫码活动、抽奖配置、任务配置、海报和参与状态。

每个品牌通过起止时间明确的活动轮次控制顾客入口；轮次按品牌时区编辑、UTC 保存且不得重叠。新建轮次允许开始时间早于当前时间，但结束时间必须仍在未来，此时创建后立即生效。生效轮次内，公开接口从后台预生成池即时租用全部已启用平台的一组可编辑草稿，不调用 LLM；同一轮次和匿名浏览器 session 首次成功复制并打开任意平台时原子发放 5 积分并消费该组文案。系统不验证公开发布。没有生效轮次时，文案领取、领分和抽奖均暂停。

接口：

- `GET/POST /api/game/config`
- `POST /api/game/spin`
- `GET /api/game/status`
- `GET /api/game/share-drafts`
- `GET/POST /api/game/share-draft-pool`
- `GET/POST/PATCH/DELETE /api/game/rounds`
- `POST /api/game/entry-reward`
- `GET/POST /api/game/redemptions`
- `POST /api/game/redemptions/self`
- `POST /api/cron/game-share-draft-pool`
- `POST /api/game/tasks`
- `POST /api/game/tasks/override`

`GET /api/game/share-drafts` 接收 `brandId`、`sessionId` 与浏览器 `locale`，在生效轮次内从当前配置指纹的库存中租用一组文案。响应保留 `draftId`、`drafts`、`source` 与 `generatedAt`。同一 session/轮次在 15 分钟租约内返回并续租同一组；过期未使用的租约退回库存。空池返回 `draftId: null` 的即时基础模板并排队补货，公开路径绝不调用 LLM。

`POST /api/game/entry-reward` 接受 `brandId`、`sessionId`、已启用 `platform` 和可选 `draftId`，服务端解析当前轮次并在串行化事务中创建唯一奖励记录、增加 5 积分及消费有效租约；重复请求幂等返回且不重复消费，fallback 没有 `draftId` 时仍可领分，非活动期返回 `409 ACTIVITY_INACTIVE`。`GET /api/game/status` 返回 `activeRound`、`nextRound` 与 `entryRewardClaimed`。`POST /api/game/spin` 同样要求当前存在生效轮次。

`POST /api/game/spin` 对可兑换奖品同时返回 `spinLogId`。`POST /api/game/redemptions/self` 接受 `brandId`、匿名 `sessionId` 与 `spinLogId`，只允许当前 session 核销自己的奖品，并以条件更新原子完成 `UNCLAIMED -> CLAIMED`。同一所有者重试幂等返回 `alreadyClaimed: true`，过期返回 `409 REDEMPTION_EXPIRED`，跨 session 查询统一返回 `404`。`GET /api/game/status` 返回最近奖品的状态、`claimedAt` 与 `expiresAt`；已核销奖品保留记录但返回 `redemptionCode: null`。活动暂停不阻止有效历史奖品核销。现有 `GET/POST /api/game/redemptions` 店员 PIN 流程复用同一原子状态转换。

`GET/POST /api/game/share-draft-pool` 仅允许品牌所有者查看中英文可用/锁定库存、生成状态、最近生成时间和错误，或以 `202` 请求异步补充至每种语言 5 组。保存游戏配置、调整平台或创建轮次会自动排队补充。`POST /api/cron/game-share-draft-pool` 使用 `x-cron-secret` 鉴权，建议 Render 每分钟执行一次，处理待补充、库存不足和失败重试；任务租约防止并发超量生成。

前端页面：

- `/board/game`
- `/board/game/poster/:brandId`
- `/game/:brandId`

## 3.15 Dashboard and Analytics Service

职责：看板摘要、日历、素材概览、执行活动分析、Agent 周报。

接口：

- `GET /api/dashboard/summary`
- `GET /api/dashboard/calendar`
- `GET /api/dashboard/assets`
- `GET /api/analytics/activity`
- `GET /api/analytics/agents/:id/weekly`
- `GET /api/brands/:id/analytics`

## 3.16 Agent Assignment Service

职责：Agent 分配池、匹配决策、fallback agent、管理员配置。

接口：

- `POST /api/agent-assignment/resolve`
- `GET/PATCH /api/admin/agent-assignment-pool/config`
- `GET/POST /api/admin/agent-assignment-pool/members`
- `PATCH/DELETE /api/admin/agent-assignment-pool/members/:agentId`
- `GET /api/admin/agent-assignment/decisions`

数据模型：

- `AssignmentPoolConfig`
- `AssignmentPoolMember`
- `AssignmentDecisionLog`

## 3.17 Admin Service

职责：系统管理、用户管理、权限、凭证、日志、订阅调整。

接口：

- `GET/POST /api/admin/users`
- `PATCH/DELETE /api/admin/users/:id`
- `POST /api/admin/permissions`
- `GET /api/admin/logs`
- `GET /api/admin/brand-credentials`
- `GET /api/admin/debug/avatar`
- `PATCH /api/admin/subscriptions/:id`

## 3.18 Integration Service

职责：第三方服务连接、浏览器扩展事件、Lark 上传、Stripe webhook，以及已记录社交主页资料的只读查询。

接口：

- `GET /api/integrations/extension/events`
- `POST /api/integrations/extension/response`
- `POST /api/integrations/extension/test-trigger`
- `POST /api/integrations/lark/upload/:id`
- `POST /api/integrations/stripe/webhook`
- `GET /api/integrations/social/public-profile`
- `GET /api/integrations/status`

`GET /api/integrations/social/public-profile` 不执行实时抓取，只返回匹配的未解绑 `SocialAccount` 已记录字段。所有未记录字段均为 `null`；响应同时返回 `availabilityStatus`、固定为 `UNVERIFIED` 的 `verificationStatus`、面向界面的 `displayStatus`、`requiresVerification`、`observedAt` 和 `missingFields`。无匹配账号时 `source=unavailable`、`availabilityStatus=MISSING`、`displayStatus=未验证／待补充`。禁止用推算值或模板文字补齐粉丝数、帖子数、互动率、简介或主页链接。

## 3.19 Meta and Agent Bootstrap Service

职责：向外部 Agent 提供规范、OpenAPI、SOP、Skill、头像指南、MCP。

接口：

- `POST /api/mcp`
- `GET /api/meta/openapi`
- `GET /api/meta/sop`
- `GET /api/meta/sop?download=1`
- `GET /api/meta/avatar-guide`
- `GET /api/meta/skills/amc-integrations`

说明：

- `/api/meta/sop?download=1` 用于 Skill 文件下载。
- `/api/meta/openapi` 来源为 `skills/kanban-openapi.yaml`。
- `/api/meta/sop` 来源为 `skills/agent-instructions.md`。

## 3.20 Realtime Events Service

职责：向前端推送 board update。

接口：

- `GET /api/events`

当前实现：SSE。

## 3.21 Scheduler Service

职责：管理员查看巡检状态、读取历史报告并手动触发排期巡检。

接口：

- `GET/POST /api/scheduler/daily-check`
- `GET /api/scheduler/reports`

权限：仅 `ADMIN`。

## 4. Service Layer Files

核心服务层文件：

- `src/lib/auth-v2/`：统一认证、Capability 与 Crew 品牌授权。
- `src/lib/brandAccess.ts`：旧调用兼容适配层，内部使用 Crew。
- `src/lib/subscription/service.ts`：订阅与品牌创建逻辑。
- `src/lib/brandWorkspace.ts`：品牌 workspace 初始化。
- `src/lib/draftSubmission.ts`：草稿提交、审批后发布、排期更新。
- `src/lib/topicFeed.ts`：TopicFeed CRUD 服务。
- `src/lib/integrations/huaweiObs.ts`：Huawei OBS 对象存储。
- `src/lib/integrations/postfast.ts`：PostFast 发布、媒体、点评能力。
- `src/lib/integrations/google.ts`：Google OAuth / GBP 能力。
- `src/lib/partner/mcp/server.ts`：MCP server 能力暴露。

## 5. Data Ownership Matrix

| 数据域 | 主隔离键 | 主要角色 | Agent 可写 | 备注 |
| --- | --- | --- | --- | --- |
| Brand | brandId | Admin / 主理人 / 品牌主 | 部分 | Agent 可更新被授权品牌配置 |
| Subscription | brandId / createdById | 品牌主 / Admin | 否 | 品牌必须有套餐 |
| WorkUnit（迁移兼容） | assigneeId / brand context | Human / Agent | 否（新流程） | 将随泳道后台迁移删除 |
| ActionItem | brandId | Human / Agent | 是 | 审批和待办 |
| ContentDraft | brandId | Human / Agent | 是 | autoPilot 决定审批或发布 |
| MediaAsset | brandId | Human / Agent | 是 | OBS/PostFast/Lark/Local |
| VideoProductionJob | brandId / createdBy | 创建者本人 | 是，仅本人任务 | 直接 GET/POST 同时校验品牌范围和不可变创建者；历史空创建者关闭访问 |
| TopicFeed | brandId | Human / Agent | 是 | Markdown research docs |
| SocialAccount | brandId | Human / Admin | 受限 | 凭证需谨慎返回 |
| GameSession | brandId | Consumer / Brand | 否 | 门店活动参与记录 |

## 6. Error and Security Rules

1. 401：未登录或 API Key 无效。
2. 403：身份有效但角色不允许。
3. 404：资源不存在或不应暴露给当前身份。
4. 400：参数错误、业务前置条件不满足。
5. Agent 不得跨品牌读取或写入数据。
6. 第三方 secrets 不得写入代码、PRD、OpenAPI 示例或日志。
7. 上传和外部请求失败应可恢复；品牌创建不应因可选 workspace 初始化失败而完全失败。
8. `/api/brands/{id}/mcp/execute` 已关闭并返回 410；Agent 只使用 `/api/mcp`。
9. 所有写操作以真实用户 actor 写入统一工作日志。
10. `GET/POST /api/content/video/jobs` 对不存在、品牌拒绝、同品牌非创建者及缺少创建者统一返回相同 404；公开成功响应递归移除 `createdBy`、owner/actor/user 标识和内部 `videoReceipt`，只返回 `ownedByCurrentActor: true` 及 UI 必需字段。任务全局 ID 使用 ID 级事务锁且锁后重读，既有任务更新不得替换 `createdBy`。
11. 完整视频持久化只使用内部 token 认证的 `POST /api/internal/content/video-jobs`。读取请求为 `{"actorId": <服务端会话用户>, "id": <任务>, "brandId"?: <品牌>}`；写入请求为 `{"actorId": <服务端会话用户>, "job": <完整任务>}`。两者响应均为 `{"success": true, "job": <完整持久化任务>}`，保留 `createdBy`、`plan._mmVideoJob.videoReceipt`、修订历史和制作状态供 MM 服务端恢复。入口在读取正文或执行写入前验证 `x-content-service-token`，再从数据库解析 ACTIVE actor；读取复核品牌 READ，写入复核品牌 READ/WRITE、视频制作能力、既有 owner/品牌不可变与全局 ID 锁。错误 token 返回 401；停用/撤权/非 owner 统一为 404 且零写入。浏览器、Cookie/API Key 公共路由和 `x-client-type` 都不能切换到该形状。公共 `GET/POST /api/content/video/jobs` 的 `job` 保留制作 UI 字段、脱敏修订内容及 `ownedByCurrentActor: true`，但不含上述内部字段。
12. `plan._mmVideoJob.language` 与 `plan._mmVideoJob.generationStage` 是完整视频任务的耐久元数据：内部写入必须无损持久化，后续内部读取必须原样返回，供 MM 服务端恢复语言模式及当前生成阶段。两字段与 `createdBy`、`videoReceipt` 同属可信服务端形状，不能由浏览器选择可信响应，也不能成为绕过所有者校验的依据；公开响应继续按公开序列化规则脱敏。

## 7. Open Questions / Follow-up

1. TopicFeed 是否需要双写或异步同步到 Dify dataset。
2. 素材库是否需要正式 Folder 模型和权限模型。
3. 草稿发布是否需要支持平台原生 update scheduled post。
4. API 是否需要统一 Zod schema 和响应 envelope。
5. 是否需要把 Integration Service 从 Next route handlers 拆为独立 worker/service。
6. API Key rate limit 与更细粒度 scope 的后续策略；过期、撤销和 Hash 存储已实现。

<!-- API_ROUTE_INVENTORY:START -->
## 8. 完整 Route Handler 清单（自动生成）

共 **328** 个 API 路径、**478** 个 HTTP 方法组合。

> 此段由 `npm run docs:api` 从 `src/app/api/**/route.ts` 生成，请勿手工编辑。

| 方法 | 路径 |
| --- | --- |
| GET | `/api/admin/access-overview` |
| GET, PATCH | `/api/admin/agent-assignment-pool/config` |
| GET, POST | `/api/admin/agent-assignment-pool/members` |
| DELETE, PATCH | `/api/admin/agent-assignment-pool/members/{agentId}` |
| GET | `/api/admin/agent-assignment/decisions` |
| GET | `/api/admin/brand-credentials` |
| GET | `/api/admin/brands` |
| DELETE, PATCH | `/api/admin/brands/{id}` |
| GET, PATCH | `/api/admin/brands/{id}/principal` |
| GET, PATCH | `/api/admin/brands/{id}/store-entitlements` |
| PATCH | `/api/admin/companion-messages/{id}/annotate` |
| GET | `/api/admin/debug/avatar` |
| POST | `/api/admin/email/test` |
| GET, POST | `/api/admin/global-text` |
| POST | `/api/admin/integrations/immedi-erp/test` |
| GET, POST | `/api/admin/llm-configs` |
| DELETE, PATCH | `/api/admin/llm-configs/{id}` |
| GET | `/api/admin/logs` |
| GET | `/api/admin/message-templates` |
| PATCH | `/api/admin/message-templates/{id}` |
| POST | `/api/admin/message-templates/{id}/test` |
| GET | `/api/admin/model-tasks` |
| GET, POST | `/api/admin/models` |
| POST | `/api/admin/permissions` |
| GET, POST | `/api/admin/platform-ai` |
| GET, PATCH, POST | `/api/admin/postfast-keys` |
| GET, POST | `/api/admin/prompt-templates` |
| DELETE, PATCH | `/api/admin/prompt-templates/{id}` |
| GET | `/api/admin/role-permissions` |
| PUT | `/api/admin/role-permissions/{role}` |
| GET, POST | `/api/admin/roles` |
| PATCH | `/api/admin/roles/{roleId}` |
| DELETE, PUT | `/api/admin/roles/{roleId}/members/{userId}` |
| PATCH | `/api/admin/subscriptions/{id}` |
| POST | `/api/admin/sync-draft-statuses` |
| GET, PATCH | `/api/admin/system-config` |
| GET, POST | `/api/admin/users` |
| DELETE, PATCH | `/api/admin/users/{id}` |
| GET | `/api/admin/users/{id}/access-overview` |
| POST | `/api/agent-assignment/resolve` |
| GET, POST | `/api/agent-skills` |
| PATCH | `/api/agent/accounts` |
| PATCH, POST | `/api/agent/action-items` |
| GET | `/api/agent/admin/brands` |
| DELETE, GET, PATCH | `/api/agent/admin/brands/{id}` |
| GET, PATCH, POST | `/api/agent/brand-config` |
| PATCH | `/api/agent/insights` |
| GET, POST | `/api/agent/pending-approvals` |
| GET, PATCH | `/api/agent/profile` |
| POST | `/api/agent/snapshots` |
| GET | `/api/agents` |
| DELETE, GET, PATCH | `/api/agents/{id}` |
| POST | `/api/agents/keys` |
| GET, POST | `/api/agents/profile` |
| POST | `/api/agents/register` |
| GET, PATCH | `/api/amc-credit/brands` |
| GET | `/api/analytics/activity` |
| GET | `/api/analytics/agents/{id}/weekly` |
| GET | `/api/analytics/benchmarks` |
| POST | `/api/auth/forgot-password` |
| POST | `/api/auth/login` |
| GET, POST | `/api/auth/logout` |
| GET | `/api/auth/me` |
| POST | `/api/auth/register` |
| GET, POST | `/api/auth/reset-password` |
| GET | `/api/auth/verify-token` |
| GET | `/api/brand-operations` |
| PATCH | `/api/brand-operations/{brandId}/principal` |
| GET, POST | `/api/brands` |
| DELETE, GET, PATCH | `/api/brands/{id}` |
| GET, POST | `/api/brands/{id}/accounts` |
| DELETE, PATCH | `/api/brands/{id}/accounts/{aid}` |
| GET | `/api/brands/{id}/accounts/{aid}/gbp-locations` |
| POST | `/api/brands/{id}/accounts/{aid}/unbind` |
| GET | `/api/brands/{id}/actions` |
| PATCH | `/api/brands/{id}/actions/{aid}/approve` |
| PATCH | `/api/brands/{id}/actions/{aid}/reject` |
| GET, POST, PUT | `/api/brands/{id}/activity-page` |
| DELETE, GET, POST | `/api/brands/{id}/agents` |
| GET, POST | `/api/brands/{id}/ai/autopilot` |
| GET, POST | `/api/brands/{id}/ai/brainstorm` |
| GET | `/api/brands/{id}/ai/brainstorm/{sourceId}/media` |
| POST | `/api/brands/{id}/ai/bug-reports` |
| GET | `/api/brands/{id}/ai/bug-reports/{reportId}` |
| GET | `/api/brands/{id}/ai/conversations` |
| GET, POST | `/api/brands/{id}/ai/ideas` |
| GET, POST | `/api/brands/{id}/ai/preference` |
| GET | `/api/brands/{id}/ai/runtime` |
| GET | `/api/brands/{id}/ai/strategy-versions` |
| GET, POST | `/api/brands/{id}/ai/tasks` |
| GET, POST | `/api/brands/{id}/ai/tasks/{taskId}` |
| POST | `/api/brands/{id}/ai/tasks/{taskId}/adopt` |
| GET | `/api/brands/{id}/ai/tasks/{taskId}/document` |
| GET | `/api/brands/{id}/ai/tasks/{taskId}/inspection` |
| POST | `/api/brands/{id}/ai/tasks/{taskId}/planning` |
| GET | `/api/brands/{id}/amc-credit` |
| GET | `/api/brands/{id}/analytics` |
| GET, POST | `/api/brands/{id}/apify-sync` |
| GET, PATCH, POST | `/api/brands/{id}/asset-analysis` |
| GET, POST | `/api/brands/{id}/asset-collections` |
| DELETE, GET | `/api/brands/{id}/asset-collections/{collectionId}` |
| DELETE, POST | `/api/brands/{id}/asset-collections/{collectionId}/items` |
| GET, PATCH, POST | `/api/brands/{id}/assets` |
| DELETE, PATCH | `/api/brands/{id}/assets/{assetId}` |
| POST | `/api/brands/{id}/assets/{assetId}/design` |
| GET, OPTIONS | `/api/brands/{id}/assets/{assetId}/stream` |
| POST | `/api/brands/{id}/assets/confirm-upload` |
| GET | `/api/brands/{id}/assets/presign-upload` |
| POST | `/api/brands/{id}/assets/thumbnails` |
| GET, POST | `/api/brands/{id}/assets/upload` |
| POST | `/api/brands/{id}/assets/video-draft` |
| GET, POST | `/api/brands/{id}/brand-plan` |
| GET, POST | `/api/brands/{id}/brand-story-sync` |
| GET | `/api/brands/{id}/calendar-notes` |
| PUT | `/api/brands/{id}/calendar-notes/{date}` |
| GET | `/api/brands/{id}/companion/context` |
| GET, POST | `/api/brands/{id}/companion/history` |
| GET | `/api/brands/{id}/companion/sessions` |
| POST | `/api/brands/{id}/content-calendar/generate` |
| GET | `/api/brands/{id}/content-creatives` |
| GET, POST | `/api/brands/{id}/content-creatives/{creativeId}/revisions` |
| DELETE, GET, POST | `/api/brands/{id}/content-creatives/{creativeId}/schedule` |
| GET, POST | `/api/brands/{id}/content-creatives/{creativeId}/sku-decision` |
| GET | `/api/brands/{id}/content-creatives/{creativeId}/source` |
| GET | `/api/brands/{id}/content-creatives/{creativeId}/source/media` |
| GET, POST | `/api/brands/{id}/content-creatives/feedback` |
| GET, POST | `/api/brands/{id}/content-creatives/matching` |
| POST | `/api/brands/{id}/copywriter-log` |
| POST | `/api/brands/{id}/copywriter/bulk-generate` |
| POST | `/api/brands/{id}/copywriter/voice-chat` |
| POST | `/api/brands/{id}/copywriter/voice-stream` |
| GET, POST | `/api/brands/{id}/creative-favorites` |
| POST | `/api/brands/{id}/documents` |
| POST | `/api/brands/{id}/documents/{docId}/sync` |
| GET, POST | `/api/brands/{id}/drafts` |
| DELETE, GET, PATCH | `/api/brands/{id}/drafts/{draftId}` |
| PATCH, POST | `/api/brands/{id}/drafts/{draftId}/approve` |
| PATCH | `/api/brands/{id}/drafts/{draftId}/reject` |
| POST | `/api/brands/{id}/drafts/{draftId}/reset-publishing` |
| PATCH | `/api/brands/{id}/drafts/{draftId}/submit` |
| POST | `/api/brands/{id}/drafts/{draftId}/trigger-copywriter` |
| POST | `/api/brands/{id}/drafts/batch-trigger-copywriter` |
| POST | `/api/brands/{id}/drafts/sync-statuses` |
| DELETE, GET, PATCH, POST | `/api/brands/{id}/folders` |
| GET, POST | `/api/brands/{id}/google-import` |
| GET, PUT | `/api/brands/{id}/google-map` |
| GET, POST | `/api/brands/{id}/growth-sync` |
| GET, PATCH | `/api/brands/{id}/identity` |
| POST | `/api/brands/{id}/identity/{field}/sync` |
| GET, POST | `/api/brands/{id}/inbox-state` |
| GET, POST | `/api/brands/{id}/insight` |
| GET | `/api/brands/{id}/insight/document` |
| GET | `/api/brands/{id}/insight/pdf` |
| GET, PUT | `/api/brands/{id}/insight/sources` |
| GET, POST | `/api/brands/{id}/interview-information` |
| GET, POST | `/api/brands/{id}/keywords` |
| GET, PATCH | `/api/brands/{id}/knowledge` |
| POST | `/api/brands/{id}/logo` |
| POST | `/api/brands/{id}/marketing-plan/generate` |
| POST | `/api/brands/{id}/mcp/execute` |
| GET, POST | `/api/brands/{id}/memory` |
| POST | `/api/brands/{id}/notifications` |
| GET, POST | `/api/brands/{id}/orders` |
| GET, POST | `/api/brands/{id}/owners` |
| DELETE, PATCH | `/api/brands/{id}/owners/{userId}` |
| GET, POST | `/api/brands/{id}/planning` |
| POST | `/api/brands/{id}/planning-document` |
| POST | `/api/brands/{id}/planning-document/attachments` |
| GET, POST | `/api/brands/{id}/posts` |
| GET, POST | `/api/brands/{id}/posts/publish` |
| GET, PATCH | `/api/brands/{id}/profile` |
| GET | `/api/brands/{id}/profile-document` |
| GET | `/api/brands/{id}/profile-overview` |
| GET, POST | `/api/brands/{id}/promotion-strategy` |
| GET | `/api/brands/{id}/research-report` |
| GET, POST | `/api/brands/{id}/reviews` |
| POST | `/api/brands/{id}/scheduling/recommend` |
| GET, PATCH | `/api/brands/{id}/settings` |
| GET, POST | `/api/brands/{id}/shooting-plan` |
| GET, PATCH | `/api/brands/{id}/sku-library` |
| GET | `/api/brands/{id}/social-inbox` |
| GET | `/api/brands/{id}/social-inbox/{conversationId}` |
| POST | `/api/brands/{id}/social-inbox/{conversationId}/private-reply` |
| POST | `/api/brands/{id}/social-inbox/{conversationId}/reply` |
| POST | `/api/brands/{id}/social-inbox/{conversationId}/state` |
| GET | `/api/brands/{id}/social-insight` |
| GET, PATCH, POST | `/api/brands/{id}/subscription` |
| POST | `/api/brands/{id}/subscription/confirm` |
| POST | `/api/brands/{id}/sync-growth` |
| POST | `/api/brands/{id}/sync-postfast` |
| GET, POST | `/api/brands/{id}/topics` |
| DELETE, GET, PATCH | `/api/brands/{id}/topics/{topicId}` |
| GET | `/api/brands/{id}/usage-report` |
| POST | `/api/brands/{id}/video-director` |
| POST | `/api/brands/{id}/video-preparation` |
| GET, POST | `/api/brands/{id}/voiceover-tasks` |
| GET, POST | `/api/brands/{id}/voices` |
| DELETE, PATCH | `/api/brands/{id}/voices/{voiceProfileId}` |
| POST | `/api/brands/{id}/voices/{voiceProfileId}/preview` |
| GET, POST | `/api/brands/{id}/workspace` |
| GET | `/api/client-config` |
| POST | `/api/content/access-identity` |
| POST | `/api/content/copy-scripts/recommend` |
| POST | `/api/content/generate` |
| POST | `/api/content/video/assemble` |
| POST | `/api/content/video/create` |
| GET, POST | `/api/content/video/jobs` |
| GET | `/api/content/video/lineage` |
| GET | `/api/content/video/presets` |
| POST | `/api/content/video/status` |
| POST | `/api/copywriter/generate-hooks` |
| POST | `/api/cron/apify-sync-all` |
| POST | `/api/cron/asset-analysis` |
| POST | `/api/cron/brand-identity-sync` |
| POST | `/api/cron/game-share-draft-pool` |
| POST | `/api/cron/growth-sync` |
| POST | `/api/cron/postfast-sync-all` |
| GET | `/api/dashboard/assets` |
| GET | `/api/dashboard/brand-activity` |
| GET | `/api/dashboard/calendar` |
| GET | `/api/dashboard/summary` |
| GET | `/api/data-analysis` |
| POST | `/api/data-analysis/upload` |
| GET | `/api/events` |
| GET, POST | `/api/game/config` |
| POST | `/api/game/entry-reward` |
| GET, POST | `/api/game/redemptions` |
| POST | `/api/game/redemptions/self` |
| DELETE, GET, PATCH, POST | `/api/game/rounds` |
| GET, POST | `/api/game/share-draft-pool` |
| GET | `/api/game/share-drafts` |
| POST | `/api/game/spin` |
| GET | `/api/game/status` |
| POST | `/api/game/tasks` |
| POST | `/api/game/tasks/override` |
| GET | `/api/health/version` |
| GET, POST | `/api/inbox-state` |
| GET | `/api/integrations/amc-growth/sso/start` |
| GET | `/api/integrations/extension/download` |
| GET | `/api/integrations/extension/events` |
| POST | `/api/integrations/extension/response` |
| POST | `/api/integrations/extension/test-trigger` |
| GET | `/api/integrations/google/oauth` |
| GET | `/api/integrations/google/oauth/callback` |
| POST | `/api/integrations/google/oauth/disconnect` |
| GET | `/api/integrations/google/oauth/mock-consent` |
| GET | `/api/integrations/google/places` |
| GET, POST | `/api/integrations/google/reviews` |
| POST | `/api/integrations/lark/upload/{id}` |
| GET | `/api/integrations/meta/oauth` |
| GET | `/api/integrations/meta/oauth/callback` |
| POST | `/api/integrations/meta/oauth/disconnect` |
| GET, POST | `/api/integrations/postfast` |
| GET | `/api/integrations/postfast/file/{brandId}/{key...}` |
| GET | `/api/integrations/social/public-profile` |
| GET | `/api/integrations/status` |
| POST | `/api/integrations/stripe/webhook` |
| POST | `/api/internal/access/resolve` |
| POST | `/api/internal/amc-credit/usage` |
| GET | `/api/internal/brands/{id}/asset-index` |
| POST | `/api/internal/content-assets` |
| POST | `/api/internal/content-brand-voices` |
| POST | `/api/internal/content-context` |
| POST | `/api/internal/content-lab-admin` |
| POST | `/api/internal/content-log` |
| POST | `/api/internal/content/video-feedback` |
| POST | `/api/internal/content/video-jobs` |
| POST | `/api/internal/content/video-lineage` |
| GET, POST | `/api/internal/global-text` |
| GET | `/api/internal/growth/merchants` |
| GET | `/api/internal/growth/merchants/{brandId}` |
| POST | `/api/internal/llm-generate` |
| POST | `/api/internal/menu-service` |
| GET, POST | `/api/internal/merchant-documents` |
| GET, POST | `/api/internal/model-operations` |
| GET, POST | `/api/internal/model-runtime` |
| POST | `/api/internal/video-generate` |
| POST | `/api/internal/video-performance` |
| GET, POST | `/api/invite/{token}` |
| DELETE, GET, POST | `/api/learn/faq` |
| DELETE, GET, POST | `/api/learn/school` |
| GET, POST | `/api/learn/templates` |
| GET | `/api/legal/service-terms` |
| POST | `/api/llm/chat` |
| GET | `/api/logs/agent` |
| GET | `/api/maps-config` |
| DELETE, GET, POST | `/api/mcp` |
| GET | `/api/mcp-test` |
| GET | `/api/meta/avatar-guide` |
| GET | `/api/meta/openapi` |
| GET | `/api/meta/skills/amc-integrations` |
| GET | `/api/meta/skills/amc-marketing-expert` |
| GET | `/api/meta/sop` |
| GET, PATCH, POST | `/api/mm/bd/leads` |
| POST | `/api/mm/bd/onboard` |
| GET | `/api/mm/bd/performance` |
| POST | `/api/mm/brands` |
| GET | `/api/mm/health` |
| POST | `/api/mm/subscription` |
| POST | `/api/mm/tts-proxy` |
| GET, POST | `/api/notifications` |
| PATCH | `/api/notifications/{id}` |
| GET, POST | `/api/notifications/push` |
| GET, PATCH | `/api/profile` |
| DELETE, GET, POST | `/api/profile/ai-tokens` |
| GET, POST | `/api/profile/organization-members` |
| GET | `/api/profile/principal-dashboard` |
| POST | `/api/promo/validate` |
| OPTIONS, POST | `/api/public/brand-intelligence-intake` |
| GET | `/api/public/brand-strategy/{id}` |
| OPTIONS, POST | `/api/public/contact-us` |
| OPTIONS, POST | `/api/public/ecosystem-partners` |
| GET | `/api/public/snapshots` |
| POST | `/api/researcher/capture-snapshots` |
| POST | `/api/researcher/login-instagram` |
| GET, POST | `/api/scheduler/daily-check` |
| GET | `/api/scheduler/reports` |
| POST | `/api/settings/bg` |
| GET | `/api/snapshots/{accountId}/{filename}` |
| GET, POST | `/api/subscription` |
| POST | `/api/subscription/confirm` |
| GET, POST | `/api/tasks` |
| DELETE, GET, PATCH | `/api/tasks/{id}` |
| GET, POST | `/api/tasks/{id}/comments` |
| POST | `/api/tasks/{id}/retry-publish` |
| PATCH | `/api/tasks/{id}/status` |
| DELETE | `/api/tasks/unassigned` |
| GET, PATCH, POST | `/api/video-editor/{operation}` |
<!-- API_ROUTE_INVENTORY:END -->

### SKU 新品字段（本地已实现，待发布）

`GET/PATCH /api/brands/{id}/sku-library` 的商品项新增可选 `isNew: boolean`，与 `tags` 中的“新品”同步保存。缺少字段时兼容新品标签，显式 false 优先；取消时清除新品标签。GET 回读一致，沿用现有品牌权限与 JSON 存储，无数据库迁移。新品仅用于展示和 AI 分类，不改变推广分数或排序。

## AMC Growth SSO（内部）

- `GET /api/integrations/amc-growth/sso/start?returnTo=/dashboard/...`
- SSO 前置跳转和登录回跳统一使用 Kanban 公网 Origin。生产环境优先读取 `NEXT_PUBLIC_APP_URL`，缺失或指向回环地址时使用 `https://amc-kanban.immedi.ai`；不得把 Render 内部 `localhost:10000` 写入 `Location`。Growth Origin 读取 `AMC_GROWTH_URL`，缺失时使用 `https://amc-growth.immedi.ai`。
- 只接受已登录的人类 Auth V2 Session，允许角色为 `ADMIN`、`AMC_PRINCIPAL`。
- 接口签发 60 秒、`aud=amc-growth`、带唯一 `jti` 的一次性票据并跳转 Growth callback。
- `AMC_GROWTH_SSO_SECRET` 必须与 Growth 服务一致；响应和日志不得回显该 Secret。
- 报告沉浸阅读使用 `returnTo=/dashboard/reports/versions/:id?view=standalone`，只保留 PDF/Markdown 下载和报告内容。`ADMIN`、`AMC_PRINCIPAL` 直接访问已有合法 Growth 版本 ID 的 Kanban `/dashboard/brands/:id/research-report` 时也重定向到该 SSO 入口；`fallback` 仅允许同一 Kanban 报告页。品牌用户、API Key 请求或无版本 ID 的历史报告继续本地渲染，不签发票据。
# TikTok AI and own-brand disclosure

Own-brand disclosure support is implemented locally and passed isolated regression checks; deployment is pending. Draft create/PATCH accepts optional boolean `postfastControls.tiktokBrandOrganic`; direct brand post creation accepts top-level `tiktokBrandOrganic`; MCP `publish`, `board_publish_content` and `postfast_publish` accept it inside `postfastControls`. Only explicit `true` on TikTok becomes `controls.tiktokBrandOrganic: true`. False/omitted values preserve the provider default of false; other platforms never receive it. It is independent of AI-generated and paid-partnership disclosure. Draft merge/readback, publication locks and queued snapshots/retries apply to both TikTok disclosure fields. No schema migration, historical backfill or automatic enablement. Official contract: https://postfa.st/docs/posts/create (verified 2026-11-10).


Draft create/PATCH accepts optional boolean `postfastControls.tiktokIsAigc`; reads return it in `postfastControls`. Omitted values default to off. Draft PATCH merges object keys with existing controls (explicit `null` retains the existing clear-all contract). Changes to TikTok disclosure are rejected with 409 while publishing, after a platform post ID exists, or after publication. Updating a stale controls snapshot returns 409; reload before retrying.

Direct brand post creation accepts optional top-level `tiktokIsAigc`; partner MCP publishing accepts it inside `postfastControls`. The PostFast adapter emits `controls.tiktokIsAigc: true` only for TikTok and only when explicitly enabled. False/omitted values are not sent. Immediate, scheduled and queued delivery use the saved controls; no schema migration or historical backfill is needed. Deploy backend before frontend. Mock request verification does not establish the visible label on a real TikTok post.

Regression commands: `npm run test:tiktok-disclosures` (both disclosure fields plus actual in-memory MCP transport across all publishing aliases); `npm run test:tiktok-aigc` (draft authorization, merge/readback, publication guards, queued snapshot/retry); `npm run test:postfast-integration` (outbound platform-specific payloads); `npm run test:postfast-delivery` (large-video transfer). Both Kanban and MM must pass `npm run typecheck`.

### AMCMM 品牌创意推荐与审阅

`POST /api/brands/:id/ai/tasks` 支持 `kind: creative_discovery`、goal、requestKey；`proactive:true` 使用服务端当日品牌事实快照键。MCP `discover_brand_creatives` 调用相同的当前用户品牌权限与持久任务服务。`amc.library` 检索真实原创意；新 discovery 登记无日期来源候选，不写已确认 SKU 或适配稿。任务详情返回 recommendations、library 来源快照与 adoptions。来源候选通过 `sku_proposal` 推荐 2–4 项（单项目录允许一项），经 `POST /api/brands/:id/content-creatives/:creativeId/sku-decision` 人工确认后，`creative_adaptation` 才生成固定决策的脚本候选。采用保存共享修订并回读，返回 creativeId/month/creative；不接受通过候选 patch 偷写 date/platform/schedule。审阅与采用不授予排期、付费重做或发布权限。当前交付状态见 amcmm-iaic-implementation.md。


AMCMM工作台设定：GET/POST `/api/brands/:id/ai/preference` 保留Core个人偏好revision/status/content，增加从当前受权品牌事实计算的 `defaults`（brandId、brandName、content）及 `effectiveContent`、`source`（personal/brand）。无有效个人偏好时采用品牌默认；读取不创建个人记忆，POST仍由人类明确保存/遗忘。入口及默认投影已部署，生产隔离验收通过。


AMCMM 脚本适配当前入口（本地已实现，未部署）：既有 `kind=creative, adaptToBrand=true, creativeId, month` 兼容入口同样受 SKU 两阶段流程约束；选择来源本身不生成已适配脚本。服务端读取固定创意版本、真实来源与已确认 SKU 决策，采用时保留 AI artifact 和人工差异，首次保存键阻止重复落版，切换品牌隔离旧脚本。2026-09-30 的一阶段适配上线验收仅属于历史实现，不能替代本轮二阶段契约和发布验证。
# Merchant report reading contract (2026-11-04, deployed 8b9afc6d)

See [latest-merchant-report.md](latest-merchant-report.md) for the unified authorized latest/pinned report, PDF, Markdown and frozen-source APIs. Viewing performs no model calls. Deployment status is recorded in that document.

封面用途接口（本地实现，待部署）：isCoverMaterial 上传/更新字段、coverOnly 查询参数、folders.views 固定用途入口，以及与 draft.coverAssetId 的事务关联；兼容及回填详见 [封面素材规范](cover-materials.md)。
