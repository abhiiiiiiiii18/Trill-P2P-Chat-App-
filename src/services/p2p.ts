/**
 * p2p.ts — Android mDNS (NsdManager) + local TCP messaging bridge.
 */
import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  EmitterSubscription,
} from 'react-native';
import { Message, MessageStatus, P2PStatus, Peer } from '../types';
import {
  addMessage,
  getOrCreatePeerId,
  saveKnownPeer,
  updateMessageStatus,
} from './storage';

type NativePeer = {
  id: string;
  name: string;
  host: string;
  port: number;
  status?: 'online' | 'away' | 'offline';
};

type NativeMessageEvent = {
  peerId: string;
  peerName: string;
  host?: string;
  port?: number;
  id: string;
  text: string;
  timestamp: number;
};

type NativeStatusEvent = {
  peerId: string;
  msgId: string;
  status: MessageStatus;
};

interface TrillP2pNative {
  start(
    peerId: string,
    deviceName: string,
    discoverable: boolean,
  ): Promise<{ port: number; host: string }>;
  stop(): Promise<void>;
  setDiscoverable(discoverable: boolean): Promise<void>;
  updateDeviceName(deviceName: string): Promise<void>;
  refreshDiscovery(): Promise<void>;
  getStatus(): Promise<P2PStatus>;
  sendMessage(
    peerId: string,
    msgId: string,
    text: string,
    timestamp: number,
    fallbackHost: string | null,
    fallbackPort: number,
  ): Promise<MessageStatus>;
  sendAck(
    peerId: string,
    msgId: string,
    status: MessageStatus,
    fallbackHost: string | null,
    fallbackPort: number,
  ): Promise<boolean>;
}

const AVATAR_PALETTE = [
  '#9B8DC8',
  '#4AA9AD',
  '#86C9A4',
  '#F5B8A0',
  '#7EC8C8',
  '#FFB347',
  '#B5A4D9',
];

const colorForPeer = (id: string): string => {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) % 1000003;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
};

const nativeModule: TrillP2pNative | undefined =
  Platform.OS === 'android' ? NativeModules.TrillP2p : undefined;

const emitter = nativeModule
  ? new NativeEventEmitter(NativeModules.TrillP2p)
  : null;

let currentPeers: Peer[] = [];
let currentStatus: P2PStatus = {
  running: false,
  discoverable: false,
  port: 0,
  localIp: '',
  peerCount: 0,
};
let nativeSubscriptions: EmitterSubscription[] = [];

const peerListeners = new Set<(peers: Peer[]) => void>();
const messageListeners = new Set<(message: Message, peer: Peer) => void>();
const statusListeners = new Set<
  (event: { peerId: string; msgId: string; status: MessageStatus }) => void
>();
const conversationListeners = new Set<() => void>();
const errorListeners = new Set<(message: string) => void>();

const mapNativePeer = (p: NativePeer): Peer => ({
  id: p.id,
  name: p.name,
  host: p.host,
  port: p.port,
  status: p.status ?? 'online',
  distance: p.host ? `${p.host}` : 'On LAN',
  avatarColor: colorForPeer(p.id),
});

const ensureNativeListeners = () => {
  if (!emitter || nativeSubscriptions.length > 0) {
    return;
  }

  nativeSubscriptions = [
    emitter.addListener('TrillP2p:peersChanged', raw => {
      const payload = raw as { peers?: NativePeer[] };
      currentPeers = (payload?.peers ?? []).map(mapNativePeer);
      currentStatus = { ...currentStatus, peerCount: currentPeers.length };
      peerListeners.forEach(cb => cb(currentPeers));
    }),
    emitter.addListener('TrillP2p:messageReceived', async raw => {
      const payload = raw as NativeMessageEvent;
      const peer: Peer = {
        id: payload.peerId,
        name: payload.peerName || 'Nearby Peer',
        host: payload.host,
        port: payload.port,
        status: 'online',
        distance: payload.host ? `${payload.host}` : 'On LAN',
        avatarColor: colorForPeer(payload.peerId),
      };
      const message: Message = {
        id: payload.id || `msg-${Date.now()}`,
        peerId: payload.peerId,
        text: payload.text,
        fromMe: false,
        timestamp: payload.timestamp || Date.now(),
        status: 'delivered',
      };
      await saveKnownPeer(peer);
      await addMessage(payload.peerId, message);
      messageListeners.forEach(cb => cb(message, peer));
      conversationListeners.forEach(cb => cb());
    }),
    emitter.addListener('TrillP2p:messageStatus', async raw => {
      const payload = raw as NativeStatusEvent;
      await updateMessageStatus(payload.peerId, payload.msgId, payload.status);
      statusListeners.forEach(cb => cb(payload));
      conversationListeners.forEach(cb => cb());
    }),
    emitter.addListener('TrillP2p:error', raw => {
      const payload = raw as { message?: string };
      if (payload?.message) {
        errorListeners.forEach(cb => cb(payload.message!));
      }
    }),
  ];
};

export const initP2P = async (
  deviceName: string,
  discoverable: boolean,
): Promise<P2PStatus> => {
  if (!nativeModule) {
    return currentStatus;
  }
  ensureNativeListeners();
  const peerId = await getOrCreatePeerId();
  const info = await nativeModule.start(peerId, deviceName, discoverable);
  currentStatus = {
    running: true,
    discoverable,
    port: info.port,
    localIp: info.host,
    peerCount: currentPeers.length,
  };
  return currentStatus;
};

export const stopP2P = async (): Promise<void> => {
  if (!nativeModule) {
    return;
  }
  await nativeModule.stop();
  currentPeers = [];
  currentStatus = {
    running: false,
    discoverable: false,
    port: 0,
    localIp: '',
    peerCount: 0,
  };
  peerListeners.forEach(cb => cb(currentPeers));
};

export const refreshDiscovery = async (): Promise<void> => {
  if (!nativeModule) {
    return;
  }
  await nativeModule.refreshDiscovery();
};

export const setDiscoverable = async (discoverable: boolean): Promise<void> => {
  currentStatus = { ...currentStatus, discoverable };
  if (!nativeModule) {
    return;
  }
  await nativeModule.setDiscoverable(discoverable);
};

export const updateDeviceName = async (deviceName: string): Promise<void> => {
  if (!nativeModule) {
    return;
  }
  await nativeModule.updateDeviceName(deviceName);
};

export const getStatus = async (): Promise<P2PStatus> => {
  if (!nativeModule) {
    return currentStatus;
  }
  const status = await nativeModule.getStatus();
  currentStatus = status;
  return status;
};

export const getPeers = (): Peer[] => currentPeers;

export const getPeerById = (peerId: string): Peer | undefined =>
  currentPeers.find(p => p.id === peerId);

export const sendMessage = async (
  peer: Peer,
  message: Message,
): Promise<MessageStatus> => {
  await saveKnownPeer(peer);
  if (!nativeModule) {
    throw new Error('P2P native module is only available on Android');
  }
  const livePeer = getPeerById(peer.id);
  const status = await nativeModule.sendMessage(
    peer.id,
    message.id,
    message.text,
    message.timestamp,
    livePeer?.host ?? peer.host ?? null,
    livePeer?.port ?? peer.port ?? 0,
  );
  conversationListeners.forEach(cb => cb());
  return status;
};

export const sendReadReceipts = async (
  peer: Peer,
  msgIds: string[],
): Promise<void> => {
  if (!nativeModule || msgIds.length === 0) {
    return;
  }
  const livePeer = getPeerById(peer.id);
  const host = livePeer?.host ?? peer.host ?? null;
  const port = livePeer?.port ?? peer.port ?? 0;
  await Promise.all(
    msgIds.map(id =>
      nativeModule.sendAck(peer.id, id, 'read', host, port).catch(() => false),
    ),
  );
};

export const subscribePeers = (cb: (peers: Peer[]) => void): (() => void) => {
  peerListeners.add(cb);
  cb(currentPeers);
  return () => {
    peerListeners.delete(cb);
  };
};

export const subscribeMessages = (
  cb: (message: Message, peer: Peer) => void,
): (() => void) => {
  messageListeners.add(cb);
  return () => {
    messageListeners.delete(cb);
  };
};

export const subscribeMessageStatus = (
  cb: (event: { peerId: string; msgId: string; status: MessageStatus }) => void,
): (() => void) => {
  statusListeners.add(cb);
  return () => {
    statusListeners.delete(cb);
  };
};

export const subscribeConversationsChanged = (cb: () => void): (() => void) => {
  conversationListeners.add(cb);
  return () => {
    conversationListeners.delete(cb);
  };
};

export const subscribeErrors = (cb: (message: string) => void): (() => void) => {
  errorListeners.add(cb);
  return () => {
    errorListeners.delete(cb);
  };
};
