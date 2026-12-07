-- Guides built automatically from an order's exports are saved unpublished:
-- staff check them first. The customer page (/project/<order>) only shows a
-- published project; staff preview the rest behind the admin password.
--
-- Every project made by hand so far stays published, as it is today.
ALTER TABLE assembly_projects
  ADD COLUMN IF NOT EXISTS published boolean NOT NULL DEFAULT true;

-- What the automatic build found, for projects it made: the order's status,
-- each cabinet's verdict and reasons, notes, and when it ran. Null on
-- projects made by hand.
ALTER TABLE assembly_projects
  ADD COLUMN IF NOT EXISTS auto_build jsonb;
