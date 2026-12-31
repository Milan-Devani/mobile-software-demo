import { stockBatch, inventoryIndex, variantFields } from '../services/partVariants.js';
import { db } from '../db/db.js';
import { AppError } from '../middleware/errorHandler.js';

export const getParts = async (req, res, next) => {
  try {
    const { category, search, lowStockOnly, startDate = '', endDate = '', limit = 50, offset = 0 } = req.query;
    const result = await db.parts.list({
      category,
      brand: req.query.brand,
      model: req.query.model,
      deviceBrand: req.query.deviceBrand,
      deviceModel: req.query.deviceModel,
      search,
      lowStockOnly: lowStockOnly === 'true',
      startDate,
      endDate,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
    });

    res.json({
      success: true,
      data: {
        parts: result.parts,
        total: result.total,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getPartById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const part = await db.parts.findById(id);
    if (!part) throw new AppError('Part not found.', 404, 'PART_NOT_FOUND');

    res.json({
      success: true,
      data: { part },
    });
  } catch (err) {
    next(err);
  }
};

export const createPart = async (req, res, next) => {
  try {
    const {
      name,
      brand,
      category,
      purchase_cost,
      selling_price,
      stock_quantity,
      minimum_stock,
      compatible_models,
      supplier,
      warranty,
      serial_number,
      imei,
    } = req.body;

    if (!name || selling_price === undefined) {
      throw new AppError('Part name and selling price are required.', 400, 'VALIDATION_ERROR');
    }

    const newPart = await db.parts.create({
      name,
      ...variantFields(req.body),
      ...(req.user.shop_id && { shop_id: req.user.shop_id }),
      brand: brand || '',
      category: category || 'Display',
      purchase_cost: purchase_cost || 0,
      selling_price: selling_price || 0,
      stock_quantity: stock_quantity || 0,
      minimum_stock: minimum_stock ?? 2,
      compatible_models: compatible_models || '',
      supplier: supplier || '',
      warranty: warranty || '15 Days',
      serial_number: serial_number || '',
      imei: imei || '',
    });

    res.status(201).json({
      success: true,
      message: 'Part added to inventory successfully.',
      data: { part: newPart },
    });
  } catch (err) {
    next(err);
  }
};

export const createStockBatch = async (req, res, next) => {
  try {
    const { parts } = await db.parts.list({ limit: 0 });
    const rows = stockBatch(req.body.parts, parts);
    if (req.user.shop_id) rows.forEach(row => { row.shop_id = req.user.shop_id; });
    const created = await db.parts.createMany(rows);
    res.status(201).json({ success: true, data: { count: created.length } });
  } catch (err) {
    next(err);
  }
};

export const stockHistory = async (req, res, next) => {
  try {
    const data = await db.parts.history(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

export const updatePart = async (req, res, next) => {
  try {
    const { id } = req.params;
    const existing = await db.parts.findById(id);
    if (!existing) throw new AppError('Part not found.', 404, 'PART_NOT_FOUND');

    const updated = await db.parts.update(id, { ...req.body, ...variantFields(req.body) }, req.user.id);
    res.json({
      success: true,
      message: 'Part updated successfully.',
      data: { part: updated },
    });
  } catch (err) {
    next(err);
  }
};

export const adjustStock = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { quantity_change, movement_type = 'ADJUSTMENT', reference_number = '', notes = '' } = req.body;

    const parsedQty = parseInt(quantity_change, 10);
    if (isNaN(parsedQty) || parsedQty === 0) {
      throw new AppError('Quantity change must be a non-zero integer.', 400, 'INVALID_QUANTITY');
    }

    const updatedPart = await db.parts.adjustStock({
      partId: id,
      quantityChange: parsedQty,
      movementType: movement_type,
      referenceNumber: reference_number,
      notes,
      userId: req.user.id,
    });

    res.json({
      success: true,
      message: `Stock adjusted. Current stock for "${updatedPart.name}": ${updatedPart.stock_quantity}.`,
      data: { part: updatedPart },
    });
  } catch (err) {
    next(err);
  }
};

export const deletePart = async (req, res, next) => {
  try {
    const { id } = req.params;
    const existing = await db.parts.findById(id);
    if (!existing) throw new AppError('Part not found.', 404, 'PART_NOT_FOUND');

    await db.parts.delete(id, req.user?.full_name || 'Staff');
    res.json({
      success: true,
      message: 'Part deleted successfully from catalog.',
    });
  } catch (err) {
    next(err);
  }
};

export const bulkDeleteParts = async (req, res, next) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new AppError('No part IDs provided for bulk deletion.', 400, 'IDS_REQUIRED');
    }
    const count = await db.parts.bulkDelete(ids, req.user?.full_name || 'Staff');
    res.json({
      success: true,
      message: `Successfully deleted ${count} part(s).`,
      data: { count },
    });
  } catch (err) {
    next(err);
  }
};

export const getCategories = async (req, res, next) => {
  try {
    const { limit, offset = 0, search = '' } = req.query;
    const [categories, partsRes] = await Promise.all([
      db.parts.getCategories(),
      db.parts.list({ limit: 0 }),
    ]);
    const allParts = partsRes.parts || [];

    const standardSet = new Set([
      'Screen / Display',
      'Display',
      'Battery',
      'Charging Port',
      'Camera',
      'Speaker',
      'Housing',
      'Motherboard',
      'Accessories',
      'Back Glass',
      'Touch Glass',
      'Flex Cable',
      'Tools & Consumables'
    ]);

    const totalsByCategory = new Map();
    for (const part of allParts) {
      const key = (part.category || '').toLowerCase();
      const totals = totalsByCategory.get(key) || { count: 0, stock: 0 };
      totals.count += 1;
      totals.stock += Number(part.stock_quantity ?? part.quantity) || 0;
      totalsByCategory.set(key, totals);
    }
    let details = categories.map((cat) => {
      const totals = totalsByCategory.get(cat.toLowerCase());
      return {
        name: cat,
        count: totals?.count || 0,
        total_stock: totals?.stock ?? 0,
        is_custom: !standardSet.has(cat),
      };
    });

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      details = details.filter((d) => (d.name || '').toLowerCase().includes(q));
    }

    const total = details.length;
    let paginatedDetails = details;
    if (limit !== undefined && limit !== null && limit !== '' && parseInt(limit, 10) > 0) {
      const l = parseInt(limit, 10);
      const o = parseInt(offset, 10) || 0;
      paginatedDetails = details.slice(o, o + l);
    }

    res.json({
      success: true,
      data: {
        categories,
        details: paginatedDetails,
        inventory: inventoryIndex(allParts),
        total,
        page: limit ? Math.floor((parseInt(offset, 10) || 0) / parseInt(limit, 10)) + 1 : 1,
        limit: limit ? parseInt(limit, 10) : total,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createCategory = async (req, res, next) => {
  try {
    const { name } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      throw new AppError('Category name is required.', 400, 'VALIDATION_ERROR');
    }
    const categories = await db.parts.addCategory(name.trim());
    res.status(201).json({
      success: true,
      message: `Category "${name.trim()}" created successfully.`,
      data: { category: name.trim(), categories },
    });
  } catch (err) {
    next(err);
  }
};

export const deleteCategory = async (req, res, next) => {
  try {
    const { name } = req.params;
    const cleanName = decodeURIComponent(name || '').trim();
    const categories = await db.parts.removeCategory(cleanName);
    res.json({
      success: true,
      message: `Category "${cleanName}" removed successfully.`,
      data: { categories },
    });
  } catch (err) {
    next(err);
  }
};

export const bulkDeleteCategories = async (req, res, next) => {
  try {
    const { names } = req.body;
    if (!Array.isArray(names) || names.length === 0) {
      throw new AppError('No category names provided for deletion.', 400, 'NAMES_REQUIRED');
    }
    const categories = await db.parts.bulkRemoveCategories(names);
    res.json({
      success: true,
      message: `Successfully deleted ${names.length} categor${names.length > 1 ? 'ies' : 'y'}.`,
      data: { categories },
    });
  } catch (err) {
    next(err);
  }
};
