# AMC经营数据每日Lark同步

历史ID AMC-20261211-LARK-BUSINESS-SYNC-001。当前代码实现，发布及真实同步结果见共享VERSION_HISTORY.md；不以代码存在代表上线。

## 调度与管理

运行于AMC Kanban服务，由instrumentation注册常驻worker，每分钟检查持久nextRunAt。目标Asia/Singapore每天02:00，重启后补跑到期任务；不是本机Codex任务。新连接保存一个待执行的立即同步时间；常驻worker在设备码有效期内检查真实授权结果，只有本人已批准且身份/目标表验证通过才启用并立即完成一次初始或补同步，然后安排下一次02:00。用户无需及时回到聊天确认；设备码过期后后台停止该设备码的轮询，手动完成操作仍以Lark服务端grant结果为准。运行时数据库session advisory lock覆盖配置、刷新及同步，跨实例仅一个执行者。失败15分钟退避；未知创建需核对原业务主键，缺失时停止创建并报告人工对账，禁止盲目重发。

管理员接口 `/api/admin/lark-business-sync`：GET返回脱敏配置及最近10次回执。POST JSON action：`connect`（附配置了Lark客户端的brandId）、`poll`、`run`、`pause`。connect仅登录会话，跨站请求拒绝；读取/运行可使用现有管理员个人API授权。实际执行重验绑定用户HUMAN/ADMIN/ACTIVE和authVersion，撤权后不写入。

个人Lark授权使用现有应用的设备授权流程，仅请求表结构、记录读取/创建/更新及offline_access。用户在Lark手动批准后，由常驻worker调用poll完成连接，随后支持刷新。OAuth v3 token使用form客户端认证，避免与Basic认证混用；仅接受无DPoP绑定的Bearer响应，未返回token_type时遵循官方CLI的Bearer默认，不借用或降级本机DPoP授权。成功token先加密保存再校验用户身份和目标表；校验未通过保持停用，下次poll复用已保存token重验，无需重复消耗一次性设备码。应用secret和个人token都用现有基础设施密钥AES-GCM加密入专用配置，不输出给浏览器，不借用商家个人连接，不退回bot，不复制本机DPoP密钥。应用标识由显式选择的现有品牌配置读取。停用关闭调度和待授权轮询，不删除台账；已保存token的手动停用连接不会被后台自动重新启用。

## 来源与字段所有权

目标Base `MkwDbhd4ga15w5sDOs4lnVBWgde`。本轮核对字典12条与9表结构，不修改口径及2027目标。每次同步先核对目标字段/选项，读取完整分页、检查唯一键，最多200条串行写入，统一读回比较全部来源字段。日期和来源数量保存在服务端运行回执。

- 用户与品牌 `tbljwxHGtPcDWWGi`：主键`amc:user:<User.id>:brand:<Brand.id>`，无品牌用户为`amc:user:<User.id>`；从BrandOwner及legacy ownerId读取真实所有关系。写用户ID、品牌名称、明确SG/MY的用户市场；无订阅标注册未付费，有有效trial日期标试用，有ACTIVE、非豁免、未过期，且关联brand_subscription订单存在expectedCents=receivedCents>0的已到账PaymentReceipt才标付费在服；paidAt可由管理员激活写入，单独不作实付证明。活跃度、首次使用、订阅KPI档位、2000用户目标、存活及内容达标没有证据不自动填。多人同品牌多行；用户数必须按User.id去重，不按行数或品牌数计数。
- 订单与回款 `tblw9WaDQZFNrNyn`：订阅主键`amc:subscription:<id>`，真实品牌名称、周期、明确USD/SGD币种及非豁免订阅的已保存未税报价；totalDueUsd为既有报价构造器的未税小计来源，不据其命名推定美元。不写应收、开票或实收净回款，豁免不报应收。PaymentReceipt已到账且receivedCents不为空时主键`amc:receipt:<id>`，记录币种与到账日期，暂不将含税gross作为净回款。2027以前统一测试期不计入2100份；以后也不在缺少成交份数/市场/渠道依据时自动计入。历史明确排除的订阅沿用既有排除清单。
- 渠道、续约、投流增值、激励、主理人补贴和目标实绩：现有数据尚不形成完整权威映射，保留人工维护，不拿空表证明零业务。尚未读取ERP财务收据或退款明细，因此不宣称财务覆盖完整。

保留人工备注、主责销售、渠道、风险、验收、合同签约状态、激励审批与目标。未知不补0，不推定付费或已交付。当前有效台账快照使用一致生产读取截止时间，并记录上一完整新加坡自然日标签；不伪造过去时点的数据库状态，不提供未经实现的逐日历史快照或收入归因。

## 验证

`node --import tsx scripts/test-lark-business-sync.mts`验证时区/边界、同用户多品牌、防重、人工字段保留、豁免不冒充付费、gross不冒充net及测试期隔离；provider测试验证分页、矩阵协议、错误及部分创建响应。完整typecheck和生产构建、实际生产连接、首次写入回读分别验证。真实回款为0条仅是当前AMC PaymentReceipt表观察，不代表公司无收入。

服务内运维命令：`node --import tsx scripts/lark-business-sync.mts status|poll|run|pause`。首次连接使用`connect <现有HUMAN管理员邮箱> <已配置Lark应用的品牌ID>`，返回新生成的用户授权链接；仅在服务内执行，不导出数据库或密钥。用户在Lark批准后由常驻worker自动完成poll和首次同步；必要时管理员仍可显式poll/run，最后status及独立Lark读取验收。配置/运行结果输出固定AMC_LARK_JOB标记，不输出token。

授权交换兼容修复（AMC-20261212-LARK-BUSINESS-SYNC-AUTH-002）：表单客户端认证与非DPoP默认行为按Lark官方CLI `internal/auth/device_flow.go` 核对。错误仅报告安全OAuth码、网络不确定及非JSON状态，不回传provider正文或凭据。新增OAuth与真实本地PostgreSQL回归覆盖目标表校验失败后token保留、停用、复验成功启用，以及刷新响应未轮换refresh_token时保留原值。部署及首次真实写入独立记录。
