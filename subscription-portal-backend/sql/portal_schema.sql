-- Subscription Portal schema changes.
-- These used to run from config/db.js on every server start. They are kept here for reference
-- and for setting up a new database. Run them manually, once, and only the parts that are missing.
-- MySQL has no "ADD COLUMN IF NOT EXISTS", so skip any ALTER whose column already exists.

-- ─── COLUMNS ────────────────────────────────────────────────────────────────

ALTER TABLE `portal_invoice_items`
    ADD COLUMN `device_id` VARCHAR(255) NULL,
    ADD COLUMN `hsn_sac` VARCHAR(50) NULL,
    ADD COLUMN `unit` VARCHAR(50) DEFAULT 'Piece';

-- Inward Inventory extensions (Attachments / Accessories support) + tax fields
ALTER TABLE `device_inventory`
    ADD COLUMN `unit_type` VARCHAR(50) NULL DEFAULT 'Piece',
    ADD COLUMN `quantity` DECIMAL(10,2) NOT NULL DEFAULT 1.00,
    ADD COLUMN `quantity_available` DECIMAL(10,2) NOT NULL DEFAULT 1.00,
    ADD COLUMN `item_type` VARCHAR(50) NULL DEFAULT 'device',
    ADD COLUMN `tax_type` ENUM('goods', 'service') DEFAULT 'goods',
    ADD COLUMN `hsn_code` VARCHAR(50) NULL,
    ADD COLUMN `sac_code` VARCHAR(50) NULL,
    ADD COLUMN `gst_rate` DECIMAL(5,2) DEFAULT 18.00,
    ADD COLUMN `is_taxable` TINYINT DEFAULT 1;

-- Inventory statuses incl. Refurbished, and the latest status remarks (each change is also kept in
-- device_inventory_history). Run on its own; it doesn't depend on the columns above.
ALTER TABLE `device_inventory`
    MODIFY COLUMN `status` ENUM('In Stock', 'Assigned', 'Defective', 'Refurbished') NOT NULL DEFAULT 'In Stock',
    ADD COLUMN `remarks` TEXT NULL;

ALTER TABLE `devices`
    ADD COLUMN `is_serialized` TINYINT(1) NOT NULL DEFAULT 1,
    ADD COLUMN `default_unit` VARCHAR(50) NULL DEFAULT 'Piece',
    ADD COLUMN `tax_type` ENUM('goods', 'service') DEFAULT 'goods',
    ADD COLUMN `hsn_code` VARCHAR(50) NULL,
    ADD COLUMN `sac_code` VARCHAR(50) NULL,
    ADD COLUMN `gst_rate` DECIMAL(5,2) DEFAULT 18.00,
    ADD COLUMN `is_taxable` TINYINT DEFAULT 1;

ALTER TABLE `subscription_plans`
    ADD COLUMN `tax_type` ENUM('goods', 'service') DEFAULT 'service',
    ADD COLUMN `hsn_code` VARCHAR(50) NULL,
    ADD COLUMN `sac_code` VARCHAR(50) DEFAULT '9983',
    ADD COLUMN `gst_rate` DECIMAL(5,2) DEFAULT 18.00,
    ADD COLUMN `is_taxable` TINYINT DEFAULT 1;

ALTER TABLE `portal_invoices`
    ADD COLUMN `source_proforma_id` VARCHAR(255) NULL;

-- Portal user who created the invoice/proforma (lets Project Coordinators see the proformas they created)
ALTER TABLE `portal_invoices`
    ADD COLUMN `created_by` VARCHAR(255) NULL,
    ADD INDEX `idx_created_by` (`created_by`);

-- Optional custom Terms & Conditions printed on the invoice PDF (NULL = template's default terms)
ALTER TABLE `portal_invoices`
    ADD COLUMN `terms_conditions` TEXT NULL;

-- Optional customer mobile number (10 digits, stored without +91), shown below the email on onboarding
ALTER TABLE `hexaennea_logistics_customers`
    ADD COLUMN `mobile_number` VARCHAR(15) NULL AFTER `email_address`;

-- Payment receipts: each received payment gets its own receipt (HX-1, HX-2, …), how it was paid,
-- the portal user who received it and a short note (e.g. "After Installation").
-- Payments recorded before this get their receipt number the first time their receipt is opened.
ALTER TABLE `received_payments`
    ADD COLUMN `receipt_number` VARCHAR(30) NULL,
    ADD COLUMN `payment_mode` ENUM('cash', 'upi', 'bank_transfer', 'cheque') NULL,
    ADD COLUMN `received_by` VARCHAR(36) NULL,
    ADD COLUMN `remarks` VARCHAR(255) NULL,
    ADD UNIQUE INDEX `uq_receipt_number` (`receipt_number`);

-- Whether the company seal is printed on the payment receipt ("Add company seal" in Record Payment; default yes)
ALTER TABLE `received_payments`
    ADD COLUMN `show_seal` TINYINT(1) NOT NULL DEFAULT 1;

-- One-time backfill of portal_invoice_items.device_id for older rows (matched by name).
-- Only needed right after the device_id column is first added.
UPDATE portal_invoice_items pii
JOIN devices d ON LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))
SET pii.device_id = d.id
WHERE pii.device_id IS NULL AND (LOWER(pii.item_type) = 'device' OR pii.item_type IS NULL);

UPDATE portal_invoice_items pii
JOIN subscription_plans sp ON LOWER(TRIM(pii.description)) = LOWER(TRIM(sp.plan_name))
SET pii.device_id = sp.id
WHERE pii.device_id IS NULL AND (LOWER(pii.item_type) = 'subscription' OR pii.item_type IS NULL);

-- ─── TABLES ─────────────────────────────────────────────────────────────────

-- Per-user "cleared" state, so clearing a shared notification only hides it for that user
CREATE TABLE IF NOT EXISTS `portal_notification_dismissals` (
    `notification_id` VARCHAR(255) NOT NULL,
    `user_id` VARCHAR(255) NOT NULL,
    `dismissed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`user_id`, `notification_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `subscription_entitlements` (
    `id` VARCHAR(255) NOT NULL PRIMARY KEY,
    `customer_id` VARCHAR(255) NOT NULL,
    `subscription_id` VARCHAR(255) NULL,
    `invoice_id` VARCHAR(255) NULL,
    `item_type` VARCHAR(100) NOT NULL DEFAULT 'device',
    `item_reference_id` VARCHAR(255) NULL,
    `item_name` VARCHAR(255) NULL,
    `total_quantity` DECIMAL(10,2) NOT NULL DEFAULT 1.00,
    `unit` VARCHAR(50) NOT NULL DEFAULT 'Piece',
    `starts_at` DATETIME NULL,
    `ends_at` DATETIME NULL,
    `status` ENUM('active', 'expired', 'cancelled') NOT NULL DEFAULT 'active',
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_cust_status` (`customer_id`, `status`),
    INDEX `idx_inv` (`invoice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `subscription_allocations` (
    `id` VARCHAR(255) NOT NULL PRIMARY KEY,
    `entitlement_id` VARCHAR(255) NOT NULL,
    `customer_id` VARCHAR(255) NOT NULL,
    `item_type` VARCHAR(100) NOT NULL DEFAULT 'device',
    `item_id` VARCHAR(255) NULL,
    `item_identifier` VARCHAR(255) NULL,
    `quantity` DECIMAL(10,2) NOT NULL DEFAULT 1.00,
    `unit` VARCHAR(50) NOT NULL DEFAULT 'Piece',
    `reference_type` VARCHAR(100) NULL,
    `reference_id` VARCHAR(255) NULL,
    `reference_name` VARCHAR(255) NULL,
    `allocated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `released_at` DATETIME NULL,
    `status` ENUM('active', 'released') NOT NULL DEFAULT 'active',
    `allocated_by` VARCHAR(255) NULL,
    `released_by` VARCHAR(255) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_entitlement` (`entitlement_id`),
    INDEX `idx_customer_status` (`customer_id`, `status`),
    INDEX `idx_item_id` (`item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- History of all device inventory status transitions (In Stock, Assigned, Defective, Refurbished)
CREATE TABLE IF NOT EXISTS `device_inventory_history` (
    `id` VARCHAR(36) NOT NULL PRIMARY KEY,
    `device_id` VARCHAR(255) NULL,
    `inventory_id` VARCHAR(255) NULL,
    `customer_id` VARCHAR(255) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `created_by` VARCHAR(255) NULL,
    `status` VARCHAR(50) NOT NULL,
    `remarks` TEXT NULL,
    `replaced_inventory_id` VARCHAR(255) NULL,
    INDEX `idx_history_inventory` (`inventory_id`),
    INDEX `idx_history_device` (`device_id`),
    INDEX `idx_history_status` (`status`),
    INDEX `idx_history_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- If the earlier `defective_devices` table was created, turn it into `device_inventory_history` instead
-- of running the CREATE above (keeps the rows already logged):
-- RENAME TABLE `defective_devices` TO `device_inventory_history`;
-- ALTER TABLE `device_inventory_history`
--     CHANGE COLUMN `device_inventory_id` `inventory_id` VARCHAR(255) NULL,
--     CHANGE COLUMN `date_added` `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
--     CHANGE COLUMN `reason` `remarks` TEXT NULL,
--     MODIFY COLUMN `status` VARCHAR(50) NOT NULL,
--     ADD COLUMN `customer_id` VARCHAR(255) NULL AFTER `inventory_id`,
--     ADD COLUMN `created_by` VARCHAR(255) NULL AFTER `created_at`,
--     ADD COLUMN `replaced_inventory_id` VARCHAR(255) NULL,
--     DROP COLUMN `device_name`, DROP COLUMN `imei_number`, DROP COLUMN `item_category`,
--     DROP COLUMN `customer_name`, DROP COLUMN `installed_date`, DROP COLUMN `removed_date`,
--     DROP INDEX `idx_inventory`, DROP INDEX `idx_date_added`,
--     ADD INDEX `idx_history_inventory` (`inventory_id`),
--     ADD INDEX `idx_history_device` (`device_id`),
--     ADD INDEX `idx_history_status` (`status`),
--     ADD INDEX `idx_history_created_at` (`created_at`);

-- ─── KITS / PACKAGES ────────────────────────────────────────────────────────
-- A kit is sold as one invoice line (e.g. "GPS Tracker") but is made of several catalog items
-- (e.g. Rover + Relay + SIM). The invoice prints only the kit's display name; the parts are kept
-- as their own invoice item rows (price 0, parent_item_id = the kit line) so stock, device
-- registration and quotas keep working per part. Run these once before using kits.

CREATE TABLE IF NOT EXISTS `device_kits` (
    `id` VARCHAR(255) NOT NULL,
    `name` VARCHAR(255) NOT NULL,             -- internal name, e.g. "Rover Kit"
    `display_name` VARCHAR(255) NOT NULL,     -- printed on the invoice, e.g. "GPS Tracker"
    `hsn_code` VARCHAR(50) NULL,
    `default_price` DECIMAL(12,2) NULL,       -- prefilled on the invoice line, editable there
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `created_by` VARCHAR(255) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NULL ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `device_kit_items` (
    `id` VARCHAR(255) NOT NULL,
    `kit_id` VARCHAR(255) NOT NULL,
    `device_id` VARCHAR(255) NOT NULL,        -- catalog item (devices.id)
    `quantity` INT NOT NULL DEFAULT 1,        -- units of this part in one kit
    `sort_order` INT NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    INDEX `idx_kit_items_kit` (`kit_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE `portal_invoice_items`
    ADD COLUMN `kit_id` VARCHAR(255) NULL,
    ADD COLUMN `parent_item_id` VARCHAR(255) NULL,
    ADD INDEX `idx_parent_item` (`parent_item_id`);

-- Kit line option: 1 = print the kit's parts (by category, with qty) as sub-rows under the kit line on the PDF.
-- Run this after the kits migration above.
ALTER TABLE `portal_invoice_items`
    ADD COLUMN `show_split_on_pdf` TINYINT(1) NOT NULL DEFAULT 0;

-- Device assignment links (one truck = one tracker + its parts):
--   sim_inventory_id   = the SIM's device_inventory row (the SIM is saved on the tracker's row)
--   parent_purchase_id = for a fuel sensor / relay / other part, the tracker's device_purchase row on the same truck
ALTER TABLE `device_purchase`
    ADD COLUMN `sim_inventory_id` VARCHAR(36) NULL,
    ADD COLUMN `parent_purchase_id` VARCHAR(36) NULL,
    ADD INDEX `idx_dp_parent_purchase` (`parent_purchase_id`);
