-- Step-by-step installation checklist for technicians (same flow as App_Sub).
-- Adds two new tables. No existing table or row is changed. Safe to run more than once.

-- The steps of a job the technician has done (or that were opened again for rework)
CREATE TABLE IF NOT EXISTS `installation_steps` (
  `project_id`        VARCHAR(36)  NOT NULL,             -- installation_projects.id
  `device_id`         VARCHAR(36)  NOT NULL DEFAULT '',  -- project_devices_to_fit.id, '' for a step of the whole job
  `step_key`          VARCHAR(40)  NOT NULL,             -- e.g. VEHICLE_TYPE, DEVICE_IMEI, INSTALL_PHOTOS
  `status`            VARCHAR(20)  NOT NULL DEFAULT 'PENDING', -- PENDING or COMPLETED
  `notes`             TEXT         NULL,
  `device_identifier` VARCHAR(255) NULL,                 -- IMEI / serial entered on the step
  `completed_by`      VARCHAR(36)  NULL,                 -- portal_users.id
  `completed_at`      DATETIME     NULL,
  PRIMARY KEY (`project_id`, `step_key`, `device_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The photos, screenshots and calibration file of the photo steps
CREATE TABLE IF NOT EXISTS `installation_step_photos` (
  `project_id`  VARCHAR(36) NOT NULL,
  `device_id`   VARCHAR(36) NOT NULL DEFAULT '',
  `slot`        VARCHAR(40) NOT NULL,                    -- e.g. EARTHING, TANK_HOLE
  `file_url`    TEXT        NOT NULL,
  `mime`        VARCHAR(100) NOT NULL,
  `size_bytes`  INT         NOT NULL,
  `is_rework`   TINYINT(1)  NOT NULL DEFAULT 0,          -- 1 = uploaded before the job was sent back
  `uploaded_by` VARCHAR(36) NULL,
  `uploaded_at` DATETIME    NOT NULL,
  PRIMARY KEY (`project_id`, `device_id`, `slot`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
