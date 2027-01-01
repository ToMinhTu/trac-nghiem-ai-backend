import { withTransaction } from '../db.js';
import { notify } from './notifications.js';

// Nhắc sinh viên bằng thông báo trên web (B6, G1). scope: 'class:4' hoặc 'assignment:12'.
// Người đã được nhắc trong 24 giờ qua thì bỏ qua. Trả về id những người vừa được nhắc.
export async function remind(userIds, { scope, title, link }) {
    if (userIds.length === 0) return [];
    return withTransaction(async (conn) => {
        // Khóa theo thứ tự id, để bấm Nhắc hai lần cùng lúc không gửi hai thông báo.
        await conn.query('SELECT id FROM users WHERE id = ANY($1) ORDER BY id FOR UPDATE', [userIds]);
        const { rows: recent } = await conn.query(
            `SELECT DISTINCT user_id AS "userId" FROM notifications
       WHERE user_id = ANY($1) AND event_key LIKE $2 AND created_at > NOW() - INTERVAL '24 hours'`,
            [userIds, `remind:${scope}:%`]
        );
        const skipped = new Set(recent.map((row) => row.userId));
        const targets = userIds.filter((id) => !skipped.has(id));
        await notify(conn, targets, { eventKey: `remind:${scope}:${new Date().toISOString()}`, title, link });
        return targets;
    });
}