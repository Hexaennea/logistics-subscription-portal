const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { ADMIN_ROLE, roleName, savedNames } = require('../utils/roles');

const JWT_SECRET = process.env.JWT_SECRET_LOGISTICS || 'subscription-portal-default-secret-key-123456';

// Generates JWT token for portal user
function createToken(user) {
    return jwt.sign(
        {
            id: user.id,
            email: user.email,
            role: roleName(user.role),
            name: user.name
        },
        JWT_SECRET,
        { expiresIn: '30d' }
    );
}

// Short-lived cache of portal_users rows so every request doesn't pay a DB round trip.
// Cleared explicitly when a user's status/role/details change (see clearUserCache).
const userCache = {};
const USER_CACHE_TTL = 30 * 1000; // 30 seconds

function clearUserCache(userId) {
    if (userId) {
        delete userCache[userId];
    } else {
        Object.keys(userCache).forEach(k => delete userCache[k]);
    }
}

// Authentication Middleware to verify token and attach user object
async function verifyToken(req, res, next) {
    let token = null;

    // Check header
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.split('Bearer ')[1];
    }

    // Check cookies
    if (!token && req.cookies && req.cookies.portal_token) {
        token = req.cookies.portal_token;
    }

    if (!token) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        let decoded;
        try {
            decoded = jwt.verify(token, JWT_SECRET);
        } catch (jwtErr) {
            // Reject expired tokens — do not silently accept them
            if (jwtErr.name === 'TokenExpiredError') {
                return res.status(401).json({ message: 'Session expired. Please log in again.' });
            }
            // For other JWT errors (malformed, bad signature) also reject
            console.warn("⚠️ JWT verify failed:", jwtErr.message);
            return res.status(401).json({ message: 'Invalid session token' });
        }

        if (!decoded) {
            return res.status(401).json({ message: 'Invalid session token' });
        }

        const cached = userCache[decoded.id];
        if (cached && (Date.now() - cached.timestamp < USER_CACHE_TTL)) {
            if (!cached.user.is_active) {
                return res.status(403).json({ message: 'Your account has been deactivated' });
            }
            req.user = cached.user;
            return next();
        }

        // Check database to ensure user exists and is active
        // Use a tight timeout so a DB outage fails fast instead of blocking for 10s
        try {
            const [rows] = await pool.query(
                { sql: "SELECT id, email, name, role, is_active FROM `portal_users` WHERE id = ? LIMIT 1", timeout: 5000 },
                [decoded.id]
            );

            if (rows.length > 0) {
                const user = { ...rows[0], role: roleName(rows[0].role) };
                userCache[decoded.id] = { user, timestamp: Date.now() };
                if (!user.is_active) {
                    return res.status(403).json({ message: 'Your account has been deactivated' });
                }
                req.user = user;
                return next();
            }

            // User not found in DB — reject rather than silently proceeding
            return res.status(401).json({ message: 'User not found. Please log in again.' });
        } catch (dbErr) {
            // DB is temporarily unreachable — fall back to the verified JWT payload
            // (token was already cryptographically verified above, so this is safe)
            console.warn("⚠️ DB check failed during token verification (using JWT payload fallback):", dbErr.message);
            req.user = {
                id: decoded.id,
                email: decoded.email || 'user@example.com',
                name: decoded.name || decoded.email || 'User',
                role: roleName(decoded.role) || 'user',
                is_active: 1
            };
            return next();
        }
    } catch (err) {
        console.error("Token verification failed:", err.message);
        return res.status(401).json({ message: 'Invalid token' });
    }
}

// Memory cache for role permissions to reduce DB query load
const permissionsCache = {};
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes — reduces DB load during connection instability

// Function to clear cached permissions for a role (or all roles)
function clearPermissionsCache(role) {
    if (role) {
        delete permissionsCache[role];
    } else {
        Object.keys(permissionsCache).forEach(k => delete permissionsCache[k]);
    }
}

// Helper to fetch permissions of a specific role
async function getRolePermissions(role) {
    const now = Date.now();
    if (permissionsCache[role] && (now - permissionsCache[role].timestamp < CACHE_TTL)) {
        return permissionsCache[role].permissions;
    }

    try {
        const [rows] = await pool.query(
            "SELECT permissions FROM `portal_role_permissions` WHERE role IN (?) ORDER BY role LIMIT 1", // 'Admin' before its old name
            [savedNames(role)]
        );
        if (rows.length === 0) {
            return [];
        }
        
        let permissions = typeof rows[0].permissions === 'string' 
            ? JSON.parse(rows[0].permissions) 
            : rows[0].permissions;

        if (!Array.isArray(permissions)) permissions = [];

        // Ensure Support Team & Sales Admin include customer creation if they have customer view/edit permissions
        if (['Support Team', 'Sales Admin'].includes(role)) {
            if (!permissions.includes('customers.create')) {
                permissions.push('customers.create');
            }
        }

        // Admins can always invite Technician accounts (and only Technicians —
        // the role restriction is enforced in routes/auth.js) and onboard customers
        if (role === ADMIN_ROLE) {
            ['users.invite_technician', 'customers.view', 'customers.create'].forEach(perm => {
                if (!permissions.includes(perm)) permissions.push(perm);
            });
        }

        permissionsCache[role] = {
            permissions,
            timestamp: now
        };
        return permissionsCache[role].permissions;
    } catch (err) {
        console.error(`Failed to fetch permissions for role ${role}:`, err.message);
        // A DB hiccup must not look like "role has no permissions" (spurious 403s).
        // Serve the last known permissions if we have them, otherwise let the caller fail.
        if (permissionsCache[role]) {
            return permissionsCache[role].permissions;
        }
        throw err;
    }
}

// True when a permission list grants the permission: "*" (Super Admin), an exact match,
// or a module wildcard such as "plans.*" for "plans.view"
function permissionListGrants(userPermissions, requiredPermission) {
    if (userPermissions.includes('*')) return true;
    if (userPermissions.includes(requiredPermission)) return true;
    const mainModule = requiredPermission.split('.')[0];
    return userPermissions.includes(`${mainModule}.*`);
}

// Checks a permission for an already authenticated user (for rules inside a route handler)
async function userHasPermission(user, requiredPermission) {
    if (!user) return false;
    const userPermissions = await getRolePermissions(user.role);
    return permissionListGrants(userPermissions, requiredPermission);
}

// RBAC Middleware to check if user has a required permission.
// Pass an array to allow the request when the user has ANY of the listed permissions.
function requirePermission(requiredPermission) {
    const required = Array.isArray(requiredPermission) ? requiredPermission : [requiredPermission];
    return async (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: 'Unauthorized' });
        }

        const role = req.user.role;
        let userPermissions;
        try {
            userPermissions = await getRolePermissions(role);
        } catch (err) {
            return res.status(503).json({ message: 'Unable to verify permissions right now. Please try again.' });
        }

        if (required.some(perm => permissionListGrants(userPermissions, perm))) {
            return next();
        }

        return res.status(403).json({
            message: `Forbidden: You do not have permission to perform this action (${required.join(' or ')})`
        });
    };
}

module.exports = {
    createToken,
    verifyToken,
    requirePermission,
    userHasPermission,
    getRolePermissions,
    clearPermissionsCache,
    clearUserCache
};
