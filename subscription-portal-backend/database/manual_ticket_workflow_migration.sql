-- =====================================================================================
-- MANUAL MIGRATION: Super Admin -> Project Coordinator -> Technician -> Review workflow
-- Run it by hand, once, on the portal's database. The app never runs this file.
-- Take a backup first. Run part 0, then 1 and 2 (mandatory). Part 3 is optional.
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
SELECT table_name AS already_there, NULL AS column_name
  FROM information_schema.tables
 WHERE table_schema = DATABASE() AND table_name = 'installation_ticket_details'
UNION ALL
SELECT table_name, column_name
  FROM information_schema.columns
 WHERE table_schema = DATABASE()
   AND ((table_name = 'portal_notifications' AND column_name IN ('link', 'event_key'))
     OR (table_name = 'portal_users' AND column_name IN ('city', 'is_online')));


-- 1. MANDATORY: a ticket's extra details, one row per ticket, joined by project_id
CREATE TABLE `installation_ticket_details` (
  `project_id` VARCHAR(36) NOT NULL COMMENT 'installation_projects.id',

  -- Which invoice line the ticket was generated from
  `portal_invoice_id` VARCHAR(36) NULL COMMENT 'portal_invoices.id',
  `ticket_no` INT UNSIGNED NULL COMMENT '1, 2, 3 ... within the invoice; the ticket ID is invoice number + this',
  `invoice_item_id` VARCHAR(100) NULL COMMENT 'portal_invoice_items.id',

  -- The workflow: who did it, and when
  `created_by` CHAR(36) NULL COMMENT 'portal_users.id',
  `accepted_by` CHAR(36) NULL COMMENT 'Coordinator who accepted the job',
  `accepted_at` DATETIME NULL,
  `assigned_by` CHAR(36) NULL COMMENT 'Who gave it to the current technician',
  `assigned_at` DATETIME NULL,
  `submitted_at` DATETIME NULL COMMENT 'Last time the technician submitted it',
  `reviewed_by` CHAR(36) NULL COMMENT 'Who approved it or sent it back last',
  `reviewed_at` DATETIME NULL,
  `cancel_reason` VARCHAR(500) NULL,
  `updated_at` DATETIME NULL,

  -- The job
  `job_type` VARCHAR(20) NULL COMMENT 'INSTALLATION or SERVICE',
  `device_plan` VARCHAR(20) NULL COMMENT 'AIS, NON_AIS, AIS_4G, FUEL_SENSOR, DASHCAM: decides the checklist',
  `vehicle_number` VARCHAR(15) NULL COMMENT 'Empty until the vehicle is known',
  `device_model_id` VARCHAR(255) NULL COMMENT 'devices.id',
  `subscription_plan_id` CHAR(36) NULL COMMENT 'subscription_plans.id',
  `relay_installation` TINYINT(1) NOT NULL DEFAULT 0,

  -- The ticket form asked for earlier
  `contact_name` VARCHAR(255) NULL,
  `contact_phone` VARCHAR(20) NULL,
  `appointment_from` DATE NULL,
  `appointment_to` DATE NULL,
  `street_address` VARCHAR(300) NULL,
  `city` VARCHAR(100) NULL,
  `state` VARCHAR(100) NULL,
  `service_charge_applicable` TINYINT(1) NOT NULL DEFAULT 0,
  `issue_description` VARCHAR(1000) NULL,
  `existing_device_identifier` VARCHAR(100) NULL COMMENT 'IMEI of the device being serviced',
  `sim_owner` ENUM('CUSTOMER','OWN') NULL,
  `sim_number` VARCHAR(30) NULL,

  PRIMARY KEY (`project_id`),
  UNIQUE KEY `uq_ticket_details_invoice_no` (`portal_invoice_id`, `ticket_no`), -- the same ticket can't be generated twice
  KEY `idx_ticket_details_city` (`city`),
  CONSTRAINT `fk_ticket_details_project` FOREIGN KEY (`project_id`) REFERENCES `installation_projects` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ticket_details_created_by` FOREIGN KEY (`created_by`) REFERENCES `portal_users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_ticket_details_accepted_by` FOREIGN KEY (`accepted_by`) REFERENCES `portal_users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_ticket_details_assigned_by` FOREIGN KEY (`assigned_by`) REFERENCES `portal_users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_ticket_details_reviewed_by` FOREIGN KEY (`reviewed_by`) REFERENCES `portal_users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_ticket_details_sim` CHECK (
    (`sim_owner` IS NULL AND `sim_number` IS NULL) OR
    (`sim_owner` IS NOT NULL AND `sim_number` IS NOT NULL AND `sim_number` <> '')
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;


-- 2. MANDATORY: a click on a notification opens its ticket, and the same notification is never saved twice.
--    Old notifications keep both columns empty and work as before.
ALTER TABLE `portal_notifications`
  ADD COLUMN `link` VARCHAR(255) NULL COMMENT 'Page to open, e.g. /projects/<id>',
  ADD COLUMN `event_key` VARCHAR(190) NULL COMMENT 'Event + user; the same event is saved once per user',
  ADD UNIQUE KEY `uq_notification_event` (`event_key`);


-- 3. OPTIONAL. The workflow runs without this.
-- Technician's city and Online / Offline. Without it, availability is shown as the number of open tickets.
ALTER TABLE `portal_users`
  ADD COLUMN `city` VARCHAR(100) NULL,
  ADD COLUMN `is_online` TINYINT(1) NOT NULL DEFAULT 0;
