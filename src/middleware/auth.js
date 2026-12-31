import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { findSessionUser } from '../services/users.js';
import { HttpError } from './errors.js';

export function createToken({ id, role, tokenVersion }) {
    return jwt.sign({ id, role, tokenVersion }, config.jwtSecret, { expiresIn: '1d' });
}

function readToken(req) {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    try {
        return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
        throw new HttpError(401, 'Bạn cần đăng nhập');
    }
}

// Kiểm tra đăng nhập và vai trò, rồi gắn người dùng vào req.user.
// Đọc lại CSDL ở mỗi yêu cầu, để khóa tài khoản hoặc đổi mật khẩu có tác dụng ngay.
export function requireRole(...roles) {
    return async (req, res, next) => {
        const token = readToken(req);
        const user = await findSessionUser(token.id);
        if (!user || user.tokenVersion !== token.tokenVersion) {
            throw new HttpError(401, 'Phiên đăng nhập đã hết hiệu lực. Hãy đăng nhập lại');
        }
        if (user.isLocked) throw new HttpError(401, 'Tài khoản đã bị khóa. Hãy liên hệ quản trị viên');
        if (!roles.includes(user.role)) throw new HttpError(403, 'Bạn không có quyền dùng chức năng này');
        req.user = { id: user.id, role: user.role };
        next();
    };
}