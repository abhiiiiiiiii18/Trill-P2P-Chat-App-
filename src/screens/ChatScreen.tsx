import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList, Message, Peer } from '../types';
import { Colors, Fonts, Spacing, Radius } from '../theme';
import { Avatar } from '../components/Avatar';
import {
  addMessage,
  getMessages,
  markIncomingMessagesRead,
  saveKnownPeer,
  updateMessageStatus,
} from '../services/storage';
import {
  getPeerById,
  sendMessage,
  sendReadReceipts,
  subscribeMessages,
  subscribeMessageStatus,
  subscribePeers,
} from '../services/p2p';

type Props = NativeStackScreenProps<RootStackParamList, 'Chat'>;

const formatBubbleTime = (ts: number): string => {
  const d = new Date(ts);
  const h = d.getHours();
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
};

export const ChatScreen: React.FC<Props> = ({ route, navigation }) => {
  const initialPeer = route.params.peer;
  const [peer, setPeer] = useState<Peer>(() => {
    const live = getPeerById(initialPeer.id);
    return live ? { ...initialPeer, ...live, status: 'online' } : initialPeer;
  });
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<FlatList>(null);

  const loadMessages = useCallback(async () => {
    const stored = await getMessages(initialPeer.id);
    setMessages(stored);
    const newlyReadIds = await markIncomingMessagesRead(initialPeer.id);
    if (newlyReadIds.length > 0) {
      const updated = await getMessages(initialPeer.id);
      setMessages(updated);
      sendReadReceipts(peer, newlyReadIds).catch(() => undefined);
    }
  }, [initialPeer.id, peer]);

  useEffect(() => {
    navigation.setOptions({ headerShown: false });
    saveKnownPeer(peer).catch(() => undefined);
    loadMessages();
  }, [navigation, loadMessages, peer]);

  useEffect(() => {
    const unsubPeers = subscribePeers(list => {
      const live = list.find(p => p.id === initialPeer.id);
      if (live) {
        setPeer(prev => ({ ...prev, ...live, status: 'online' }));
      } else {
        setPeer(prev => ({ ...prev, status: 'offline' }));
      }
    });

    const unsubMsgs = subscribeMessages(async (msg, senderPeer) => {
      if (msg.peerId !== initialPeer.id) {
        return;
      }
      setMessages(prev =>
        prev.some(m => m.id === msg.id) ? prev : [...prev, msg],
      );
      await markIncomingMessagesRead(initialPeer.id);
      setMessages(prev =>
        prev.map(m => (m.id === msg.id ? { ...m, status: 'read' } : m)),
      );
      sendReadReceipts(senderPeer, [msg.id]).catch(() => undefined);
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    });

    const unsubStatus = subscribeMessageStatus(evt => {
      if (evt.peerId !== initialPeer.id) {
        return;
      }
      setMessages(prev =>
        prev.map(m =>
          m.id === evt.msgId ? { ...m, status: evt.status } : m,
        ),
      );
    });

    return () => {
      unsubPeers();
      unsubMsgs();
      unsubStatus();
    };
  }, [initialPeer.id]);

  const transmitMessage = useCallback(
    async (msg: Message) => {
      try {
        const resultStatus = await sendMessage(peer, msg);
        await updateMessageStatus(peer.id, msg.id, resultStatus);
        setMessages(prev =>
          prev.map(m =>
            m.id === msg.id ? { ...m, status: resultStatus } : m,
          ),
        );
      } catch {
        await updateMessageStatus(peer.id, msg.id, 'failed');
        setMessages(prev =>
          prev.map(m => (m.id === msg.id ? { ...m, status: 'failed' } : m)),
        );
      }
    },
    [peer],
  );

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setInput('');
    const msg: Message = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      peerId: peer.id,
      text,
      fromMe: true,
      timestamp: Date.now(),
      status: 'sending',
    };
    const updated = await addMessage(peer.id, msg);
    setMessages(updated);
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    await transmitMessage(msg);
    setSending(false);
  }, [input, peer.id, sending, transmitMessage]);

  const handleRetry = useCallback(
    async (msg: Message) => {
      await updateMessageStatus(peer.id, msg.id, 'sending');
      setMessages(prev =>
        prev.map(m => (m.id === msg.id ? { ...m, status: 'sending' } : m)),
      );
      await transmitMessage(msg);
    },
    [peer.id, transmitMessage],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: Message; index: number }) => {
      const prevItem = messages[index - 1];
      const showAvatar =
        !item.fromMe &&
        (!prevItem || prevItem.fromMe || prevItem.peerId !== item.peerId);
      return (
        <MessageBubble
          message={item}
          showAvatar={showAvatar}
          peerName={peer.name}
          peerColor={peer.avatarColor}
          onRetry={handleRetry}
        />
      );
    },
    [messages, peer, handleRetry],
  );

  const isOnline = peer.status === 'online';
  const headerSubtitle = isOnline
    ? `Direct TCP · ${peer.host ?? 'On Wi-Fi'}`
    : 'Offline on LAN · messages saved locally';

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" />

      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          hitSlop={{ top: 10, left: 10, right: 10, bottom: 10 }}
        >
          <Text style={styles.backArrow}>‹</Text>
        </TouchableOpacity>
        <Avatar name={peer.name} size={38} color={peer.avatarColor} />
        <View style={styles.headerInfo}>
          <Text style={styles.headerName}>{peer.name}</Text>
          <Text
            style={[
              styles.headerSub,
              !isOnline && styles.headerSubOffline,
            ]}
          >
            {headerSubtitle}
          </Text>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        <View style={styles.systemNote}>
          <Text style={styles.systemNoteText}>
            Connected via local Wi-Fi · no cloud server
          </Text>
        </View>

        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={item => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.messageList}
          onLayout={() => listRef.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={
            <Text style={styles.emptyChat}>
              Say hi to {peer.name} over your local network.
            </Text>
          }
        />

        <View style={styles.inputBar}>
          <TouchableOpacity
            style={styles.attachBtn}
            onPress={() =>
              Alert.alert(
                'File transfer',
                'Direct LAN file sharing will be added in the next milestone.',
              )
            }
          >
            <Text style={styles.attachIcon}>＋</Text>
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            placeholder={isOnline ? 'Message' : 'Peer offline — tap Send to try'}
            placeholderTextColor={Colors.muted}
            value={input}
            onChangeText={setInput}
            multiline
            maxLength={500}
            returnKeyType="send"
            onSubmitEditing={handleSend}
          />
          <TouchableOpacity
            style={[styles.sendBtn, !input.trim() && styles.sendBtnDisabled]}
            onPress={handleSend}
            disabled={!input.trim()}
            accessibilityLabel="Send message"
          >
            <Text style={styles.sendIcon}>➤</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

// ─── Message Bubble ───────────────────────────────────────────────────────────

type BubbleProps = {
  message: Message;
  showAvatar: boolean;
  peerName: string;
  peerColor?: string;
  onRetry: (msg: Message) => void;
};

const MessageBubble: React.FC<BubbleProps> = ({
  message,
  showAvatar,
  peerName,
  peerColor,
  onRetry,
}) => {
  const isMe = message.fromMe;
  const isFailed = isMe && message.status === 'failed';

  const statusIcon = isMe
    ? message.status === 'read'
      ? '✓✓'
      : message.status === 'delivered'
      ? '✓✓'
      : message.status === 'failed'
      ? '!'
      : message.status === 'sending'
      ? '·'
      : '✓'
    : null;

  return (
    <View
      style={[
        styles.bubbleRow,
        isMe ? styles.bubbleRowMe : styles.bubbleRowThem,
      ]}
    >
      {!isMe && (
        <View style={styles.avatarSlot}>
          {showAvatar && (
            <Avatar name={peerName} size={30} color={peerColor} />
          )}
        </View>
      )}
      <TouchableOpacity
        disabled={!isFailed}
        activeOpacity={0.8}
        onPress={() => onRetry(message)}
        style={[
          styles.bubble,
          isMe ? styles.bubbleMe : styles.bubbleThem,
        ]}
      >
        <Text
          style={[
            styles.bubbleText,
            isMe ? styles.bubbleTextMe : styles.bubbleTextThem,
          ]}
        >
          {message.text}
        </Text>
        <View style={styles.bubbleMeta}>
          <Text style={[styles.bubbleTime, isMe && styles.bubbleTimeMe]}>
            {isFailed
              ? 'Not delivered · Tap to retry'
              : formatBubbleTime(message.timestamp)}
          </Text>
          {statusIcon && (
            <Text
              style={[
                styles.tick,
                message.status === 'read' && styles.tickRead,
                isFailed && styles.tickFailed,
              ]}
            >
              {statusIcon}
            </Text>
          )}
        </View>
      </TouchableOpacity>
    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.ink,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    gap: 10,
    minHeight: 60,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 32,
    color: Colors.white,
    marginTop: -4,
    lineHeight: 36,
  },
  headerInfo: { flex: 1 },
  headerName: {
    fontSize: 16,
    fontFamily: Fonts.semiBold,
    color: Colors.white,
  },
  headerSub: {
    fontSize: 12,
    fontFamily: Fonts.regular,
    color: Colors.teal,
    marginTop: 1,
  },
  headerSubOffline: {
    color: Colors.orange,
  },
  systemNote: {
    alignSelf: 'center',
    backgroundColor: Colors.border,
    borderRadius: Radius.full,
    paddingHorizontal: 14,
    paddingVertical: 5,
    marginVertical: Spacing.md,
  },
  systemNoteText: {
    fontSize: 12,
    fontFamily: Fonts.regular,
    color: Colors.muted,
  },
  emptyChat: {
    textAlign: 'center',
    fontSize: 14,
    fontFamily: Fonts.regular,
    color: Colors.muted,
    marginTop: Spacing.lg,
  },
  messageList: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.md,
    gap: 4,
  },
  bubbleRow: {
    flexDirection: 'row',
    marginVertical: 3,
    maxWidth: '85%',
  },
  bubbleRowMe: {
    alignSelf: 'flex-end',
  },
  bubbleRowThem: {
    alignSelf: 'flex-start',
  },
  avatarSlot: {
    width: 34,
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
    marginRight: 6,
  },
  bubble: {
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: '90%',
  },
  bubbleMe: {
    backgroundColor: Colors.bubbleMine,
    borderBottomRightRadius: 4,
  },
  bubbleThem: {
    backgroundColor: Colors.white,
    borderBottomLeftRadius: 4,
    shadowColor: Colors.ink,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  bubbleText: {
    fontSize: 15,
    fontFamily: Fonts.regular,
    lineHeight: 22,
  },
  bubbleTextMe: { color: Colors.white },
  bubbleTextThem: { color: Colors.ink },
  bubbleMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 4,
  },
  bubbleTime: {
    fontSize: 11,
    fontFamily: Fonts.regular,
    color: Colors.muted,
  },
  bubbleTimeMe: { color: 'rgba(255,255,255,0.55)' },
  tick: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.55)',
    letterSpacing: -1,
  },
  tickRead: { color: Colors.teal },
  tickFailed: { color: Colors.orange, fontFamily: Fonts.bold },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    gap: 8,
  },
  attachBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachIcon: {
    fontSize: 22,
    color: Colors.muted,
    lineHeight: 26,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    borderRadius: Radius.full,
    backgroundColor: Colors.background,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: Fonts.regular,
    color: Colors.ink,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.orange,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 5,
  },
  sendBtnDisabled: {
    opacity: 0.5,
  },
  sendIcon: {
    fontSize: 18,
    color: Colors.white,
  },
});
