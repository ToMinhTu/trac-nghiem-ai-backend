import { insertMany } from '../db.js';

// Gửi một thông báo cho nhiều người. Gọi lại với cùng eventKey thì không tạo thêm (G4).
export async function notify(db, userIds, { eventKey, title, link }) {
    const rows = userIds.map((userId) => [userId, eventKey, title.slice(0, 200), link]);
    await insertMany(db, 'notifications', ['user_id', 'event_key', 'title', 'link'], rows, { skipDuplicates: true });
}