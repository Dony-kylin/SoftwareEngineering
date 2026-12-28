-- 颐养照护员只负责记录日常照护，不能管理床位、评估或办理入住退住。
INSERT OR IGNORE INTO permissions VALUES ('careRecord','照护记录');
INSERT OR IGNORE INTO roles VALUES ('nurse','颐养照护员');
INSERT OR IGNORE INTO role_permissions VALUES
  ('admin','careRecord'),
  ('care','careRecord'),
  ('nurse','careRecord');
