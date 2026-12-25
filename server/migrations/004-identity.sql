-- V3 只有证件尾号，不能据此还原完整号码。旧行的两个新增字段都保留 NULL。
ALTER TABLE residents ADD COLUMN identity_ciphertext BLOB;
ALTER TABLE residents ADD COLUMN identity_digest BLOB CHECK (
  (identity_ciphertext IS NULL AND identity_digest IS NULL)
  OR (identity_ciphertext IS NOT NULL AND length(identity_ciphertext)=46
      AND identity_digest IS NOT NULL AND length(identity_digest)=32
      AND identity_type IS '居民身份证' AND identity_tail IS NOT NULL
      AND birth_date IS NOT NULL AND sex IN ('1','2'))
);
CREATE UNIQUE INDEX residents_identity_unique ON residents(identity_digest)
  WHERE identity_digest IS NOT NULL;

-- 防止补录资料或编辑医疗档案时单独改写与身份证绑定的字段。
CREATE TRIGGER residents_identity_guard
BEFORE UPDATE OF identity_ciphertext,identity_digest,identity_type,identity_tail,birth_date,sex ON residents
WHEN OLD.identity_digest IS NOT NULL AND (
  NEW.identity_digest IS NOT OLD.identity_digest OR NEW.identity_ciphertext IS NOT OLD.identity_ciphertext
  OR NEW.identity_type IS NOT OLD.identity_type OR NEW.identity_tail IS NOT OLD.identity_tail
  OR NEW.birth_date IS NOT OLD.birth_date OR NEW.sex IS NOT OLD.sex
)
BEGIN SELECT RAISE(ABORT,'已绑定身份证的资料不能单独修改'); END;
