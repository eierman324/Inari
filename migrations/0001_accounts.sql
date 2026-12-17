-- MathePeace accounts. Google, Discord and e-mail links meet on one user through a verified e-mail.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- One row per login way. subject: Google's sub, Discord's user id, or the e-mail for e-mail links.
CREATE TABLE identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, subject)
);

-- Mathebattle logins. secret: username and password, AES-GCM sealed with CRED_KEY (a worker secret, never in this database),
-- bound to user and row so a sealed value copied to another row does not open.
CREATE TABLE mb_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX mb_accounts_user ON mb_accounts(user_id);
