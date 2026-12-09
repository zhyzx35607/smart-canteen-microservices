# Menu insights browser smoke flow

Use the local Java stack and Vite frontend described in the repository [quick start](../README.md#快速开始--本地开发). Start the database, Nacos, Redis, RocketMQ, all five Java services, and the frontend. The browser pages must use the Java gateway at `http://localhost:8080`.

## Existing database

Apply [upgrade-existing-schema.sql](upgrade-existing-schema.sql) before starting the updated menu service. The script selects `canteen_menu` with `USE canteen_menu;`, checks each dish column, and adds only columns that are missing. It also adds the V006 allergen declaration flag and marks existing non-empty allergen labels as declared. This script is an alternative to applying V006 separately; do not run both paths. From the repository root, run it against the local MySQL instance with:

```bash
mysql --host=127.0.0.1 --port=13306 --user=root --password < menu-insights/upgrade-existing-schema.sql
```

Enter the local MySQL root password when prompted. If you are already in a MySQL shell, select the database with `USE canteen_menu;` and run `SOURCE menu-insights/upgrade-existing-schema.sql;` from the repository root.

## Staff entry through customer filtering

1. Open `http://localhost:5173/` and confirm the mode button says “开启离线演示”. That label means browser requests go to the Java services. Register a separate staff account and grant it the local C01 merchant role using the account setup in [预约午餐与取餐码](../meal-preorder/README.md#浏览器演示). Sign in to the merchant page with that account.
2. For a clean create-and-publish run, remove only the local C01 menu for today before using the staff page. The shipped local seed already publishes a menu for today.

   ```bash
   docker compose -f canteen-backend/scripts/docker-compose.yaml exec -T -e MYSQL_PWD="$MYSQL_PASSWORD" mysql mysql -uroot canteen_menu <<'SQL'
   DELETE item
   FROM daily_menu_item item
   JOIN daily_menu menu ON menu.id = item.daily_menu_id
   WHERE menu.merchant_id = 1 AND menu.biz_date = CURDATE();

   DELETE FROM daily_menu
   WHERE merchant_id = 1 AND biz_date = CURDATE();
   SQL
   ```

3. In **菜品管理**, select **新增菜品** and enter `花生鸡肉饭` for C01. Add `鸡肉, 花生, 米饭` as ingredients, `花生` as the allergen, `高蛋白` as a dietary tag, and sample nutrition values such as 620 kcal and 25 g protein. Save the meal.
4. Open **菜单发布**, choose C01 and today’s date, set a positive stock for the new meal, then publish the menu.
5. Open the customer page and select C01. The meal should show a `含花生` badge. Open **营养与食材详情** and confirm the peanut warning, ingredient list, and nutrition values appear.
6. Select **避开过敏原 → 花生**. The meal should disappear from the menu. Clear the checkbox and confirm it returns.

The customer menu reads its meal data from `GET /api/menu/daily?merchantId=1`. Each item includes `ingredients`, `allergens`, `dietaryTags`, `caloriesKcal`, `proteinGrams`, `carbsGrams`, `fatGrams`, `fiberGrams`, `sodiumMg`, and `sugarGrams`.
