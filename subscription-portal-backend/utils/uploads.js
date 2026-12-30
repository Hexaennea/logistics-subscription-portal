const { Readable } = require('stream');

// Helper to support Multer in Google Cloud Functions (where req.rawBody is pre-consumed)
const handleMulter = (multerMiddleware) => (req, res, next) => {
    if (req.rawBody && req.headers['content-type'] && req.headers['content-type'].includes('multipart/form-data')) {
        const stream = new Readable();
        stream.push(req.rawBody);
        stream.push(null);
        stream.headers = req.headers;
        stream.method = req.method;
        stream.url = req.url;

        multerMiddleware(stream, res, (err) => {
            if (err) return next(err);
            if (stream.file) req.file = stream.file;
            if (stream.files) req.files = stream.files;
            if (stream.body) req.body = { ...req.body, ...stream.body };
            next();
        });
    } else {
        multerMiddleware(req, res, next);
    }
};

// The file's own first bytes, since a name or type can say anything
const IMAGE_TYPES = {
    'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
    'image/png': (b) => b.subarray(1, 4).toString() === 'PNG',
    'image/webp': (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'
};
const PHOTO_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

module.exports = { handleMulter, IMAGE_TYPES, PHOTO_EXTENSIONS };
