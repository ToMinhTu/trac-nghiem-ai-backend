-- So sánh không phân biệt hoa thường nhưng có phân biệt dấu: "Hóa" trùng "hóa", khác "Hoa".
CREATE COLLATION vi_ci (
    provider = icu,
    locale = 'vi-u-ks-level2',
    deterministic = false
);

CREATE TABLE subjects (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) COLLATE vi_ci NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE topics (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject_id INT NOT NULL,
    name VARCHAR(100) COLLATE vi_ci NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (subject_id, name),
    FOREIGN KEY (subject_id) REFERENCES subjects (id)
);

CREATE TABLE majors (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    level VARCHAR(20) NOT NULL CHECK (
        level IN ('college', 'university')
    ),
    name VARCHAR(100) COLLATE vi_ci NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (level, name)
);

CREATE TABLE course_terms (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject_id INT NOT NULL,
    major_id INT NOT NULL,
    year_no SMALLINT NOT NULL,
    term_no SMALLINT NOT NULL,
    category VARCHAR(20) NOT NULL CHECK (
        category IN ('general', 'base', 'major')
    ),
    -- Mỗi môn nằm trong đúng một học kì của ngành (QT18).
    UNIQUE (subject_id, major_id),
    FOREIGN KEY (subject_id) REFERENCES subjects (id),
    FOREIGN KEY (major_id) REFERENCES majors (id),
    CHECK (term_no IN (1, 2))
);

CREATE TABLE users (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,
    password_hash VARCHAR(100) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (
        role IN ('teacher', 'student', 'admin')
    ),
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    -- Tăng lên 1 khi đổi mật khẩu, để mọi token cũ mất hiệu lực.
    token_version INT NOT NULL DEFAULT 0,
    email_verified_at TIMESTAMPTZ NULL,
    birth_year SMALLINT NULL,
    practice_code VARCHAR(20) NULL UNIQUE,
    student_code VARCHAR(20) NULL,
    level VARCHAR(20) NULL CHECK (
        level IN ('college', 'university')
    ),
    major_id INT NULL,
    study_year SMALLINT NULL,
    school VARCHAR(150) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (major_id) REFERENCES majors (id)
);

-- chỉ mục cho khóa ngoại.
CREATE INDEX ON course_terms (major_id, year_no, term_no);