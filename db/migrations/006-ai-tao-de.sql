CREATE TABLE ai_quiz_sessions (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INT NOT NULL,
    -- web: D6, D7. makeup: đề ôn bù (D10).
    kind VARCHAR(20) NOT NULL DEFAULT 'web' CHECK (kind IN ('web', 'makeup')),
    -- Trống khi khung chat còn đang hỏi lại môn.
    course_term_id INT NULL,
    source_assignment_id INT NULL,
    topic VARCHAR(100) NULL,
    question_count INT NOT NULL DEFAULT 10,
    difficulty VARCHAR(20) NOT NULL DEFAULT 'mixed' CHECK (
        difficulty IN (
            'easy',
            'medium',
            'hard',
            'mixed'
        )
    ),
    status VARCHAR(20) NOT NULL CHECK (
        status IN (
            'running',
            'ready',
            'failed',
            'saved'
        )
    ),
    quiz_set_id INT NULL,
    -- Dữ liệu mẫu, không gọi Gemini.
    is_mock BOOLEAN NOT NULL DEFAULT FALSE,
    -- Khung gợi ý tìm kiếm của Google, phải hiện nguyên văn.
    search_html TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Lúc bắt đầu lần soạn gần nhất, để phát hiện yêu cầu bị treo khi backend khởi động lại.
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (course_term_id) REFERENCES course_terms (id),
    FOREIGN KEY (source_assignment_id) REFERENCES assignments (id),
    FOREIGN KEY (quiz_set_id) REFERENCES quiz_sets (id)
);

CREATE TABLE ai_quiz_messages (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id INT NOT NULL,
    sender VARCHAR(20) NOT NULL CHECK (
        sender IN ('user', 'assistant')
    ),
    content VARCHAR(2000) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (session_id) REFERENCES ai_quiz_sessions (id)
);

CREATE TABLE ai_quiz_sources (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id INT NOT NULL,
    url VARCHAR(1000) NOT NULL,
    title VARCHAR(300) NOT NULL,
    FOREIGN KEY (session_id) REFERENCES ai_quiz_sessions (id)
);

CREATE TABLE ai_quiz_questions (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id INT NOT NULL,
    source_id INT NULL,
    -- Có khi đề ôn bù lấy câu từ ngân hàng.
    question_id INT NULL,
    position INT NOT NULL,
    content JSONB NOT NULL,
    difficulty VARCHAR(20) NOT NULL CHECK (
        difficulty IN ('easy', 'medium', 'hard')
    ),
    source_checked BOOLEAN NOT NULL DEFAULT FALSE,
    is_approved BOOLEAN NOT NULL DEFAULT FALSE,
    FOREIGN KEY (session_id) REFERENCES ai_quiz_sessions (id),
    FOREIGN KEY (source_id) REFERENCES ai_quiz_sources (id),
    FOREIGN KEY (question_id) REFERENCES questions (id)
);

-- PostgreSQL không tự tạo chỉ mục cho khóa ngoại, nên thêm cho các cột hay dùng để tìm.
CREATE INDEX ON ai_quiz_sessions (user_id);

CREATE INDEX ON ai_quiz_messages (session_id);

CREATE INDEX ON ai_quiz_sources (session_id);

CREATE INDEX ON ai_quiz_questions (session_id);