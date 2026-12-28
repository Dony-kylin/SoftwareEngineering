-- 社区食堂模块（版本 9）：模拟余额钱包、充值/支付/退款流水，以及履约时间戳。
-- 钱包仅用于课程演示的校内余额，不接入真实支付渠道；订单保存成交金额与支付方式快照，
-- 避免套餐后续改价影响历史订单与对账。

ALTER TABLE canteen_orders ADD COLUMN amount_cents INTEGER NOT NULL DEFAULT 0;
UPDATE canteen_orders
SET amount_cents = quantity * (
  SELECT price_cents FROM canteen_dishes WHERE canteen_dishes.id = canteen_orders.dish_id
);
ALTER TABLE canteen_orders ADD COLUMN pay_method TEXT NOT NULL DEFAULT 'offline'
  CHECK (pay_method IN ('offline', 'balance'));
ALTER TABLE canteen_orders ADD COLUMN paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1));
ALTER TABLE canteen_orders ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1));
ALTER TABLE canteen_orders ADD COLUMN prepared_at TEXT;
ALTER TABLE canteen_orders ADD COLUMN ready_at TEXT;
ALTER TABLE canteen_orders ADD COLUMN delivered_at TEXT;

CREATE TABLE canteen_accounts (
  resident_id INTEGER PRIMARY KEY REFERENCES residents(id),
  balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE canteen_transactions (
  id INTEGER PRIMARY KEY,
  resident_id INTEGER NOT NULL REFERENCES residents(id),
  order_id INTEGER REFERENCES canteen_orders(id),
  -- recharge 充值，payment 余额支付，refund 取消订单退款。
  type TEXT NOT NULL CHECK (type IN ('recharge', 'payment', 'refund')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  balance_after_cents INTEGER NOT NULL CHECK (balance_after_cents >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX canteen_transactions_resident
  ON canteen_transactions(resident_id, id DESC);
