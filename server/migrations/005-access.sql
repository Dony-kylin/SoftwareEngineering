-- 不预置管理员密码。首次启动时由本机用户创建首个管理员。
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','active','disabled')),
  resident_id INTEGER UNIQUE REFERENCES residents(id),
  doctor_id INTEGER UNIQUE REFERENCES doctors(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(resident_id IS NULL OR doctor_id IS NULL)
);
CREATE TABLE roles (code TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL UNIQUE);
CREATE TABLE permissions (code TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL UNIQUE);
-- 每个账号只有一个工作身份，避免居民和工作人员的数据范围叠加。
CREATE TABLE user_roles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL REFERENCES roles(code)
);
CREATE TABLE role_permissions (
  role_code TEXT NOT NULL REFERENCES roles(code),
  permission_code TEXT NOT NULL REFERENCES permissions(code),
  PRIMARY KEY(role_code,permission_code)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

INSERT INTO roles VALUES ('admin','系统管理员'),('community','社区管理员'),('resident','社区居民'),
 ('doctor','社区医生'),('pharmacy','药房管理员'),('care','颐养中心管理员'),
 ('family','家庭医生'),('canteen','食堂管理员');
INSERT INTO permissions VALUES ('accounts','账号与权限管理'),('directory','居民与住宅管理'),
 ('medical','医疗工作台'),('booking','预约与取消'),('clinical','维护健康档案、接诊与接种'),
 ('pharmacy','库存与处方复核'),('care','颐养床位'),('family','家庭医生服务'),('canteen','社区食堂');
INSERT INTO role_permissions SELECT 'admin',code FROM permissions;
INSERT INTO role_permissions VALUES ('community','directory'),('resident','medical'),('resident','booking'),
 ('doctor','medical'),('doctor','clinical'),('pharmacy','medical'),('pharmacy','pharmacy'),
 ('care','care'),('family','family'),('canteen','canteen');
