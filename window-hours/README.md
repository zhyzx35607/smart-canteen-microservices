# 窗口营业时间与临时暂停

本目录提供窗口每周营业时段的配置 API 示例，以及商家端、学生端联动验收说明。商家可为一周中的每一天配置多个营业时段；每个时段必须在同一天内，首版不支持跨午夜排班。后端营业日历使用 `Asia/Shanghai` 时区，营业时段和恢复时间均按中国标准时间解释。

## 工作日午餐与晚餐配置

商家使用 `PUT /api/menu/merchants/{merchantId}/window-hours` 保存配置，`GET` 同一路径读取配置。`dayOfWeek` 使用 ISO 星期数字，周一为 1、周日为 7；每个时段单独列一项，同一天可以有多个时段。以下请求体表达周一至周五每天午餐 11:00–14:00、晚餐 17:00–20:00。没有列出的星期不开放。完整请求体也可见 [`工作日午晚餐配置.json`](工作日午晚餐配置.json)。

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

全新本地样例数据库没有预设窗口营业排班，因此窗口状态默认为 `CLOSED`，`acceptingOrders` 为 `false`；这不表示每日菜单缺失。商家应先通过营业时段配置接口保存每周排班，再从现有菜单入口查看状态并准备点餐。营业状态沿用现有窗口和菜单接口，不需要额外菜单入口。

临时暂停时，商家保留原有 `weeklyPeriods`，将 `paused` 设为 `true`，同时提供预计恢复时间和说明。下面是合并到前述完整请求体中的暂停字段；`resumeAt` 按中国标准时间提供：

```json
{
  "paused": true,
  "resumeAt": "YYYY-MM-DDT13:30:00",
  "pauseReason": "设备临时检修，预计 13:30 恢复"
}
```

`YYYY-MM-DD` 是占位符，实际操作时必须替换为预计恢复接单的未来日期；时间使用中国标准时间。

恢复接单时保留每周时段并将 `paused` 改为 `false`，同时清空 `resumeAt` 和 `pauseReason`。

暂停状态优先于每周营业时段。即使尚在营业时段内，学生端也会看到“临时暂停”及恢复时间。暂停期间新订单会由服务端拒绝；学生购物车中的菜品会保留并提示暂不能提交。暂停不会自动取消已成立订单，商家可以继续按原流程接单、备餐和处理。

## 本地启动与联动验收

先按根目录 README 的[本地快速开始](../README.md#快速开始--本地开发)启动基础设施、五个 Java 服务和前端，再通过真实商家账号登录窗口设置，配置上述午餐和晚餐时段。首次本地创建及提升商家账号的步骤见[预约午餐演示](../meal-preorder/README.md#浏览器演示)。打开学生端菜单及窗口详情，核对今日时段、当前状态和下一次营业时间。

当前仓库的浏览器冒烟入口如下。脚本会创建隔离的本地服务环境并使用真实 Chromium 页面执行商家端设置与学生端下单流程，退出时清理本次启动的容器和卷：

```bash
bash scripts/smoke-window-hours.sh
```

也可运行精简的真实服务 API 冒烟，无需浏览器：

```bash
bash scripts/smoke_canteen_opening_hours.sh
```

该脚本使用隔离的 MySQL、Redis 和当前菜单服务，通过 HTTP 检查窗口状态按 `CLOSED → OPEN → PAUSED → OPEN → CLOSED` 变化，并请求现有 `GET /daily?merchantId=1` 接口核对样例菜单内容；退出时清理本次启动的容器和卷。它依赖 Docker、Docker Compose、Maven、Java，以及本地可用镜像或镜像仓库网络。没有营业排班时返回 `CLOSED`，配置营业时段后才会返回实际营业状态。

验收步骤应通过商家端设置工作日午餐 11:00–14:00 与晚餐 17:00–20:00，在学生端菜单及窗口详情核对今日时段、状态和下一次营业时间；再通过商家端暂停当前营业窗口，确认学生端提示恢复时间和说明、购物车商品仍保留且提交被拒。暂停前成立的订单保持原状态并可由商家继续处理。随后通过商家端恢复接单并确认新订单可提交。窗口服务的可控时钟测试覆盖开门、关门、时段间隙、下一营业时间和暂停恢复时间。

脚本默认将 Playwright 轨迹保存在 `frontend/test-results/window-hours-smoke/`。查看记录：

```bash
find frontend/test-results/window-hours-smoke -name trace.zip -print
cd frontend
TRACE=$(find test-results/window-hours-smoke -name trace.zip -print -quit)
npx playwright show-trace "$TRACE"
```

窗口营业时间的可控时钟单元测试可在仓库根目录执行 `cd canteen-backend && mvn -pl canteen-menu -am -Dtest=WindowHoursServiceTest -Dsurefire.failIfNoSpecifiedTests=false test`。前端单元测试和构建、后端全量测试使用仓库 CI 中的实际命令：在 `canteen-backend/` 执行 `mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test`；在 `frontend/` 执行 `npm ci`、`npm test`、`npm run build`。CI 文件为 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)。
