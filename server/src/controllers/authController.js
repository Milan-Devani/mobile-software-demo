import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../db/db.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { readPagination, paginateArray } from '../utils/pagination.js';
import { findLoginUser } from '../utils/demoAccounts.js';

export const login = async (req, res, next) => {
  try {
    const { email, password, rememberMe } = req.body;

    if (!email || !password) {
      throw new AppError('Please provide both email and password.', 400, 'AUTH_MISSING_CREDENTIALS');
    }

    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = await findLoginUser(db.users, cleanEmail);
    if (!user) {
      // Avoid revealing whether email exists
      throw new AppError('Invalid email or password.', 401, 'AUTH_INVALID_CREDENTIALS');
    }

    if (user.is_active === false || String(user.email || '').startsWith('deleted_')) {
      throw new AppError('Account is disabled or removed. Please contact administrator.', 403, 'AUTH_ACCOUNT_DISABLED');
    }

    const isMatch = Boolean(user.password_hash) && await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      throw new AppError('Invalid email or password.', 401, 'AUTH_INVALID_CREDENTIALS');
    }

    const tokenExpiry = rememberMe ? '30d' : (env.JWT_EXPIRES_IN || '7d');
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role_id: user.role_id,
        full_name: user.full_name,
      },
      env.JWT_SECRET,
      { expiresIn: tokenExpiry }
    );

    const { password_hash, ...safeUser } = user;

    res.json({
      success: true,
      message: 'Logged in successfully.',
      data: {
        token,
        user: safeUser,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getProfile = async (req, res, next) => {
  try {
    const user = await db.users.findById(req.user.id);
    if (!user) {
      throw new AppError('User profile not found.', 404, 'USER_NOT_FOUND');
    }
    const { password_hash, ...safeUser } = user;
    res.json({
      success: true,
      data: { user: safeUser },
    });
  } catch (err) {
    next(err);
  }
};

export const listUsers = async (req, res, next) => {
  try {
    const pagination = readPagination(req.query);
    const users = await db.users.list();
    // Apply visibility to both full and paginated lists.
    const visible = req.user?.role_id === 'developer' ? users : users.filter((u) => u.role_id !== 'developer');

    if (!pagination) {
      return res.json({
        success: true,
        data: { users: visible },
      });
    }

    const { search = '', role = 'ALL' } = req.query;
    const counts = visible.reduce((acc, u) => {
      acc[u.role_id] = (acc[u.role_id] || 0) + 1;
      return acc;
    }, { ALL: visible.length });

    const q = String(search).toLowerCase().trim();
    const filtered = visible.filter((u) => {
      const matchesSearch =
        !q ||
        (u.full_name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q);
      const matchesRole = !role || role === 'ALL' || u.role_id === role;
      return matchesSearch && matchesRole;
    });

    res.json({
      success: true,
      data: {
        users: paginateArray(filtered, pagination),
        total: filtered.length,
        counts,
        ...pagination,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createUser = async (req, res, next) => {
  try {
    const { email, password, full_name, role_id, phone } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!cleanEmail || !password || !full_name || !role_id) {
      throw new AppError('Missing required fields: email, password, full_name, role_id', 400, 'VALIDATION_ERROR');
    }

    if (!['admin', 'developer', 'technician', 'staff'].includes(role_id)) {
      throw new AppError('Invalid user role.', 400, 'VALIDATION_ERROR');
    }

    if (role_id === 'developer' && req.user?.role_id !== 'developer') {
      throw new AppError('Only developer accounts can create developer users.', 403, 'AUTH_FORBIDDEN');
    }

    const existing = await db.users.findByEmail(cleanEmail);
    if (existing) {
      throw new AppError('User with this email already exists.', 400, 'USER_ALREADY_EXISTS');
    }

    const password_hash = await bcrypt.hash(password, 10);
    const createdUser = await db.users.create({
      email: cleanEmail,
      password_hash,
      full_name: String(full_name).trim(),
      role_id,
      phone: phone ? String(phone).trim() : '',
      is_active: true,
    });

    const { password_hash: _ph, ...safeUser } = createdUser;

    res.status(201).json({
      success: true,
      message: 'User created successfully.',
      data: { user: safeUser },
    });
  } catch (err) {
    next(err);
  }
};

export const deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id === req.user.id) {
      throw new AppError('You cannot delete your own active account.', 400, 'CANNOT_DELETE_SELF');
    }
    const deleted = await db.users.delete(id, req.user.id, req.user.role_id);
    if (!deleted) {
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }
    res.json({
      success: true,
      message: 'User account removed successfully.',
    });
  } catch (err) {
    next(err);
  }
};

export const bulkDeleteUsers = async (req, res, next) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('No user IDs provided for bulk deletion.', 400, 'IDS_REQUIRED');
    }
    const nonSelfIds = ids.filter((id) => id && id !== req.user.id);
    if (nonSelfIds.length === 0) {
      throw new AppError('You cannot delete your own active account.', 400, 'CANNOT_DELETE_SELF');
    }
    const count = await db.users.bulkDelete(nonSelfIds, req.user.id, req.user.role_id);
    if (count === 0) {
      throw new AppError('No matching user accounts were removed.', 404, 'USER_NOT_FOUND');
    }
    res.json({
      success: true,
      message: `Successfully removed ${count} user account(s).`,
      data: { count },
    });
  } catch (err) {
    next(err);
  }
};
