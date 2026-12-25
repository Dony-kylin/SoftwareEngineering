-- 仅保留基础表的外键。门诊病历和接种记录由预约关联到居民。
CREATE TABLE med_profiles (
  resident_id INTEGER PRIMARY KEY REFERENCES residents(id),
  birth_date TEXT,
  history TEXT NOT NULL DEFAULT '',
  allergies TEXT NOT NULL DEFAULT '',
  chronic TEXT NOT NULL DEFAULT '',
  screening TEXT NOT NULL DEFAULT 'unknown' CHECK (screening IN ('unknown','clear','blocked')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE med_vaccines (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  min_age INTEGER NOT NULL CHECK (min_age >= 0),
  max_age INTEGER NOT NULL CHECK (max_age >= min_age),
  stock INTEGER NOT NULL CHECK (stock >= 0)
) STRICT;

CREATE TABLE med_drugs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  spec TEXT NOT NULL,
  stock INTEGER NOT NULL CHECK (stock >= 0),
  UNIQUE(name, spec)
) STRICT;

CREATE TABLE med_bookings (
  id INTEGER PRIMARY KEY,
  resident_id INTEGER NOT NULL REFERENCES residents(id),
  doctor_id INTEGER REFERENCES doctors(id),
  vaccine_id INTEGER REFERENCES med_vaccines(id),
  day TEXT NOT NULL,
  period TEXT NOT NULL CHECK (period IN ('现场','上午','下午')),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled','done')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  CHECK ((doctor_id IS NULL) <> (vaccine_id IS NULL)),
  CHECK ((status = 'booked') = (finished_at IS NULL))
) STRICT;

CREATE UNIQUE INDEX med_one_per_period ON med_bookings(resident_id,day,period) WHERE status <> 'cancelled';
CREATE INDEX med_queue ON med_bookings(day,period,doctor_id,vaccine_id);
CREATE UNIQUE INDEX med_one_pending_vaccine ON med_bookings(resident_id,vaccine_id)
  WHERE vaccine_id IS NOT NULL AND status = 'booked';

CREATE TABLE med_visits (
  booking_id INTEGER PRIMARY KEY REFERENCES med_bookings(id),
  complaint TEXT NOT NULL,
  present_illness TEXT NOT NULL,
  diagnosis TEXT NOT NULL,
  plan TEXT NOT NULL,
  revisit_date TEXT,
  pharmacist TEXT
) STRICT;

CREATE TABLE med_prescriptions (
  booking_id INTEGER NOT NULL REFERENCES med_visits(booking_id),
  drug_id INTEGER NOT NULL REFERENCES med_drugs(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  instructions TEXT NOT NULL,
  PRIMARY KEY(booking_id,drug_id)
) STRICT;

-- 全部名称、规格、年龄范围与库存都是虚构的测试值。
INSERT INTO med_vaccines (name,min_age,max_age,stock) VALUES
  ('示例疫苗 A',18,120,12),('示例疫苗 B',60,120,6);
INSERT INTO med_drugs (name,spec,stock) VALUES
  ('示例片剂 A','12 片 / 盒',40),('示例胶囊 B','10 粒 / 盒',30),('示例颗粒 C','6 袋 / 盒',20);
