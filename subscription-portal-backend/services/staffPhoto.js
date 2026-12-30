// Photos of portal users: the file's name is in portal_users.photo_file, the file itself in the private bucket.
// The column is added by hand (sql/staff_photo.sql), so everything here also works on a database without it.
const pool = require('../config/db');
const { bucket } = require('./gcs');

const MISSING_COLUMN = 'ER_BAD_FIELD_ERROR';
const FOLDER = 'staff-photos';
const storedFile = (name) => bucket.file(`${FOLDER}/${name}`);

// { user id: photo name } of the users that have a photo
async function photosOf(userIds) {
    if (userIds.length === 0) return new Map();
    try {
        const [rows] = await pool.query('SELECT id, photo_file FROM `portal_users` WHERE id IN (?) AND photo_file IS NOT NULL', [userIds]);
        return new Map(rows.map(row => [row.id, row.photo_file]));
    } catch (err) {
        if (err.code !== MISSING_COLUMN) throw err;
        return new Map();
    }
}

// Adds photo to each user: the photo's name, which changes with every new photo (null when they have none)
async function withPhotos(users) {
    const photos = await photosOf(users.map(u => u.id));
    return users.map(user => ({ ...user, photo: photos.get(user.id) || null }));
}

async function canSavePhotos() {
    try {
        await pool.query('SELECT photo_file FROM `portal_users` LIMIT 0');
        return true;
    } catch (err) {
        if (err.code !== MISSING_COLUMN) throw err;
        return false;
    }
}

// Saves the new name (null removes the photo) and deletes the old file
async function setPhoto(userId, name) {
    const old = (await photosOf([userId])).get(userId);
    await pool.query('UPDATE `portal_users` SET photo_file = ? WHERE id = ?', [name, userId]);
    if (old) await storedFile(old).delete().catch(err => console.warn('Old staff photo not deleted:', err.message));
}

module.exports = { photosOf, withPhotos, canSavePhotos, setPhoto, storedFile };
