import { stripAccents } from './common.js';

// Đọc yêu cầu trong khung chat mà không gọi AI (D7). Hiểu cả câu gõ không dấu.
// terms: các môn trong danh mục, [{ courseTermId, subjectName }], môn ưu tiên đứng trước.

const SCHOOL_SUBJECT =
    /\b(toan|ngu van|van|vat ly|vat li|ly|li|hoa hoc|hoa|sinh hoc|sinh|lich su|su|dia ly|dia li|dia|tieng anh|anh|tin hoc|tin|gdcd)\s*(lop\s*)?(1[0-2]|[1-9])\b(?!\s*cau)|\blop\s*(1[0-2]|[1-9])\b/;

const DIFFICULTIES = [
    ['mixed', /tr[oộ]n|nhi[eề]u m[uứ]c/],
    ['hard', /(?<!\p{L})kh[oó](?!\p{L})/u], // \b không dùng được với chữ có dấu
    ['medium', /trung b[iì]nh|v[uừ]a ph[aả]i/],
    ['easy', /dễ/],
];

const initialsOf = (name) => stripAccents(name).split(/[^a-z0-9]+/).filter(Boolean).map((word) => word[0]).join('');
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Tìm môn theo tên đầy đủ hoặc chữ cái đầu, ví dụ "cnpm". Trả { term, start, length }.
function findSubject(plain, terms) {
    const names = terms
        .map((term) => ({ term, name: stripAccents(term.subjectName) }))
        .sort((a, b) => b.name.length - a.name.length); // tên dài trước, để "lập trình web" không bị nhầm với "lập trình"
    for (const { term, name } of names) {
        const match = plain.match(new RegExp(`(?<![a-z0-9])${escapeRegex(name)}(?![a-z0-9])`));
        if (match) return { term, start: match.index, length: name.length };
    }
    for (const match of plain.matchAll(/[a-z0-9]{3,}/g)) {
        const term = terms.find((item) => initialsOf(item.subjectName) === match[0]);
        if (term) return { term, start: match.index, length: match[0].length };
    }
    return null;
}

function findDifficulty(text, plain) {
    const found = DIFFICULTIES.find(([, pattern]) => pattern.test(text));
    if (found) return found[0];
    // Gõ không dấu thì "de" có thể là "đề" hoặc "dễ". Chỉ hiểu là "dễ" khi đứng ngay sau chữ "cau".
    return text === plain && /\bcau (hoi )?de\b/.test(plain) ? 'easy' : null;
}

// Chủ đề đứng sau "về", "chương", "chủ đề" hoặc "phần". Lấy từ câu gốc để còn dấu.
function findTopic(text, plain) {
    const match = plain.match(/\b(?:ve )?(?:chuong|chu de|phan)\s+(.+)|\bve\s+(.+)/);
    if (!match) return null;
    const value = match[1] ?? match[2];
    const start = match.index + match[0].length - value.length;
    const end = value.search(/(^|\s)(mon|muc|do kho|hk\d?|hoc ki|hoc ky|cho|nhe|voi)(\s|$)|[,.;?!]/);
    const topic = text.slice(start, end === -1 ? undefined : start + end).trim();
    return topic ? topic[0].toUpperCase() + topic.slice(1, 100) : null;
}

const POSITION = '(?:lai )?cau (?:hoi )?(?:so )?(\\d+)\\b';
const EDITS = [
    ['replace', new RegExp(`\\b(?:doi|thay) ${POSITION}`)],
    ['remove', new RegExp(`\\b(?:bo|xoa) ${POSITION}`)],
    ['explain', new RegExp(`\\bgiai thich ${POSITION}`)],
];

// Trả { action, ... }. action: create, add, replace, remove, explain, harder, easier, topic, school, unknown.
export function parseCommand(input, terms) {
    const text = input.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
    const plain = stripAccents(text);

    for (const [action, pattern] of EDITS) {
        const match = plain.match(pattern);
        if (match) return { action, position: Number(match[1]) };
    }

    const subject = findSubject(plain, terms);
    if (!subject && SCHOOL_SUBJECT.test(plain)) return { action: 'school' };

    // Che tên môn bằng khoảng trắng, để "phần" trong "công nghệ phần mềm" không bị hiểu là tên phần.
    const hide = (value) =>
        subject ? value.slice(0, subject.start) + ' '.repeat(subject.length) + value.slice(subject.start + subject.length) : value;
    const topic = findTopic(hide(text), hide(plain));
    const difficulty = findDifficulty(hide(text), hide(plain));
    const countText = plain.match(/(\d+)\s*(?:cau|c)\b/)?.[1];
    const count = countText === undefined ? null : Math.max(1, Number(countText));

    if (/\bthem\b/.test(plain) && /\bcau\b/.test(plain)) return { action: 'add', count: count ?? 5, difficulty };
    if (/\bkho hon\b/.test(plain)) return { action: 'harder' };
    if (/\bde hon\b/.test(plain)) return { action: 'easier' };
    const isCreate = count !== null || subject !== null;
    if (isCreate) return { action: 'create', count, difficulty, topic, courseTermId: subject?.term.courseTermId ?? null };
    if (topic) return { action: 'topic', topic };
    return { action: 'unknown' };
}