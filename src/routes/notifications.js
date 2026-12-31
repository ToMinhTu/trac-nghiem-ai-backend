import { Router } from 'express';
import { z } from 'zod';
import { createFilter, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireRole('teacher', 'student', 'admin'));

notificationsRouter.get('/', async (req, res) => {
    const { rows: [{ unreadCount }] } = await pool.query(
        'SELECT COUNT(*) AS "unreadCount" FROM notifications WHERE user_id = $1 AND read_at IS NULL',
        [req.user.id]
    );
    const { rows } = await pool.query(
        `SELECT id, title, link, created_at AS "createdAt", read_at IS NOT NULL AS "isRead"
     FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 50`,
        [req.user.id]
    );
    res.json({ unreadCount, items: rows });
});

const readSchema = z.union([
    z.object({ all: z.literal(true) }),
    z.object({ ids: z.array(z.int().positive()).min(1).max(100) }),
]);

notificationsRouter.post('/read', async (req, res) => {
    const { ids } = readSchema.parse(req.body);
    // Luôn có user_id, để không ai đổi được thông báo của người khác.
    const filter = createFilter(['user_id = ?', req.user.id], ['id = ANY(?)', ids]);
    await pool.query(`UPDATE notifications SET read_at = NOW() WHERE read_at IS NULL AND ${filter.where()}`, filter.params);
    res.status(204).end();
});