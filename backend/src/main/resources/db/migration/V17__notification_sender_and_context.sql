ALTER TABLE notifications
    ADD COLUMN sender_name VARCHAR(180) NULL,
    ADD COLUMN context_label VARCHAR(80) NULL;
