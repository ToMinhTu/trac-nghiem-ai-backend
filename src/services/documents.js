import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { HttpError } from '../middleware/errors.js';

const MIN_LENGTH = 20;
const SCAN_HINT = 'Tệp không có chữ, có thể là bản scan. Hãy dán văn bản vào ô nhập';

const isPdf = (buffer) => buffer.subarray(0, 5).toString('latin1') === '%PDF-';
const isZip = (buffer) => buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])); // DOCX là một tệp ZIP

async function readPdf(buffer) {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
}

async function readDocx(buffer) {
    const { value } = await mammoth.extractRawText({ buffer });
    return value;
}

const clean = (text) => text.replaceAll('\0', '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

// Lấy phần chữ của tệp PDF hoặc DOCX (D1).
// ocr(buffer) là hàm đọc chữ bằng AI, chỉ được gọi khi PDF không có lớp chữ (bản scan).
export async function readDocument(buffer, { ocr } = {}) {
    if (!Buffer.isBuffer(buffer) || !(isPdf(buffer) || isZip(buffer))) throw new HttpError(400, 'Chỉ nhận tệp PDF hoặc DOCX');
    let text;
    try {
        text = clean(await (isPdf(buffer) ? readPdf(buffer) : readDocx(buffer)));
    } catch (err) {
        console.error('Không đọc được tài liệu:', err.message);
        throw new HttpError(400, 'Không đọc được tệp. Hãy dán văn bản vào ô nhập');
    }
    if (text.length < MIN_LENGTH && isPdf(buffer) && ocr) {
        text = clean(await ocr(buffer));
    }
    if (text.length < MIN_LENGTH) throw new HttpError(400, SCAN_HINT);
    return text;
}
