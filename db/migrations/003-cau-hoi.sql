CREATE TABLE questions (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id INT NOT NULL,
    topic_id INT NOT NULL,
    type VARCHAR(20) NOT NULL DEFAULT 'single' CHECK (
        type IN (
            'single',
            'multiple',
            'true_false'
        )
    ),
    content TEXT NOT NULL,
    image_path VARCHAR(200) NULL,
    difficulty VARCHAR(20) NOT NULL CHECK (
        difficulty IN ('easy', 'medium', 'hard')
    ),
    explanation VARCHAR(2000) NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'manual' CHECK (
        source IN (
            'manual',
            'ai',
            'ai_web',
            'import'
        )
    ),
    source_url VARCHAR(1000) NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Xóa kiểu ẩn: câu đã xóa vẫn còn trong các bộ đề cũ.
    deleted_at TIMESTAMPTZ NULL,
    FOREIGN KEY (owner_id) REFERENCES users (id),
    FOREIGN KEY (topic_id) REFERENCES topics (id)
);

CREATE TABLE question_options (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    question_id INT NOT NULL,
    content VARCHAR(500) NOT NULL,
    is_correct BOOLEAN NOT NULL,
    position SMALLINT NOT NULL,
    UNIQUE (question_id, position),
    FOREIGN KEY (question_id) REFERENCES questions (id)
);

-- Ảnh nằm trong CSDL vì ổ đĩa của Render bị xóa mỗi lần triển khai hoặc khởi động lại.
CREATE TABLE question_images (
    name CHAR(40) PRIMARY KEY,
    owner_id INT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (owner_id) REFERENCES users (id)
);

CREATE TABLE documents (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id INT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    text_content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (owner_id) REFERENCES users (id)
);

CREATE TABLE ai_usage (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INT NOT NULL,
    feature VARCHAR(20) NOT NULL CHECK (
        feature IN (
            'generate',
            'check',
            'explain',
            'suggest',
            'web_quiz',
            'check_set',
            'class_review',
            'makeup'
        )
    ),
    model VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'running' CHECK (
        status IN ('running', 'ok', 'error')
    ),
    input_tokens INT NOT NULL DEFAULT 0,
    output_tokens INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE INDEX ON ai_usage (user_id, created_at);

CREATE INDEX ON ai_usage (created_at);

CREATE TABLE settings (
    name VARCHAR(50) PRIMARY KEY,
    value VARCHAR(200) NOT NULL
);

INSERT INTO
    settings (name, value)
VALUES (
        'ai_daily_limit_teacher',
        '50'
    ),
    (
        'ai_daily_limit_student',
        '20'
    );

-- PostgreSQL không tự tạo chỉ mục cho khóa ngoại, nên thêm cho các cột hay dùng để tìm.
CREATE INDEX ON questions (owner_id, id);

CREATE INDEX ON questions (topic_id);