CREATE TABLE auth_tokens (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INT NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('verify', 'reset')),
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ NULL,
    FOREIGN KEY (user_id) REFERENCES users (id)
);

--Tài khoản có từ trước không phải xác nhận email.
UPDATE users
SET
    email_verified_at = NOW()
WHERE
    email_verified_at IS NULL;