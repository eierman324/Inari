-- support tickets: one private Discord channel each, opened in Discord, by e-mail or by the contact form.
-- email: set for tickets that answer by mail; discord_user: who opened it in Discord.
-- mail_id: Message-ID of the last mail from the user, so our replies thread in their inbox.
-- last_msg: the last Discord message id sent out as mail, so nothing goes out twice.
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT UNIQUE,
  email TEXT,
  discord_user TEXT,
  subject TEXT,
  mail_id TEXT,
  last_msg TEXT,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX tickets_open ON tickets (closed_at);
