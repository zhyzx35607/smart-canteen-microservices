CREATE TABLE IF NOT EXISTS merchant_window_period (
    id BIGINT NOT NULL AUTO_INCREMENT,
    merchant_id BIGINT NOT NULL,
    day_of_week TINYINT NOT NULL,
    open_time TIME NOT NULL,
    close_time TIME NOT NULL,
    PRIMARY KEY (id),
    INDEX idx_window_period_merchant_day (merchant_id, day_of_week, open_time)
);

CREATE TABLE IF NOT EXISTS merchant_window_pause (
    merchant_id BIGINT NOT NULL,
    paused BOOLEAN NOT NULL DEFAULT FALSE,
    resume_at DATETIME DEFAULT NULL,
    pause_reason VARCHAR(200) DEFAULT NULL,
    PRIMARY KEY (merchant_id)
);
