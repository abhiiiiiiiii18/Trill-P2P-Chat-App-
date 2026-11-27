import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  RefreshControl,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList, Peer } from '../types';
import { Colors, Fonts, Spacing, Radius } from '../theme';
import { RadarView } from '../components/RadarView';
import { Avatar } from '../components/Avatar';
import {
  getPeers,
  refreshDiscovery,
  subscribeErrors,
  subscribePeers,
} from '../services/p2p';
import { saveKnownPeer } from '../services/storage';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const NearbyScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const [peers, setPeers] = useState<Peer[]>(() => getPeers());
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const unsubPeers = subscribePeers(list => {
      setPeers(list);
      if (list.length > 0) {
        setErrorMsg(null);
      }
    });
    const unsubErrors = subscribeErrors(msg => setErrorMsg(msg));
    return () => {
      unsubPeers();
      unsubErrors();
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      await refreshDiscovery();
    } finally {
      setTimeout(() => setRefreshing(false), 500);
    }
  }, []);

  const handleSayHi = useCallback(
    async (peer: Peer) => {
      await saveKnownPeer(peer);
      navigation.navigate('Chat', { peer });
    },
    [navigation],
  );

  const badgeText =
    peers.length === 0
      ? 'mDNS · Scanning local network'
      : `mDNS · ${peers.length} peer${peers.length === 1 ? '' : 's'} on Wi-Fi`;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={Colors.teal}
          />
        }
      >
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Nearby</Text>
            <TouchableOpacity
              style={styles.rescanBtn}
              onPress={handleRefresh}
              activeOpacity={0.75}
              accessibilityLabel="Rescan local network"
            >
              <Text style={styles.rescanText}>
                {refreshing ? 'Scanning…' : 'Rescan'}
              </Text>
            </TouchableOpacity>
          </View>
          <View style={styles.statusBadge}>
            <View
              style={[
                styles.statusDot,
                peers.length > 0 && styles.statusDotActive,
              ]}
            />
            <Text style={styles.statusText}>{badgeText}</Text>
          </View>
        </View>

        <RadarView peers={peers} onPeerPress={handleSayHi} />

        <View style={styles.divider} />

        {errorMsg ? (
          <View style={styles.infoCard}>
            <Text style={styles.infoTitle}>Network notice</Text>
            <Text style={styles.infoBody}>{errorMsg}</Text>
          </View>
        ) : null}

        {peers.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Looking for Trill devices…</Text>
            <Text style={styles.emptySubtitle}>
              Open Trill on another Android device connected to the same Wi-Fi
              network or hotspot. Pull down or tap Rescan to probe again.
            </Text>
          </View>
        ) : (
          <View style={styles.peerList}>
            {peers.map(peer => (
              <PeerRow key={peer.id} peer={peer} onPress={handleSayHi} />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

// ─── Peer Row ─────────────────────────────────────────────────────────────────

type PeerRowProps = { peer: Peer; onPress: (p: Peer) => void };

const PeerRow: React.FC<PeerRowProps> = ({ peer, onPress }) => (
  <View style={styles.peerRow}>
    <Avatar name={peer.name} size={48} color={peer.avatarColor} />
    <View style={styles.peerInfo}>
      <Text style={styles.peerName}>{peer.name}</Text>
      <Text style={styles.peerMeta}>
        {peer.host ? `${peer.host}:${peer.port}` : 'On local Wi-Fi'} ·{' '}
        {peer.status}
      </Text>
    </View>
    <TouchableOpacity
      style={styles.sayHiBtn}
      onPress={() => onPress(peer)}
      activeOpacity={0.8}
      accessibilityLabel={`Say hi to ${peer.name}`}
    >
      <Text style={styles.sayHiText}>Say hi</Text>
    </TouchableOpacity>
  </View>
);

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scroll: { flex: 1 },
  content: {
    paddingBottom: Spacing.xxl,
  },
  header: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.sm,
    gap: Spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 30,
    fontFamily: Fonts.extraBold,
    color: Colors.ink,
    letterSpacing: -0.5,
  },
  rescanBtn: {
    backgroundColor: Colors.white,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  rescanText: {
    fontSize: 13,
    fontFamily: Fonts.semiBold,
    color: Colors.tealDark,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.white,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.full,
    alignSelf: 'flex-start',
    gap: 6,
    shadowColor: Colors.ink,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.orange,
  },
  statusDotActive: {
    backgroundColor: Colors.teal,
  },
  statusText: {
    fontSize: 13,
    fontFamily: Fonts.medium,
    color: Colors.ink,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.border,
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.md,
    marginTop: Spacing.sm,
  },
  infoCard: {
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.md,
    backgroundColor: Colors.white,
    borderRadius: Radius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.orange,
  },
  infoTitle: {
    fontSize: 14,
    fontFamily: Fonts.semiBold,
    color: Colors.ink,
    marginBottom: 4,
  },
  infoBody: {
    fontSize: 13,
    fontFamily: Fonts.regular,
    color: Colors.muted,
  },
  emptyCard: {
    marginHorizontal: Spacing.lg,
    backgroundColor: Colors.white,
    borderRadius: Radius.lg,
    padding: Spacing.lg,
    gap: 6,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  emptyTitle: {
    fontSize: 16,
    fontFamily: Fonts.semiBold,
    color: Colors.ink,
  },
  emptySubtitle: {
    fontSize: 14,
    fontFamily: Fonts.regular,
    color: Colors.muted,
    lineHeight: 20,
  },
  peerList: {
    paddingHorizontal: Spacing.lg,
    gap: 2,
  },
  peerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    minHeight: 68,
  },
  peerInfo: {
    flex: 1,
    marginLeft: 12,
  },
  peerName: {
    fontSize: 15,
    fontFamily: Fonts.semiBold,
    color: Colors.ink,
  },
  peerMeta: {
    fontSize: 13,
    fontFamily: Fonts.regular,
    color: Colors.muted,
    marginTop: 2,
  },
  sayHiBtn: {
    backgroundColor: Colors.ink,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: Radius.full,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sayHiText: {
    color: Colors.white,
    fontSize: 14,
    fontFamily: Fonts.semiBold,
  },
});
