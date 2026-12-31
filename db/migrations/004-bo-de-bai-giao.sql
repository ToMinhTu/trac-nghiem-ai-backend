CREATE TABLE quiz_sets (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id INT NOT NULL,
    subject_id INT NOT NULL,
    course_term_id INT NULL,
    kind VARCHAR(20) NOT NULL CHECK (
        kind IN (
            'test',
            'practice',
            'ai_practice'
        )
    ),
    title VARCHAR(200) NOT NULL,
    description VARCHAR(1000) NOT NULL DEFAULT '',
    current_version_id INT NULL,
    copied_from_set_id INT NULL,
    deleted_at TIMESTAMPTZ NULL,
    FOREIGN KEY (owner_id) REFERENCES users (id),
    FOREIGN KEY (subject_id) REFERENCES subjects (id),
    FOREIGN KEY (course_term_id) REFERENCES course_terms (id),
    FOREIGN KEY (copied_from_set_id) REFERENCES quiz_sets (id),
    CHECK (
        kind <> 'practice'
        OR course_term_id IS NOT NULL
    )
);

CREATE TABLE quiz_set_versions (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    set_id INT NOT NULL,
    version_no INT NOT NULL,
    note VARCHAR(200) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (set_id, version_no),
    FOREIGN KEY (set_id) REFERENCES quiz_sets (id)
);

-- Hai bảng trỏ vào nhau, nên khóa ngoại này phải thêm sau.
ALTER TABLE quiz_sets
ADD FOREIGN KEY (current_version_id) REFERENCES quiz_set_versions (id);

CREATE TABLE version_questions (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version_id INT NOT NULL,
    question_id INT NULL,
    position INT NOT NULL,
    snapshot JSONB NOT NULL,
    UNIQUE (version_id, position),
    FOREIGN KEY (version_id) REFERENCES quiz_set_versions (id),
    FOREIGN KEY (question_id) REFERENCES questions (id)
);

CREATE TABLE quiz_set_shares (
    set_id INT NOT NULL,
    teacher_id INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (set_id, teacher_id),
    FOREIGN KEY (set_id) REFERENCES quiz_sets (id),
    FOREIGN KEY (teacher_id) REFERENCES users (id)
);

CREATE TABLE assignments (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version_id INT NOT NULL,
    -- Chỉ có ở đề ôn tập công khai và đề AI cá nhân.
    practice_set_id INT NULL UNIQUE,
    teacher_id INT NULL,
    class_id INT NULL,
    title VARCHAR(200) NOT NULL,
    kind VARCHAR(20) NOT NULL CHECK (
        kind IN (
            'test',
            'practice',
            'ai_practice'
        )
    ),
    opens_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closes_at TIMESTAMPTZ NULL,
    duration_minutes INT NOT NULL,
    shuffle_questions BOOLEAN NOT NULL DEFAULT FALSE,
    shuffle_options BOOLEAN NOT NULL DEFAULT FALSE,
    result_release VARCHAR(20) NOT NULL DEFAULT 'close' CHECK (
        result_release IN ('submit', 'close')
    ),
    send_reminder BOOLEAN NOT NULL DEFAULT FALSE,
    canceled_at TIMESTAMPTZ NULL,
    FOREIGN KEY (version_id) REFERENCES quiz_set_versions (id),
    FOREIGN KEY (practice_set_id) REFERENCES quiz_sets (id),
    FOREIGN KEY (teacher_id) REFERENCES users (id),
    FOREIGN KEY (class_id) REFERENCES classes (id),
    -- Bài giao cho lớp phải có lớp và giờ đóng. Đề ôn tập công khai có practice_set_id thay cho hai cột này.
    CHECK (
        kind <> 'test'
        OR (
            class_id IS NOT NULL
            AND closes_at IS NOT NULL
        )
    ),
    CHECK (
        kind <> 'practice'
        OR practice_set_id IS NOT NULL
        OR (
            class_id IS NOT NULL
            AND closes_at IS NOT NULL
        )
    )
);

CREATE TABLE assignment_emails (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    assignment_id INT NOT NULL,
    student_id INT NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (
        type IN (
            'reminder',
            'changed',
            'canceled'
        )
    ),
    -- Ví dụ 'reminder:2027-01-05T01:00:00.000Z'. Một lịch mở bài chỉ có một thư nhắc.
    event_key VARCHAR(60) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'sent',
            'failed',
            'skipped'
        )
    ),
    send_at TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ NULL,
    retry_count SMALLINT NOT NULL DEFAULT 0,
    error VARCHAR(300) NULL,
    UNIQUE (
        assignment_id,
        student_id,
        event_key
    ),
    FOREIGN KEY (assignment_id) REFERENCES assignments (id),
    FOREIGN KEY (student_id) REFERENCES users (id)
);
-- Tác vụ nền tìm thư đến giờ gửi.
CREATE INDEX ON assignment_emails (status, send_at);

CREATE TABLE ai_reviews (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind VARCHAR(20) NOT NULL CHECK (
        kind IN ('set_check', 'class_review')
    ),
    user_id INT NOT NULL,
    version_id INT NULL,
    assignment_id INT NULL,
    result JSONB NOT NULL,
    submitted_count INT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (version_id) REFERENCES quiz_set_versions (id),
    FOREIGN KEY (assignment_id) REFERENCES assignments (id),
    CHECK (
        (kind = 'set_check') = (version_id IS NOT NULL)
    ),
    CHECK (
        (kind = 'class_review') = (assignment_id IS NOT NULL)
    )
);

-- PostgreSQL không tự tạo chỉ mục cho khóa ngoại, nên thêm cho các cột hay dùng để tìm.
CREATE INDEX ON quiz_sets (owner_id);

CREATE INDEX ON quiz_sets (course_term_id);

CREATE INDEX ON version_questions (question_id);

CREATE INDEX ON assignments (class_id);

CREATE INDEX ON assignments (teacher_id);

CREATE INDEX ON assignments (version_id);

CREATE INDEX ON ai_reviews (version_id);

CREATE INDEX ON ai_reviews (assignment_id);