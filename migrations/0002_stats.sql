-- Who is on the site right now: a random id per browser tab (no IP, no account), dropped 2 minutes after its last ping.
CREATE TABLE presence (
  id TEXT PRIMARY KEY,
  seen INTEGER NOT NULL
);
-- Mathebattle's verdicts on answers handed in through MathePeace. scope: '' for everyone, else a user id.
-- name: ai_right, ai_wrong (typed in by "Battle lösen"), human_right, human_wrong (typed by the user).
CREATE TABLE counters (
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (scope, name)
);
