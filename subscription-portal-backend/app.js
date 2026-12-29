const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');

// Load routes
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const planRoutes = require('./routes/plans');
const customerRoutes = require('./routes/customers');
const purchaseRoutes = require('./routes/purchases');
const addonRoutes = require('./routes/addons');
const reportRoutes = require('./routes/reports');
const notificationRoutes = require('./routes/notifications');
const logRoutes = require('./routes/logs');
const customerUsersRoutes = require('./routes/customerUsers');
const deviceRoutes = require('./routes/devices');
const inventoryRoutes = require('./routes/inventory');
const invoicesRoutes = require('./routes/invoices');
const invoiceRequestsRoutes = require('./routes/invoiceRequests');
const paymentsRoutes = require('./routes/payments');
const deviceAppLoginsRoutes = require('./routes/deviceAppLogins');
const projectsRoutes = require('./routes/projects');
const { router: entitlementRoutes } = require('./routes/entitlements');
const kitRoutes = require('./routes/kits');

const app = express();

// Enable CORS with credentials support (cookies)
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    process.env.FRONTEND_URL || 'http://localhost:5173'
].filter(Boolean);

app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (like mobile apps or curl)
        if (!origin) return callback(null, true);
        if (allowedOrigins.indexOf(origin) !== -1 || origin.startsWith('http://localhost:')) {
            return callback(null, true);
        }
        return callback(null, true); // Allow all for convenience in this environment, but with credential header allowed
    },
    credentials: true
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Register API Route Handlers
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/plans', planRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/purchases', purchaseRoutes);
app.use('/api/addons', addonRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/customer-users', customerUsersRoutes);
const path = require('path');
app.use('/invoices', express.static(path.join(__dirname, 'public/invoices')));

app.use('/api/devices', deviceRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/invoices', invoicesRoutes);
app.use('/api/invoice-requests', invoiceRequestsRoutes);
app.use('/api/projects', projectsRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/device-app-logins', deviceAppLoginsRoutes);
app.use('/api/entitlements', entitlementRoutes);
app.use('/api/kits', kitRoutes);

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({ status: 'UP', timestamp: new Date().toISOString() });
});

// Fallback 404 Route
app.use((req, res, next) => {
    res.status(404).json({ message: `API route ${req.method} ${req.url} not found` });
});

// Global Error Handler
app.use((err, req, res, next) => {
    console.error("Global express error catch:", err);
    res.status(500).json({
        message: 'Internal Server Error',
        error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
});

module.exports = app;
