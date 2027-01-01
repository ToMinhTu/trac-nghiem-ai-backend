// Lấy phần "file" từ yêu cầu multipart/form-data (không cần thư viện ngoài).
// Trả về Buffer nội dung tệp, hoặc null nếu không phải multipart hoặc không có phần file.
export function extractFilePart(body, contentType = '') {
    const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
    if (!match || !Buffer.isBuffer(body)) return null;
    const delimiter = Buffer.from(`--${match[1] ?? match[2]}`);
    const headerEnd = Buffer.from('\r\n\r\n');

    let start = body.indexOf(delimiter);
    while (start !== -1) {
        const next = body.indexOf(delimiter, start + delimiter.length);
        if (next === -1) break;
        // Phần nằm giữa hai dấu phân cách: "\r\n" + headers + "\r\n\r\n" + nội dung + "\r\n"
        const part = body.subarray(start + delimiter.length + 2, next - 2);
        const split = part.indexOf(headerEnd);
        if (split !== -1) {
            const headers = part.subarray(0, split).toString('utf8');
            if (/name="file"/i.test(headers)) return part.subarray(split + 4);
        }
        start = next;
    }
    return null;
}
