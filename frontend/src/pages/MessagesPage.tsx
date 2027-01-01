import { Client } from '@stomp/stompjs';
import { Paperclip, Send } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, webSocketUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState, UploadProgress } from '../components/StatusState';
import type { ChatMessage, ConversationSummary, DirectoryUser } from '../types';

const messageDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
});
const messageTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
});

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => byId.set(message.id, message));
  return [...byId.values()].sort((first, second) =>
    first.sentAt.localeCompare(second.sentAt) || first.id.localeCompare(second.id));
}

export function MessagesPage() {
  const { token, user } = useAuth();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [sendError, setSendError] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachment, setAttachment] = useState<File | null>(null);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [socketConnected, setSocketConnected] = useState(false);
  const selectedIdRef = useRef(selectedId);
  const messageHistoryRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const pendingScrollRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const messageCursorRef = useRef<{ sentAt: string; id: string } | null>(null);
  const hasOlderMessagesRef = useRef(false);
  const loadingOlderMessagesRef = useRef(false);
  const olderRequestId = useRef(0);
  const messageRequestId = useRef(0);
  const conversationsRequestId = useRef(0);
  selectedIdRef.current = selectedId;

  const selected = useMemo(
    () => conversations.find((conversation) => conversation.id === selectedId) ?? null,
    [conversations, selectedId],
  );
  const matchingUsers = useMemo(() => {
    const query = userSearch.trim().toLowerCase();
    if (!query) return [];
    return directory.filter((person) =>
      `${person.displayName} ${person.role.replace(/_/g, ' ')}`.toLowerCase().includes(query));
  }, [directory, userSearch]);
  const visibleConversations = useMemo(() => {
    const general = conversations.find((conversation) => conversation.kind === 'GENERAL');
    const privateConversations = conversations
      .filter((conversation) => conversation.kind === 'PRIVATE')
      .sort((first, second) => (second.lastMessageAt ?? '').localeCompare(first.lastMessageAt ?? ''));
    return [...(general ? [general] : []), ...privateConversations.slice(0, 4)];
  }, [conversations]);

  const loadConversations = useCallback(async () => {
    if (!token) return;
    const requestId = ++conversationsRequestId.current;
    const [items, users] = await Promise.all([api.conversations(token), api.messageDirectory(token)]);
    if (requestId !== conversationsRequestId.current) return;
    setConversations(items);
    setDirectory(users);
    setSelectedId((current) => current && items.some((item) => item.id === current) ? current : items[0]?.id ?? '');
  }, [token]);

  const loadMessages = useCallback(async (conversationId: string, mergeLatest = false) => {
    if (!token || !conversationId) return;
    const requestId = ++messageRequestId.current;
    const result = await api.conversationMessages(token, conversationId);
    if (requestId !== messageRequestId.current || selectedIdRef.current !== conversationId) return;
    if (!mergeLatest) {
      messageCursorRef.current = result.nextBeforeSentAt && result.nextBeforeId
        ? { sentAt: result.nextBeforeSentAt, id: result.nextBeforeId }
        : null;
      hasOlderMessagesRef.current = result.hasMore;
      setMessages(result.messages);
    } else {
      setMessages((current) => mergeMessages(current, result.messages));
    }
    const unread = result.messages.filter((message) => message.senderId !== user?.id && !message.readAt);
    await Promise.all(unread.map((message) => api.markMessageRead(token, message.id)));
  }, [token, user?.id]);

  const loadOlderMessages = useCallback(async (conversationId: string) => {
    const cursor = messageCursorRef.current;
    if (!token || !cursor || !hasOlderMessagesRef.current || loadingOlderMessagesRef.current) return;
    const requestId = ++olderRequestId.current;
    loadingOlderMessagesRef.current = true;
    setLoadingOlderMessages(true);
    try {
      const result = await api.conversationMessages(token, conversationId, cursor);
      if (requestId !== olderRequestId.current || selectedIdRef.current !== conversationId) return;
      const history = messageHistoryRef.current;
      if (history) {
        pendingScrollRestoreRef.current = { scrollHeight: history.scrollHeight, scrollTop: history.scrollTop };
      }
      messageCursorRef.current = result.nextBeforeSentAt && result.nextBeforeId
        ? { sentAt: result.nextBeforeSentAt, id: result.nextBeforeId }
        : null;
      hasOlderMessagesRef.current = result.hasMore;
      setMessages((current) => mergeMessages(result.messages, current));
      const unread = result.messages.filter((message) => message.senderId !== user?.id && !message.readAt);
      await Promise.all(unread.map((message) => api.markMessageRead(token, message.id)));
    } catch (cause) {
      if (requestId === olderRequestId.current && selectedIdRef.current === conversationId) {
        setError(cause instanceof Error ? cause.message : 'Older messages could not be loaded');
      }
    } finally {
      if (requestId === olderRequestId.current) {
        loadingOlderMessagesRef.current = false;
        setLoadingOlderMessages(false);
      }
    }
  }, [token, user?.id]);

  useLayoutEffect(() => {
    const history = messageHistoryRef.current;
    if (!history) return;
    const previous = pendingScrollRestoreRef.current;
    if (previous) {
      history.scrollTop = previous.scrollTop + history.scrollHeight - previous.scrollHeight;
      pendingScrollRestoreRef.current = null;
    } else if (atBottomRef.current) {
      history.scrollTop = history.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    setLoading(true);
    setError('');
    loadConversations()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Conversations could not be loaded'))
      .finally(() => setLoading(false));
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    olderRequestId.current += 1;
    loadingOlderMessagesRef.current = false;
    setLoadingOlderMessages(false);
    messageCursorRef.current = null;
    hasOlderMessagesRef.current = false;
    pendingScrollRestoreRef.current = null;
    atBottomRef.current = true;
    setMessages([]);
    loadMessages(selectedId).catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : 'Messages could not be loaded'));
    return () => {
      olderRequestId.current += 1;
      loadingOlderMessagesRef.current = false;
    };
  }, [loadMessages, selectedId]);

  useEffect(() => {
    if (!token) return;
    const client = new Client({
      brokerURL: webSocketUrl,
      connectHeaders: { Authorization: `Bearer ${token}` },
      reconnectDelay: 5000,
      onConnect: () => {
        setSocketConnected(true);
        client.subscribe('/user/queue/messages', (frame) => {
          const incoming = JSON.parse(frame.body) as ChatMessage;
          void loadConversations().catch((cause: unknown) =>
            setError(cause instanceof Error ? cause.message : 'Conversation updates could not be loaded'));
          if (incoming.conversationId === selectedIdRef.current) {
            void loadMessages(selectedIdRef.current, true).catch((cause: unknown) =>
              setError(cause instanceof Error ? cause.message : 'Message updates could not be loaded'));
          }
        });
        client.subscribe('/user/queue/notifications', () => {
          void loadConversations().catch((cause: unknown) =>
            setError(cause instanceof Error ? cause.message : 'Unread counts could not be loaded'));
        });
      },
      onWebSocketClose: () => setSocketConnected(false),
      onStompError: () => setError('Live messaging is unavailable. Reconnecting…'),
    });
    client.activate();
    return () => {
      void client.deactivate();
      setSocketConnected(false);
    };
  }, [token, loadConversations, loadMessages]);

  async function startPrivateConversation(recipientId: string) {
    if (!token || sending) return;
    setError('');
    try {
      const conversation = await api.openConversation(token, recipientId);
      await loadConversations();
      setSelectedId(conversation.id);
      setUserSearch('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Conversation could not be opened');
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!token || !selectedId || sending || (!body.trim() && !attachment)) return;
    setSending(true);
    setSendError('');
    try {
      const sent = await api.sendMessage(
        token,
        selectedId,
        body,
        attachment ?? undefined,
        attachment ? setUploadProgress : undefined,
      );
      atBottomRef.current = true;
      setMessages((items) => mergeMessages(items, [sent]));
      setBody('');
      setAttachment(null);
      if (attachmentInput.current) attachmentInput.current.value = '';
      void loadConversations().catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Conversation list could not be refreshed'));
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : 'Message could not be sent');
    } finally {
      setSending(false);
      setUploadProgress(null);
    }
  }

  async function downloadAttachment(message: ChatMessage) {
    if (!token || !message.attachmentId || !message.attachmentName) return;
    try {
      const blob = await api.messageAttachment(token, message.attachmentId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = message.attachmentName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Attachment could not be downloaded');
    }
  }

  if (loading) return <StatusState loading />;
  if (error && !conversations.length) return <StatusState message={error} onRetry={() => void loadConversations()} />;

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div>
          <p className="eyebrow">Private and team conversations</p>
          <h1>Messages</h1>
          <p className="muted">{socketConnected ? 'Live updates connected' : 'Reconnecting to live updates…'}</p>
        </div>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="messages-layout">
        <aside className="messages-list panel" aria-label="Conversations">
          <label className="message-search">Search people
            <input value={userSearch} onChange={(event) => setUserSearch(event.target.value)}
              placeholder="Name or role" aria-label="Search people" />
          </label>
          {userSearch.trim() && <div className="message-directory-results">
            {matchingUsers.length === 0 ? <small>No matching people.</small> : matchingUsers.map((person) => (
              <button type="button" key={person.id} disabled={sending} onClick={() => void startPrivateConversation(person.id)}>
                <span>{person.displayName}</span><small>{person.role.replace(/_/g, ' ')}</small>
              </button>
            ))}
          </div>}
          <h2>Conversations <small>Latest 4 private chats</small></h2>
          {visibleConversations.map((conversation) => (
            <button
              type="button"
              key={conversation.id}
              className={`conversation-item${selectedId === conversation.id ? ' conversation-selected' : ''}`}
              onClick={() => setSelectedId(conversation.id)}
              disabled={sending}
            >
              <span className={`conversation-avatar${conversation.kind === 'GENERAL' ? ' conversation-avatar-general' : ''}`}>
                {conversation.kind === 'GENERAL'
                  ? '#'
                  : (conversation.otherUserName ?? '?').slice(0, 2).toUpperCase()}
              </span>
              <span className="conversation-details">
                <strong>{conversation.kind === 'GENERAL' ? conversation.name : conversation.otherUserName}</strong>
                <small>{conversation.lastMessage ?? 'No messages yet'}</small>
              </span>
              {conversation.kind === 'GENERAL' && <span className="conversation-kind">Group</span>}
              {conversation.unreadCount > 0 && <b>{conversation.unreadCount}</b>}
            </button>
          ))}
        </aside>
        <section className="message-thread panel">
          <header className="message-thread-header">
            <span className={`conversation-avatar message-thread-avatar${selected?.kind === 'GENERAL' ? ' conversation-avatar-general' : ''}`}>
              {selected?.kind === 'GENERAL' ? '#'
                : (selected?.otherUserName ?? '?').slice(0, 2).toUpperCase()}
            </span>
            <div>
              <h2>{selected?.kind === 'GENERAL' ? selected.name : selected?.otherUserName ?? 'Select a conversation'}</h2>
              <p>{selected?.kind === 'GENERAL' ? 'Team channel' : selected ? 'Private conversation' : 'Choose a conversation to get started'}
                {selected && <> · <span className={`message-connection${socketConnected ? ' message-connection-active' : ''}`}>
                  <i />{socketConnected ? 'Active' : 'Connecting'}
                </span></>}
              </p>
            </div>
          </header>
          <div className="message-history" ref={messageHistoryRef} aria-live="polite"
            onScroll={(event) => {
              const element = event.currentTarget;
              atBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
              if (element.scrollTop < 60 && hasOlderMessagesRef.current) {
                void loadOlderMessages(selectedId);
              }
            }}>
            {loadingOlderMessages && <p className="muted message-history-loading">Loading earlier messages…</p>}
            {!selected ? <p className="message-empty-state">Select a conversation to view messages.</p>
              : messages.length === 0 ? <p className="message-empty-state">No messages yet. Start the conversation.</p>
                : messages.map((message, index) => {
              const previous = messages[index - 1];
              const day = messageDateFormatter.format(new Date(message.sentAt));
              const previousDay = previous ? messageDateFormatter.format(new Date(previous.sentAt)) : '';
              const ownMessage = message.senderId === user?.id;
              const senderName = ownMessage ? 'You' : message.senderName;
              const senderRole = ownMessage ? user?.role : message.senderRole;
              return (
                <div key={message.id}>
                  {day !== previousDay && <p className="message-day">{day}</p>}
                  <article className={`chat-message${ownMessage ? ' chat-message-own' : ''}`}>
                    <div className="chat-sender">
                      <span className="message-avatar"
                        style={{ backgroundColor: `hsl(${[...senderName].reduce((hash, char) => hash + char.charCodeAt(0), 0) % 360} 58% 52%)` }}>
                        {senderName.slice(0, 2).toUpperCase()}
                      </span>
                      <div><strong>{senderName}</strong><small>{senderRole?.replace(/_/g, ' ')}</small></div>
                    </div>
                    <p>{message.body}</p>
                    {message.attachmentId && <button type="button" className="attachment-link" onClick={() => void downloadAttachment(message)}><Paperclip size={13} /> {message.attachmentName}</button>}
                    <small>                    {messageTimeFormatter.format(new Date(message.sentAt))}
                      {ownMessage && (message.readAt ? ' · Read' : message.deliveredAt ? ' · Delivered' : ' · Sent')}
                    </small>
                  </article>
                </div>
              );
                })}
          </div>
          <form className="message-compose" onSubmit={(event) => void send(event)}>
            <div className="emoji-picker">
              <button type="button" className="emoji-toggle" aria-label="Choose an emoji"
                aria-expanded={emojiOpen} onClick={() => setEmojiOpen((value) => !value)} disabled={!selectedId || sending}>☺</button>
              {emojiOpen && <div className="emoji-options" aria-label="Emoji picker">
                {['😀', '😂', '👍', '❤️', '🎉', '🙏', '🤝', '😊'].map((emoji) => (
                  <button type="button" key={emoji} aria-label={`Add ${emoji}`}
                    disabled={sending}
                    onClick={() => { setBody((value) => value + emoji); setEmojiOpen(false); }}>{emoji}</button>
                ))}
              </div>}
            </div>
            <input aria-label="Message" value={body} maxLength={4000} onChange={(event) => setBody(event.target.value)} placeholder="Write a message…" disabled={!selectedId || sending} />
            <label className="attachment-picker" title="Attach an image or PDF/Office file">
              <Paperclip size={16} />
              <input ref={attachmentInput} type="file" accept="image/png,image/jpeg,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" onChange={(event) => setAttachment(event.target.files?.[0] ?? null)} disabled={!selectedId || sending} />
            </label>
            <button type="submit" className="button button-primary"
              disabled={!selectedId || sending || (!body.trim() && !attachment)}>
              <Send size={15} /> {sending ? 'Sending…' : sendError ? 'Retry send' : 'Send'}
            </button>
          </form>
          {uploadProgress !== null && <UploadProgress label="Message attachment" value={uploadProgress} />}
          {sendError && <p className="message-send-error" role="alert">{sendError}. Your draft is still here; submit to retry.</p>}
          {attachment && <small className="muted">Attached: {attachment.name}</small>}
        </section>
      </section>
    </div>
  );
}
