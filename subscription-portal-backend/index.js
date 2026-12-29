const app = require('./app');
require('dotenv').config();

// 1. Export as a Google Cloud Function HTTP handler
// Simply exporting the Express app is compatible with the Functions Framework
exports.subscriptionPortalApi = app;

// 2. Spin up a local server when run directly (node index.js)
if (require.main === module) {
    const PORT = process.env.PORT && String(process.env.PORT) !== '3000' ? process.env.PORT : 5001;
    const server = app.listen(PORT, () => {
        console.log(`=======================================================`);
        console.log(`🚀 Subscription Portal Backend running on http://localhost:${PORT}`);
        console.log(`📈 Health check available at: http://localhost:${PORT}/health`);
        if (require('./services/gpsSimulator').isOn()) console.log('🧪 GPS simulator is ON: the technician checklist uses test data');
        console.log(`=======================================================`);
    });

    // Handle graceful shutdowns
    process.on('SIGTERM', () => {
        console.log('SIGTERM signal received. Closing HTTP server...');
        server.close(() => {
            console.log('HTTP server closed.');
        });
    });
}
