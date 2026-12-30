-- Run by hand. Urgent invoices created by an admin wait here until a Super Admin approves or rejects them.
-- Only an approved one is saved in portal_invoices (its id is then kept in invoice_id).
CREATE TABLE `invoice_requests` (
  `id` CHAR(36) NOT NULL,
  `customer_id` VARCHAR(100) NOT NULL,
  `items` JSON NOT NULL COMMENT 'Invoice lines as entered by the admin',
  `gross_subtotal` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `item_discounts_total` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `cgst_percentage` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `sgst_percentage` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `estimated_completion_date` DATETIME NOT NULL,
  `note` VARCHAR(500) NULL COMMENT 'Why it is urgent',
  `status` VARCHAR(20) NOT NULL DEFAULT 'pending' COMMENT 'pending, approved, rejected',
  `requested_by` CHAR(36) NOT NULL COMMENT 'portal_users.id of the admin',
  `created_at` DATETIME NOT NULL,
  `reviewed_by` CHAR(36) NULL COMMENT 'portal_users.id of the Super Admin',
  `reviewed_at` DATETIME NULL,
  `reject_reason` VARCHAR(500) NULL,
  `invoice_id` VARCHAR(36) NULL COMMENT 'portal_invoices.id once approved',
  PRIMARY KEY (`id`),
  KEY `idx_invoice_requests_status` (`status`, `created_at`),
  KEY `idx_invoice_requests_requested_by` (`requested_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
