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

学生端与商家端使用同一公开路由 `GET /api/menu/merchants/{merchantId}/window-hours`；响应包含 `status`、`acceptingOrders`、`todayPeriods`、`nextOpenAt`、`resumeAt`、`pauseReason` 和 `weeklyPeriods`。状态包括 `OPEN`（营业中）、`CLOSED`（已配置但当前未营业）、`PAUSED`（临时暂停）与 `UNCONFIGURED`（尚未配置任何营业时段）。未配置时不接单，也没有下一次营业时间。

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

## 本地启动与联动验收

**手工本地联调：** 按根目录 README 的[本地快速开始](../README.md#快速开始--本地开发)启动基础设施、五个 Java 服务和前端，再通过真实商家账号登录窗口设置，配置上述午餐和晚餐时段。打开学生端菜单及窗口详情，核对今日时段、当前状态和下一次营业时间。此方式复用手工启动的本地服务。

**隔离真实服务 HTTP API 冒烟：** 从仓库根目录运行以下命令，可在不启动前端或浏览器的情况下验证后端接口：

```bash
bash scripts/smoke-window-hours-api.sh
```

脚本会构建并启动当前工作区的菜单服务，以及独立的 MySQL 和 Redis；通过真实 HTTP 请求检查未配置状态、营业时段保存与读取、临时暂停持久化和恢复接单。需要 Docker Compose、JDK 17、Maven、curl、OpenSSL 和 Python 3.9+；脚本退出时会清理本次启动的容器和卷。若需保留服务日志及带合成时钟、HTTP 状态码和完整响应体的菜单请求证据，可设置 `WINDOW_HOURS_EVIDENCE_DIR`，例如 `WINDOW_HOURS_EVIDENCE_DIR=artifacts/window-hours-evidence bash scripts/smoke-window-hours-api.sh`。此 API 冒烟不替代下面覆盖商家端、学生端及下单流程的浏览器验收。

**隔离真实服务浏览器冒烟：** 从仓库根目录运行以下命令。脚本会强制构建当前工作区代码，创建独立的本地服务环境并使用真实 Chromium 页面执行商家端设置与学生端下单流程；不需要预先启动手工本地服务，退出时会清理本次启动的容器和卷：

```bash
bash scripts/smoke-window-hours.sh
```

验收步骤应通过商家端设置工作日午餐 11:00–14:00 与晚餐 17:00–20:00，在学生端菜单及窗口详情核对今日时段、状态和下一次营业时间；再通过商家端暂停当前营业窗口，确认学生端提示恢复时间和说明、购物车商品仍保留且提交被拒。暂停前成立的订单保持原状态并可由商家继续处理。随后通过商家端恢复接单并确认新订单可提交。窗口服务的可控时钟测试覆盖开门、关门、时段间隙、下一营业时间和暂停恢复时间。

脚本默认将 Playwright 轨迹保存在 `frontend/test-results/window-hours-smoke/`。查看记录：

```bash
find frontend/test-results/window-hours-smoke -name trace.zip -print
cd frontend
TRACE=$(find test-results/window-hours-smoke -name trace.zip -print -quit)
npx playwright show-trace "$TRACE"
```

前端单元测试和构建、后端测试使用仓库 CI 中的实际命令。在仓库根目录执行：

```bash
cd canteen-backend
mvn -Daether.connector.http.retryHandler.count=5 \
  -Dmaven.wagon.http.retryHandler.count=5 test

cd ../frontend
npm ci
npm test
npm run build
```

以上后端及前端命令与 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) 的 `backend` 和 `frontend` job 一致。
