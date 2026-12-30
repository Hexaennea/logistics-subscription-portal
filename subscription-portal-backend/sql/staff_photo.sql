-- Run by hand. The photo a user adds to their own profile (the name of the file in storage).
ALTER TABLE `portal_users`
  ADD COLUMN `photo_file` VARCHAR(100) NULL;
