-- 社区食堂模块（版本 8）：菜单套餐与订餐订单。
-- 居民健康标签仍保存在 med_profiles，食堂只在下单时读取并保存核对快照，不复制病史。

CREATE TABLE canteen_dishes (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  -- 适用餐次，逗号分隔 breakfast/lunch/dinner。
  periods TEXT NOT NULL DEFAULT 'lunch,dinner',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  contents TEXT NOT NULL DEFAULT '',
  -- 适合的膳食要求，逗号分隔 regular/low_salt/low_sugar/soft/liquid。
  diet_tags TEXT NOT NULL DEFAULT 'regular',
  -- 本套餐含有的食物过敏原关键词。
  allergen_keywords TEXT NOT NULL DEFAULT '',
  -- 需要提示的慢病人群关键词。
  chronic_warnings TEXT NOT NULL DEFAULT '',
  daily_limit INTEGER NOT NULL DEFAULT 100 CHECK (daily_limit > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE canteen_orders (
  id INTEGER PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  resident_id INTEGER NOT NULL REFERENCES residents(id),
  dish_id INTEGER NOT NULL REFERENCES canteen_dishes(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
  meal_date TEXT NOT NULL,
  period TEXT NOT NULL CHECK (period IN ('breakfast', 'lunch', 'dinner')),
  dine_type TEXT NOT NULL CHECK (dine_type IN ('dine_in', 'self_pickup', 'delivery')),
  address TEXT NOT NULL DEFAULT '',
  expected_time TEXT NOT NULL DEFAULT '',
  diet_requirement TEXT NOT NULL DEFAULT 'regular'
    CHECK (diet_requirement IN ('regular', 'low_salt', 'low_sugar', 'soft', 'liquid')),
  -- 命中的禁忌提示 JSON 数组，以及最终核对结论。
  conflict_warnings TEXT NOT NULL DEFAULT '[]',
  check_result TEXT NOT NULL CHECK (check_result IN ('passed', 'confirmed')),
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'preparing', 'ready', 'delivering', 'completed', 'cancelled')),
  pickup_code TEXT NOT NULL DEFAULT '',
  delivery_person TEXT NOT NULL DEFAULT '',
  score INTEGER CHECK (score IS NULL OR (score BETWEEN 1 AND 5)),
  review TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  verified_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at TEXT
) STRICT;

CREATE INDEX canteen_orders_resident ON canteen_orders(resident_id, id DESC);
CREATE INDEX canteen_orders_day ON canteen_orders(meal_date, status);

-- 虚构菜单，字段对应案例纸质登记表中的套餐内容与禁忌标签。
INSERT INTO canteen_dishes
  (code, name, periods, price_cents, contents, diet_tags, allergen_keywords, chronic_warnings, daily_limit)
VALUES
  ('SET-B-001', '杂粮低糖早餐', 'breakfast', 800,
   '燕麦粥、水煮蛋、杂粮馒头', 'regular,low_sugar', '蛋,麦麸', '', 60),
  ('SET-L-012', '低盐鲈鱼套餐', 'lunch,dinner', 1800,
   '杂粮饭、清蒸鲈鱼、清炒时蔬、紫菜蛋花汤（低盐少油）', 'regular,low_salt', '鱼', '', 50),
  ('SET-L-013', '花生糖醋排骨套餐', 'lunch,dinner', 2200,
   '糖醋排骨、花生拌黄瓜、白米饭', 'regular', '花生,麦麸', '糖尿病,高血压', 40),
  ('SET-D-001', '软食蔬菜粥套餐', 'lunch,dinner', 1200,
   '蔬菜瘦肉粥、蒸蛋、软馒头', 'soft,liquid,low_salt', '蛋,麦麸', '', 30);
