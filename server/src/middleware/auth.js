import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../db/db.js';

export const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access denied. Authentication token is missing.',
      code: 'AUTH_TOKEN_MISSING',
    });
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    const user = await db.users.findAuthById(decoded.id);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User associated with this token does not exist.',
        code: 'AUTH_USER_NOT_FOUND',
      });
    }

    if (user.is_active === false || String(user.email || '').startsWith('deleted_')) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Please contact your administrator.',
        code: 'AUTH_ACCOUNT_DISABLED',
      });
    }

    req.user = {
      id: user.id,
      email: user.email,
      role_id: user.role_id,
      full_name: user.full_name,
      shop_id: user.shop_id || null,
    };

    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Your session has expired. Please sign in again.',
        code: 'AUTH_TOKEN_EXPIRED',
      });
    }

    return res.status(401).json({
      success: false,
      message: 'Invalid or malformed authentication token.',
      code: 'AUTH_INVALID_TOKEN',
    });
  }
};
