# AMC CLI 与 Agent 命令覆盖

**准则：每个面向业务用户的操作都应有受支持的非浏览器入口。**
网页、CLI 和 Agent 共用业务服务、角色、品牌权限、版本及回执。CLI 与 Agent 可到达同一流程，不代表 Agent 能代替人自我授权。界面专用渲染、内部服务、凭据生成和管理员权限另分层，不把内部 HTTP 路由批量开放为工具。

## 实现及盘点（2026-12-03）

- 首版 CLI 是现有 Personal MCP 的正式客户端适配器，不依赖网页、浏览器 Cookie、数据库连接或管理员密钥。生产只读发现为 **109 项已注册工具**；这是当次账户可发现的工具数，不是 AMC 全业务功能数。Kanban 当时约 350 个 API 路由文件，包括 UI、内部以及旧路径，不能用路由数当业务分母。
- 品牌、账号、素材、选题、草稿、视频项目、发布回执等用同一套工具名称和 JSON Schema。未知风险的命令在本地需要显式 `--execute`，它不授予任何权限或确认；服务器仍决定实际能否执行。
- `approval-inspect` 是同一 AMC 审批记录的只读读取。代码支持受信宿主签发回执后用 CLI 提交视频生成确认；尚未上线或接入签发宿主。成片审核与发布确认尚未开放非网页提交。不会自动重开既有审批或启动供应商调用。

### 使用

用用户自己的 AMC Personal API Key 获取原有权限。通过进程环境或凭据管理器注入 `AMC_API_KEY`，不贴进终端历史、配置提交、参数或输出。

```sh
python3 scripts/amc-cli.py tools
python3 scripts/amc-cli.py call video_get_project --input project.json
python3 scripts/amc-cli.py call video_request_generation --input request.json --execute
python3 scripts/amc-cli.py approval-inspect APPROVAL_ID
# 仅在服务器启用且拿到授权宿主签发的回执时：
python3 scripts/amc-cli.py approval-confirm APPROVAL_ID --receipt -
python3 scripts/test-amc-cli.py
```

请求生成仅创建待确认记录，不是付费任务。JSON 原样保留服务器要求，包括 `expectedRevision` 和 `requestKey`；状态不明时查询原项目或回执，不更换 requestKey 重发。工具清单分页，输出机器可读，错误返回非零；不跟随跳转、不自动重试。

## 优先补齐的覆盖

| 业务流程 | 当前入口 | 缺口及下一验收 |
|---|---|---|
| 视频草稿→报价/发起审批→渲染→成片审核→下载 | 原生/Personal MCP 已覆盖发起和读取，CLI 复用该目录 | 确认扣点和成片确认仍仅在原生会话页面；增加可验证的非网页授权回执及执行入口 |
| 发布：选账号、素材、文案、排期、投递回执 | 有发布、草稿和回执工具 | 逐一审计各流程审批、账号权限及旧发布入口，不能因移植入口改变现有发布授权；使用 dry-run/隔离测试 |
| 内容：素材、选题、日历、写稿、剪辑、审片 | 部分原生工具已注册 | 每个生成器查注册、版本化回执与恢复；用真实 AMC Skill 输出验收，不从按钮或路由名推断 |
| Growth、策略、报表及线索 | 部分品牌和分析工具已注册 | 按真实产品动作列出覆盖；授权、数据生命周期、结果与来源可核 |
| 资金、删改、授权及账号连接 | 依现有权限和第三方流程 | CLI 可展示、发起与查状态；不能用代理身份绕过付款、账号连接、真实用户授权和渠道限制 |

后续统一每个业务动作的稳定 ID、入口、schema、风险、权限、幂等、错误、审计和测试。新增业务动作必须有 CLI/Agent 同入口验收，或明确列入例外及原因。先做视频和发布，不把未验证功能记成已覆盖。

## 视频生成 CLI 确认：已实现验签，待接入可信签发宿主

推荐由 AMC 支持**受信任的审批宿主**（例如 AMC 自有认证的终端或受集成授权的会话），由宿主核验用户本人明确授权，再签发短时、单次的操作回执。Agent 可传递已经签发的回执和继续查询，不能签发或者自行批准。普通 Personal API Key、聊天里未经宿主签名的「确认」、客户端 header 都不是该凭证。初版仅验证回执，不在 AMC CLI 或 Agent 工具中生成回执。服务器未配置可信公钥及试点 AMC 用户时关闭，不影响现有浏览器确认。签发宿主尚未部署，本次不购买或变更任何凭据。

服务器复用现有确认和提交服务，验证审核人、执行主体及其品牌权限、动作、项目/草稿、精确版本、输入摘要、额度和确认内容、到期时间；发布还绑定账号、内容和排期。原子消费与幂等回放；过期、错品牌、换素材、改用量/排期、换主体、吊销一律拒绝。未知供应商估价明确显示未知且单独同意，不等于免费。网络结果不明只读原回执，不再次扣点。先在隔离环境验收（包含伪造、重放、并发、越权、过期、吊销、故障恢复），再申请独立生产发布。

### 技术契约（视频生成试点）

服务端仅接受 `POST /api/video-assistant/confirm/{id}/cli`。现有 Personal API Key 持有人还须是指定试点用户；请求 JSON 只含 `receipt`。宿主把授权声明 JSON 编码成无填充 base64url，对该 ASCII 字符串做 Ed25519 签名；回执为 `payload.signature`，签名同样用无填充 base64url。声明含 `iss=amc-generation-approval-v1`、`aud=amc-video-generation`、`sub`（AMC 用户）、`authVersion`、`approvalId`、`brandId`、`projectId`、`revision`、`inputHash`、`quoteId`、`credits`、`supplierEstimate`、`currency`、`allowUnknown`、UTC 秒级 `iat/exp`；最长有效 5 分钟。供应商估价缺失必须为 null 且独立明确同意。所签项目/估价必须与当前真实审批一致。复用原确认的持久执行记录和 Content 防重复提交保障。

配置：`AMC_CLI_GENERATION_APPROVAL_PUBLIC_KEY`（Ed25519 SPKI PEM 公钥）和 `AMC_CLI_GENERATION_APPROVAL_USER_ID`。私钥只存在于经独立确认的审批宿主，不进入 AMC 服务、代理、测试凭据或 CLI。仅使用临时测试签名进行隔离回归，不能用它开启生产。先在真实宿主验明用户、审批展示内容和权限，再部署验证；不把隔离回执当真实视频任务。

## 兼容：单次授权 Seedance 提交（非日常路径）
`approval-submit APPROVAL_ID` 使用既有身份、角色与品牌权限，复用同一批准记录及幂等执行。配置 `AMC_DELEGATED_SEEDANCE_GRANT` 由有权管理员设置，绑定一个凭据 ID、用户与认证版本、审批 ID、品牌、项目、修订、AMC 点数上限、供应商金额上限、币种、未知费用授权及截止。未配置、撤销、过期或超出范围均拒绝。非 Seedance、跨品牌、发布和最终审核不能走此通道。保留既有 UI 和签名通道。部署代码不等于开启委托或完成渲染。


## 正常的 Seedance 直接渲染（待验证）

`python3 scripts/amc-cli.py call video_submit_generation --input request.json --execute`。
请求含 `brandId`、`projectId`、`expectedRevision`、`requestKey`、`maxAmcCredits`；
供应商估价明确未知时传 `allowUnknownSupplierEstimate: true`。估价已知时提交时需给出
`supplierLimit: {amount, currency}`，超额或币种不一致拒绝。只接受当前已配置的 Seedance
时间轴路线，同一有效个人 API 凭据签发的用户须具备既有角色、品牌和草稿权限。
原生对话的普通工具继续发起审批；明确的个人 API 执行不再要求二次网页审批。
不放宽内容/品牌/发布权限；缺失估价以未知计，保留原计量。进度查原项目，不重发。


已生成镜头、但音乐供应商明确报告余额不足时，支持用本人 Personal MCP 凭据调用 `video_assemble_without_music`。只对原项目、当前版本与全部已完成镜头执行，复用原有无配乐合成入口，不重新调用视频或音乐模型，不批准、不发布。以真实合成任务或原回执核对结果。此恢复入口已通过本地测试，生产状态另行验证。
