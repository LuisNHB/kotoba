ALTER TABLE users ADD COLUMN grading_mode TEXT NOT NULL DEFAULT 'none'
  CHECK(grading_mode IN ('none','external'));
UPDATE users SET grading_mode='external' WHERE mode='external';
UPDATE users SET epoch=epoch+1 WHERE mode='local';
ALTER TABLE users DROP COLUMN mode;
ALTER TABLE users RENAME COLUMN grading_mode TO mode;
ALTER TABLE users DROP COLUMN prompt_revision;

DELETE FROM attempts WHERE mode='local' AND correct IS NULL;
UPDATE attempts SET result=json_remove(result, '$.mode') WHERE mode='local' AND result IS NOT NULL;
