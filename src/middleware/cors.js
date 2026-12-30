import { config } from '../config.js';

// Cho phép trang web ở tên miền khác gọi API. Chỉ các địa chỉ trong CORS_ORIGIN được nhận.
export function cors(req, res, next) {
  const { origin } = req.headers;
  res.vary('Origin');
  if (origin && config.corsOrigins.includes(origin)) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
      'Access-Control-Expose-Headers': 'Content-Disposition', // để giao diện đọc được tên tệp tải về
      'Access-Control-Max-Age': '600',
    });
  }
  // Trình duyệt hỏi trước bằng OPTIONS, chưa cần xử lý gì thêm.
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}