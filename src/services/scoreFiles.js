import ExcelJS from 'exceljs';

const STATUS_NAMES = {
    submitted: 'Đã nộp',
    auto: 'Tự nộp khi hết giờ',
    late_sync: 'Nộp bù khi có mạng',
    doing: 'Đang làm',
    not_started: 'Chưa làm',
    absent: 'Vắng',
};

const formatTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

// Excel coi ô bắt đầu bằng = là công thức khi mở tệp .csv. Tệp .xlsx lưu chữ là chữ, nên không cần thêm dấu nháy.
function addTable(sheet, headers, rows) {
    sheet.addRow([]);
    sheet.addRow(headers).font = { bold: true };
    for (const row of rows) sheet.addRow(row);
    sheet.columns.forEach((column, index) => {
        column.width = index === 1 ? 28 : 18;
    });
}

// Tệp điểm của một bài. results lấy từ getAssignmentResults, nên luôn khớp với trang.
export async function buildAssignmentFile({ className, title, opensAt, closesAt, kind }, results) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Bảng điểm');
    sheet.addRow([`Lớp: ${className}`]);
    sheet.addRow([`Bài: ${title}`]);
    sheet.addRow([`Thời gian: ${formatTime.format(opensAt)} đến ${formatTime.format(closesAt)}`]);
    const isPractice = kind === 'practice';
    addTable(
        sheet,
        ['Mã số sinh viên', 'Họ tên', 'Email', 'Điểm', 'Số câu đúng', 'Thời gian làm (phút)', 'Trạng thái', 'Giờ nộp', ...(isPractice ? ['Số lượt'] : [])],
        results.map((row) => [
            row.studentCode,
            row.fullName,
            row.email,
            row.score,
            row.correct === null ? null : `${row.correct}/${row.total}`,
            row.minutes,
            STATUS_NAMES[row.status],
            row.submittedAt && formatTime.format(row.submittedAt),
            ...(isPractice ? [row.attemptCount] : []),
        ])
    );
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

// Tệp tổng kết của lớp. summary lấy từ getClassSummary.
export async function buildClassFile(className, { tests, students }) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Tổng kết');
    sheet.addRow([`Lớp: ${className}`]);
    addTable(
        sheet,
        ['Mã số sinh viên', 'Họ tên', 'Email', ...tests.map((test) => test.title), 'Điểm trung bình'],
        students.map((student) => [
            student.studentCode,
            student.fullName,
            student.email,
            ...tests.map(({ id }) => {
                const item = student.scores[id];
                return item ? (item.score ?? STATUS_NAMES[item.status]) : null;
            }),
            student.average,
        ])
    );
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

// Ký tự không dùng được trong tên tệp được thay bằng khoảng trắng (G1).
export function toFileName(name, fallback) {
    const clean = (text) => text.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
    return `${clean((name ?? '').replace(/\.xlsx$/i, '')) || clean(fallback)}.xlsx`;
}