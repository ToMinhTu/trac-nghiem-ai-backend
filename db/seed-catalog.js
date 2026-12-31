// Tạo môn, ngành và học kì. Chạy lại nhiều lần không tạo trùng.
import { insert, pool } from '../src/db.js';
import { GENERAL, MAJOR, YEARS } from './catalog-data.js';

const LEVELS = { cd: 'college', dh: 'university' };
const count = { subjects: 0, majors: 0, terms: 0 };

async function findOrCreate(table, columns) {
  const names = Object.keys(columns);
  const where = names.map((name, index) => `${name} = $${index + 1}`).join(' AND ');
  const { rows: [row] } = await pool.query(`SELECT id FROM ${table} WHERE ${where}`, Object.values(columns));
  if (row) return row.id;
  count[table] += 1;
  return insert(pool, table, columns);
}

async function addTerm({ subject, majorId, yearNo, termNo, category }) {
  const subjectId = await findOrCreate('subjects', { name: subject });
  const result = await pool.query(
    `INSERT INTO course_terms (subject_id, major_id, year_no, term_no, category)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [subjectId, majorId, yearNo, termNo, category]
  );
  count.terms += result.rowCount;
}

for (const [key, majors] of Object.entries(MAJOR)) {
  for (const [, name, baseSubjects, majorSubjects] of majors) {
    const majorId = await findOrCreate('majors', { level: LEVELS[key], name });
    const subjects = [
      ...(key === 'dh' ? GENERAL.map((subject) => ({ subject, category: 'general' })) : []),
      ...baseSubjects.map((subject) => ({ subject, category: 'base' })),
      ...majorSubjects.map((subject) => ({ subject, category: 'major' })),
    ];
    // Rải đều các môn vào các học kì, giống hàm slotOf trong bản mô phỏng.
    for (const [index, item] of subjects.entries()) {
      const slot = Math.floor((index * YEARS[key] * 2) / subjects.length);
      await addTerm({ ...item, majorId, yearNo: Math.floor(slot / 2) + 1, termNo: (slot % 2) + 1 });
    }
  }
}

console.log(`Đã thêm ${count.subjects} môn, ${count.majors} ngành, ${count.terms} học kì`);
await pool.end();