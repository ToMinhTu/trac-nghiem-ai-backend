-- Đánh giá sao cho đề ôn tập công khai. Mỗi người chấm một lần, chấm lại thì ghi đè.
CREATE TABLE set_ratings (
    set_id INT NOT NULL REFERENCES quiz_sets (id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (set_id, user_id)
);
