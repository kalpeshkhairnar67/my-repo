package com.sargsoftech.sargcrm;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sargsoftech.sargcrm.dto.CommunicationResponses;
import com.sargsoftech.sargcrm.dto.FeedUpdateRequest;
import com.sargsoftech.sargcrm.entity.UserAccount;
import com.sargsoftech.sargcrm.entity.UserRole;
import com.sargsoftech.sargcrm.exception.ApiException;
import com.sargsoftech.sargcrm.repository.UserAccountRepository;
import com.sargsoftech.sargcrm.security.JwtTokenService;
import com.sargsoftech.sargcrm.security.UserPrincipal;
import com.sargsoftech.sargcrm.service.CommunicationService;
import com.sargsoftech.sargcrm.service.PrivateAttachmentStorageService;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.converter.MappingJackson2MessageConverter;
import org.springframework.messaging.simp.stomp.StompFrameHandler;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.messaging.WebSocketStompClient;
import org.springframework.web.socket.WebSocketHttpHeaders;

import java.lang.reflect.Type;
import java.time.Instant;
import java.time.LocalDateTime;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.UUID;
import java.io.IOException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "app.cors-origins=http://localhost:5173"
)
class CommunicationIntegrationTest {

    @Autowired
    private CommunicationService communication;

    @Autowired
    private UserAccountRepository users;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private JwtTokenService tokens;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private PrivateAttachmentStorageService fileStorage;

    @LocalServerPort
    private int port;

    private UserAccount first;
    private UserAccount second;
    private UserAccount outsider;
    private UserAccount manager;
    private UserPrincipal firstPrincipal;
    private UserPrincipal secondPrincipal;
    private UserPrincipal outsiderPrincipal;

    @BeforeEach
    void setUp() {
        first = createUser(UserRole.TEAM_LEADER);
        second = createUser(UserRole.EMPLOYEE);
        outsider = createUser(UserRole.EMPLOYEE);
        manager = createUser(UserRole.HR);
        firstPrincipal = UserPrincipal.from(first);
        secondPrincipal = UserPrincipal.from(second);
        outsiderPrincipal = UserPrincipal.from(outsider);
    }

    @AfterEach
    void cleanUp() throws IOException {
        jdbc.update("DELETE FROM notifications WHERE user_id IN (?, ?, ?)",
                first.getId(), second.getId(), outsider.getId());
        jdbc.update("""
                DELETE r FROM message_receipts r JOIN messages m ON m.id = r.message_id
                JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
                WHERE cm.user_id IN (?, ?, ?)
                """, first.getId(), second.getId(), outsider.getId());
        var storedFiles = jdbc.queryForList("""
                SELECT a.stored_filename FROM message_attachments a
                JOIN messages m ON m.id = a.message_id
                JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
                WHERE cm.user_id IN (?, ?, ?)
                """, String.class, first.getId(), second.getId(), outsider.getId());
        for (String storedFile : storedFiles) fileStorage.delete(storedFile);
        jdbc.update("""
                DELETE FROM message_attachments WHERE message_id IN
                    (SELECT id FROM messages WHERE conversation_id IN
                        (SELECT conversation_id FROM conversation_members WHERE user_id IN (?, ?, ?)))
                """, first.getId(), second.getId(), outsider.getId());
        jdbc.update("""
                DELETE FROM messages WHERE conversation_id IN
                    (SELECT conversation_id FROM conversation_members WHERE user_id IN (?, ?, ?))
                """, first.getId(), second.getId(), outsider.getId());
        jdbc.update("DELETE FROM conversation_members WHERE user_id IN (?, ?, ?)",
                first.getId(), second.getId(), outsider.getId());
        jdbc.update("DELETE FROM conversation_members WHERE user_id = ?", manager.getId());
        jdbc.update("""
                DELETE FROM conversations WHERE kind = 'PRIVATE'
                  AND private_key LIKE CONCAT('%', ?, '%')
                """, first.getId());
        jdbc.update("DELETE FROM feed_updates WHERE author_id IN (?, ?, ?, ?)",
                first.getId(), second.getId(), outsider.getId(), manager.getId());
        jdbc.update("DELETE FROM notifications WHERE user_id = ?", manager.getId());
        users.deleteAllById(java.util.List.of(first.getId(), second.getId(), outsider.getId(), manager.getId()));
    }

    @Test
    void privateMessagesAreParticipantScopedAndTrackDeliveryReadAndUnread() {
        var conversation = communication.openPrivate(second.getId(), firstPrincipal);
        var sent = communication.sendMessage(conversation.id(), "Confidential update", null, firstPrincipal);

        assertThat(communication.unreadCounts(secondPrincipal).messages()).isEqualTo(1);
        communication.markRead(sent.id(), firstPrincipal);
        assertThat(communication.unreadCounts(secondPrincipal).messages()).isEqualTo(1);
        assertThatThrownBy(() -> communication.markRead(sent.id(), outsiderPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("not a member");
        assertThat(communication.notifications(secondPrincipal))
                .singleElement()
                .satisfies(notification -> {
                    assertThat(notification.senderName()).isEqualTo(first.getDisplayName());
                    assertThat(notification.contextLabel()).isEqualTo("Private Chat");
                });
        assertThatThrownBy(() -> communication.messages(conversation.id(), outsiderPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("not a member");

        var received = communication.messages(conversation.id(), secondPrincipal);
        assertThat(received).hasSize(1);
        assertThat(received.getFirst().senderRole()).isEqualTo(first.getRole().name());
        assertThat(received.getFirst().deliveredAt()).isNotNull();
        communication.markRead(sent.id(), secondPrincipal);

        assertThat(communication.messages(conversation.id(), secondPrincipal).getFirst().readAt()).isNotNull();
        assertThat(communication.unreadCounts(secondPrincipal).messages()).isZero();
    }

    @Test
    void teamLeaderCanExchangePrivateMessagesAndReceiveNotifications() {
        var conversation = communication.openPrivate(second.getId(), firstPrincipal);
        communication.sendMessage(conversation.id(), "Leader update", null, firstPrincipal);
        communication.sendMessage(conversation.id(), "Employee response", null, secondPrincipal);

        assertThat(communication.messages(conversation.id(), firstPrincipal))
                .extracting("body").containsExactly("Leader update", "Employee response");
        assertThat(communication.notifications(firstPrincipal))
                .anySatisfy(notification -> assertThat(notification.body()).isEqualTo("Employee response"));
    }

    @Test
    void messageHistoryUsesStableCursorPagesWithoutDuplicates() {
        var conversation = communication.openPrivate(second.getId(), firstPrincipal);
        Instant base = Instant.parse("2026-03-01T10:00:00Z");
        for (int index = 0; index < 5; index++) {
            var sent = communication.sendMessage(conversation.id(), "History " + index, null, firstPrincipal);
            jdbc.update("UPDATE messages SET sent_at = ? WHERE id = ?", Timestamp.from(base), sent.id());
        }

        var newestPage = communication.messagePage(conversation.id(), null, null, 2, secondPrincipal);
        assertThat(newestPage.hasMore()).isTrue();
        assertThat(newestPage.nextBeforeSentAt()).isEqualTo(base);

        var olderPage = communication.messagePage(
                conversation.id(), newestPage.nextBeforeSentAt(), newestPage.nextBeforeId(), 2, secondPrincipal);
        var oldestPage = communication.messagePage(
                conversation.id(), olderPage.nextBeforeSentAt(), olderPage.nextBeforeId(), 2, secondPrincipal);

        assertThat(olderPage.hasMore()).isTrue();
        assertThat(oldestPage.hasMore()).isFalse();
        var allBodies = new ArrayList<String>();
        allBodies.addAll(newestPage.messages().stream().map(CommunicationResponses.Message::body).toList());
        allBodies.addAll(olderPage.messages().stream().map(CommunicationResponses.Message::body).toList());
        allBodies.addAll(oldestPage.messages().stream().map(CommunicationResponses.Message::body).toList());
        assertThat(allBodies).containsExactlyInAnyOrder(
                "History 0", "History 1", "History 2", "History 3", "History 4");
        var allIds = new ArrayList<String>();
        allIds.addAll(newestPage.messages().stream().map(CommunicationResponses.Message::id).toList());
        allIds.addAll(olderPage.messages().stream().map(CommunicationResponses.Message::id).toList());
        allIds.addAll(oldestPage.messages().stream().map(CommunicationResponses.Message::id).toList());
        assertThat(allIds).doesNotHaveDuplicates();
        assertThatThrownBy(() -> communication.messagePage(conversation.id(), null, null, 2, outsiderPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("not a member");
        assertThatThrownBy(() -> communication.messagePage(
                conversation.id(), newestPage.nextBeforeSentAt(), null, 2, secondPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("cursor fields");
    }

    @Test
    void conversationsAlwaysExposeOnlyTheDatabaseGeneralChat() {
        for (int attempt = 0; attempt < 3; attempt++) {
            assertThat(communication.conversations(firstPrincipal))
                    .filteredOn(conversation -> conversation.kind().equals("GENERAL"))
                    .hasSize(1);
        }
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM conversations WHERE kind = 'GENERAL'", Long.class)).isEqualTo(1);
    }

    @Test
    void generalChatNotificationsIdentifyTheSenderAndChat() {
        communication.conversations(firstPrincipal);
        communication.sendMessage(
                "00000000-0000-0000-0000-000000000001",
                "Company update",
                null,
                firstPrincipal
        );

        assertThat(communication.notifications(secondPrincipal))
                .singleElement()
                .satisfies(notification -> {
                    assertThat(notification.senderName()).isEqualTo(first.getDisplayName());
                    assertThat(notification.contextLabel()).isEqualTo("General Chat");
                });
    }

    @Test
    void messageAttachmentsArePrivateAndValidatedBeforeStorage() {
        var conversation = communication.openPrivate(second.getId(), firstPrincipal);
        MockMultipartFile pdf = new MockMultipartFile(
                "attachment", "project-brief.pdf", "application/pdf",
                "%PDF-1.7\nbrief".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var sent = communication.sendMessage(conversation.id(), "Brief attached", pdf, firstPrincipal);

        assertThat(sent.attachmentName()).isEqualTo("project-brief.pdf");
        assertThat(communication.downloadAttachment(sent.attachmentId(), secondPrincipal).content())
                .startsWith("%PDF-1.7".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertThatThrownBy(() -> communication.downloadAttachment(sent.attachmentId(), outsiderPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("not a member");
        MockMultipartFile invalid = new MockMultipartFile(
                "attachment", "spoof.pdf", "application/pdf", "not a PDF".getBytes());
        assertThatThrownBy(() -> communication.sendMessage(conversation.id(), "", invalid, firstPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("does not match");
    }

    @Test
    void feedIsReadableByAllButOnlyManagersCanPublishOrRemove() {
        var created = communication.createFeed(
                new FeedUpdateRequest("Town hall", LocalDateTime.of(2026, 12, 31, 10, 0),
                        "Main office", "Quarterly update"),
                UserPrincipal.from(manager)
        );
        assertThat(communication.feed()).extracting("id").contains(created.id());
        assertThat(communication.notifications(firstPrincipal)).hasSize(1);
        assertThatThrownBy(() -> communication.deleteFeed(created.id(), firstPrincipal))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("may not manage");
    }

    @Test
    void livePrivateMessagesReachParticipantsButNotAnUnrelatedConnection() throws Exception {
        WebSocketStompClient stomp = new WebSocketStompClient(new StandardWebSocketClient());
        stomp.setMessageConverter(new MappingJackson2MessageConverter());
        StompSession recipientSession = connect(stomp, second);
        StompSession outsiderSession = connect(stomp, outsider);
        CompletableFuture<String> recipientEvent = subscribe(recipientSession);
        CompletableFuture<String> outsiderEvent = subscribe(outsiderSession);

        var conversation = communication.openPrivate(second.getId(), firstPrincipal);
        communication.sendMessage(conversation.id(), "Only for the recipient", null, firstPrincipal);

        assertThat(recipientEvent.get(5, TimeUnit.SECONDS)).isEqualTo("Only for the recipient");
        assertThatThrownBy(() -> outsiderEvent.get(300, TimeUnit.MILLISECONDS))
                .isInstanceOf(TimeoutException.class);
        recipientSession.disconnect();
        outsiderSession.disconnect();
        stomp.stop();
    }

    private StompSession connect(WebSocketStompClient client, UserAccount account) throws Exception {
        StompHeaders connectHeaders = new StompHeaders();
        connectHeaders.add("Authorization", "Bearer " + tokens.createAccessToken(account));
        WebSocketHttpHeaders handshakeHeaders = new WebSocketHttpHeaders();
        handshakeHeaders.setOrigin("http://localhost:5173");
        return client.connectAsync("ws://localhost:" + port + "/ws",
                        handshakeHeaders,
                        connectHeaders,
                        new StompSessionHandlerAdapter() { })
                .get(5, TimeUnit.SECONDS);
    }

    private CompletableFuture<String> subscribe(StompSession session) {
        CompletableFuture<String> received = new CompletableFuture<>();
        session.subscribe("/user/queue/messages", new StompFrameHandler() {
            @Override
            public Type getPayloadType(StompHeaders headers) {
                return byte[].class;
            }

            @Override
            public void handleFrame(StompHeaders headers, Object payload) {
                try {
                    received.complete(objectMapper.readTree((byte[]) payload).path("body").asText());
                } catch (Exception exception) {
                    received.completeExceptionally(exception);
                }
            }
        });
        return received;
    }

    private UserAccount createUser(UserRole role) {
        String unique = UUID.randomUUID().toString();
        return users.saveAndFlush(UserAccount.create("COM-" + unique.substring(0, 8),
                "communication-" + unique, "communication-" + unique + "@example.test",
                "Communication " + unique.substring(0, 5), "not-used-by-this-test", role, false));
    }

}
