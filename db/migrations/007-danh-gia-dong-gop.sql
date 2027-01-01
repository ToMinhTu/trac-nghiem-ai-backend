CREATE TABLE set_ratings (
    set_id INT NOT NULL,
    user_id INT NOT NULL,
    stars SMALLINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (set_id, user_id),
    FOREIGN KEY (set_id) REFERENCES quiz_sets (id),
    FOREIGN KEY (user_id) REFERENCES users (id),
    CHECK (stars BETWEEN 1 AND 5)
);

CREATE TABLE set_comments (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    set_id INT NOT NULL,
    user_id INT NOT NULL,
    content VARCHAR(1000) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (set_id) REFERENCES quiz_sets (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE set_contributions (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    set_id INT NOT NULL,
    base_version_id INT NOT NULL,
    contributor_id INT NOT NULL,
    note VARCHAR(500) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'accepted',
            'partial',
            'rejected'
        )
    ),
    owner_reply VARCHAR(500) NOT NULL DEFAULT '',
    result_version_id INT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ NULL,
    FOREIGN KEY (set_id) REFERENCES quiz_sets (id),
    FOREIGN KEY (base_version_id) REFERENCES quiz_set_versions (id),
    FOREIGN KEY (contributor_id) REFERENCES users (id),
    FOREIGN KEY (result_version_id) REFERENCES quiz_set_versions (id)
);

CREATE TABLE contribution_changes (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contribution_id INT NOT NULL,
    -- Trống khi thêm câu mới.
    version_question_id INT NULL,
    type VARCHAR(20) NOT NULL CHECK (
        type IN ('add', 'edit', 'delete')
    ),
    old_snapshot JSONB NULL,
    new_snapshot JSONB NULL,
    final_snapshot JSONB NULL,
    decision VARCHAR(20) NOT NULL DEFAULT 'undecided' CHECK (
        decision IN (
            'undecided',
            'accepted',
            'rejected'
        )
    ),
    FOREIGN KEY (contribution_id) REFERENCES set_contributions (id),
    FOREIGN KEY (version_question_id) REFERENCES version_questions (id)
);

-- PostgreSQL không tự tạo chỉ mục cho khóa ngoại, nên thêm cho các cột hay dùng để tìm.
CREATE INDEX ON set_comments (set_id, id);

CREATE INDEX ON set_contributions (set_id);

CREATE INDEX ON set_contributions (contributor_id);

CREATE INDEX ON contribution_changes (contribution_id);