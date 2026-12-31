CREATE TABLE classes (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id INT NOT NULL,
    subject_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    term_name VARCHAR(60) NOT NULL DEFAULT '',
    join_code CHAR(6) NOT NULL UNIQUE,
    -- Khóa mã: lớp ngừng nhận yêu cầu mới.
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    FOREIGN KEY (teacher_id) REFERENCES users (id),
    FOREIGN KEY (subject_id) REFERENCES subjects (id)
);

CREATE TABLE class_requests (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    class_id INT NOT NULL,
    student_id INT NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    student_code VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'accepted',
            'rejected'
        )
    ),
    reason VARCHAR(200) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ NULL,
    -- Mỗi sinh viên một dòng cho mỗi lớp. Gửi lại thì cập nhật dòng cũ.
    UNIQUE (class_id, student_id),
    FOREIGN KEY (class_id) REFERENCES classes (id),
    FOREIGN KEY (student_id) REFERENCES users (id)
);

CREATE TABLE class_members (
    class_id INT NOT NULL,
    student_id INT NOT NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (class_id, student_id),
    FOREIGN KEY (class_id) REFERENCES classes (id),
    FOREIGN KEY (student_id) REFERENCES users (id)
);

CREATE TABLE class_posts (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    class_id INT NOT NULL,
    content VARCHAR(1000) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (class_id) REFERENCES classes (id)
);

CREATE TABLE study_materials (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_term_id INT NOT NULL,
    topic_id INT NOT NULL,
    owner_id INT NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    example VARCHAR(1000) NULL,
    read_minutes INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ NULL,
    FOREIGN KEY (course_term_id) REFERENCES course_terms (id),
    FOREIGN KEY (topic_id) REFERENCES topics (id),
    FOREIGN KEY (owner_id) REFERENCES users (id)
);

CREATE TABLE material_progress (
    user_id INT NOT NULL,
    material_id INT NOT NULL,
    completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, material_id),
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (material_id) REFERENCES study_materials (id)
);

CREATE TABLE class_materials (
    class_id INT NOT NULL,
    material_id INT NOT NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (class_id, material_id),
    FOREIGN KEY (class_id) REFERENCES classes (id),
    FOREIGN KEY (material_id) REFERENCES study_materials (id)
);

CREATE TABLE notifications (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INT NOT NULL,
    -- Ví dụ 'assignment-new:12'. Cùng một sự kiện thì cùng một khóa.
    event_key VARCHAR(100) NOT NULL,
    title VARCHAR(200) NOT NULL,
    link VARCHAR(200) NOT NULL,
    read_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, event_key),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

-- PostgreSQL không tự tạo chỉ mục cho khóa ngoại, nên thêm cho các cột hay dùng để tìm.
CREATE INDEX ON classes (teacher_id);

CREATE INDEX ON class_requests (student_id);

CREATE INDEX ON class_members (student_id);

CREATE INDEX ON class_posts (class_id);

CREATE INDEX ON study_materials (course_term_id);

CREATE INDEX ON study_materials (owner_id);