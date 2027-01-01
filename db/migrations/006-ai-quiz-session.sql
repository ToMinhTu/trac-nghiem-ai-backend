-- Phiên tạo đề bằng AI (trang AI tìm trên mạng và tạo đề). Câu hỏi lưu dạng JSON trong phiên.
CREATE TABLE ai_quiz_sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id INT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL CHECK (status IN ('running', 'ready', 'failed')),
    config JSONB NOT NULL,
    messages JSONB NOT NULL DEFAULT '[]'::jsonb,
    questions JSONB NOT NULL DEFAULT '[]'::jsonb,
    answers_visible BOOLEAN NOT NULL DEFAULT FALSE,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON ai_quiz_sessions (owner_id, status, updated_at);
