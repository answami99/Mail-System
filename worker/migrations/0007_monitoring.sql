CREATE TABLE monitoring_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  generation INTEGER NOT NULL DEFAULT 0,
  restart_status TEXT NOT NULL DEFAULT 'none',
  requested_at INTEGER,
  http_status INTEGER,
  action_lease TEXT,
  action_until INTEGER NOT NULL DEFAULT 0
);
INSERT INTO monitoring_control(id,enabled) VALUES(1,0);
ALTER TABLE credentials ADD COLUMN monitoring_generation INTEGER NOT NULL DEFAULT 0;
