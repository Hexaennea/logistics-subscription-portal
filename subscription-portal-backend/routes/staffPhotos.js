const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken } = require('../middleware/auth');
const { photosOf, canSavePhotos, setPhoto, storedFile } = require('../services/staffPhoto');
const { handleMulter, IMAGE_TYPES, PHOTO_EXTENSIONS } = require('../utils/uploads');

const router = express.Router();
const TECHNICIAN_ROLE = 'Technician';
const MAX_MB = 5;

const technicianOnly = (req, res, next) => (req.user.role === TECHNICIAN_ROLE
    ? next()
    : res.status(403).json({ message: 'Only technicians can add their photo here' }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } }).single('photo');
const receivePhoto = (req, res, next) => handleMulter(upload)(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: `The photo is too large. The limit is ${MAX_MB} MB.` });
    if (err instanceof multer.MulterError) return res.status(400).json({ message: 'Send one photo at a time' });
    next(err);
});
const route = (failed, work) => async (req, res) => {
    try {
        await work(req, res);
    } catch (err) {
        console.error(`${failed}:`, err.message);
        res.status(500).json({ message: failed });
    }
};
const COLUMN_MISSING = 'Photos cannot be saved yet: portal_users has no photo_file column';

// What the technician's Settings page shows about them
router.get('/me/profile', verifyToken, technicianOnly, route('Failed to load the profile', async (req, res) => {
    const [[user]] = await pool.query('SELECT created_at, is_online FROM `portal_users` WHERE id = ? LIMIT 1', [req.user.id]);
    const photo = (await photosOf([req.user.id])).get(req.user.id) || null;
    res.json({ photo, created_at: user?.created_at || null, is_online: Boolean(user?.is_online) });
}));

// ─── THE TECHNICIAN'S OWN PHOTO ──────────────────────────────────────────────
router.put('/me/photo', verifyToken, technicianOnly, receivePhoto, route('Failed to save the photo', async (req, res) => {
    if (!req.file) return res.status(400).json({ message: 'Choose a photo first' });
    if (!Object.hasOwn(IMAGE_TYPES, req.file.mimetype) || !IMAGE_TYPES[req.file.mimetype](req.file.buffer)) {
        return res.status(400).json({ message: 'The photo must be a JPG, PNG or WEBP image' });
    }
    if (!await canSavePhotos()) return res.status(409).json({ message: COLUMN_MISSING });
    const name = `${uuidv4()}.${PHOTO_EXTENSIONS[req.file.mimetype]}`;
    await storedFile(name).save(req.file.buffer, { metadata: { contentType: req.file.mimetype }, resumable: false });
    try {
        await setPhoto(req.user.id, name);
    } catch (err) {
        await storedFile(name).delete().catch(() => {});
        throw err;
    }
    res.json({ photo: name });
}));

router.delete('/me/photo', verifyToken, technicianOnly, route('Failed to remove the photo', async (req, res) => {
    if (await canSavePhotos()) await setPhoto(req.user.id, null);
    res.json({ photo: null });
}));

// ─── THE PHOTO ITSELF ────────────────────────────────────────────────────────
// For office staff, and for a technician only their own
router.get('/users/:id/photo', verifyToken, route('Failed to load the photo', async (req, res) => {
    if (req.user.role === TECHNICIAN_ROLE && String(req.user.id) !== req.params.id) {
        return res.status(403).json({ message: 'You cannot see this photo' });
    }
    const name = (await photosOf([req.params.id])).get(req.params.id);
    if (!name) return res.status(404).json({ message: 'No photo' });
    const [content] = await storedFile(name).download();
    const type = Object.keys(PHOTO_EXTENSIONS).find(key => name.endsWith(`.${PHOTO_EXTENSIONS[key]}`));
    res.set({ 'Content-Type': type || 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(content);
}));

module.exports = router;
