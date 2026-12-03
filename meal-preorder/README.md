# 预约午餐与取餐码

这个演示复用现有用户、菜单、订单和取餐服务。按仓库根目录 [README 的本地快速开始](../README.md#快速开始--本地开发) 启动 Docker 基础设施、5 个 Java 服务和 Vite 前端。需要 JDK 17、Maven 3.8+、Docker Compose、Node.js 22+；Java 服务启动前还要在 Nacos 创建 `DEFAULT_GROUP` 下的 `common.yaml`，内容可直接使用 `canteen-backend/scripts/common.yaml`。本地前端默认连接 `http://localhost:8080`。

全新 MySQL 数据卷会预置窗口和午餐菜单，例如 C01 的麻婆豆腐、回锅肉与每道菜 30 份库存；菜单时间为 11:00–14:00。打开 `http://localhost:5173/`，确认页面按钮显示“开启离线演示”（即离线演示当前关闭），这样浏览器请求会发送到 Java 服务，而不是浏览器本地模拟器。

## 浏览器演示

1. 在普通浏览器窗口打开用户端，点击“登录”→“注册”，创建顾客账号并登录。选择 C01，给麻婆豆腐点两份；购物车应显示 ¥24.00。选择仍有余量的取餐时段，再点“立即下单”。
2. 打开“我的订单”，点“确认支付”。这是现有订单服务的支付状态变更，不会跳转到外部支付平台。订单在开始制作前会显示“取消订单”；进入制作后该操作不再显示。
3. 在另一个浏览器配置文件（或无痕窗口）打开商家端，注册一个单独的窗口账号。当前注册流程创建普通顾客账号；在本地演示中，将刚注册的最后一个账号设为 C01 商家账号，然后重新登录以换取商家权限令牌：

   ```bash
   cd canteen-backend
   docker compose -f scripts/docker-compose.yaml exec -T -e MYSQL_PWD="$MYSQL_PASSWORD" mysql mysql -uroot canteen_user <<'SQL'
   UPDATE `user`
   SET role = 'merchant', merchant_id = 1
   WHERE id = (
     SELECT id FROM (
       SELECT id FROM `user` ORDER BY id DESC LIMIT 1
     ) latest
   );
   SQL
   ```

   这条本地演示命令只提升刚注册的最新账号；部署环境应通过已有的账号管理流程配置商家身份。若 `$MYSQL_PASSWORD` 不在当前终端中，先按快速开始的步骤重新导出与启动数据库时相同的值。

4. 商家端选择 C01，在“订单管理 → 待接单”点“开始制作”，再到“制作中”点“标记为可取”。订单进入“待取餐”时会生成取餐码。
5. 回到顾客窗口的“我的订单”；页面自动刷新订单状态并显示取餐码。回到商家窗口，在取餐码框中输入顾客看到的代码，点击“核销”。顾客订单随后显示“已取餐”。

取餐时段余量会显示在用户购物车的预约区域；下单时服务端会再次检查时段是否仍有名额。窗口、数量、价格、支付、订单状态和取餐码均由现有服务处理。
