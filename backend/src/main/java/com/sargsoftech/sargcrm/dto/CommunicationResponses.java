package com.sargsoftech.sargcrm.dto;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;

public final class CommunicationResponses {
    private CommunicationResponses() {
    }

    public record Conversation(String id, String name, String kind, String otherUserName,
                               long unreadCount, String lastMessage, Instant lastMessageAt) {
    }

    public record Message(String id, String conversationId, String senderId, String senderName,
                          String senderRole,
                          String body, Instant sentAt, Instant deliveredAt, Instant readAt,
                          String attachmentId, String attachmentName, String attachmentType) {
    }

    public record MessagePage(List<Message> messages, boolean hasMore,
                              Instant nextBeforeSentAt, String nextBeforeId) {
    }

    public record Notification(String id, String type, String title, String body,
                               String senderName, String contextLabel, String link,
                               Instant createdAt, Instant readAt) {
    }

    public record FeedUpdate(String id, String authorName, String title, LocalDateTime startsAt,
                             String place, String description, Instant createdAt) {
    }

    public record UnreadCounts(long messages, long notifications) {
    }

    public record DirectoryUser(String id, String displayName, String role) {
    }

    public record RealtimeEvent(String type, Object data) {
    }
}
