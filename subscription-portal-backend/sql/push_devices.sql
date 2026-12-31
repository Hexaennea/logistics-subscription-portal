-- Run by hand, once. The phones that get job notifications while the app is closed.
-- Adds one new table. No existing table or row is changed. Safe to run more than once.
CREATE TABLE IF NOT EXISTS `portal_push_devices` (
  `id`         CHAR(64)     NOT NULL,                           -- SHA-256 of the endpoint, so a phone is saved once
  `user_id`    VARCHAR(36)  NOT NULL,                           -- portal_users.id: who is signed in on the phone
  `endpoint`   TEXT         NOT NULL,                           -- the phone's address at Google, Apple, ...
  `p256dh`     VARCHAR(255) NOT NULL,                           -- the phone's keys: only it can read the message
  `auth`       VARCHAR(255) NOT NULL,
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_push_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
