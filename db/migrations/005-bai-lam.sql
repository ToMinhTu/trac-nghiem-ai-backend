CREATE TABLE attempts (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Trống khi là lượt luyện câu sai.
    assignment_id INT NULL,
    version_id INT NULL,
    student_id INT NOT NULL,
    attempt_no INT NOT NULL,
    started_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NULL,
    submitted_at TIMESTAMPTZ NULL,
    -- manual: tự bấm nộp. auto: hệ thống nộp. late_sync: gửi bù sau khi mất mạng.
    submit_type VARCHAR(20) NULL CHECK (
        submit_type IN ('manual', 'auto', 'late_sync')
    ),
    answers_viewed_at TIMESTAMPTZ NULL,
    score DECIMAL(4, 2) NULL,
    UNIQUE (
        assignment_id,
        student_id,
        attempt_no
    ),
    FOREIGN KEY (assignment_id) REFERENCES assignments (id),
    FOREIGN KEY (version_id) REFERENCES quiz_set_versions (id),
    FOREIGN KEY (student_id) REFERENCES users (id)
);
-- Tác vụ nền tìm lượt chưa nộp đã hết giờ.
CREATE INDEX ON attempts (submitted_at, expires_at);

CREATE TABLE attempt_answers (
    attempt_id INT NOT NULL,
    version_question_id INT NOT NULL,
    position INT NOT NULL,
    option_order JSONB NOT NULL,
    selected JSONB NOT NULL,
    is_flagged BOOLEAN NOT NULL DEFAULT FALSE,
    is_correct BOOLEAN NULL,
    PRIMARY KEY (
        attempt_id,
        version_question_id
    ),
    FOREIGN KEY (attempt_id) REFERENCES attempts (id),
    FOREIGN KEY (version_question_id) REFERENCES version_questions (id)
);

CREATE TABLE ai_explanations (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version_question_id INT NOT NULL,
    -- Các lựa chọn đã chọn, xếp theo chữ cái, ví dụ 'b' hoặc 'a,c'. Bỏ trống câu thì là chuỗi rỗng.
    selected_key VARCHAR(20) NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    UNIQUE (
        version_question_id,
        selected_key
    ),
    FOREIGN KEY (version_question_id) REFERENCES version_questions (id)
);

-- PostgreSQL không tự tạo chỉ mục cho khóa ngoại, nên thêm cho các cột hay dùng để tìm.
CREATE INDEX ON attempts (student_id, submitted_at);

CREATE INDEX ON attempt_answers (version_question_id);