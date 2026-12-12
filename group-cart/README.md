# 多人拼单

多人拼单由订单服务提供后端 API，统一前缀为 `/api/order/group-carts`，并已接通用户端「多人拼单」页。登录用户可创建拼单或凭分享码加入，复制分享码，添加和修改本人菜品及备注，查看各成员菜品明细或退出；创建者可选择可用取餐时段并提交为正式订单。拼单码按用户保存在浏览器中，重新进入页面时可恢复并刷新拼单。接口可通过网关调用。

## 鉴权与响应

所有拼单端点都需要 `Authorization: Bearer <token>`。网关校验 JWT，并移除客户端传入的 `X-User-Id` 后注入令牌中的用户 ID；调用方不应自行设置该可信请求头。网关路由会去掉 `/api/order` 前缀，再转发至订单服务的 `/group-carts`。

成功响应统一包装为 `Result<T>`：`code`、`message`、`data`，以及可能出现的 `traceId`。下表中的响应类型指 `data` 的类型。

## API

| 方法 | 路径 | 请求体 | 成功响应 `data` | 权限与行为 |
|------|------|--------|-----------------|------------|
| `POST` | `/api/order/group-carts` | `{"merchantId": 1}` | `GroupCartVO` | 创建拼单；创建者自动成为活动成员 |
| `GET` | `/api/order/group-carts/{code}` | — | `GroupCartVO` | 活动成员查询完整拼单 |
| `POST` | `/api/order/group-carts/{code}/join` | — | `GroupCartVO` | 凭拼单码加入；退出过的成员可重新加入 |
| `POST` | `/api/order/group-carts/{code}/leave` | — | `GroupCartVO` | 成员退出，删除其拼单菜品 |
| `POST` | `/api/order/group-carts/{code}/items` | 菜品请求体 | `GroupCartVO` | 活动成员添加菜品 |
| `PUT` | `/api/order/group-carts/{code}/items/{itemId}` | 菜品请求体 | `GroupCartVO` | 活动成员修改自己的菜品 |
| `GET` | `/api/order/group-carts/{code}/members/{targetUserId}/items` | — | `GroupCartVO.Item[]` | 活动成员查询指定成员的菜品 |
| `POST` | `/api/order/group-carts/{code}/submit` | `{"pickupWindow":"<时段值>"}` | `OrderVO` | 仅创建者可提交，返回正式订单 |

菜品请求体适用于添加和修改：

```json
{
  "dishId": 42,
  "quantity": 2,
  "note": "少辣"
}
```

`dishId` 必须为正整数，`quantity` 为 1–100，`note` 可省略且最多 200 字。修改时三个字段均按请求体中的值更新；价格不由客户端提供，而以菜单当前价格为准。

## 调用示例

通过网关创建拼单，取响应 `data.code` 作为分享码：

```sh
curl -X POST "$API_BASE/api/order/group-carts" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"merchantId":1}'
```

参与者使用分享码加入并添加菜品：

```sh
curl -X POST "$API_BASE/api/order/group-carts/$CODE/join" \
  -H "Authorization: Bearer $TOKEN"

curl -X POST "$API_BASE/api/order/group-carts/$CODE/items" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"dishId":42,"quantity":2,"note":"少辣"}'
```

创建者提交时，`pickupWindow` 必须使用该商户当前可用取餐时段的 `value`（可查询现有 `GET /api/order/orders/pickup-windows?merchantId={merchantId}`）：

```sh
curl -X POST "$API_BASE/api/order/group-carts/$CODE/submit" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"pickupWindow":"<可用时段 value>"}'
```

## 权限与状态规则

- 拼单创建时状态为 `OPEN`，有效期为创建时间起 24 小时。过期状态采用惰性刷新：后续读取或操作时才将其更新为 `EXPIRED`。
- 拼单状态为 `OPEN`、`EXPIRED` 或 `SUBMITTED`；成员状态为 `ACTIVE` 或 `LEFT`。过期或已提交的拼单不可继续修改。
- 只有活动成员能读取完整拼单或查询成员菜品。活动成员可以查看其他成员菜品，但只能添加或修改自己的菜品。
- 退出会把成员标记为 `LEFT` 并删除其菜品；再次加入会重新激活成员，但之前的菜品不会恢复。退出中的创建者需重新加入成为活动成员后才能提交。
- 当前没有单独删除菜品的端点；如需清除本人所有菜品，可退出后重新加入。
- 只有创建者可以提交。提交将所有活动成员的菜品聚合成一笔正式订单；已提交后，创建者再次提交会返回已创建订单。
- 拼单提交会创建订单，但不会替用户完成支付，后续支付仍按现有订单流程处理。

## 菜品与提交校验

- 添加或修改菜品时，菜品必须属于拼单商户、处于上架状态，并在当前供应时段可售；每次按当前菜单价记录价格。
- 校验同一拼单内所有活动成员对同一道菜的合计数量不能超过当前库存。拼单编辑时只读取库存，不预留库存；提交正式订单时订单服务会再次核验当前菜品、库存和价格。
- 提交请求中的 `pickupWindow` 必须是商户当前开放且仍有容量的取餐时段。正式订单金额可能按提交时的当前售价计算。
- 菜品添加和修改会重新校验可售状态、供应时段与库存；并发库存变化仍可能导致最终提交失败。

`GroupCartVO` 的 `data` 包含拼单码、商户及创建者 ID、拼单状态、创建和过期时间、已提交订单 ID、总金额（`totalCents`，分）及成员列表。成员包含用户 ID、角色标记、状态、小计和菜品列表；菜品包含菜品 ID/名称、单价（分）、数量、备注和行小计（分）。成员菜品查询端点返回相同结构的菜品列表。

## 实现与验证状态

前端操作已接通上述拼单 API。运行以下命令可启动隔离的真实服务并执行专用 Playwright 冒烟：

```sh
bash scripts/smoke-group-cart.sh
```

用例通过 Playwright `request` 直接调用真实 API，不会操作浏览器页面，因此它是 API 级真实服务验收，不是前端 UI 交互验收。它注册两名用户，验证创建拼单、另一用户加入、双方添加菜品、参与者修改数量和备注、查询成员菜品明细、创建者提交正式订单、拼单变为 `SUBMITTED` 且提交后不能再修改。用例在结束时尝试取消测试订单，并通过 Docker MySQL 清理拼单、订单及测试用户数据。

冒烟需要 Docker Compose、JDK 17、Maven、Node.js 22/npm 和 Playwright Chromium。首次运行或缓存未命中时，网络需能访问 Docker 镜像仓库、Maven 仓库及 npm registry；若尚未安装 Chromium，还需能访问 Playwright 浏览器下载源。脚本默认创建隔离的 MySQL、Redis、Nacos、RocketMQ 容器及真实 Java 服务，结束时移除本次 Compose 容器和卷。验收数据还要求商户今日菜单至少有两道可售且各有至少 2 份库存的菜品，以及一个仍有容量的取餐时段；不满足这些业务前置条件时，用例会失败。若无法运行此环境，可从 `canteen-backend/` 运行后端单元测试：

```sh
mvn -pl canteen-order -am -Dtest=GroupCartServiceTest -Dsurefire.failIfNoSpecifiedTests=false test
```
