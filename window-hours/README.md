# 窗口营业时间与临时暂停

本目录提供窗口每周营业时段的配置 API 示例，以及商家端、学生端联动验收说明。商家可为一周中的每一天配置多个营业时段；每个时段必须在同一天内，首版不支持跨午夜排班。后端营业日历使用 `Asia/Shanghai` 时区，营业时段和恢复时间均按中国标准时间解释。

## 工作日午餐与晚餐配置

商家使用 `PUT /api/menu/merchants/{merchantId}/window-hours` 保存配置，`GET` 同一路径读取配置。`dayOfWeek` 使用 ISO 星期数字，周一为 1、周日为 7；每个时段单独列一项，同一天可以有多个时段。以下请求体表达周一至周五每天午餐 11:00–14:00、晚餐 17:00–20:00。没有列出的星期不开放。

```json
{
  "weeklyPeriods": [
    { "dayOfWeek": 1, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 1, "openTime": "17:00", "closeTime": "20:00" },
    { "dayOfWeek": 2, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 2, "openTime": "17:00", "closeTime": "20:00" },
    { "dayOfWeek": 3, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 3, "openTime": "17:00", "closeTime": "20:00" },
    { "dayOfWeek": 4, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 4, "openTime": "17:00", "closeTime": "20:00" },
    { "dayOfWeek": 5, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 5, "openTime": "17:00", "closeTime": "20:00" }
  ],
  "paused": false,
  "resumeAt": null,
  "pauseReason": null
}
```

学生端与商家端使用同一公开路由 `GET /api/menu/merchants/{merchantId}/window-hours`；响应包含 `status`、`acceptingOrders`、`todayPeriods`、`nextOpenAt`、`resumeAt`、`pauseReason` 和 `weeklyPeriods`。状态分别为 `OPEN`（营业中）、`CLOSED`（未营业）与 `PAUSED`（临时暂停）。

营业时段包含开始时间、不包含结束时间。例如午餐配置为 11:00–14:00 时，11:00 当刻开始营业，14:00 当刻停止接新单；14:00–17:00 的午晚餐间隙保持 `CLOSED`，`nextOpenAt` 为当天 17:00。若下一次时段在其他日期，则返回对应日期时间；整周未配置时段时返回 `null`。

临时暂停时，商家保留原有 `weeklyPeriods`，将 `paused` 设为 `true`，同时提供预计恢复时间和说明。下面是合并到前述完整请求体中的暂停字段；`resumeAt` 按中国标准时间提供：

```json
{
  "paused": true,
  "resumeAt": "2026-12-10T13:30:00",
  "pauseReason": "设备临时检修，预计 13:30 恢复"
}
```

示例中的日期仅用于说明格式，实际操作时请替换为预计恢复接单的未来日期和时间。

恢复接单时保留每周时段并将 `paused` 改为 `false`，同时清空 `resumeAt` 和 `pauseReason`。

暂停状态优先于每周营业时段。即使尚在营业时段内，学生端也会看到“临时暂停”及恢复时间。暂停期间新订单会由服务端拒绝；学生购物车中的菜品会保留并提示暂不能提交。暂停不会自动取消已成立订单，商家可以继续按原流程接单、备餐和处理。

到达 `resumeAt` 当刻，临时暂停自动失效，但是否接新单仍取决于每周营业时段：恢复时间落在营业时段内才会变为 `OPEN`，落在午晚餐间隙或非营业日则仍为 `CLOSED`。暂停期间的 `nextOpenAt` 是恢复时间及其之后的最早营业时间，不保证等于 `resumeAt`。

## 本地启动与联动验收

先按根目录 README 的[本地快速开始](../README.md#快速开始--本地开发)启动基础设施、五个 Java 服务和前端，再通过真实商家账号登录窗口设置，配置上述午餐和晚餐时段。打开学生端菜单及窗口详情，核对今日时段、当前状态和下一次营业时间。

当前仓库的浏览器冒烟入口如下。脚本会创建隔离的本地服务环境并使用真实 Chromium 页面执行商家端设置与学生端下单流程，退出时清理本次启动的容器和卷：

```bash
bash scripts/smoke-window-hours.sh
```

验收步骤应通过商家端设置工作日午餐 11:00–14:00 与晚餐 17:00–20:00，在学生端菜单及窗口详情核对今日时段、状态和下一次营业时间；再通过商家端暂停当前营业窗口，确认学生端提示恢复时间和说明、购物车商品仍保留且提交被拒。暂停前成立的订单保持原状态并可由商家继续处理。随后通过商家端恢复接单并确认新订单可提交。现有 `WindowHoursServiceTest` 使用可控时钟和 Mockito 仓储覆盖开门、关门、时段间隙、下一营业时间和暂停恢复时间，不等同于启动真实服务的后端烟测。

脚本默认将 Playwright 轨迹保存在 `frontend/test-results/window-hours-smoke/`。查看记录：

```bash
find frontend/test-results/window-hours-smoke -name trace.zip -print
cd frontend
TRACE=$(find test-results/window-hours-smoke -name trace.zip -print -quit)
npx playwright show-trace "$TRACE"
```

## 真实后端控时钟烟测

以下入口独立于浏览器烟测，在仓库根目录执行，需要 Python 3.9+、JDK 17、Maven、可用的 Docker daemon 与 Docker Compose，以及下载镜像和 Maven 依赖所需的网络：

```bash
python3 scripts/smoke_canteen_hours_recovery.py
```

脚本创建专用 Compose 项目、随机本地端口及隔离 MySQL/Redis，将当前后端源码复制到临时目录后构建并启动真实菜单服务。无需 Nacos、Node.js、Chromium 或其余 Java 服务，不使用模拟响应代替菜单 HTTP 接口。构建使用 `-Dmaven.test.skip=true package -pl canteen-menu -am`，因此该入口本身不是一次 Maven 测试或 CI 全量复验。

同一个菜单服务进程使用 `recovery-smoke` 配置和临时时钟文件，在 `Asia/Shanghai` 下固定为 2026 年 1 月 5 日（周一），为专用窗口配置 10:00–12:00、13:00–15:00 两个时段，再逐次改变时钟：

| 时刻 | 预期状态 | 下一次营业时间 |
| --- | --- | --- |
| 09:59:59 | `CLOSED` | 当天 10:00 |
| 10:00:00、11:59:59 | `OPEN` | `null` |
| 12:00:00、12:30:00 | `CLOSED` | 当天 13:00 |
| 10:30:00，保存暂停至 11:00 | `PAUSED` | 当天 11:00 |
| 11:00:00，暂停到期当刻 | `OPEN` | `null` |

时钟会在暂停场景前从 12:30 调回 10:30，不依赖现实时间、系统改时或等待暂停自然到期。每个时刻分别请求菜单服务的 `/merchants/{id}/window-hours`、`/window-hours?merchantId={id}` 和 `/internal/merchants/{id}/window-hours`，比对 `status`、`acceptingOrders`、`nextOpenAt`、周时段、今日时段和暂停字段。该范围仅证明营业配置保存及查询状态，不覆盖网关登录、浏览器、实际下单或已成立订单处理。

临时目录为 `${TMPDIR:-/tmp}/canteen-hours-recovery-*`。Maven 缓存默认放在 `${TMPDIR:-/tmp}/maven-repository`，可用 `SMOKE_MAVEN_REPO` 改为 `TMPDIR` 下的其他位置；`SMOKE_MAVEN_SETTINGS` 可指定现有 Maven settings 文件。`SMOKE_MYSQL_IMAGE`、`SMOKE_REDIS_IMAGE` 可分别替换默认的 `mysql:8.0`、`redis:7-alpine` 镜像。

正常结束会停止本次 Java 服务并移除专用 Compose 容器及卷；全部断言与清理成功才退出 0 并删除本次临时目录，Maven 依赖缓存保留以便重跑。失败或清理失败会非零退出，并输出保留目录；检查其中已生成的 `构建日志.log`、`容器日志.log`、`服务日志.log` 与 `接口记录.json`。缺少依赖、容器不可用或断言未执行都不能记作通过。

## CI 失败证据与复验

已取得仓库 `zhyzx35607/smart-canteen-microservices` 的官方 Actions run `49985309823` 对应的 `backend-test-reports` artifact，head 为 `469bebea4ab8414f4d89ebdec6ff0e4fc81ddac5`。下载来源为 `nightly.link`，归档 SHA-256 为：

```text
4ce00883b8c3684c34a1b46bd78b70355f34568bc16a77871763402debd48189
```

取得的是 Maven Surefire XML 测试报告，不是完整 GitHub Actions 控制台日志。报告中唯一失败为 `com.canteen.gateway.filter.SentinelProtectionFilterTest.slowBackendOpensCircuitAndReturnsRetryableFallback`，断言信息为 `java.lang.AssertionError: Circuit should block routing`。这是网关 Sentinel 熔断场景，不是窗口营业状态断言；Maven 在 gateway 模块提前停止，不能据此声称后续菜单服务的窗口测试已执行或通过，也不能仅凭该断言推定更深层根因。

复现旧失败应在上述 head 的独立工作区执行后端 CI 命令；当前修改的复验则在当前工作区执行以下完整检查。控时钟烟测通过、某个模块测试通过或取得旧 artifact，都不等于本次完整 CI 已通过。

前端单元测试和构建、后端测试使用仓库 CI 中的实际命令。在仓库根目录依次执行，括号确保两条命令分别从根目录进入对应子目录：

```bash
(cd canteen-backend && mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test)
(cd frontend && npm ci && npm test && npm run build)
```

CI 文件为 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)。后端集成测试必须实际使用 Docker / Testcontainers，环境不可用或镜像拉取失败不能记作通过，具体要求见根目录 README 的[后端测试说明](../README.md#3-运行测试)。
