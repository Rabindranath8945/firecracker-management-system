// A separate additive database leaves all legacy SQLite tables and queues untouched.
export const schema = `
CREATE TABLE IF NOT EXISTS sync2_owner (id INTEGER PRIMARY KEY CHECK(id=1), user_id TEXT NOT NULL,business_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync2_scan (
 user_id TEXT NOT NULL,business_id TEXT NOT NULL,entity TEXT NOT NULL, generation TEXT NOT NULL,
 completed_at TEXT, state TEXT NOT NULL CHECK(state IN ('STAGING','COMPLETE','FAILED','DENIED')),
 PRIMARY KEY(user_id,business_id,entity,generation)
);
CREATE INDEX IF NOT EXISTS sync2_scan_latest ON sync2_scan(user_id,business_id,entity,completed_at);
CREATE TABLE IF NOT EXISTS sync2_record (
 user_id TEXT NOT NULL,business_id TEXT NOT NULL,entity TEXT NOT NULL,generation TEXT NOT NULL,
 server_id TEXT NOT NULL,revision TEXT NOT NULL,fields TEXT NOT NULL,
 PRIMARY KEY(user_id,business_id,entity,generation,server_id)
);
CREATE TABLE IF NOT EXISTS sync2_outbox (
 user_id TEXT NOT NULL,business_id TEXT NOT NULL,id TEXT NOT NULL,entity TEXT NOT NULL,
 request TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('DRAFT','READY','ATTEMPTED','COMMITTED','BLOCKED')),
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,receipt TEXT,reason TEXT,
 PRIMARY KEY(user_id,business_id,id)
);
CREATE INDEX IF NOT EXISTS sync2_outbox_state ON sync2_outbox(user_id,business_id,state,created_at);
CREATE TRIGGER IF NOT EXISTS sync2_outbox_immutable BEFORE UPDATE OF request,id,entity,user_id,business_id,created_at ON sync2_outbox
BEGIN SELECT RAISE(ABORT,'Immutable sync request'); END;
`;
