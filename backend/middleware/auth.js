const crypto = require('crypto');
const jwt = require('jsonwebtoken');

let resolvedSecret = process.env.JWT_SECRET;

if (!resolvedSecret || resolvedSecret.trim().length < 16) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: JWT_SECRET environment variable must be set (at least 16 characters) in production.');
  }
  resolvedSecret = crypto.randomBytes(32).toString('hex');
  console.warn('⚠️ JWT_SECRET not set or too short. Using an ephemeral runtime secret for development.');
}

const SECRET_KEY = resolvedSecret;

/**
 * Middleware to verify JWT Bearer token on protected routes.
 */
function authenticateToken(getUserAuthState) {
  return async (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    const token = match[1];
    try {
      const payload = jwt.verify(token, SECRET_KEY);
      if (payload.purpose && payload.purpose !== 'session') {
        return res.status(401).json({ error: 'Invalid session token.' });
      }

      if (typeof getUserAuthState === 'function') {
        const authState = await getUserAuthState(payload.id);
        if (!authState || !authState.exists) {
          return res.status(401).json({ error: 'Account no longer exists. Please sign in again.' });
        }
        if (authState.passwordChangedAt && payload.iat) {
          const changedTimestampSec = Math.floor(new Date(authState.passwordChangedAt).getTime() / 1000);
          if (changedTimestampSec > payload.iat) {
            return res.status(401).json({ error: 'Session expired due to password change. Please sign in again.' });
          }
        }
      }

      req.user = payload;
      return next();
    } catch (err) {
      return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }
  };
}

/**
 * Middleware to enforce role-based access control.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied: insufficient permissions for this action.' });
    }
    return next();
  };
}

module.exports = {
  SECRET_KEY,
  authenticateToken,
  requireRole
};
