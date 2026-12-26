-- Tickets and Tickets Review of the Project Coordinator.
-- Adds columns to three existing tables, no new table. The ticket ID is the invoice number. No existing row or column is changed
-- or removed; old jobs keep working. Run it once.

-- 1. The ticket's own details, on the job table that already exists
ALTER TABLE `installation_projects`
  ADD COLUMN `job_type` VARCHAR(20) NULL,                    -- INSTALLATION or SERVICE
  ADD COLUMN `device_plan` VARCHAR(20) NULL,                 -- AIS, NON_AIS, AIS_4G, FUEL_SENSOR, DASHCAM
  ADD COLUMN `vehicle_number` VARCHAR(15) NULL,
  ADD COLUMN `device_model_id` VARCHAR(255) NULL,            -- devices.id
  ADD COLUMN `subscription_plan_id` CHAR(36) NULL,           -- subscription_plans.id
  ADD COLUMN `contact_name` VARCHAR(255) NULL,
  ADD COLUMN `contact_phone` VARCHAR(20) NULL,
  ADD COLUMN `appointment_from` DATE NULL,
  ADD COLUMN `appointment_to` DATE NULL,
  ADD COLUMN `street_address` VARCHAR(300) NULL,
  ADD COLUMN `city` VARCHAR(100) NULL,
  ADD COLUMN `state` VARCHAR(100) NULL,
  ADD COLUMN `relay_installation` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `service_charge_applicable` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `issue_description` VARCHAR(1000) NULL,
  ADD COLUMN `existing_device_identifier` VARCHAR(100) NULL, -- IMEI of the device being serviced
  ADD COLUMN `sim_owner` ENUM('CUSTOMER','OWN') NULL,
  ADD COLUMN `sim_number` VARCHAR(30) NULL,
  ADD COLUMN `created_by` VARCHAR(36) NULL,                  -- portal_users.id
  ADD COLUMN `assigned_at` DATETIME NULL,
  ADD COLUMN `submitted_at` DATETIME NULL,
  ADD COLUMN `cancel_reason` VARCHAR(500) NULL,
  ADD COLUMN `updated_at` DATETIME NULL,
  ADD CONSTRAINT `chk_ticket_sim` CHECK (
    (`sim_owner` IS NULL AND `sim_number` IS NULL) OR (`sim_owner` IS NOT NULL AND `sim_number` IS NOT NULL AND `sim_number` <> '')
  );

-- 2. A technician's city, and whether they are online
ALTER TABLE `portal_users`
  ADD COLUMN `city` VARCHAR(100) NULL,
  ADD COLUMN `is_online` TINYINT(1) NOT NULL DEFAULT 0;

-- 3. The technician who holds a device given to them as stock
ALTER TABLE `device_inventory`
  ADD COLUMN `technician_id` VARCHAR(36) NULL,               -- portal_users.id
  ADD KEY `idx_inventory_technician` (`technician_id`);
