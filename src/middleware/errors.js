import { z, ZodError } from 'zod';

export class HttpError extends Error {
  // fields: lỗi của từng ô nhập, ví dụ { email: 'Email đã được sử dụng' }.
  // data: dữ liệu gửi kèm, ví dụ { warnings: [...] }.
  constructor(status, message, fields, data) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.data = data;
  }
}

const TYPE_NAMES = { string: 'chuỗi', number: 'số', int: 'số nguyên', array: 'danh sách', object: 'đối tượng' };
const UNITS = { string: ' ký tự', array: ' phần tử' };

// Thông báo tiếng Việt cho mọi lỗi Zod. Thông báo ghi riêng trong từng schema vẫn được ưu tiên.
function toVietnamese(issue) {
  const unit = UNITS[issue.origin] ?? '';
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined || issue.input === null) return 'Không được để trống';
      return `Phải là ${TYPE_NAMES[issue.expected] ?? 'kiểu dữ liệu khác'}`;
    case 'invalid_value':
      if (issue.input === undefined) return 'Không được để trống';
      return `Phải là một trong các giá trị: ${issue.values.join(', ')}`;
    case 'too_small':
      if (issue.origin === 'string' && issue.minimum === 1) return 'Không được để trống';
      return issue.inclusive ? `Tối thiểu ${issue.minimum}${unit}` : `Phải lớn hơn ${issue.minimum}${unit}`;
    case 'too_big':
      return issue.inclusive ? `Tối đa ${issue.maximum}${unit}` : `Phải nhỏ hơn ${issue.maximum}${unit}`;
    default:
      return 'Giá trị không đúng';
  }
}

z.config({ localeError: toVietnamese });

// Lỗi do Express báo khi đọc yêu cầu. Thông báo gốc là tiếng Anh nên không gửi cho người dùng.
function requestErrorMessage(err) {
  if (err.type === 'entity.parse.failed') return 'Dữ liệu gửi lên không phải JSON hợp lệ';
  if (err.type === 'entity.too.large') return 'Dữ liệu gửi lên quá lớn';
  return 'Yêu cầu không hợp lệ';
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof ZodError) {
    const { path, message } = err.issues[0];
    const field = path.length ? ` (${path.join('.')})` : '';
    // Mỗi ô chỉ giữ lỗi đầu tiên.
    const fields = {};
    for (const issue of err.issues) fields[issue.path.join('.')] ??= issue.message;
    return res.status(400).json({ message: `Dữ liệu không hợp lệ${field}: ${message}`, fields });
  }
  if (err instanceof HttpError) {
    if (err.status >= 500) console.error(err);
    return res.status(err.status).json({ message: err.message, fields: err.fields, ...err.data });
  }
  const status = err.status ?? 500;
  if (status < 500) return res.status(status).json({ message: requestErrorMessage(err) });
  console.error(err);
  res.status(status).json({ message: 'Lỗi máy chủ' });
}