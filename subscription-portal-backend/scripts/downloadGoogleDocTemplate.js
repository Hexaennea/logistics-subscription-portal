const path = require('path');
const fs = require('fs');
const { google } = require('googleapis');

const SERVICE_ACCOUNT_FILE = path.join(__dirname, '../serviceAccount.json');
const FRONT_PAGE_TEMPLATE_ID = '1i9evX4e4XjHcN292UzA-HAmSKykWGf8Gm-pX_56dpR8';

const keys = require(SERVICE_ACCOUNT_FILE);
const auth = new google.auth.GoogleAuth({
    credentials: keys,
    scopes: ['https://www.googleapis.com/auth/drive']
});

const drive = google.drive({ version: 'v3', auth });

async function downloadTemplate() {
    try {
        console.log("Downloading HTML template from Google Docs...");
        const res = await drive.files.export({
            fileId: FRONT_PAGE_TEMPLATE_ID,
            mimeType: 'text/html'
        }, { responseType: 'text' });

        const templatesDir = path.join(__dirname, '../templates');
        if (!fs.existsSync(templatesDir)) {
            fs.mkdirSync(templatesDir, { recursive: true });
        }

        const templatePath = path.join(templatesDir, 'invoiceTemplate.html');
        fs.writeFileSync(templatePath, res.data, 'utf8');
        console.log(`✅ Template saved to ${templatePath} (${res.data.length} bytes)`);
    } catch (err) {
        console.error("Error downloading template:", err.message);
    }
}

downloadTemplate();
