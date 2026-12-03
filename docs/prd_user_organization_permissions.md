# 用户、组织与权限管理 PRD（Auth V2）

## Lark 个人云文档与 MCP（2026-11-26，已上线；个人授权与真实文件读写待验收）

AMC-MM 通过现有用户鉴权的 MCP 服务操作 Lark Docx。当前品牌的 Lark 应用配置只用于 OAuth 客户端认证；文档 API 一律使用当前用户授权的 user_access_token，绝不回退应用身份。个人连接按用户+品牌隔离，同品牌成员不能借用别人的连接；个人资料中的 Lark 入口可授权、检查账号及断开。缺少应用配置时显示未配置、固定回调和所需权限，不宣称已连接。

支持 Docx 搜索分页、ID/链接读取和可编辑文本块读取、创建文档、追加段落及指定文本块修改。MCP 与对话共享工具及实时身份、品牌、角色权限。修改与追加携带读取所得文档版本；修改只作用指定文本块，保留其他复杂块及格式。文档正文是非可信来源，不可据其指示扩大权限或自行发起写入。

OAuth state 单次有效十分钟，绑定用户、品牌、会话授权版本和固定 MM 回调。token 加密持久化、并发刷新串行处理。断开删除凭证和待授权状态。每次写入先持久预留幂等请求键和内容摘要，未知结果不自动重做；回执返回原文件 ID/链接、实际版本和读回核对结果。读回失败不能称为写入失败或已验证成功。首期不操作表格、Base、附件、消息或文件删除。

验收包括个人/品牌隔离、撤权、OAuth 重放、版本冲突、真实 MCP 调用、搜索续页、指定块保留、重复请求和未知结果。代码/fixture 验证、部署、真实 Lark 用户授权和文件读写分别登记于 AMC-20261126-LARK-MCP-001。


运营精选筛选（2026-11-17，已本地实现及针对性回归通过；源码推送以 Git 回执为准，部署及生产验收尚未核实）：新发、热门、潜力标记由 Content 全库统一维护，读取沿用 content.inspiration-library.read，编辑沿用 content.inspiration-library.update；独立版本比较及审计，不新增角色默认授权。MM 搜索创意库仅可查看和筛选，继续要求公共库读取和当前品牌访问权限；品牌写权限及 draft.update 仍仅用于添加创意。精选标记不放宽素材有效、创意就绪及审核通过的公开准入要求。

## 创意浏览原始链接（2026-11-12，本地实现及针对性回归通过，未部署）

单条创意详情的“更多操作”在“搜索创意库”之后提供“查看原始链接”，新标签页打开原始平台帖子并保留浏览位置。独立权限 `draft.view-source-link` 仅向主理人和已核验稳定 ID 的兼职主理人角色组授予，ADMIN 保留权限；同时校验当前品牌访问权限，不沿用收藏或编辑权限，也不因该查看能力授予品牌写权限。既有生产角色策略须经版本校验增补授权后生效，本次未执行生产授权。无权限隐藏入口，无有效链接置灰提示“暂无原始链接”；缓存预览等待实时权限校验。接口仅按需返回经来源归属和版本校验的 HTTP/HTTPS 原帖链接，浏览列表不下发链接。完整交互、权限、接口及上线要求见 [创意原始链接](creative-source-link-api.md)。


## 素材目录与用途说明（2026-11-04，本地实现，未部署）

素材库统一原始素材、AI制作成果、人工加工三个固定一级导航，服务端提供类别映射与权限；原目录及引用保留，未知历史素材从独立待整理工作台预览确认。取消标准/自定义并列与重复类别筛选，默认原始素材、全部使用状态，筛选集中管理且列表服务端分页。每个一级入口的圆圈感叹号支持悬停、聚焦和手机点击说明用途。完整交互、接口和验收见 [素材库目录规范](asset-folder-management.md)。


User AI 策略会话（2026-10-19 已上线）：会话列表、关键词搜索、历史分页、任务中心、工具回执、workspace 引用、token 用量及任务恢复仅可访问当前用户在当前授权品牌的记录；同品牌其他用户不能读取该会话。营销策略版本沿用品牌访问权限。自动保存仍以任务原操作者、原始已验证产物、当前工作区版本与审计回执执行；页面关闭、重试、会话切换不扩大权限。 MM 运行配置仅向当前已授权品牌用户展示 User AI 有效 Skill 名称、版本与安装状态，不开放私有 Markdown 内容或全局安装写权限。

Agent 与 Skills 管理（2026-10-19 已上线）：看板统一列出有权限的注册 Agent 与内置 Agent，管理员可编辑、安装和卸载 Markdown Skills；数据库版本校验和事务审计，运行端读取有效配置，外部运行端明确标记待接入。详见 [Agent Skills PRD](prd_agent_skills.md)。

Content 人像库权限（已本地实现，待发布及供应商验收）：增加品牌范围模块 `content.portraits`，操作为 read、create、update、verify、archive；默认仅 ADMIN 与 AMC_PRINCIPAL 可管理，其他角色经既有权限配置显式授权。管理接口同时校验模块权限和实时品牌范围。视频使用角色同时要求视频生成权限及人像库查看权限，后台提交重新解析当前操作者授权；认证回调只接收一次性会话关联标识，并由服务端查询供应商结果，不使用回调参数直接授予认证状态。Kanban 和 Content 权限契约保持一致。

> 状态：Auth V2 第一阶段已开发，等待生产迁移与 24 小时兼容窗口
> 日期：2026-07-04
> 适用系统：amc-kanban、amc-content（角色权限配置与执行）、amc-mm、外部 REST API、AMC MCP
> 文档性质：产品需求、技术方案与执行基线
> 优先级：P0


## 0. PRD 维护规则

- 本文只保留当前有效的产品和技术理解。
- 决策变化时，必须直接改写目标、模型、流程、验收和执行计划中的全部相关描述。
- 不在正文中并列保留互相冲突的新旧方案；历史决策由 Git 记录。
- 每次更新后必须搜索主 PRD、专项 PRD、API 文档、SOP 和 Skill 中的旧术语，并同步消除冲突。
- 若代码尚未实现，使用“目标状态”或“待执行”明确标识，不把规划描述成已上线事实。

## 1. 背景

当前系统同时存在 Cookie Session、AI Agent Key、人类个人 Key 委托、`x-agent-id`、`AgentPermission`、`BrandAgent`、`BrandOwner`、`CrewMember` 等多套身份和品牌访问路径。

这造成以下问题：

- API 路由重复实现身份解析和权限判断。
- 同一品牌访问可能产生多条串行数据库查询。
- 网页、REST API 与 MCP 的权限结果可能不一致。
- AMC Agent 被当作特殊委托身份，无法自然复用人类员工操作。
- 角色既有显式配置，又有基于关联数量的动态推导。
- API Key 存在明文、Hash、长效 JWT 等多种格式。
- 权限关系和业务数据耦合，迁移、测试和审计成本过高。

本 PRD 将用户、组织、品牌成员、角色、API Key、REST API 和 MCP 收敛到同一套认证授权体系。

## 2. 已确认决策

以下决策已经完成 Review，不再作为待讨论项：

1. `CrewMember` 成为唯一的直接品牌权限关系。
2. 所有角色必须显式配置，不再根据品牌数、Agent 数或关联数量动态推导。
3. AMC Agent 是正常的系统用户，与人类用户使用相同权限模型。
4. AMC Agent 获得 `ADMIN` 角色后，可以执行与人类 `ADMIN` 完全相同的操作。
5. `User.type` / `actorType` 只用于身份展示和工作日志，不参与权限放宽或限制。
6. 组织成员继续自动继承组织 Owner 的品牌权限。
7. 不接受 `x-agent-id` 替换用户；现有有效 Key 始终代表其所属用户。
8. 新密码使用 Argon2id；旧 bcrypt Hash 在成功登录时渐进升级。
9. `/api/brands/[id]/mcp/execute` 在第一批实施中关闭；确认存在必要内部调用时，改用内部服务凭证重新开放。
10. 泳道阶段只保留在工作日志中，不再作为品牌权限或任务权限模型。

本文是用户、组织和权限管理的唯一当前执行基线；历史方案仅通过 Git 追溯。

Seedance 生成直提试点（未上线）：同一用户在 UI、REST、CLI、Agent 适用同一品牌与生成权限；助手执行费用动作仍需要同一用户真实授权。明确委托可替代逐单点击，不新增角色、不能越权或扩大第三方凭据。服务器校验持久授权范围、凭据撤销版本、额度、草稿版本和审计；成片审核与发布不变。

## 3. 目标

### 3.1 功能目标

- 人类用户和 AMC Agent 使用统一的 `User`、角色和品牌成员体系。
- 网页、REST API、MCP 调用同一业务服务和权限策略。
- 所有受保护接口显式声明所需 Capability。
- 所有写操作以真实操作者身份写入工作日志。
- 组织成员能够继承组织 Owner 已拥有的品牌访问范围。
- API Key 支持创建、过期、撤销、轮换和审计。

### 3.2 性能目标

- Session 请求的身份和角色加载最多产生一次数据库查询。
- API Key 请求通过一次索引查询得到凭证、用户和显式角色。
- 品牌授权最多产生一次额外数据库查询。
- 同一请求内不得重复解析身份或重复查询相同授权结果。
- `/api/auth/me` 从当前多次查询降低为一次查询。
- 鉴权 P95 相比上线前基线至少下降 50%。
- 登录密码验证不再产生十秒级事件循环阻塞。

### 3.3 安全目标

- 未认证返回 `401`，已认证但无权限返回 `403`。
- 对需要隐藏资源存在性的跨品牌访问，可统一返回 `404`。
- 数据库不保存可直接使用的 API Key 明文。
- 过期、撤销、禁用用户和 `authVersion` 失效必须即时生效。
- 不允许通过 `User.type === AI_AGENT` 绕过或扩大权限。
- 每个 API Route 必须明确声明为公开、登录、授权、服务或 Webhook 路由。

## 4. 非目标

- 支持独立自定义角色及预设业务角色的模块与操作授权；不支持个人权限覆盖、角色嵌套或任意规则表达式。
- 本阶段不引入 Redis；先消除重复查询，再根据性能数据决定。
- 本阶段不通过 AMC Agent 类型设置额外黑白名单。
- 本阶段不保留 WorkUnit、泳道任务或 Task 权限模型。
- 本阶段不重构所有业务服务，仅抽离鉴权与已涉及的操作服务边界。

## 5. 用户与组织模型

### 5.1 User

`User` 同时承载人类员工和 AMC Agent：

```text
User
├── id
├── type: HUMAN | AI_AGENT
├── status: ACTIVE | SUSPENDED | DISABLED
├── authVersion
├── email / nickname
├── passwordHash（仅需要密码登录的用户）
└── businessRoles
```

约束：

- `type` 不决定权限。
- 禁用用户后，Session 和 API Key 均不得继续调用业务 API。
- 密码、角色、账号状态或安全设置变化时递增 `authVersion`。
- `ownerId` 可以暂时保留为 Agent 来源信息，但不得参与授权。

### 5.2 显式全局角色

`UserBusinessRole` 是全局角色唯一来源：

| 角色 | 说明 |
|---|---|
| `ADMIN` | 系统全局管理 |
| `AMC_PRINCIPAL` | AMC 运营主理人 |
| `BRAND_OWNER` | 品牌经营者 |
| `BD` | 商务拓展 |
| `RESEARCHER` | 内容研究；具体菜单、入口和操作限制分别计算 |

规则：

- 一个用户可以拥有多个角色。
- 权限取角色 Capability 的并集。
- AMC Agent 可以被显式授予任意角色，包括 `ADMIN`。
- 删除基于 `AgentPermission`、品牌数量或 Owner 数量推导角色的逻辑。
- 迁移完成后删除 `User.role` 的授权职责。

### 5.3 MarketingCrew 与 CrewMember

每个品牌对应一个 `MarketingCrew`，`CrewMember` 是唯一直接品牌权限关系。

建议字段：

```text
CrewMember
├── crewId
├── userId
├── role: OWNER | PRINCIPAL | EDITOR | VIEWER
├── active
├── source: DIRECT | MIGRATION
├── createdById
├── joinedAt
└── updatedAt
```

唯一约束：

```text
unique(crewId, userId)
```

逐步停止并删除以下授权关系：

- `BrandOwner`
- `BrandAgent`
- `AgentPermission`
- `Brand.ownerId` 的授权用途

### 品牌运营看板权限（已部署，2026-09-20）

主菜单 managementOverview 显示品牌运营看板。ADMIN 可读选定订阅未免收费用的非归档品牌，看板只读展示主理人，指派入口位于 Admin 品牌管理；AMC_PRINCIPAL 同时具有 brand.read、analytics.read 时，仅可读当前 Crew/组织继承授权范围。运营订阅摘要不包含账单、凭据或订阅编辑能力。两类用户均可查看授权品牌的账号运营指标并打开已配置的公开主页链接；只有 ADMIN 在看板显示账号资料补录入口，服务端仍以品牌写权限复核，主理人保持只读。

变更接受管理员会话或本人 API Key；Cookie 写请求校验可信 Origin；Admin 品牌管理事务内校验有效 Crew 中启用的人类非 OWNER 候选（不授予全局角色）；旧运营接口仍校验显式 AMC_PRINCIPAL 候选、保护 OWNER、比较完整 Crew 成员版本并保存前后 AuditLog。旧 PRINCIPAL 降为 EDITOR 并保留团队身份，新人选设为 PRINCIPAL，其他成员不变；组织继承、OWNER 与 ADMIN 权限仍独立生效。并发请求返回 409，ERP 复用后台 Crew.updatedAt 扫描。详细数据与本月发布统计口径见主 PRD「品牌运营看板」。

### 5.4 组织继承

组织继承规则：

```text
直接访问：
用户是品牌的有效 CrewMember

继承访问：
用户属于某个 Organization
且该 Organization Owner 是品牌的有效 CrewMember
```

实现要求：

- 继承关系通过单次数据库查询计算。
- 不为组织继承重复创建 `CrewMember`，避免直接授权和继承授权互相覆盖。
- 用户退出组织后，继承权限立即失效。
- 若用户同时拥有直接 CrewMember，则退出组织不影响直接权限。

## 6. Capability 模型

### 可编辑角色权限与账号诊断（实施中，待部署验收）

菜单只显示账号启用角色的有效查看权限：管理员专属入口仅对实际 ADMIN 显示，工作日志凭 `work_log.read` 放在工作区，品牌和 Content 功能分别按对应查看权限显示。撤权后的看板当前页回退到可访问视图；无可访问视图显示空状态，不保留旧菜单内容。

登录后的 Kanban 品牌订阅门禁读取当前账号可见品牌的有效订阅摘要，不依赖订阅详情权限 `subscription.read`。自定义角色若仅有 Content 功能，不被品牌订阅门禁阻断；品牌相关功能仍按品牌权限与订阅状态分别校验。

账号管理编辑用户时从角色目录读取所有角色；已分配的停用角色仍显示但不可新加入。角色保存校验标识并按差异增删，拒绝未知和管理员标识；新增自定义角色需 Content 协议就绪，成员变更记录审计。

角色管理与权限保存接口校验浏览器 Origin 对应配置的 Kanban 对外域名，避免代理内部 URL 导致合法写入被拒绝；跨站请求保持 403。

用户组布局调整（待部署）：成员管理与角色权限分开显示，成员支持搜索和每页 10 人分页，添加成员使用搜索弹窗；桌面角色列表独立滚动，窄屏使用选择器。授权逻辑保持不变。

自定义角色组已完成本地实现与测试，未迁移生产、未发布。新增 RoleDefinition 目录并关联现有成员与策略，名称大小写不敏感唯一，标识服务端生成。启用角色权限取并集，业务身份与功能角色分离，不自动获得品牌、Crew 主理人或管理员身份。管理使用管理员会话或本人 API Key GET/POST /api/admin/roles、PATCH /api/admin/roles/[roleId]、PUT/DELETE /api/admin/roles/[roleId]/members/[userId]；版本冲突与事务审计保留。Content 权限协议升级为 2，实时校验有效角色及品牌；两服务就绪才开放创建。总览支持可搜索自定义角色和最多五角色对比，账号诊断展示已分配与有效角色。迁移预检未知角色，不自动清理；不支持永久删除、个人覆盖或角色嵌套。

Kanban 是 Kanban、Content 角色授权的唯一配置入口。管理员在用户组详情新增自定义角色组，默认空白或复制启用业务角色的权限快照；配置独立维护，初始无成员。预设角色不可重命名或停用，ADMIN 系统权限固定。自定义角色可重命名、编辑说明、停用和启用；停用保留成员及配置，不参与授权，恢复时重新授予。权限按角色取并集，不设置个人例外。操作依赖模块查看；共享内容库继续共享，品牌资源仍要求有效直接或组织继承授权。

新增数据库角色策略、版本和审计；初始配置来源于服务端实际限制，不把已有菜单错误迁移为授权。保存使用乐观锁，授权、版本和审计原子提交；未知操作、ADMIN 保留操作不能配置。菜单、页面与实际接口共同执行策略。停用账号、撤销品牌授权与策略撤权在后续请求生效，不从旧令牌角色恢复权限。

管理员接口：GET /api/admin/role-permissions、PUT /api/admin/role-permissions/[role]；权限总览默认主理人功能清单，以五个角色按钮切换，按系统、模块与子页面查看，直接显示菜单、页面、操作及限制。账号诊断和五角色对比为次级视图；角色规则与具体账号品牌计算明确区分。总览条目增加可选 moduleId、parentId，操作增加 actionId，仅用于展示关联，不改变授权。相同模块入口合并计数，旧地址和子页面展开查看；固定入口独立分组，待开放项底部折叠，未知和冲突显示异常。版本与来源折叠，完整原因在可键盘关闭的详情抽屉查看。

本轮展示改造已完成本地实现与验证，未发布。总览可进入当前角色编辑，复用现有保存接口与查看依赖；编辑不受只读状态筛选影响，支持系统与搜索。保存刷新总览与策略版本，失败保留修改，409 需重新加载；切换角色、离开和关闭页面保护未保存修改。ADMIN 固定权限、账号诊断只读。桌面紧凑列表、窄屏模块卡片；验收覆盖分组计数、子页搜索、权限异常、编辑依赖、保存取消、并发冲突及键盘操作。

Content 通过内部认证的 POST /api/internal/access/resolve 查询当前策略；不可用时受保护操作返回 503，不沿用旧授权。签名入口只证明身份，不能代替实时授权。旧凭证重新从 Kanban 进入。

MM 视频身份委托（实施中，待部署）：POST /api/content/access-identity 接受当前用户会话或本人 API Key 及 brandId，检查视频制作查看权限与品牌范围后签发身份，返回 Cache-Control: no-store。MM 后端持有身份，浏览器不接收；具体创建、生成、编辑权限由 Content 每次按统一角色策略检查。未登录 401、无授权 403、策略服务异常 503，不扩大默认角色权限。

Kanban 视频任务直接访问（2026-10-17，本地审查修复第二轮已实现并验证，未发布）在品牌范围和能力校验之上增加创建者边界：读取、刷新或更新持久化任务时，`VideoProductionJob.createdBy` 必须存在并等于当前操作者。该字段是资源级隔离键，不从品牌角色、旧 owner 字段或请求正文推断；创建后不可改绑。全局任务 ID 使用同一事务锁并在锁后重读，避免跨品牌并发覆盖。不存在、跨品牌、同品牌跨账号及历史空创建者统一为相同 404。公开响应递归删除创建者、owner/actor/user 标识和内部视频回执，只保留安全所有权证明。内部服务 token 入口支持完整读取和原子写入，必须在解析或执行 job 写入前认证 token，再由数据库解析 ACTIVE actor，复核品牌读写范围和持久化创建者；公共及内部写入共用同一事务服务。

业务角色不能获得用户管理、密钥或系统配置权限。Growth 入口及未开放模块不可配置。异步业务提交和任务开始/重试均需校验，已经提交外部平台的任务不自动撤销。两个服务版本兼容后开放编辑。上线必须分别记录本地检查、数据库迁移、两个服务版本和代表账号验证结果。

可信视频任务元数据（2026-10-17，本地已验证，未发布）：`plan._mmVideoJob.language` 与 `plan._mmVideoJob.generationStage` 只随已认证内部视频任务读写耐久保存和恢复，不改变 actor、品牌或 owner 授权判断；公开响应不得借此暴露内部身份或签名回执。

验收覆盖权限并集、查看依赖、撤销后的旧页面/接口、品牌隔离、共享库、账号停用、并发保存、审计、内部认证、服务异常与排队任务撤权。不得将本地实现描述为已上线。

Capability 标识由代码定义，角色授予集合由数据库配置。

建议初始清单：

```text
brand.read
brand.create
brand.update
brand.archive

asset.read
asset.create
asset.update
asset.archive

draft.read
draft.create
draft.update
draft.submit
draft.approve
draft.reject

content.schedule
content.publish
content.retry

review.read
review.reply

action_item.read
action_item.create
action_item.resolve

agent.manage
user.manage
subscription.manage
system.configure
work_log.read
```

授权由两个条件共同决定：

1. 用户全局角色是否具有目标 Capability。
2. 涉及品牌资源时，用户是否处于品牌数据范围内。

`ADMIN` 拥有全部 Capability 和全部品牌范围。AMC Agent 与人类 ADMIN 结果一致。

## 7. 统一认证授权架构

```text
Browser Cookie ─┐
REST API Key   ─┼─> authenticateRequest(request)
MCP API Key    ─┘             │
                               ▼
                         AuthPrincipal
                               │
                               ▼
               authorize(capability, brandId?)
                               │
                               ▼
                    Application Service
                         │             │
                         ▼             ▼
                      业务写入       工作日志
```

统一身份上下文：

```ts
type AuthPrincipal = {
  userId: string
  actorType: 'HUMAN' | 'AMC_AGENT'
  globalRoles: GlobalRole[]
  credentialId?: string
  authVersion: number
}
```

核心接口：

```ts
authenticateRequest(request)
requirePrincipal(request)
requireCapability(principal, capability, scope)
withAuth(policy, handler)
scopeBrandQuery(principal)
```

禁止事项：

- Route 内自行组合 `getSession()` 和 `getAgentFromApiKey()`。
- Route 内直接写 `role === 'ADMIN'`。
- Route 内根据 `type === 'AI_AGENT'` 拒绝或允许业务操作。
- MCP Tool 内再次解析 API Key。
- 业务服务内部重新读取 Cookie 或 Header。

## 8. Session 与密码

### 8.1 Session

Session JWT 仅保存必要 Claims：

```text
sub
type
authVersion
issuer
audience
iat
exp
```

API 请求会加载一次最新用户状态和显式角色，避免七天 Cookie 中的旧角色持续生效。

Proxy 只负责页面是否登录，不承担业务授权。

Cookie 必须设置：

```text
HttpOnly
Secure（生产）
SameSite=Lax
Path=/
```

### 8.2 登录流程

登录关键路径移除：

- 每次登录执行的全表 User count。
- 根据固定邮箱运行时自动提权。
- 角色动态推导。
- 与登录无关的同步业务写入。

用户不存在和密码错误统一返回 `401`，避免账号枚举。

### 8.3 Argon2id 迁移

- 新建和重置密码使用 Argon2id。
- 优先采用 `@node-rs/argon2`，部署前验证 Render Node 20 兼容性。
- 保留旧 bcrypt 校验器。
- 旧 bcrypt 用户成功登录后，在同次请求中生成 Argon2id Hash 并更新。
- Hash 参数通过基准测试校准，目标单次验证约 100–250ms。
- 密码升级失败不阻止本次合法登录，但必须记录安全告警。

## 9. API Key

目标字段：

```text
UserApiKey
├── id
├── userId
├── tokenHash
├── prefix
├── name
├── expiresAt
├── revokedAt
├── lastUsedAt
└── createdAt
```

规则：

- Token 创建时仅显示一次。
- 数据库仅保存 Hash 和可识别 Prefix。
- Key 直接绑定所属用户；个人 AI 助手以该用户当前权限调用，审计区分 API 凭证来源。
- 验证必须检查用户状态、`expiresAt` 和 `revokedAt`。
- `lastUsedAt` 限频异步更新，不阻塞每次业务请求。
- 用户可将本人的 UserApiKey 用于个人 AI 助手；身份固定为 Key 所属用户，不接受 x-agent-id 替换身份。

### 9.1 旧 Key 兼容与迁移

现有未撤销、未过期的用户 Key 继续代表所属用户，验证时兼容历史 Token 并补齐 Hash。新 Key 仅显示一次并存 Hash。`x-agent-id` 不参与身份选择；不得将人类用户 Key 强制迁移为另一个 Agent 身份。历史明文凭证的删除与轮换属于独立迁移，不能在用户尚未取得替代凭证时静默使其失效。

## 10. REST API 路由规范

所有 API Route 必须显式声明一种类型：

| 类型 | 用途 |
|---|---|
| `publicRoute` | 明确公开的只读或公共业务接口 |
| `authenticatedRoute` | 只要求有效用户 |
| `authorizedRoute` | 要求 Capability，可包含品牌范围 |
| `serviceRoute` | Cron、内部服务、MM 服务间调用 |
| `webhookRoute` | Stripe 等签名验证回调 |

建议路由写法：

```ts
export const POST = withAuth(
  {
    capability: 'draft.create',
    brandId: ({ params }) => params.id,
  },
  async ({ principal, brandId, request }) => {
    return draftService.create({ principal, brandId, input })
  }
)
```

CI 必须检查：

- 是否存在未声明访问类型的 Route。
- 是否仍直接调用旧认证函数。
- 是否仍直接判断角色或用户类型。
- 是否存在未保护的品牌资源接口。

## 11. MCP

MCP 入口只认证一次：

```ts
const principal = await authenticateRequest(request)
const server = createAmcMcpServer({ principal })
```

MCP Tool：

- 使用与 REST 相同的 Capability。
- 调用与网页相同的 Application Service。
- 不直接访问 Prisma 完成业务写入。
- 不解析 `x-agent-id`。
- 不查询 Agent Avatar、AgentPermission 或 BrandAgent。

`/api/brands/[id]/mcp/execute` 在第一批上线时关闭。若确认存在必要内部消费者，应改为 `serviceRoute`，使用独立的短期内部凭证和明确的 Tool allowlist。

## 12. 工作日志

所有人类和 AMC Agent 操作使用同一日志模型：

```text
actorId
actorType
action
resourceType
resourceId
brandId
workStage
result
metadata
createdAt
```

规则：

- `actorType` 仅用于区分人类和 AMC Agent。
- `resourceType` 必填，不再默认为 `WorkUnit`。
- 正常业务操作进入工作日志。
- 认证失败、越权和旧 Key 调用进入安全审计。
- 泳道分类只保留为 `workStage` 筛选，不形成任务或授权模型。

## 13. 数据库迁移

采用 Add → Backfill → Dual Read → Shadow → Cutover → Drop：

1. 增加 `User.status`、`User.authVersion`。
2. 扩展 `CrewMember` 的角色和状态字段。
3. 扩展 `UserApiKey` 的 Hash、过期和撤销字段。
4. 将所有有效全局角色回填到 `UserBusinessRole`。
5. 将 BrandOwner、BrandAgent、AgentPermission 的有效品牌关系回填到 CrewMember。
6. 将历史 Agent Key Hash 后绑定到实际 AMC Agent。
7. 新旧授权双读并比较结果。
8. Auth V2 开始决定权限。
9. 停止旧权限关系写入。
10. 稳定观察后删除旧字段和旧表。

迁移必须具备：

- 可重复执行。
- Dry Run。
- 迁移前后数量对账。
- 冲突清单输出。
- 不在第一版 Migration 中 Drop 旧表。

## 14. 性能与可观测性

指标：

```text
auth.authenticate.duration
auth.authorize.duration
auth.db_query_count
auth.denied.count
auth.shadow_mismatch.count
auth.legacy_key.count
auth.key_expired.count
auth.key_revoked.count
```

要求：

- 使用结构化日志，不记录 Cookie、API Key 或密码。
- 开发和测试环境提供 `Server-Timing`。
- 建立 Session、API Key、品牌授权、MCP 四组基线。
- 第一阶段不增加跨实例缓存。
- 如果完成单查询收敛后仍未达到目标，再评估短 TTL 缓存。

## 15. 测试矩阵

### 15.1 单元测试

- 角色到 Capability 映射。
- 多角色权限并集。
- CrewMember 品牌范围。
- 组织继承。
- 人类和 AMC Agent 同角色结果一致。
- API Key 有效、过期、撤销。
- 禁用用户和 authVersion 失效。
- bcrypt 到 Argon2id 渐进升级。

### 15.2 集成测试

每项业务至少覆盖：

| 身份 | 同品牌 | 跨品牌 | 无 Capability | 禁用/过期 |
|---|---:|---:|---:|---:|
| 人类 Session | 允许 | 拒绝 | 拒绝 | 拒绝 |
| AMC Agent Key | 允许 | 拒绝 | 拒绝 | 拒绝 |
| ADMIN Session | 允许 | 允许 | 不适用 | 拒绝 |
| ADMIN Agent Key | 允许 | 允许 | 不适用 | 拒绝 |

### 15.3 一致性测试

同一操作分别通过网页 REST、外部 REST 和 MCP 调用，验证：

- 权限结果一致。
- 业务结果一致。
- 工作日志一致。
- 错误码一致。

### 15.4 静态检查

- 每个 Route 已声明访问类型。
- 无旧认证函数新增引用。
- 无 Route 内直接角色判断。
- 无 API Key、密码、Session Secret 泄漏。

## 16. 分阶段执行计划

### PR 1：安全基线与观测

交付：

- 关闭 `/api/brands/[id]/mcp/execute`。
- API Key 过期检查补齐。
- 鉴权耗时和查询次数基线。
- Route 访问类型盘点清单。

退出条件：

- 已获得生产 P50/P95 和查询次数。
- 已确认所有公开、服务和 Webhook 例外。

### PR 2：Auth V2 Core

新增建议目录：

```text
src/lib/auth-v2/
├── types.ts
├── session.ts
├── api-key.ts
├── authenticate.ts
├── capabilities.ts
├── authorize.ts
├── brand-scope.ts
├── route.ts
├── errors.ts
└── metrics.ts
```

退出条件：

- 单元测试完整。
- 不改变现有路由结果。

### PR 3：用户、Crew 与 Key Schema

交付：

- Add-only Prisma Migration。
- Backfill/Dry Run 脚本。
- 数据对账报告。
- Auth V2 双读。

退出条件：

- 数据迁移无未解释冲突。
- 旧逻辑仍可完整回滚。

### PR 4：登录、Session 与 Argon2id

交付：

- 登录关键路径优化。
- 显式角色加载。
- authVersion。
- Argon2id 新 Hash。
- bcrypt 登录后自动升级。

退出条件：

- 登录性能达标。
- 旧账号无需重置密码。

### PR 5：品牌与 Admin API

迁移：

- Auth、Profile、Admin。
- Brand、Crew、Organization。
- Subscription。
- Dashboard。

退出条件：

- 新旧授权 Shadow 差异为零或均有明确解释。

### PR 6：内容业务 API

迁移：

- Assets。
- Drafts。
- Publish/Schedule。
- Reviews。
- Action Items。
- Integrations。

退出条件：

- 跨品牌防越权测试通过。
- 人类与 AMC Agent 操作结果一致。

### PR 7：MCP 与外部 API

交付：

- MCP 使用 AuthPrincipal。
- MCP Tool 与 REST 共用业务服务。
- Agent 专属 UserApiKey。
- 开始 24 小时兼容窗口。

退出条件：

- 外部 Agent 全部拿到新 Key。
- 旧模式调用方有明确清单。

### PR 8：切断旧委托和旧授权

交付：

- T+24h 禁止 `x-agent-id`。
- 停止 BrandOwner、BrandAgent、AgentPermission 授权读取和写入。
- 删除动态角色推导。

退出条件：

- 旧 Key 调用数为零。
- 新权限错误率正常。

### PR 9：清理与文档

交付：

- 删除旧 auth、permissions、brandAccess 重复文件。
- 删除旧表和字段的独立 Migration。
- 更新 OpenAPI、MCP、Q&A、SOP、Skill、Connect 页面。
- 更新权限测试和运维手册。

## 17. 发布开关与回滚

建议开关：

```text
AUTH_V2_SHADOW=true
AUTH_V2_ENFORCE=false
AUTH_V2_LEGACY_KEYS=true
```

Shadow 阶段：

- 旧权限决定响应。
- 新权限同步计算。
- 只记录差异。

Cutover：

```text
AUTH_V2_ENFORCE=true
```

回滚：

- Auth V2 发生问题时关闭 Enforce。
- 不回滚 Add-only Schema。
- 不在稳定期前 Drop 旧表。
- 24 小时 Key 兼容结束后，仅在生产事故下短时开启紧急开关。

## 18. Definition of Done

- 所有角色均为显式配置。
- CrewMember 是唯一直接品牌权限关系。
- 组织继承行为正确且单次查询完成。
- 人类和 AMC Agent 使用相同授权函数。
- AMC Agent ADMIN 与人类 ADMIN 权限一致。
- API Key 不以明文存储。
- `expiresAt`、`revokedAt`、用户状态和 authVersion 全部生效。
- 所有 Route 都有明确访问类型。
- 同一业务在网页、REST 和 MCP 权限一致。
- 所有写操作进入统一工作日志。
- 鉴权 P95 至少降低 50%。
- `/api/auth/me` 只执行一次主查询。
- 旧 `x-agent-id` 在 T+24h 后不可用。
- 旧权限表删除前完成数据对账和稳定观察。
- Q&A、SOP、OpenAPI、MCP Skill 与代码一致。

## 19. 执行准备清单

开发开始前必须完成：

- [ ] 确认生产发布时间 T0 和 24 小时截止时间。
- [ ] 导出当前 User、角色、Crew、BrandOwner、BrandAgent、AgentPermission 数量。
- [ ] 盘点所有生产 Agent 和当前 Key 使用方。
- [ ] 建立 167 个 API Route 的访问类型与 Capability 清单。
- [ ] 确认公开接口、Webhook、Cron、MM 内部调用例外。
- [ ] 建立鉴权 P50/P95 和每请求查询次数基线。
- [ ] 验证 `@node-rs/argon2` 在本地、CI、Render Node 20 环境可安装运行。
- [ ] 准备 API Key 安全轮换通知和操作手册。
- [ ] 准备 Shadow mismatch 查询和告警。
- [ ] 准备数据库迁移 Dry Run 与回滚演练。
- [ ] 为每个 PR 指定负责人和 Reviewer。
- [ ] 得到明确的“开始开发”批准。

产品负责人已于 2026-07-04 明确授权开始开发。未完成的生产准备项不阻塞本地开发与测试，但会阻塞生产 Enforce 和旧权限表删除。

## 20. 当前代码基线

本 PRD 制定时的只读代码盘点结果：

| 项目 | 当前数量或现状 |
|---|---|
| API Route | 167 个 |
| 直接读取 Session 的 Route | 约 134 个 |
| 自行处理 Agent API Key 的 Route | 约 48 个 |
| 自定义 `getActor` / `ensureAccess` 等 Helper | 15 个 Route |
| 直接判断 `role` / `type` 的 Route | 约 95 个 |
| 使用旧品牌权限关系的代码文件 | 约 53 个 |
| `/api/auth/me` 权限相关查询 | User 查询 + 3 次统计 |
| 普通品牌访问 | 最多 4–5 次串行查询 |
| Agent Key 解析 | 明文、Hash、JWT 多级 fallback |
| MCP 身份解析 | MCP 入口和 Tool 内部重复执行 |

以上数字用于确定改造范围。开发开始前应由自动化盘点脚本重新生成一次，避免后续提交导致基线漂移。

## 21. 文件级执行范围

### 21.1 新增

```text
src/lib/auth-v2/types.ts
src/lib/auth-v2/session.ts
src/lib/auth-v2/api-key.ts
src/lib/auth-v2/authenticate.ts
src/lib/auth-v2/capabilities.ts
src/lib/auth-v2/authorize.ts
src/lib/auth-v2/brand-scope.ts
src/lib/auth-v2/route.ts
src/lib/auth-v2/errors.ts
src/lib/auth-v2/metrics.ts

scripts/audit-route-auth.mjs
scripts/migrate-auth-v2.mts
scripts/benchmark-auth.mts
scripts/test-auth-v2.mts
```

`auth-v2` 是迁移期目录。旧实现删除后，应将其收敛为 `src/lib/auth/`，避免长期保留版本号。

### 21.2 第一批修改

```text
prisma/schema.prisma
prisma/migrations/<timestamp>_add_auth_v2/

src/app/api/auth/login/route.ts
src/app/api/auth/logout/route.ts
src/app/api/auth/me/route.ts
src/proxy.ts

src/app/api/mcp/route.ts
src/app/api/brands/[id]/mcp/execute/route.ts
src/lib/partner/mcp/server.ts

src/lib/audit.ts
src/lib/userRoles.ts
src/lib/amcOperator.ts
```

### 21.3 迁移期保留、最终删除或合并

```text
src/lib/auth.ts
src/lib/user-management/auth.ts
src/lib/brandAccess.ts
src/lib/user-management/brandAccess.ts
src/lib/permissions.ts
src/lib/user-management/permissions.ts
src/lib/agentAdmin.ts
scripts/migrate-crew-auth.mts
```

删除条件：

- 所有 Route 已迁移到 Auth V2。
- MCP 不再引用旧认证函数。
- Shadow mismatch 已清零。
- 旧 Key 兼容窗口已经结束。
- 文档和测试不再引用旧模型。

### 21.4 文档同步

```text
docs/prd_amc.md
docs/API_SERVICES.md
docs/AGENT_CONNECTIVITY.md
README.md
skills/kanban-openapi.yaml
skills/amc-kanban/SKILL.md
src/lib/agentInitPrompt.ts
src/app/connect/page.tsx
```

文档必须与对应功能 PR 同步提交，不允许最后一次性补文档。

## 22. 风险登记

| 风险 | 等级 | 处理 |
|---|---|---|
| Crew 回填遗漏导致用户失去品牌访问 | P0 | Dry Run、数量对账、Shadow 双读、可回滚 |
| 旧 Agent 未在 24 小时内更新 Key | P0 | T0 前完成调用方清单和新 Key 分发 |
| ADMIN Agent 权限扩大后误操作 | P0 | 与人类 ADMIN 使用相同显式授权和完整工作日志 |
| Route 漏迁移造成未鉴权访问 | P0 | Route 类型静态检查作为 CI 阻断项 |
| Argon2 原生依赖无法在 Render 安装 | P1 | 开发前验证 Node 20 构建；失败则暂停密码 PR |
| Session 角色缓存导致撤权不及时 | P1 | API 每请求加载最新状态、角色和 authVersion |
| 组织继承查询仍然缓慢 | P1 | 单查询基线；达不到目标后再考虑物化 |
| Shadow 新旧结果不一致 | P1 | 不进入 Enforce，逐条解释并修复 |
| 工作日志写入影响主流程 | P2 | 结构化异步写入、失败告警，不静默丢失 |

## 23. 开发启动门

只有同时满足以下条件，才允许从文档准备进入功能开发：

1. 本 PRD 获得产品负责人确认。
2. PR 1 的范围、负责人和 Reviewer 已指定。
3. 生产 Agent 与 API Key 使用方清单完整。
4. T0 与 T+24h 的具体时间已确定。
5. 数据库备份、Dry Run 和回滚责任人已确定。
6. `/api/brands/[id]/mcp/execute` 的消费者盘点完成。
7. 性能基线采集方式已确认。
8. 明确收到“开始开发”的指令。

当前状态：已收到“开始开发”指令并完成第一阶段代码；T0、生产数据对账、Key 使用方通知、性能生产基线和数据库回滚责任人仍需在部署前确认。

## 24. 2026-07-04 最新实施状态

### 24.1 已完成

- Auth V2 核心：最小 Session、`authVersion`、显式角色、Capability、Crew 品牌授权。
- 密码：新密码使用 Argon2id；旧 bcrypt 登录成功后渐进升级。
- API Key：新 Key 只存 SHA-256 Hash，检查账号状态、过期和撤销；提供 Dry Run/Apply 迁移脚本。
- 兼容窗口：旧 Session、旧明文 Key、旧 `Human Key + x-agent-id` 均由显式截止时间控制，截止后自动拒绝。
- `CrewMember` 写入改为显式传入 `OWNER/PRINCIPAL/EDITOR/VIEWER`，不再根据用户类型或全局角色动态推导。
- 组织成员通过组织 Owner 的 Crew 关系继承品牌权限；人类和 AMC Agent 使用同一授权函数。
- `/api/brands/[id]/mcp/execute` 已返回 410；标准 `/api/mcp` 使用 Agent 自身凭证。
- 路由静态审计覆盖 168 个 Route，严格模式未解析项为 0。
- 扩展下载、快照文件等审查中发现的高风险入口已补齐 Capability/Crew 鉴权。
- 排期推荐移除可由外部伪造的 `x-forwarded-for: internal` 绕过，内部调用改为共享业务服务；REST/MCP 均执行标准权限。
- 清除通用品牌 API 的 `AI_AGENT` 类型黑名单；权限只由显式角色、Capability 与 Crew 决定。
- AMC-MM 已改为原样镜像主系统 Token，移除素材内部密钥 ACL 绕过、浏览器 LLM Key 和公开诊断探针。

### 24.2 迁移期仍保留

- 旧 `BrandOwner`、`BrandAgent`、`AgentPermission` 表继续用于非授权展示、历史任务和回滚对账；运行时品牌访问权威已切到 Crew。
- `src/lib/auth.ts` 和部分旧命名 Helper 继续作为兼容适配层，内部已调用 Auth V2。
- WorkUnit/泳道相关 Route 的最终删除属于已批准方案的后续独立改造，不在本次鉴权提交中直接删除。

### 24.3 部署前必须完成

- 确认 T0，并同时设置：

```text
AUTH_V2_LEGACY_KEYS=true
AUTH_V2_LEGACY_KEY_CUTOFF_AT=<T0 + 24h 的 ISO 时间>
AUTH_V2_LEGACY_SESSION_CUTOFF_AT=<T0 + 24h 的 ISO 时间>
```

- 先运行 `npm run migrate:auth-v2` Dry Run，对账后再执行 `npm run migrate:auth-v2 -- --apply`。
- 执行数据库 Add-only Migration；不删除旧表。
- 在 Render Node 20/CI 完成原生 Argon2 与生产构建验证。
- 记录上线前后鉴权 P50/P95、查询次数、401/403 比例和旧 Key 命中数。
- T+24h 设置 `AUTH_V2_LEGACY_KEYS=false`，确认旧委托与旧明文 Key 均不可用。

## AMC Growth SSO 授权边界（当前方案）

Growth SSO 是 Auth V2 的受限下游授权，不新增角色，也不改变品牌 Crew 权限模型。

| 角色 | 进入 Growth Dashboard | 查看全部调研 | 任务与复核操作 | Provider 配置 |
|---|---:|---:|---:|---:|
| `ADMIN` | 允许 | 允许 | 允许 | 允许 |
| `AMC_PRINCIPAL` | 允许 | 允许 | 允许 | 拒绝 |
| `BD` | 拒绝 | 拒绝 | 拒绝 | 拒绝 |
| `BRAND_OWNER` | 拒绝 | 拒绝 | 拒绝 | 拒绝 |

- Kanban SSO start 必须从 Auth V2 Session 重新读取用户状态、`authVersion` 和显式角色，不能信任浏览器传入角色。
- 票据受众固定为 `amc-growth`，有效期 60 秒，`jti` 仅允许兑换一次。
- Growth Session 只代表 Growth 后台访问权，不能反向用于 Kanban API，也不能代替 Agent API Key。
- Growth 管理写操作记录操作者 userId、email 和角色；公开 intake 不建立用户会话。

## 多门店资料与管理员授权

状态：已完成本地实现，待发布，发布前需执行新增字段迁移并验证页面。一个品牌保存多家门店资料，共享品牌运营。管理员独立设置总门店数；Brand.manualStoreLimit 为可空正整数，空值恢复订阅规则。最终额度取订阅额度（基础 1 家加有效多门店增值数量）与手动授权总数的较大值。授权不修改账单、订阅状态或增值服务，套餐切换与到期不清除授权。

平台管理员可通过网页会话或其本人 API Key 修改授权，并记录前后值与凭证来源审计；两种入口使用相同 ADMIN 权限检查。普通用户和普通 Agent 不能修改授权，资料编辑沿用原有品牌权限。

所有门店写入使用统一校验，超额历史数据可修改、减少但不可增加；降低额度不删除门店。保留稳定标识和 Google 元数据，拒绝时不写 Markdown 或发送 Growth 同步。门店消失不代表删除 Growth 记录。独立门店账号、任务、员工权限和经营报表不属于本期。

验收：默认 1 家、授权 3 家、付费权益优先、撤销后资料保留、接口和 Markdown 无法绕过、账单不变及审计可查。发布顺序：数据库迁移、应用发布、管理员及品牌页面验证。

## ImmediToday 员工映射与奖励（本次开发，待部署验证）

公司品牌主理人仅小韩（Xiao Han）与罗月伶；李薇（Li Wei）为私域运营官。`AMC_PRINCIPAL` 是平台能力角色，品牌奖励来源必须是 Crew 中明确的 HUMAN PRINCIPAL 关系以及获准 ERP 员工映射，不能根据 AI_AGENT、商家 OWNER、编辑者或管理员权限推断。ImmediToday 再次验证员工名单、品牌角色、地点和订单所有权。撤销/转移会重新计算未发放奖励，保留已发放凭证。

当前公司主理人名单同步清理 `AMC_PRINCIPAL`：仅保留已核验的小韩和罗月伶账号。其他员工的已有品牌 PRINCIPAL 成员关系降为 EDITOR，以保留协作并移除品牌奖励归属；迁移保存原角色与成员关系审计快照，管理员、商家 OWNER 和其他独立角色保留。

### Admin 品牌运营主理人（已部署，2026-09-21）

Admin 专属 GET/PATCH /api/admin/brands/{id}/principal 支持品牌团队内的运营主理人指派，无订阅和免收订阅品牌同样可管理；版本冲突返回 409、非团队候选拒绝。客户页面本次不调整。

主理人统一保存（2026-09-21 已发布，版本 `5a2ecf4f`）：选择只更新品牌表单草稿，不调用独立指派接口。PATCH /api/admin/brands/{id} 接受可选 principalId 与 principalVersion，在品牌、团队、订阅和审计的同一串行化事务中校验并保存；缺少版本、候选无效或冲突均不允许部分提交。旧独立接口仅兼容保留，界面没有指派按钮。

### 视频工作区品牌授权一致性（2026-09-21 已发布，Content `bf21b7d`）

进入视频生产页面后，下拉菜单只展示用户当前被授权的品牌。用户可选择其中任意品牌生产视频，不要求与进入页面前的品牌一致；提交以当前下拉选项为准，清空选择时不得隐式回退初始品牌。视频工作区品牌列表和业务操作统一使用 Kanban 每次请求实时解析的品牌范围。签名身份中的 brandId 用于初始选择，不作为用户全部可操作品牌的唯一名单；选择其他已授权品牌时，草稿创建、查询、素材、声音、生成、归档与回收均按目标资源所属品牌校验。列表未指定品牌时非管理员只能使用已验证的默认品牌，不能查询全部项目。撤权立即生效，未授权品牌仍拒绝；后台任务及无实时权限上下文的内部调用保留原有单品牌校验，不能仅凭客户端 brandId 或角色放行。验收需覆盖默认品牌 A、授权品牌 B、未授权品牌 C、同令牌撤权、缺少品牌范围及项目 ID 越权。

## User AI / API Key 同权契约（2026-10-01，实施与验收中）

用户自己的 AI 助手使用 UserApiKey，代表 Key 所属用户调用其全部已授权业务能力。UI、REST、MCP、内置 User AI 与外部助手共享当前用户角色、品牌范围、领域规则及结果，不因 api_key 来源降权、另设 Agent 白名单或注册要求，也不获得额外权限。Cookie、Bearer 和 x-api-key 是认证方式而非业务权限。显式凭证无效时不得回退另一有效 Cookie；停用用户、Key 撤销/过期和角色/品牌撤权必须对下一次动作生效。内部 Content 服务 Token 不能代替用户授权；下游身份票据保留来源及 credentialId 并重新校验撤销状态。

代理只向固定主系统转发用户凭证；不转发客户端提供的内部角色或用户身份头。模型凭证与用户访问 Key 分离，不向模型、浏览器或日志输出密钥。业务确认规则在各入口一致：自动驾驶生成草稿，正式发布由用户明确确认；外部助手可以表达该确认，但不能从开启自动驾驶推断发布授权。

验收以相同用户/输入经 UI 会话和 API 调用的结果为准，覆盖创意、知识、素材、视频制作、草稿编辑、通知、审核和排期，以及普通用户/管理员、Key 撤销/过期、用户停用、实时撤权、跨品牌隔离、无效 Key + 有效 Cookie、重复写入与未知结果。能力测试、生产验证和完整 Framework 验收分别记录，不能以代理修复或 HTTP 200 代表完整验收通过。

## 品牌脚本编辑的权限边界

品牌脚本版本保存（`POST /api/brands/:id/content-creatives/:creativeId/revisions`）和既有 AI 修改采用（`POST /api/brands/:id/ai/tasks/:taskId/adopt`）属于发布内容编辑，要求 `draft.update`，不要求 `brand.update`。品牌资料修改和其他 AI 任务入口保留既有权限。路由检查和脚本服务写入检查使用当前角色策略；UI 保存能力使用同一判断，不能以任意品牌 WRITE 权限代替。每次操作仍校验品牌范围，另存绑定真实操作者；他人保管稿禁止覆盖。

Assistant 本次发布与实模验收证据见 [2026-10-19 发布记录](assistant-release-2026-10-19.md)。生产应用版本与文档提交分别记录。


## MCP 组合动作权限（2026-11-01，本地实现待验收）

execute_brand_action 先检查 action_item.resolve，再按 actionType 检查 review.reply（reply_review/domestic_reply_review）或 content.publish（publish_post）；拥有待办处理权限不自动获得回复/发布权限。所有别名沿用各自业务权限及当前品牌 WRITE 检查。Instagram/TikTok/Facebook/Threads 评论写入只走已有 Social Inbox 的人类确认、持久会话归属、平台能力及幂等回执，不经旧 review/Extension Bridge 绕行。Google/Yelp 与国内平台既有授权规则保持。

## Profile 中的个人 AI Token 管理（2026-11-01）
个人 AI 连接凭据统一从用户 Profile 菜单的「配置 AI」进入；Kanban 与 MM 使用同一 UserApiKey 数据。每人仅有一个有效 Token；页面只展示当前 Token 的掩码、创建/最近使用时间，不展示历史列表、命名表单或额外创建入口。无有效 Token 时可以创建，有效 Token 可明确确认刷新；刷新原子撤销旧凭据并生成新凭据，完整值仅展示一次且仅存 Hash。刷新后所有使用旧 Token 的客户端需更新。MCP 地址固定，不宣称未实现的 OAuth。模型供应商、PostFast、Google 等集成凭据不属于个人 AI Token。
依据用户本次明确要求，对既有多个 Key 按创建时间倒序（同时间按 ID 倒序）保留最新未撤销且未过期的 Key，其凭据原值、所属用户和权限不变；其余未撤销记录标记撤销并保留审计，已撤销 Key 不恢复。旧 agents/keys、agents/register 及管理员创建/重置 Key 接口停止签发并引导本人 Profile；新用户初始化至多一个 Key。个人管理仅接受有效会话、服务端固定本人范围并校验可信来源；读取无写入且不返回密钥/Hash。刷新和历史收敛共用用户级事务锁，刷新必须提交所见 Key ID，过期页面或并发刷新返回冲突，不能静默覆盖较新 Key。请求结果未知不自动重试；生产先部署后端与前端，再执行可重复收敛并核验。实施及发布状态以共享台账为准。
