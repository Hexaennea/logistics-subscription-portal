-- Run by hand. The photo a technician adds in their Settings (the name of the file in storage).
ALTER TABLE `portal_users`
  ADD COLUMN `photo_file` VARCHAR(100) NULL;
