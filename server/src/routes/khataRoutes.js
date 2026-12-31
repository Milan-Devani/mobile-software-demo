import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireAdmin, requireAnyRole } from '../middleware/roleGuard.js';
import { resolveAuthorizedShop } from '../controllers/googleBusinessController.js';
import { khataTechnicians, loadKhata, saveKhata } from '../db/khataRepo.js';

const router = Router();
router.use(authenticateToken, requireAnyRole);
router.get('/', async (req, res, next) => {
  try {
    res
      .set('Cache-Control', 'no-store')
      .json({ success: true, data: await loadKhata(await resolveAuthorizedShop(req), req.user) });
  } catch (e) {
    next(e);
  }
});
router.get('/technicians', requireAdmin, async (req, res, next) => {
  try {
    const technicians = await khataTechnicians(await resolveAuthorizedShop(req));
    res.set('Cache-Control', 'no-store').json({ success: true, data: { technicians } });
  } catch (e) {
    next(e);
  }
});
router.post('/', async (req, res, next) => {
  try {
    const result = await saveKhata(await resolveAuthorizedShop(req), req.user, req.body);
    res.json({ success: true, data: result });
  } catch (e) {
    next(e);
  }
});
export default router;
