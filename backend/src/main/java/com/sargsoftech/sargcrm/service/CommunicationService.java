package com.sargsoftech.sargcrm.service;

import com.sargsoftech.sargcrm.dto.CommunicationResponses;
import com.sargsoftech.sargcrm.dto.FeedUpdateRequest;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
public class CommunicationService {

    private static final String GENERAL_ID = "00000000-0000-0000-0000-000000000001";
    private static final ZoneId OFFICE_ZONE = ZoneId.of("Asia/Kolkata");

    private final JdbcTemplate jdbc;
    private final SimpMessagingTemplate messaging;
    private final PrivateAttachmentStorageService fileStorage;

    public CommunicationService(
            JdbcTemplate jdbc,
            SimpMessagingTemplate messaging,
            PrivateAttachmentStorageService fileStorage
    ) {
        this.jdbc = jdbc;
        this.messaging = messaging;
        this.fileStorage = fileStorage;
    }

    @Transactional
    public List<CommunicationResponses.Conversation> conversations(UserPrincipal actor) {
        jdbc.update("""
                INSERT IGNORE INTO conversation_members (conversation_id, user_id)
                SELECT ?, id FROM users WHERE active = TRUE
                """, GENERAL_ID);
        return jdbc.query("""
                SELECT c.id, c.name, c.kind, other_user.display_name AS other_name,
                       COUNT(DISTINCT CASE WHEN m.sender_id <> ? AND r.read_at IS NULL THEN m.id END) AS unread_count,
                       SUBSTRING_INDEX(GROUP_CONCAT(m.body ORDER BY m.sent_at DESC SEPARATOR '\\n'), '\\n', 1) AS last_message,
                       MAX(m.sent_at) AS last_message_at
                FROM conversation_members mine
                JOIN conversations c ON c.id = mine.conversation_id
                LEFT JOIN conversation_members other_member
                  ON c.kind = 'PRIVATE'
                 AND other_member.conversation_id = c.id AND other_member.user_id <> ?
                LEFT JOIN users other_user ON other_user.id = other_member.user_id
                LEFT JOIN messages m ON m.conversation_id = c.id
                LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id = ?
                WHERE mine.user_id = ?
                GROUP BY c.id, c.name, c.kind, other_user.display_name
                ORDER BY COALESCE(MAX(m.sent_at), c.updated_at) DESC
                """, (rs, row) -> new CommunicationResponses.Conversation(
                rs.getString("id"), rs.getString("name"), rs.getString("kind"),
                rs.getString("other_name"), rs.getLong("unread_count"),
                rs.getString("last_message"), instant(rs.getTimestamp("last_message_at"))
        ), actor.id(), actor.id(), actor.id(), actor.id());
    }

    @Transactional(readOnly = true)
    public List<CommunicationResponses.DirectoryUser> directory(UserPrincipal actor) {
        return jdbc.query("""
                SELECT id, display_name, role FROM users
                WHERE active = TRUE AND id <> ? ORDER BY display_name
                """, (rs, row) -> new CommunicationResponses.DirectoryUser(
                rs.getString("id"), rs.getString("display_name"), rs.getString("role")
        ), actor.id());
    }

    @Transactional
    public CommunicationResponses.Conversation openPrivate(String recipientId, UserPrincipal actor) {
        if (recipientId.equals(actor.id())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "A private conversation requires another participant");
        }
        String recipientName = jdbc.query("""
                        SELECT display_name FROM users WHERE id = ? AND active = TRUE
                        """, rs -> rs.next() ? rs.getString(1) : null, recipientId);
        if (recipientName == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Active recipient not found");
        }
        String pair = actor.id().compareTo(recipientId) < 0
                ? actor.id() + ":" + recipientId
                : recipientId + ":" + actor.id();
        String conversationId = jdbc.query("""
                SELECT id FROM conversations WHERE private_key = ?
                """, rs -> rs.next() ? rs.getString(1) : null, pair);
        if (conversationId == null) {
            conversationId = UUID.randomUUID().toString();
            jdbc.update("INSERT INTO conversations (id, kind, private_key) VALUES (?, 'PRIVATE', ?)",
                    conversationId, pair);
            jdbc.update("INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?), (?, ?)",
                    conversationId, actor.id(), conversationId, recipientId);
        }
        String selectedConversationId = conversationId;
        return conversations(actor).stream()
                .filter(conversation -> conversation.id().equals(selectedConversationId))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "Conversation could not be loaded"));
    }

    @Transactional
    public List<CommunicationResponses.Message> messages(String conversationId, UserPrincipal actor) {
        requireMember(conversationId, actor.id());
        jdbc.update("""
                UPDATE message_receipts r JOIN messages m ON m.id = r.message_id
                SET r.delivered_at = COALESCE(r.delivered_at, CURRENT_TIMESTAMP(6))
                WHERE r.user_id = ? AND m.conversation_id = ?
                """, actor.id(), conversationId);
        return jdbc.query("""
                SELECT m.id, m.conversation_id, m.sender_id, u.display_name, u.role AS sender_role,
                       m.body, m.sent_at,
                       r.delivered_at, r.read_at, a.id AS attachment_id,
                       a.original_filename, a.content_type AS attachment_type
                FROM messages m
                JOIN users u ON u.id = m.sender_id
                LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id = ?
                LEFT JOIN message_attachments a ON a.message_id = m.id
                WHERE m.conversation_id = ?
                ORDER BY m.sent_at
                """, (rs, row) -> new CommunicationResponses.Message(
                rs.getString("id"), rs.getString("conversation_id"), rs.getString("sender_id"),
                rs.getString("display_name"), rs.getString("sender_role"), rs.getString("body"),
                instant(rs.getTimestamp("sent_at")),
                instant(rs.getTimestamp("delivered_at")), instant(rs.getTimestamp("read_at")),
                rs.getString("attachment_id"), rs.getString("original_filename"), rs.getString("attachment_type")
        ), actor.id(), conversationId);
    }

    @Transactional
    public CommunicationResponses.MessagePage messagePage(
            String conversationId,
            Instant beforeSentAt,
            String beforeId,
            int limit,
            UserPrincipal actor
    ) {
        if (limit < 1 || limit > 100) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Message page size must be between 1 and 100");
        }
        if ((beforeSentAt == null) != (beforeId == null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Both message cursor fields must be provided together");
        }
        requireMember(conversationId, actor.id());
        jdbc.update("""
                UPDATE message_receipts r JOIN messages m ON m.id = r.message_id
                SET r.delivered_at = COALESCE(r.delivered_at, CURRENT_TIMESTAMP(6))
                WHERE r.user_id = ? AND m.conversation_id = ?
                """, actor.id(), conversationId);

        String cursorClause = beforeSentAt == null
                ? ""
                : " AND (m.sent_at < ? OR (m.sent_at = ? AND m.id < ?))";
        String sql = """
                SELECT m.id, m.conversation_id, m.sender_id, u.display_name, u.role AS sender_role,
                       m.body, m.sent_at, r.delivered_at, r.read_at, a.id AS attachment_id,
                       a.original_filename, a.content_type AS attachment_type
                FROM messages m
                JOIN users u ON u.id = m.sender_id
                LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id = ?
                LEFT JOIN message_attachments a ON a.message_id = m.id
                WHERE m.conversation_id = ?
                """ + cursorClause + """
                ORDER BY m.sent_at DESC, m.id DESC
                LIMIT ?
                """;
        List<Object> parameters = new ArrayList<>(List.of(actor.id(), conversationId));
        if (beforeSentAt != null) {
            parameters.add(Timestamp.from(beforeSentAt));
            parameters.add(Timestamp.from(beforeSentAt));
            parameters.add(beforeId);
        }
        parameters.add(limit + 1);
        List<CommunicationResponses.Message> newestFirst = jdbc.query(sql, (rs, row) ->
                new CommunicationResponses.Message(
                        rs.getString("id"), rs.getString("conversation_id"), rs.getString("sender_id"),
                        rs.getString("display_name"), rs.getString("sender_role"), rs.getString("body"),
                        instant(rs.getTimestamp("sent_at")), instant(rs.getTimestamp("delivered_at")),
                        instant(rs.getTimestamp("read_at")), rs.getString("attachment_id"),
                        rs.getString("original_filename"), rs.getString("attachment_type")
                ), parameters.toArray());

        boolean hasMore = newestFirst.size() > limit;
        if (hasMore) {
            newestFirst.remove(newestFirst.size() - 1);
        }
        java.util.Collections.reverse(newestFirst);
        CommunicationResponses.Message oldest = newestFirst.isEmpty() ? null : newestFirst.getFirst();
        return new CommunicationResponses.MessagePage(
                newestFirst, hasMore,
                hasMore && oldest != null ? oldest.sentAt() : null,
                hasMore && oldest != null ? oldest.id() : null
        );
    }

    @Transactional
    public CommunicationResponses.Message sendMessage(
            String conversationId,
            String body,
            MultipartFile attachment,
            UserPrincipal actor
    ) {
        requireMember(conversationId, actor.id());
        String cleanBody = body == null ? "" : body.trim();
        boolean hasAttachment = attachment != null && !attachment.isEmpty();
        if ((cleanBody.isEmpty() && !hasAttachment) || cleanBody.length() > 4000) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Message must contain 1 to 4000 characters");
        }
        if (cleanBody.isEmpty()) cleanBody = "Shared an attachment";
        String messageId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO messages (id, conversation_id, sender_id, body) VALUES (?, ?, ?, ?)",
                messageId, conversationId, actor.id(), cleanBody);
        if (attachment != null && !attachment.isEmpty()) {
            PrivateAttachmentStorageService.StoredFile stored = fileStorage.store(attachment);
            registerRollbackCleanup(stored.storedName());
            jdbc.update("""
                    INSERT INTO message_attachments
                        (id, message_id, stored_filename, original_filename, content_type, file_size)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """, UUID.randomUUID().toString(), messageId, stored.storedName(),
                    stored.originalName(), stored.contentType(), stored.size());
        }
        jdbc.update("""
                INSERT INTO message_receipts (message_id, user_id)
                SELECT ?, user_id FROM conversation_members
                WHERE conversation_id = ? AND user_id <> ?
                """, messageId, conversationId, actor.id());
        jdbc.update("""
                INSERT INTO notifications
                    (id, user_id, notification_type, title, body, link, sender_name, context_label)
                SELECT UUID(), cm.user_id, 'MESSAGE', 'New message', ?, '/messages', sender.display_name,
                       IF(c.kind = 'GENERAL', 'General Chat', 'Private Chat')
                FROM conversation_members cm
                JOIN conversations c ON c.id = cm.conversation_id
                JOIN users sender ON sender.id = ?
                WHERE cm.conversation_id = ? AND cm.user_id <> ?
                """, cleanBody, actor.id(), conversationId, actor.id());
        CommunicationResponses.Message message = jdbc.queryForObject("""
                SELECT m.id, m.conversation_id, m.sender_id, u.display_name, u.role AS sender_role,
                       m.body, m.sent_at,
                       NULL AS delivered_at, NULL AS read_at, a.id AS attachment_id,
                       a.original_filename, a.content_type AS attachment_type
                FROM messages m JOIN users u ON u.id = m.sender_id
                LEFT JOIN message_attachments a ON a.message_id = m.id WHERE m.id = ?
                """, (rs, row) -> new CommunicationResponses.Message(
                rs.getString("id"), rs.getString("conversation_id"), rs.getString("sender_id"),
                rs.getString("display_name"), rs.getString("sender_role"), rs.getString("body"),
                instant(rs.getTimestamp("sent_at")),
                null, null, rs.getString("attachment_id"), rs.getString("original_filename"),
                rs.getString("attachment_type")
        ), messageId);
        List<String> recipients = jdbc.queryForList("""
                SELECT u.username FROM conversation_members cm JOIN users u ON u.id = cm.user_id
                WHERE cm.conversation_id = ? AND cm.user_id <> ?
                """, String.class, conversationId, actor.id());
        publishAfterCommit(() -> {
            recipients.forEach(username -> {
                messaging.convertAndSendToUser(username, "/queue/messages", message);
                messaging.convertAndSendToUser(username, "/queue/notifications",
                        new CommunicationResponses.RealtimeEvent("UNREAD_CHANGED", null));
            });
        });
        return message;
    }

    @Transactional(readOnly = true)
    public AttachmentDownload downloadAttachment(String attachmentId, UserPrincipal actor) {
        AttachmentMetadata metadata = jdbc.query("""
                SELECT a.stored_filename, a.original_filename, a.content_type, m.conversation_id
                FROM message_attachments a
                JOIN messages m ON m.id = a.message_id
                WHERE a.id = ?
                """, rs -> rs.next() ? new AttachmentMetadata(
                rs.getString("stored_filename"), rs.getString("original_filename"),
                rs.getString("content_type"), rs.getString("conversation_id")) : null, attachmentId);
        if (metadata == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Message attachment not found");
        }
        requireMember(metadata.conversationId(), actor.id());
        return new AttachmentDownload(
                fileStorage.read(metadata.storedFilename()), metadata.originalFilename(), metadata.contentType());
    }

    @Transactional
    public void markRead(String messageId, UserPrincipal actor) {
        MessageAccess message = jdbc.query("""
                SELECT conversation_id, sender_id FROM messages WHERE id = ?
                """, rs -> rs.next()
                ? new MessageAccess(rs.getString("conversation_id"), rs.getString("sender_id"))
                : null, messageId);
        if (message == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Message not found");
        }
        requireMember(message.conversationId(), actor.id());
        if (message.senderId().equals(actor.id())) return;
        jdbc.update("""
                INSERT IGNORE INTO message_receipts (message_id, user_id) VALUES (?, ?)
                """, messageId, actor.id());
        int changed = jdbc.update("""
                UPDATE message_receipts SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP(6)),
                    delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP(6))
                WHERE message_id = ? AND user_id = ?
                """, messageId, actor.id());
        if (changed == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Message receipt not found");
        }
        publishAfterCommit(() -> messaging.convertAndSendToUser(actor.username(), "/queue/notifications",
                new CommunicationResponses.RealtimeEvent("UNREAD_CHANGED", null)));
    }

    @Transactional(readOnly = true)
    public List<CommunicationResponses.Notification> notifications(UserPrincipal actor) {
        return jdbc.query("""
                SELECT n.id, n.notification_type, n.title, n.body, n.sender_name,
                       n.context_label, n.link, n.created_at, n.read_at
                FROM notifications n
                WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 200
                """, (rs, row) -> new CommunicationResponses.Notification(
                rs.getString("id"), rs.getString("notification_type"), rs.getString("title"),
                rs.getString("body"), rs.getString("sender_name"), rs.getString("context_label"),
                rs.getString("link"), instant(rs.getTimestamp("created_at")), instant(rs.getTimestamp("read_at"))
        ), actor.id());
    }

    @Transactional
    public void markNotificationRead(String id, UserPrincipal actor) {
        if (jdbc.update("""
                UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP(6))
                WHERE id = ? AND user_id = ?
                """, id, actor.id()) == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Notification not found");
        }
        publishAfterCommit(() -> messaging.convertAndSendToUser(actor.username(), "/queue/notifications",
                new CommunicationResponses.RealtimeEvent("UNREAD_CHANGED", null)));
    }

    @Transactional
    public void markAllNotificationsRead(UserPrincipal actor) {
        jdbc.update("UPDATE notifications SET read_at = CURRENT_TIMESTAMP(6) WHERE user_id = ? AND read_at IS NULL",
                actor.id());
    }

    @Transactional
    public void notifyUser(String userId, String type, String title, String body, String link) {
        String notificationId = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO notifications (id, user_id, notification_type, title, body, link)
                VALUES (?, ?, ?, ?, ?, ?)
                """, notificationId, userId, type, title, body, link);
        String username = jdbc.query("""
                SELECT username FROM users WHERE id = ?
                """, rs -> rs.next() ? rs.getString(1) : null, userId);
        if (username == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Notification recipient not found");
        }
        publishAfterCommit(() -> messaging.convertAndSendToUser(username, "/queue/notifications",
                new CommunicationResponses.RealtimeEvent("UNREAD_CHANGED", null)));
    }

    @Transactional(readOnly = true)
    public CommunicationResponses.UnreadCounts unreadCounts(UserPrincipal actor) {
        Long messages = jdbc.queryForObject("""
                SELECT COUNT(*) FROM message_receipts WHERE user_id = ? AND read_at IS NULL
                """, Long.class, actor.id());
        Long notifications = jdbc.queryForObject("""
                SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL
                """, Long.class, actor.id());
        return new CommunicationResponses.UnreadCounts(messages == null ? 0 : messages,
                notifications == null ? 0 : notifications);
    }

    @Transactional(readOnly = true)
    public List<CommunicationResponses.FeedUpdate> feed() {
        return jdbc.query("""
                SELECT f.id, u.display_name, f.title, f.starts_at, f.place, f.description, f.created_at
                FROM feed_updates f JOIN users u ON u.id = f.author_id
                ORDER BY f.starts_at DESC LIMIT 200
                """, (rs, row) -> new CommunicationResponses.FeedUpdate(
                rs.getString("id"), rs.getString("display_name"), rs.getString("title"),
                LocalDateTime.ofInstant(instant(rs.getTimestamp("starts_at")), OFFICE_ZONE),
                rs.getString("place"), rs.getString("description"), instant(rs.getTimestamp("created_at"))
        ));
    }

    @Transactional
    public CommunicationResponses.FeedUpdate createFeed(FeedUpdateRequest request, UserPrincipal actor) {
        requireFeedManager(actor);
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO feed_updates (id, author_id, title, starts_at, place, description)
                VALUES (?, ?, ?, ?, ?, ?)
                """, id, actor.id(), request.title().trim(),
                Timestamp.from(request.startsAt().atZone(OFFICE_ZONE).toInstant()),
                request.place().trim(), request.description().trim());
        CommunicationResponses.FeedUpdate created = feed().stream().filter(item -> item.id().equals(id))
                .findFirst().orElseThrow();
        jdbc.update("""
                INSERT INTO notifications (id, user_id, notification_type, title, body, link)
                SELECT UUID(), id, 'FEED', ?, ?, '/'
                FROM users WHERE active = TRUE AND id <> ?
                """, created.title(), created.description(), actor.id());
        publishAfterCommit(() -> jdbc.queryForList("SELECT username FROM users WHERE active = TRUE", String.class)
                .forEach(username -> messaging.convertAndSendToUser(username, "/queue/feed", created)));
        return created;
    }

    @Transactional
    public void deleteFeed(String id, UserPrincipal actor) {
        requireFeedManager(actor);
        if (jdbc.update("DELETE FROM feed_updates WHERE id = ?", id) == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Feed update not found");
        }
        publishAfterCommit(() -> jdbc.queryForList("SELECT username FROM users WHERE active = TRUE", String.class)
                .forEach(username -> messaging.convertAndSendToUser(username, "/queue/feed",
                        new CommunicationResponses.RealtimeEvent("FEED_CHANGED", id))));
    }

    private void requireMember(String conversationId, String userId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?)
                """, Boolean.class, conversationId, userId))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You are not a member of this conversation");
        }
    }

    private void requireFeedManager(UserPrincipal actor) {
        if (!actor.role().equals(UserRole.ADMIN.name())
                && !actor.role().equals(UserRole.HR.name())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You may not manage feed updates");
        }
    }

    private void publishAfterCommit(Runnable action) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                action.run();
            }
        });
    }

    private void registerRollbackCleanup(String storedName) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    try {
                        fileStorage.delete(storedName);
                    } catch (IOException exception) {
                        throw new IllegalStateException("Could not remove a message attachment after rollback", exception);
                    }
                }
            }
        });
    }

    private Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }

    public record AttachmentDownload(byte[] content, String filename, String contentType) {
    }

    private record AttachmentMetadata(String storedFilename, String originalFilename, String contentType,
                                      String conversationId) {
    }

    private record MessageAccess(String conversationId, String senderId) {
    }
}
