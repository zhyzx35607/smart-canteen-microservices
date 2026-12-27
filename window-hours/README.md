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

学生端与商家端使用同一公开路由 `GET /api/menu/merchants/{merchantId}/window-hours`；响应包含 `status`、`acceptingOrders`、`todayPeriods`、`nextOpenAt`、`resumeAt`、`pauseReason` 和 `weeklyPeriods`。状态包括 `OPEN`（营业中）、`CLOSED`（已配置但当前未营业）、`PAUSED`（临时暂停）与 `UNCONFIGURED`（尚未配置任何营业时段）。未配置时不接单，也没有下一次可下单时间。

学生端既有菜单的“今日营业时段与可下单时间”详情展示中文状态、今日全部时段及下一次可下单时间。公开接口与正式下单依赖的内部接口均调用 `WindowHoursService.getStatus`，前端直接展示后端结果，不按浏览器时钟重算排班。前端提交入口与正式下单均要求 `status=OPEN` 且 `acceptingOrders=true`；查询失败或未知状态不放行。

临时暂停时，商家保留原有 `weeklyPeriods`，将 `paused` 设为 `true`，同时提供预计恢复时间和说明。下面是合并到前述完整请求体中的暂停字段；`resumeAt` 按中国标准时间提供：

```json
{
  "paused": true,
  "resumeAt": "2027-01-10T13:30:00",
  "pauseReason": "设备临时检修，预计 13:30 恢复"
}
```

示例中的日期仅用于说明格式，实际操作时请替换为预计恢复接单的未来日期和时间。

恢复接单时保留每周时段并将 `paused` 改为 `false`，同时清空 `resumeAt` 和 `pauseReason`。

暂停状态优先于每周营业时段。即使尚在营业时段内，学生端也会看到“临时暂停”及恢复时间。暂停期间新订单会由服务端拒绝；学生购物车中的菜品会保留并提示暂不能提交。暂停不会自动取消已成立订单，商家可以继续按原流程接单、备餐和处理。

“预计恢复”使用 `resumeAt`，“下一次可下单”仅使用 `nextOpenAt`，二者不互相替代。例如午餐 13:00 结束、晚餐 17:00 开始，暂停预计 14:00 恢复时，下一次可下单仍为 17:00。时段采用左闭右开规则，开门整点放行、关门整点拒单。

## 本地启动与联动验收

**手工本地联调：** 按根目录 README 的[本地快速开始](../README.md#快速开始--本地开发)启动基础设施、五个 Java 服务和前端，再通过真实商家账号登录窗口设置，配置上述午餐和晚餐时段。打开学生端菜单及窗口详情，核对今日时段、当前状态和下一次可下单时间。此方式复用手工启动的本地服务。

**隔离真实服务 HTTP API 冒烟：** 从仓库根目录运行以下命令，可在不启动前端或浏览器的情况下验证后端接口：

```bash
bash scripts/smoke-window-hours-api.sh
```

脚本会构建并启动当前工作区的菜单、订单、取餐服务，以及独立的 MySQL、Redis 和 RocketMQ。菜单与订单服务仅在 `smoke` profile 使用同一固定业务时钟，验证 2026-12-08 的 11 个场景：未配置、开门前一秒、开门整点、暂停及重启持久化、恢复前一秒、恢复整点、午餐关门整点、恢复落在休息时段、晚餐开门及关门整点。每个场景均请求真实今日菜单及公开/内部营业接口，再向正式 `POST /orders` 下单；拒单须返回 `30001` 且库存、订单、明细、时段占用、库存预留均无变化，成功须实际扣库存并占用时段，随后取消并检查恢复。需要 Docker Compose、JDK 17、Maven、curl、OpenSSL 和 Python 3.9+；脚本退出时清理本次服务、容器和卷。此 API 冒烟不替代下面的浏览器验收。

**隔离真实服务浏览器冒烟：** 从仓库根目录运行以下命令。脚本会强制构建当前工作区代码，创建独立的本地服务环境并使用真实 Chromium 页面执行商家端设置与学生端下单流程；不需要预先启动手工本地服务，退出时会清理本次启动的容器和卷：

```bash
bash scripts/smoke-window-hours.sh
```

也可以通过 Python 入口运行同一项浏览器验收：

```bash
python3 scripts/smoke_window_hours.py
```

浏览器自动验收通过商家端设置当天 00:00–23:59，避免执行时刻影响流程，在学生端既有菜单详情核对中文状态、今日时段和当前可下单；再通过商家端暂停窗口，逐项核对后端返回的下一次可下单时间、预计恢复时间和说明，确认购物车保留且界面和正式接口均拒单。暂停前成立的订单保持原状态并可由商家继续处理。随后通过商家端恢复接单并确认新订单可提交。多时段与精确开关门边界由前述 API 冒烟和保留的可控时钟单元测试覆盖。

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
VITE_DEMO_DEFAULT=false npm run build
```

以上后端及前端命令与 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) 的 `backend` 和 `frontend` job 一致，构建环境取当前非 `main` 分支的 `VITE_DEMO_DEFAULT=false`。第二轮真实运行结果见[脱敏验收记录](round-2-validation.md)。
