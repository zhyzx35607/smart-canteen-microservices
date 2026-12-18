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

## 真实 HTTP 控时钟烟测

在仓库根目录执行以下命令，使用 Spring Boot 随机 HTTP 端口和 `TestRestTemplate` 调用菜单服务真实 Controller、Service 与 Mapper：

```bash
python3 scripts/smoke_canteen_hours_recovery.py
```

脚本执行 `WindowHoursHttpSmokeTest`，使用 H2 隔离数据库和可控 `Clock`；测试中只替换 Redis 相关外部 bean，不以模拟响应代替窗口营业时间 HTTP 接口。无需 Docker、MySQL、Redis、Nacos、Node.js、Chromium 或其他 Java 服务。它是后端 HTTP 集成烟测，不替代 `.github/workflows/ci.yml` 的全量后端及前端 CI。

该测试将服务时钟固定在 `Asia/Shanghai` 的 2026 年 12 月 8 日（周二），通过 `PUT /merchants/7/window-hours` 保存周一至周五 11:00–14:00、17:00–20:00 时段，再经 `GET /merchants/7/window-hours` 验证真实 HTTP 响应。重点边界与休息时段断言如下：

| 时刻 | 预期状态 | 下一次营业时间 |
| --- | --- | --- |
| 10:59:59 | `CLOSED` | 当天 11:00 |
| 11:00:00、12:30:00、13:59:59 | `OPEN` | `null` |
| 14:00:00、15:00:00 | `CLOSED` | 当天 17:00 |
| 17:00:00 | `OPEN` | `null` |
| 20:00:00 | `CLOSED` | 次日 11:00 |

营业判断使用左闭右开区间 `[openTime, closeTime)`：开始时刻可接单，结束时刻停止接单；`Asia/Shanghai` 是生产 `Clock` 的时区，营业时段和恢复时间均按中国标准时间解释。测试还覆盖周末、暂停到期边界、暂停在午晚餐间隙结束，以及拒绝跨午夜、零长度时段和重叠配置并保留原配置。首版明确不支持跨午夜时段（例如 `22:00–02:00`），需要跨日营业时应拆成两个自然日时段；当前 HTTP 验收按此约定验证 40020 拒绝。

脚本把 Maven 输出、退出码、边界结果和 Surefire 报告保存在 `${TMPDIR:-/tmp}/canteen-hours-recovery-*` 下的 `maven-test.log`、`exit-code.txt`、`boundary-results.txt` 和 `surefire-reports/`；并将本地 Maven 仓库放在 `${TMPDIR:-/tmp}/maven-repository`。设置 `TMPDIR` 可更改两者的根目录。脚本会校验目标测试报告确实执行且 `failures/errors/skipped` 均为 0，同时从 Maven 日志提取并打印 `WINDOW_HOURS_HTTP_PASS` 与 `WINDOW_HOURS_HTTP_REJECT` 边界结果；缺少结果或测试报告时即使 Maven 退出 0 也返回失败。脚本不启动或清理容器，也不自动删除测试目录或 Maven 缓存。

## CI 失败证据与复验

官方 Actions 失败运行：[run `49985309823`](https://github.com/zhyzx35607/smart-canteen-microservices/actions/runs/49985309823)，`head_sha` 为 `469bebea4ab8414f4d89ebdec6ff0e4fc81ddac5`。从该运行取得的 `backend-test-reports` artifact 中，Surefire 报告记录 `SentinelProtectionFilterTest` 共 2 个用例、1 个错误；`limitsOnlyTheHotDish` 通过，`slowBackendOpensCircuitAndReturnsRetryableFallback` 在第 55 行失败：

```text
<testcase name="slowBackendOpensCircuitAndReturnsRetryableFallback"
          classname="com.canteen.gateway.filter.SentinelProtectionFilterTest">
  <error message="java.lang.AssertionError: Circuit should block routing">
    ... SentinelProtectionFilterTest.java:55
  </error>
</testcase>
```

该报告归档 SHA-256 为 `4ce00883b8c3684c34a1b46bd78b70355f34568bc16a77871763402debd48189`。这是网关 Sentinel 熔断测试，不是窗口营业判断断言；旧 CI 在 gateway 模块提前失败，因此不能据此声称后续窗口 HTTP 测试当时已执行。完整 Actions 控制台日志下载接口返回 HTTP 403（`Must have admin rights to Repository.`），本地无法取得其余控制台输出；上面的 Surefire 摘录和 artifact 校验值是当前可核验的运行日志证据。

根因在既有测试夹具而非营业时段实现：Sentinel 1.8.6 的 RT 规则阈值由 `count` 表示，原测试先设为 10ms，随后又调用 `.setCount(1)` 覆盖成 1ms；默认慢请求比例阈值为 `1.0`。夹具先记录一个 `Mono.empty()` 快请求、再记录一个 30ms 慢请求，只有一半样本超过阈值时不应熔断；若 CI 调度使快请求也超过 1ms，则结果又会不同，故断言依赖运行时延迟。现将阈值明确设为 10ms、慢请求比例设为 0.5、最小样本数设为 3，并记录一个快样本和两个 30ms 慢样本，且用计数断言确认三个 warm-up 请求均实际路由到后端；原有两个测试、503 与 `Retry-After: 5` 断言、清理逻辑和测试范围均保留，没有删除或放宽原断言。该失败仅属于 Sentinel 夹具，不能作为营业时间实现失败证据；当前没有已复现的 `WindowHoursService` 生产缺陷。

可在旧失败提交上用以下命令重跑完整后端 CI（先确保临时 worktree 路径不存在；原失败涉及调度时延，单次重跑可能不复现）：

```bash
git worktree add --detach /tmp/canteen-ci-run-49985309823 469bebea4ab8414f4d89ebdec6ff0e4fc81ddac5
(cd /tmp/canteen-ci-run-49985309823/canteen-backend && mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test)
git worktree remove --force /tmp/canteen-ci-run-49985309823
```

在当前提交上，本节之后的命令复验全量 CI；单独通过控时钟 HTTP 烟测或某个 Maven 模块测试不等于全量 CI 已通过。

前端单元测试和构建、后端测试使用仓库 CI 中的实际命令。在仓库根目录依次执行，括号确保两条命令分别从根目录进入对应子目录：

```bash
(cd canteen-backend && mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test)
(cd frontend && npm ci && npm test && npm run build)
```

CI 文件为 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)。全量后端测试中的 Testcontainers 集成测试需要可用 Docker；HTTP 控时钟烟测用 H2，不能替代全量 CI。前端命令也应在同一次复验中完整执行（见上方代码块）。

脚本的最终验收入口只有上面的 H2/Maven 命令；`scripts/smoke-window-hours.sh` 及 Compose/MySQL/Redis/浏览器流程是既有的可选联动烟测，不是本次恢复脚本的实现或通过条件。
