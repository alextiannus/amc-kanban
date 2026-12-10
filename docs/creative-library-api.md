# 公共创意库搜索与品牌添加接口

## MM 日期推荐与灵感库补录

Kanban 后台调用 Content 内部服务 `POST /v1/content-library/calendar-match`，传入品牌 ID、日期备注标题与正文、品牌排除的来源以及可选库版本。Content 在已审核、可用原作中召回候选并用现有模型核对证据，返回库版本和最多三条带来源 ID、固定版本、摘要指纹、原文证据、适用理由与改编提示的推荐。零匹配返回补录说明，服务或模型异常通过错误状态返回。`POST /v1/content-library/calendar-pins` 批量复核最多三个来源。两项接口沿用服务鉴权。

灵感库工作台调用 `GET /v1/lab/inspiration-calendar-gaps`，由当前用户的模块读权、录入权及可见品牌范围限定待办。支持 after 游标分页。点「录入参考视频」进入现有录入流程。保存和审核仍按灵感库原有流程执行；相应日期重算成功后待办自动消失。

## 品牌创意浏览筛选（2026-12-01，本地实现）

MM 主入口读取 `GET /api/brands/:id/ai/brainstorm?library=1&view=first&sort=created_desc&usage=unreplicated`。平台单选，`curation=new,hot,potential` 多选取并集，可叠加 `tagIds`、`scriptTypeIds`。排序支持 `created_desc`、`updated_desc`、`published_desc`、`published_asc` 和 `recommended`。发布时间为空时沿用 Content 入库时间。复刻状态支持 `unreplicated`、`replicated`、`all`，以当前品牌有效副本为准。仅收藏或选用仍可在未复刻列表找到。

Kanban 从已授权品牌读取关键词、手动来源、推荐顺序、排除记录及复刻状态，调用 Content 服务接口 `POST /v1/content-library/browse-discovery`。Content 合并当前品牌匹配与已知候选，按原素材时间和创意 ID 稳定排序，每次返回最多 8 条，再批量读取当页来源证据。下一页沿用原条件及 `nextCursor`。省略所有筛选参数的旧客户端沿用原列表。发布顺序为 Content、Kanban、MM。

新客户端可添加 `catalog=1` 声明支持全品类结果；不是客户端权限参数。后端先验证品牌访问；试用默认全品类，已订阅默认品牌匹配。已有品牌访问的用户可显式传 scope=all 切到全品类（或 scope=recommended 回品牌推荐）；全品类返回 `browseMode:"catalog"` 和 `catalogCategories:[{id,labelZh,labelEn,tags:[{id,label}]}]`。状态未核实不改变默认；显式全品类仍只返回获准公开发现的来源。全品类读取支持 `categoryId` 和现有筛选，原作沿用授权与固定版本；无匹配分、无匹配写入。不影响旧客户端或独立公共库角色规则。

状态：2026-11-11 本地实现及针对性回归通过；提交和推送以 Git 回执为准，部署及生产尚未验收。

- 既有 `GET/POST /api/brands/:id/ai/brainstorm` 新客户端附带 `library=1`，才在列表合并手动来源；未声明的旧客户端保留原推荐类型，避免 null 分数破坏旧版校验。返回可选 canSearchLibrary；手动项 sourceType=manual-library、matchingPolicy=manual-library-v1、matchScore=null，无视频时 videoStatus=not_provided。能力标记不替代权限校验。
- `GET /api/brands/:id/creative-library?q=&page=1`：每页24条；返回 brandId、canAdd、items、page、total、totalPages。每项包括 sourceId、sourceRevision、sourceDigest、title、platform、scriptKind、scriptTypes、thumbnailUrl、hasVideo、imported、blocked。
- `GET /api/brands/:id/creative-library/:sourceId`：权威原脚本和当前固定来源版本，媒体URL使用同品牌受保护代理。
- `GET /api/brands/:id/creative-library/:sourceId/media?sourceRevision=...&sourceDigest=...&kind=thumbnail`：预览媒体，复用来源媒体安全检查及 Range；每次复核公共库读取权限、来源状态及版本。
- `POST /api/brands/:id/creative-library`：只接收 `{sourceId,sourceRevision,sourceDigest}`。重新核验来源，返回 `{ok,brandId,sourceId,imported:true,replayed}`；无AI任务或日历写入。Cookie写入校验Origin。
- Content增加服务认证内部接口 `POST /v1/content-library/search`（q、page）和 `POST /v1/content-library/library-source`（creativeId，可选媒体投影 projection=media）；仅返回已审核可用来源的安全投影，不暴露后台元数据和凭据。

搜索/预览需 HUMAN、当前品牌读授权及 content.inspiration-library.read。添加另需当前品牌写授权及 draft.update；角色策略实时生效。导入后团队浏览/收藏/复刻仍走各自已有品牌权限，不要求团队成员具有公共库全库搜索权限。

关键词最多300字，普通文本包含匹配；标题完全匹配、标题包含、正文/标签匹配排序，同档 updated_at desc、id desc。空词显示最新；无视频脚本保留。手动导入记录独立于匹配批次，幂等键由品牌及来源派生，事务复用品牌资料锁，来源快照版本固定。

401登录失效；403缺少操作权限；404无品牌访问或来源不可用；409来源版本变化、撤审或商家已标记不喜欢；400参数不合法；503依赖暂不可用。已导入请求原样重试返回同一记录，不创建副本；同一固定版本的已提交回执不再依赖上游当前状态，来源随后更新或下架不会将已成功操作误报失败。请求版本与已导入版本不同返回409，不静默升级。重试仍复核当前角色与品牌权限，并禁止恢复不喜欢来源。

验收覆盖标题/台词/标签检索、字面通配符、空词与分页、纯脚本、添加与团队读取、推荐刷新保留、去重/并发/超时重试、版本变化/撤审/下架/不喜欢、角色撤销/跨品牌越权、媒体Range和手机/桌面返回位置。

## 本地验证（2026-11-11）

三仓类型检查通过；新增公共库SQL检索、品牌添加/权限/并发/事务回滚回归通过。既有来源身份、完整脚本、媒体安全/Range代理、创意浏览读取与权限/自定义角色回归通过。手动来源经过默认/临时匹配保留、置前去重、收藏和纯脚本复制验证；添加操作不生成日历或AI任务，后续显式复刻沿既有流程创建副本。

UI使用本地隔离接口夹具，320/390/768/1440px及中文390px交互通过：标题搜索、原视频/纯脚本、媒体失败保留脚本、添加响应丢失后幂等重试、分页、空结果、返回保留浏览位置、权限撤销、Esc隔离。截图位于MM的 `output/playwright/creative-library/`。此验证不代表生产数据库或实际账号验收。Windows网络类型专项测试的虚拟路径匹配已修正，专项类型检查通过。

既有 `test:creative-browser-ui` 在当前工作区及未修改的HEAD隔离副本均失败于初始“浏览无写请求”旧断言（自动续载被计入，1 !== 0）；该旧测试未修改，新功能独立UI回归通过。

上线顺序：Content → Kanban → MM。无需新增数据库表，无批量数据迁移、角色提权或模型调用；公共库接口及来源类型须先在上游就绪。上线后用真实主理人/获授权兼职主理人/普通商家账号验证角色入口和越权拒绝，再以同一来源在两个有权限的团队账号中核对添加、重新匹配保留及复刻。提交和推送以 Git 提交及远端回执为准；部署及生产状态尚未验收。

## 二次检查修复（2026-11-11，本地验证，未部署）

- 搜索、详情、添加统一读取 brandPlan 与 marketingSolution 的当前工作区，补齐仅保存在历史日历中的不喜欢标记，防止漏检。
- 添加在品牌事务锁内优先核对已有固定版本回执；同版本超时重试即使来源已更新/撤审/下架仍确认原提交，版本不一致则拒绝，不覆盖已导入证据。
- 同时缺少可用原视频和权威原脚本的记录禁止新增，详情禁用添加，服务端返回 library_source_empty（409），避免成功添加后在浏览中消失。
- 新增历史屏蔽、提交后来源变化重试、版本不一致、空来源及详情新屏蔽状态的回归。

## 运营精选筛选（2026-11-17，已本地实现及针对性回归通过；源码推送以 Git 回执为准，部署及生产验收尚未核实）

GET /api/brands/:id/creative-library 增加可选 curation=new,hot,potential。Kanban 校验后将去重数组传给 Content POST /v1/content-library/search 的 curation；空值不筛选，未知值400。组内任意命中，与搜索词相交；页码、24条分页、相关性和更新时间排序不变。搜索及详情项增加 curation:{labels:[new|hot|potential]}，不下发标记者身份或内部审计信息。既有客户端省略参数时保持原行为。

三个标记均由运营人工维护，可并存、手动撤销，无自动到期；新发不依据发布时间自动推算。MM 搜索弹窗与品牌创意浏览均提供筛选和徽标。详情返回保留条件、分页及滚动位置。标记变化不影响 sourceRevision/sourceDigest、版本固定及添加幂等。后台写接口、数据库迁移和验收见 Content docs/inspiration-curation.md。部署顺序 Content → Kanban → MM；本地实现、验证、推送、部署及生产验收分别记录。
