import AsyncStorage from '@react-native-async-storage/async-storage';
import { Message, MessageStatus, AppSettings, Peer } from '../types';

const KEYS = {
  PEER_ID: '@trill/peer_id',
  DEVICE_NAME: '@trill/device_name',
  MESSAGES_PREFIX: '@trill/messages/',
  SETTINGS: '@trill/settings',
  PEERS: '@trill/known_peers',
};

// ─── Local Identity ──────────────────────────────────────────────────────────

export const getOrCreatePeerId = async (): Promise<string> => {
  try {
    const existing = await AsyncStorage.getItem(KEYS.PEER_ID);
    if (existing) {
      return existing;
    }
    const generated = `trill-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    await AsyncStorage.setItem(KEYS.PEER_ID, generated);
    return generated;
  } catch {
    return `trill-${Date.now().toString(36)}`;
  }
};

export const getDeviceName = async (): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(KEYS.DEVICE_NAME);
  } catch {
    return null;
  }
};

export const setDeviceName = async (name: string): Promise<void> => {
  await AsyncStorage.setItem(KEYS.DEVICE_NAME, name);
};

// ─── Messages ────────────────────────────────────────────────────────────────

export const getMessages = async (peerId: string): Promise<Message[]> => {
  try {
    const raw = await AsyncStorage.getItem(KEYS.MESSAGES_PREFIX + peerId);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

export const saveMessages = async (
  peerId: string,
  messages: Message[],
): Promise<void> => {
  await AsyncStorage.setItem(
    KEYS.MESSAGES_PREFIX + peerId,
    JSON.stringify(messages),
  );
};

export const addMessage = async (
  peerId: string,
  message: Message,
): Promise<Message[]> => {
  const existing = await getMessages(peerId);
  if (existing.some(m => m.id === message.id)) {
    return existing;
  }
  const updated = [...existing, message].sort((a, b) => a.timestamp - b.timestamp);
  await saveMessages(peerId, updated);
  return updated;
};

export const updateMessageStatus = async (
  peerId: string,
  msgId: string,
  status: MessageStatus,
): Promise<Message[]> => {
  const existing = await getMessages(peerId);
  let changed = false;
  const updated = existing.map(m => {
    if (m.id === msgId && m.status !== status) {
      changed = true;
      return { ...m, status };
    }
    return m;
  });
  if (changed) {
    await saveMessages(peerId, updated);
  }
  return updated;
};

export const markIncomingMessagesRead = async (
  peerId: string,
): Promise<string[]> => {
  const existing = await getMessages(peerId);
  const newlyReadIds: string[] = [];
  const updated = existing.map(m => {
    if (!m.fromMe && m.status !== 'read') {
      newlyReadIds.push(m.id);
      return { ...m, status: 'read' as const };
    }
    return m;
  });
  if (newlyReadIds.length > 0) {
    await saveMessages(peerId, updated);
  }
  return newlyReadIds;
};

export const clearAllChats = async (): Promise<void> => {
  const allKeys = await AsyncStorage.getAllKeys();
  const chatKeys = allKeys.filter(
    k => k.startsWith(KEYS.MESSAGES_PREFIX) || k === KEYS.PEERS,
  );
  if (chatKeys.length > 0) {
    await AsyncStorage.multiRemove(chatKeys);
  }
};

// ─── Settings ────────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS: AppSettings = {
  discoverable: true,
  encryptMessages: true,
  autoAcceptFiles: false,
};

export const getSettings = async (): Promise<AppSettings> => {
  try {
    const raw = await AsyncStorage.getItem(KEYS.SETTINGS);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
};

export const saveSettings = async (settings: AppSettings): Promise<void> => {
  await AsyncStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
};

// ─── Known Peers (for conversation list) ────────────────────────────────────

export const getKnownPeers = async (): Promise<Peer[]> => {
  try {
    const raw = await AsyncStorage.getItem(KEYS.PEERS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

export const saveKnownPeer = async (peer: Peer): Promise<void> => {
  const existing = await getKnownPeers();
  const prev = existing.find(p => p.id === peer.id);
  const merged: Peer = {
    ...prev,
    ...peer,
    avatarColor: peer.avatarColor ?? prev?.avatarColor,
  };
  const updated = existing.filter(p => p.id !== peer.id);
  await AsyncStorage.setItem(KEYS.PEERS, JSON.stringify([...updated, merged]));
};
