CREATE TABLE houses (
  id INTEGER PRIMARY KEY,
  address TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE doctors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  department TEXT NOT NULL
) STRICT;

CREATE TABLE residents (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 32),
  house_id INTEGER NOT NULL REFERENCES houses(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

-- 仅供本地演示，住宅、人员均为虚构。
INSERT INTO houses (address) VALUES
  ('1 号楼 1 单元 101 室'), ('1 号楼 1 单元 302 室'), ('1 号楼 2 单元 402 室'),
  ('2 号楼 1 单元 201 室'), ('2 号楼 2 单元 501 室'), ('3 号楼 1 单元 303 室'),
  ('3 号楼 1 单元 602 室'), ('3 号楼 2 单元 102 室'), ('5 号楼 1 单元 201 室'),
  ('5 号楼 2 单元 301 室'), ('6 号楼 1 单元 502 室'), ('6 号楼 2 单元 202 室');
INSERT INTO doctors (name, department) VALUES
  ('沈静', '全科'), ('刘晨', '内科'), ('周海', '康复科');
INSERT INTO residents (name, house_id, status, created_at) VALUES
  ('陈松年', 2, 'approved', strftime('%Y-%m-%dT08:30:00Z','now','-12 days')),
  ('苏芳', 2, 'approved', strftime('%Y-%m-%dT08:45:00Z','now','-12 days')),
  ('许长青', 6, 'approved', strftime('%Y-%m-%dT03:15:00Z','now','-10 days')),
  ('赵文华', 7, 'approved', strftime('%Y-%m-%dT01:34:00Z','now','-8 days')),
  ('郑兰', 9, 'approved', strftime('%Y-%m-%dT06:10:00Z','now','-7 days')),
  ('李建国', 1, 'approved', strftime('%Y-%m-%dT02:50:00Z','now','-6 days')),
  ('王秀英', 4, 'pending', strftime('%Y-%m-%dT04:20:00Z','now','-4 days')),
  ('张明远', 5, 'approved', strftime('%Y-%m-%dT06:28:00Z','now','-3 days')),
  ('林慧敏', 8, 'approved', strftime('%Y-%m-%dT01:18:00Z','now','-2 days')),
  ('周桂兰', 3, 'pending', strftime('%Y-%m-%dT02:00:00Z','now','-1 day'));
