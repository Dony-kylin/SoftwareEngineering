-- 颐养中心床位、入住申请与日常照护记录。
-- 居民只通过 resident_id 引用基础档案，姓名、手机号和住址不在此重复保存。
CREATE TABLE care_beds (
  id INTEGER PRIMARY KEY,
  center TEXT NOT NULL CHECK (length(trim(center)) BETWEEN 1 AND 50),
  floor INTEGER NOT NULL CHECK (floor BETWEEN 1 AND 99),
  room TEXT NOT NULL CHECK (length(trim(room)) BETWEEN 1 AND 20),
  bed_no TEXT NOT NULL CHECK (length(trim(bed_no)) BETWEEN 1 AND 10),
  bed_type TEXT NOT NULL CHECK (bed_type IN ('自理','半自理','失能','特护')),
  room_type TEXT NOT NULL CHECK (room_type IN ('单人间','双人间','多人间')),
  care_level TEXT NOT NULL CHECK (care_level IN ('一级','二级','三级')),
  fee_month REAL NOT NULL CHECK (fee_month > 0 AND fee_month <= 100000),
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free','occupied','reserved','maintenance')),
  resident_id INTEGER REFERENCES residents(id),
  admitted_on TEXT CHECK (
    admitted_on IS NULL OR (length(admitted_on)=10 AND date(admitted_on,'+0 days') IS admitted_on)
  ),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (center, floor, room, bed_no),
  -- 占用必须同时有在住居民和入住日期；其余状态不能残留入住信息。
  CHECK ((status = 'occupied') = (resident_id IS NOT NULL)),
  CHECK ((status = 'occupied') = (admitted_on IS NOT NULL))
) STRICT;

CREATE TABLE care_applications (
  id INTEGER PRIMARY KEY,
  resident_id INTEGER NOT NULL REFERENCES residents(id),
  care_level TEXT NOT NULL CHECK (care_level IN ('一级','二级','三级')),
  care_need TEXT NOT NULL CHECK (length(trim(care_need)) BETWEEN 1 AND 200),
  expected_on TEXT NOT NULL CHECK (
    length(expected_on)=10 AND date(expected_on,'+0 days') IS expected_on
  ),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','admitted','discharged','rejected')),
  bed_id INTEGER REFERENCES care_beds(id),
  assessment TEXT CHECK (assessment IS NULL OR length(assessment) <= 500),
  assessed_by TEXT,
  assessed_at TEXT,
  admitted_on TEXT CHECK (
    admitted_on IS NULL OR (length(admitted_on)=10 AND date(admitted_on,'+0 days') IS admitted_on)
  ),
  discharged_on TEXT CHECK (
    discharged_on IS NULL OR (length(discharged_on)=10 AND date(discharged_on,'+0 days') IS discharged_on)
  ),
  payment TEXT CHECK (payment IS NULL OR payment IN ('月付','季付','年付')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- 状态与字段保持一致，避免绕过路由写入无法解释的申请单。
  CHECK (status <> 'pending' OR (
    assessment IS NULL AND assessed_by IS NULL AND assessed_at IS NULL
    AND bed_id IS NULL AND admitted_on IS NULL AND discharged_on IS NULL AND payment IS NULL
  )),
  CHECK (status = 'pending' OR assessment IS NOT NULL),
  CHECK (status = 'pending' OR (assessed_by IS NOT NULL AND assessed_at IS NOT NULL)),
  CHECK (status <> 'approved' OR (
    admitted_on IS NULL AND discharged_on IS NULL AND payment IS NULL
  )),
  CHECK (status <> 'rejected' OR (
    bed_id IS NULL AND admitted_on IS NULL AND discharged_on IS NULL AND payment IS NULL
  )),
  CHECK (status NOT IN ('admitted','discharged') OR (
    bed_id IS NOT NULL AND admitted_on IS NOT NULL AND payment IS NOT NULL
  )),
  CHECK (status <> 'discharged' OR discharged_on IS NOT NULL),
  CHECK (status = 'discharged' OR discharged_on IS NULL)
) STRICT;

-- 同一居民同时只能有一张未办结申请；退住或未通过后可以重新申请。
CREATE UNIQUE INDEX care_one_active_application ON care_applications(resident_id)
  WHERE status IN ('pending','approved','admitted');
-- 一张床位同时只能被一张已评估或已入住的申请占用，数据库层面阻止重复分配。
CREATE UNIQUE INDEX care_one_bed_application ON care_applications(bed_id)
  WHERE bed_id IS NOT NULL AND status IN ('approved','admitted');
CREATE INDEX care_applications_status ON care_applications(status);

-- 申请单归属居民在创建后不允许更换，避免绕开同住与档案核对。
CREATE TRIGGER care_application_guard BEFORE UPDATE OF resident_id ON care_applications
WHEN NEW.resident_id <> OLD.resident_id
BEGIN SELECT RAISE(ABORT,'申请单不能更换居民'); END;

CREATE TABLE care_records (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES care_applications(id),
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 500),
  recorded_by TEXT NOT NULL CHECK (length(trim(recorded_by)) BETWEEN 1 AND 32),
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX care_records_application ON care_records(application_id);

-- 照护记录只能写在已入住或已退住的申请单上，待评估和未通过阶段不能提前填写。
CREATE TRIGGER care_records_after_admission BEFORE INSERT ON care_records
WHEN (SELECT status FROM care_applications WHERE id=NEW.application_id)
  NOT IN ('admitted','discharged')
BEGIN SELECT RAISE(ABORT,'仅入住后的申请可记录照护'); END;

-- 12 张虚构床位，覆盖空闲、维修和三种护理等级；初始没有申请和照护记录。
INSERT INTO care_beds(center,floor,room,bed_no,bed_type,room_type,care_level,fee_month) VALUES
  ('青禾颐养中心',5,'501','01','半自理','双人间','二级',3200),
  ('青禾颐养中心',5,'501','02','半自理','双人间','二级',3200),
  ('青禾颐养中心',5,'502','01','失能','单人间','三级',5600),
  ('青禾颐养中心',5,'502','02','失能','单人间','三级',5600),
  ('青禾颐养中心',6,'601','01','自理','双人间','一级',2400),
  ('青禾颐养中心',6,'601','02','自理','双人间','一级',2400),
  ('青禾颐养中心',6,'602','01','半自理','双人间','二级',3000),
  ('青禾颐养中心',6,'602','02','半自理','双人间','二级',3000),
  ('青禾颐养中心',7,'701','01','特护','单人间','三级',6800),
  ('青禾颐养中心',7,'702','01','自理','多人间','一级',1800),
  ('青禾颐养中心',8,'801','01','失能','单人间','三级',5800),
  ('青禾颐养中心',8,'802','01','自理','双人间','一级',2200);
UPDATE care_beds SET status='maintenance' WHERE id=12;
