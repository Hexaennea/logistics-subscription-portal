-- =====================================================================================
-- MANUAL MIGRATION: Super Admin -> Admin -> Technician -> Review workflow
-- Run it by hand, once, on the portal's database. The app never runs this file.
-- Take a backup first. Run part 0, then 1 (mandatory). Part 2 is optional.
--
-- No existing row is changed or removed, and `installation_projects` is not altered.
-- This file replaces sql/coordinator_tickets.sql, which must not be run as well.
--
-- Already there, so nothing is added for it:
--   ticket, coordinator, technician, truck, due date, status  installation_projects (status is VARCHAR(50))
--   status, reject, reassign, review and rework history       installation_history
--   devices on a ticket, with IMEI and SIM                    project_devices_to_fit
--   checklist and photos                                      installation_steps, installation_step_photos
--   read / unread and cleared notifications                   portal_notifications, portal_notification_dismissals
-- =====================================================================================


-- 0. CHECK FIRST (reads only). It must return no rows. If it returns a row, that part has already been run.
SELECT table_name AS already_there, column_name
  FROM information_schema.columns
 WHERE table_schema = DATABASE()
   AND ((table_name = 'portal_notifications' AND column_name IN ('link', 'event_key'))
     OR (table_name = 'portal_users' AND column_name IN ('city', 'is_online')));


-- 1. MANDATORY: a click on a notification opens its ticket, and the same notification is never saved twice.
--    Old notifications keep both columns empty and work as before.
ALTER TABLE `portal_notifications`
  ADD COLUMN `link` VARCHAR(255) NULL COMMENT 'Page to open, e.g. /projects/<id>',
  ADD COLUMN `event_key` VARCHAR(190) NULL COMMENT 'Event + user; the same event is saved once per user',
  ADD UNIQUE KEY `uq_notification_event` (`event_key`);


-- 2. OPTIONAL. The workflow runs without this.
-- Technician's city and Online / Offline. Without it, availability is shown as the number of open tickets.
ALTER TABLE `portal_users`
  ADD COLUMN `city` VARCHAR(100) NULL,
  ADD COLUMN `is_online` TINYINT(1) NOT NULL DEFAULT 0;
