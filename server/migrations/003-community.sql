-- 保留旧住宅编号和原始地址，未识别的自定义住址不猜测其楼栋、面积或用途。
ALTER TABLE houses ADD COLUMN community TEXT;
ALTER TABLE houses ADD COLUMN grid TEXT;
ALTER TABLE houses ADD COLUMN estate TEXT;
ALTER TABLE houses ADD COLUMN building TEXT;
ALTER TABLE houses ADD COLUMN unit TEXT;
ALTER TABLE houses ADD COLUMN room TEXT;
ALTER TABLE houses ADD COLUMN floor INTEGER;
ALTER TABLE houses ADD COLUMN area_m2 REAL CHECK (area_m2 > 0);
ALTER TABLE houses ADD COLUMN use_type TEXT CHECK (use_type IN ('自住','出租','空置','其他'));
CREATE UNIQUE INDEX houses_location ON houses(community,estate,building,unit,room);

ALTER TABLE doctors ADD COLUMN institution TEXT;
ALTER TABLE doctors ADD COLUMN title TEXT;
ALTER TABLE doctors ADD COLUMN specialty TEXT;

-- 性别沿用公共卫生个人基本信息表的代码。未知与未说明分开记录。
ALTER TABLE residents ADD COLUMN sex TEXT NOT NULL DEFAULT '0' CHECK (sex IN ('0','1','2','9'));
ALTER TABLE residents ADD COLUMN birth_date TEXT CHECK (
  birth_date IS NULL OR (length(birth_date)=10 AND date(birth_date,'+0 days') IS birth_date)
);
ALTER TABLE residents ADD COLUMN registration_type TEXT CHECK (registration_type IN ('户籍','非户籍'));
ALTER TABLE residents ADD COLUMN identity_type TEXT CHECK (identity_type IN ('居民身份证','护照','其他'));
ALTER TABLE residents ADD COLUMN identity_tail TEXT CHECK (
  identity_tail IS NULL OR (length(identity_tail)=4 AND identity_tail NOT GLOB '*[^0-9A-Z]*' AND identity_type IS NOT NULL)
);
ALTER TABLE residents ADD COLUMN mobile TEXT CHECK (mobile GLOB '1[3-9][0-9]****[0-9][0-9][0-9][0-9]' AND length(mobile)=11 AND substr(mobile,4,4)='****');
ALTER TABLE residents ADD COLUMN contact_name TEXT;
ALTER TABLE residents ADD COLUMN contact_mobile TEXT CHECK (contact_mobile GLOB '1[3-9][0-9]****[0-9][0-9][0-9][0-9]' AND length(contact_mobile)=11 AND substr(contact_mobile,4,4)='****');
ALTER TABLE residents ADD COLUMN moved_in TEXT CHECK (
  moved_in IS NULL OR (length(moved_in)=10 AND date(moved_in,'+0 days') IS moved_in)
);
ALTER TABLE residents ADD COLUMN head_id INTEGER REFERENCES residents(id);
ALTER TABLE residents ADD COLUMN relationship TEXT CHECK (
  (head_id IS NULL AND (relationship IS NULL OR relationship='户主')) OR
  (head_id IS NOT NULL AND relationship IS NOT NULL AND relationship IN ('配偶','子女','父母','其他'))
);
ALTER TABLE residents ADD COLUMN approved_at TEXT;
ALTER TABLE residents ADD COLUMN updated_at TEXT;
CREATE INDEX residents_house ON residents(house_id);
CREATE INDEX residents_head ON residents(head_id);

-- 审核通过后不能继续标记空置，也不能凭一次登记推断自住或出租。
CREATE TRIGGER houses_occupied AFTER UPDATE OF status ON residents
WHEN NEW.status='approved'
BEGIN UPDATE houses SET use_type=NULL WHERE id=NEW.house_id AND use_type='空置'; END;

-- 同住不代表同一家庭。同一住宅可有多位户主，家庭成员必须直接指向本住宅的一位户主。
CREATE TRIGGER residents_head_insert BEFORE INSERT ON residents
WHEN NEW.head_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM residents WHERE id=NEW.head_id AND house_id=NEW.house_id AND relationship='户主'
)
BEGIN SELECT RAISE(ABORT,'无效的同住户主'); END;

CREATE TRIGGER residents_head_update BEFORE UPDATE OF head_id,relationship,house_id ON residents
WHEN (NEW.head_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM residents WHERE id=NEW.head_id AND id<>NEW.id AND house_id=NEW.house_id AND relationship='户主'
)) OR (EXISTS (SELECT 1 FROM residents WHERE head_id=OLD.id)
  AND (NEW.relationship IS NOT '户主' OR NEW.house_id<>OLD.house_id))
BEGIN SELECT RAISE(ABORT,'同住家庭关系冲突'); END;

-- 先转存 V2 的出生日期，再去掉医疗表中的重复列。
UPDATE residents SET birth_date=(SELECT birth_date FROM med_profiles WHERE resident_id=residents.id);
ALTER TABLE med_profiles DROP COLUMN birth_date;

-- 只扩充初始脚本中的虚构条目。自建记录保持原样。
WITH demo(id,b,u,r,area,usage) AS (VALUES
 (1,'1','1','101',78.5,'自住'),(2,'1','1','302',96.2,'自住'),(3,'1','2','402',89.6,'出租'),
 (4,'2','1','201',82.0,'自住'),(5,'2','2','501',104.8,'出租'),(6,'3','1','303',88.3,'自住'),
 (7,'3','1','602',112.6,'自住'),(8,'3','2','102',69.2,'出租'),(9,'5','1','201',91.8,'自住'),
 (10,'5','2','301',99.5,'空置'),(11,'6','1','502',83.5,'空置'),(12,'6','2','202',109.3,'空置')
)
UPDATE houses AS h SET community='青禾社区',grid=CASE WHEN d.b IN ('1','2') THEN '第一网格' ELSE '第二网格' END,
 estate='青禾家园',building=d.b,unit=d.u,room=d.r,floor=CAST(substr(d.r,1,1) AS INTEGER),
 area_m2=d.area,use_type=CASE WHEN d.usage='空置' AND EXISTS(SELECT 1 FROM residents WHERE house_id=h.id)
 THEN NULL ELSE d.usage END
FROM demo d WHERE h.id=d.id AND h.address=d.b||' 号楼 '||d.u||' 单元 '||d.r||' 室';

WITH demo(id,name,dept,title,specialty) AS (VALUES
 (1,'沈静','全科','主治医师','常见病与家庭健康管理'),
 (2,'刘晨','内科','副主任医师','慢性病随访'),
 (3,'周海','康复科','主治医师','老年康复')
)
UPDATE doctors AS d SET institution='青禾社区卫生服务站',title=s.title,specialty=s.specialty
FROM demo s WHERE d.id=s.id AND d.name=s.name AND d.department=s.dept;

WITH demo(id,name,house,sex,born,kind,moved,contact) AS (VALUES
 (1,'陈松年',2,'1','1952-05-18','户籍','2012-03-10','苏芳'),
 (2,'苏芳',2,'2','1955-09-26','户籍','2012-03-10','陈松年'),
 (3,'许长青',6,'1','1948-03-02','户籍','2013-06-21','许安'),
 (4,'赵文华',7,'2','1962-11-03','户籍','2016-01-15','周平'),
 (5,'郑兰',9,'2','1958-01-16','户籍','2018-08-18','林晓'),
 (6,'李建国',1,'1','1959-08-05','户籍','2014-05-20','李宁'),
 (7,'王秀英',4,'2','1960-06-21','户籍','2023-09-08','张岚'),
 (8,'张明远',5,'1','1985-12-09','非户籍','2024-02-18','张远'),
 (9,'林慧敏',8,'2','1991-04-14','非户籍','2025-03-02','林悦'),
 (10,'周桂兰',3,'2','1957-02-11','非户籍','2025-05-12','周安')
)
UPDATE residents AS r SET sex=s.sex,birth_date=coalesce(r.birth_date,s.born),
 registration_type=s.kind,identity_type='居民身份证',identity_tail=printf('%04d',8100+s.id),
 mobile=printf('138****%04d',6100+s.id),contact_name=s.contact,
 contact_mobile=printf('138****%04d',CASE s.id WHEN 1 THEN 6102 WHEN 2 THEN 6101 ELSE 7200+s.id END),
 moved_in=CASE WHEN coalesce(r.birth_date,s.born)<=s.moved THEN s.moved END,
 relationship=CASE WHEN s.id<>2 THEN '户主' END
FROM demo s WHERE r.id=s.id AND r.name=s.name AND r.house_id=s.house;
UPDATE residents SET head_id=1,relationship='配偶'
WHERE id=2 AND name='苏芳' AND house_id=2
 AND EXISTS(SELECT 1 FROM residents WHERE id=1 AND name='陈松年' AND house_id=2);
