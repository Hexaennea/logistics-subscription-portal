const { Storage } = require('@google-cloud/storage');
const path = require('path');
const fs = require('fs');

// Try to use serviceAccount.json if it exists
const keyPath = path.join(__dirname, '..', 'serviceAccount.json');
const storageOptions = fs.existsSync(keyPath) ? { keyFilename: keyPath } : {};

const storage = new Storage(storageOptions);
const bucket = storage.bucket(process.env.GCP_BUCKET_NAME || 'hexigo-documents');

module.exports = {
    storage,
    bucket
};
