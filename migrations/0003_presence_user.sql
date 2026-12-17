-- the signed-in user behind a live tab, so the landing page can say how many users are online
ALTER TABLE presence ADD COLUMN uid TEXT;
