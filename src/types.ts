export type Peer = {
  id: string;
  name: string;
  status: 'online' | 'away' | 'offline';
  host?: string;
  port?: number;
  distance?: string;
  lastSeen?: string;
  avatarColor?: string;
};

export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export type Message = {
  id: string;
  peerId: string;
  text: string;
  fromMe: boolean;
  timestamp: number; // Unix ms
  status?: MessageStatus;
};

export type Conversation = {
  peer: Peer;
  lastMessage: string;
  lastTimestamp: number;
  unreadCount: number;
};

export type AppSettings = {
  discoverable: boolean;
  encryptMessages: boolean;
  autoAcceptFiles: boolean;
};

export type P2PStatus = {
  running: boolean;
  discoverable: boolean;
  port: number;
  localIp: string;
  peerCount: number;
};

export type RootStackParamList = {
  Welcome: undefined;
  Main: undefined;
  Chat: { peer: Peer };
};

export type BottomTabParamList = {
  Nearby: undefined;
  Chats: undefined;
  Me: undefined;
};
