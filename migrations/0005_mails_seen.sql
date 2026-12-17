-- Resend mails already turned into tickets, so a repeated webhook makes no second ticket.
-- done = 0: a run is working on it right now (claimed at "at").
CREATE TABLE mails_seen (email_id TEXT PRIMARY KEY, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
