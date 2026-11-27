import {
  addMessage,
  clearAllChats,
  getKnownPeers,
  getMessages,
  getOrCreatePeerId,
  markIncomingMessagesRead,
  saveKnownPeer,
  updateMessageStatus,
} from '../src/services/storage';
import { Message, Peer } from '../src/types';

describe('storage service', () => {
  beforeEach(async () => {
    await clearAllChats();
  });

  test('getOrCreatePeerId returns a stable ID', async () => {
    const first = await getOrCreatePeerId();
    const second = await getOrCreatePeerId();
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  test('persists messages, updates status, and marks incoming messages read', async () => {
    const peer: Peer = {
      id: 'peer-1',
      name: 'Pixel 8',
      status: 'online',
      host: '192.168.1.42',
      port: 41234,
    };
    await saveKnownPeer(peer);

    const outgoing: Message = {
      id: 'm-out-1',
      peerId: peer.id,
      text: 'Hello over LAN',
      fromMe: true,
      timestamp: 1000,
      status: 'sending',
    };
    const incoming: Message = {
      id: 'm-in-1',
      peerId: peer.id,
      text: 'Hi back',
      fromMe: false,
      timestamp: 2000,
      status: 'delivered',
    };

    await addMessage(peer.id, outgoing);
    await addMessage(peer.id, outgoing); // duplicate ignored
    await addMessage(peer.id, incoming);
    await updateMessageStatus(peer.id, 'm-out-1', 'delivered');

    const msgs = await getMessages(peer.id);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].status).toBe('delivered');

    const newlyRead = await markIncomingMessagesRead(peer.id);
    expect(newlyRead).toEqual(['m-in-1']);

    const known = await getKnownPeers();
    expect(known).toHaveLength(1);
    expect(known[0].host).toBe('192.168.1.42');

    await clearAllChats();
    expect(await getMessages(peer.id)).toEqual([]);
    expect(await getKnownPeers()).toEqual([]);
  });
});
