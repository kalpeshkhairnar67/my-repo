ALTER TABLE daily_reports
    ADD COLUMN created_by_id VARCHAR(36) NULL AFTER user_id;

UPDATE daily_reports
SET created_by_id = user_id
WHERE created_by_id IS NULL;

ALTER TABLE daily_reports
    MODIFY created_by_id VARCHAR(36) NOT NULL,
    ADD CONSTRAINT fk_daily_report_creator FOREIGN KEY (created_by_id) REFERENCES users (id);
