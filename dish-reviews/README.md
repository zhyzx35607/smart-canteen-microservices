# 菜品评价

菜品评价只关联真实完成的订单。顾客在用户端打开「我的订单」，展开已完成订单后，可对实际购买的每道菜提交 1–5 星评分和 200 字以内的短评。每个订单菜品对应一条本人评价，可在订单中修改或删除。

菜单卡片显示平均分与评价数量。菜品详情显示平均分、有效评价数量和按更新时间排列的分页短评。暂无评价时平均分和数量为 0，页面会明确提示暂无评价。登录用户可以看到自己对该菜品各订单菜品的评价，并从相应的已完成订单编辑或删除。修改或删除后，页面重新读取服务端汇总。

## 接口

公开查询菜品评价及分页数据：

```http
GET /api/order/reviews/dishes/{dishId}?page=1&pageSize=5
```

返回数据包括 `dishId`、`averageRating`、`reviewCount`、`page`、`pageSize`、`reviews`、`currentUserReviews` 和兼容字段 `currentUserReview`。平均分保留一位小数，默认每页 5 条，`pageSize` 最大为 20。公开短评项包含 `id`、`rating`、`content`、`createdAt` 和 `updatedAt`。登录用户的 `currentUserReviews` 是本人对该菜品的订单评价列表，每项包含 `id`、`orderId`、`orderItemId`、`rating`、`content`、`createdAt` 和 `updatedAt`，可用于定位对应订单菜品；未登录或尚无本人评价时为空数组。`currentUserReview` 是该列表中的最新一条评价，没有本人评价时为 `null`。未登录用户仍可查看公开汇总和短评。

评价请求使用订单详情中对应菜品行的 `id`。新建与修改需要用户登录，且订单必须属于当前用户并处于已完成状态：

```http
POST /api/order/reviews/orders/{orderId}/items/{orderItemId}
PUT /api/order/reviews/orders/{orderId}/items/{orderItemId}
DELETE /api/order/reviews/orders/{orderId}/items/{orderItemId}
```

POST 和 PUT 的请求体示例：

```json
{
  "rating": 5,
  "content": "味道不错，下次还会点"
}
```

## 本地运行与验收

按根目录[本地快速开始](../README.md#快速开始--本地开发)准备 MySQL、Redis、Nacos 和 RocketMQ，配置 Nacos，并依次编译和启动用户、菜单、订单、取餐服务及网关。启动用户端后，注册顾客账号，从菜单下单并完成支付；商家接单备餐、标记可取，再核销取餐码。核销成功后，订单状态变为「已完成」，用户可在「我的订单」展开该订单并评价实际购买的菜品。

全新本地数据库由 `canteen-backend/scripts/init-db.sql` 创建评价表，无需单独迁移。升级已有数据库时，在订单表结构 V005 之后、启动订单服务之前执行订单服务 V006；以下命令从仓库根目录运行：

```bash
docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_order \
  < canteen-backend/canteen-order/src/main/resources/db/V006__dish_review.sql
```

按根目录快速开始启动本地服务和前端后，可通过用户端手动走通评价流程。也可运行订单服务 E2E 脚本自动验收 API。脚本会通过下单、支付、备餐和取餐核销流程创建已完成订单，再验证评价新增、修改、另一用户查看最新平均分与数量，以及删除后汇总恢复：

```bash
MYSQL_PASSWORD="$MYSQL_PASSWORD" bash canteen-backend/scripts/e2e.sh http://localhost:8080
```

该脚本使用本地演示数据库和当前运行的 Java 服务。运行前需设置与本地 MySQL 一致的 `MYSQL_PASSWORD`，并确保 C01 有至少三个可预约名额以及菜品 1、2、3 有库存。脚本只适用于本地演示数据库。
