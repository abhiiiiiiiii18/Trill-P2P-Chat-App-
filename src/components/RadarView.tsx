import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Easing,
  TouchableOpacity,
} from 'react-native';
import { Colors, Fonts } from '../theme';
import { Peer } from '../types';

type Props = {
  peers?: Peer[];
  onPeerPress?: (peer: Peer) => void;
};

const RADAR_SIZE = 260;
const CENTER = RADAR_SIZE / 2;
const YOU_RADIUS = 30;

const PEER_POSITIONS = [
  { x: CENTER - 80, y: CENTER - 60 },
  { x: CENTER + 65, y: CENTER - 70 },
  { x: CENTER - 90, y: CENTER + 55 },
  { x: CENTER + 60, y: CENTER + 50 },
  { x: CENTER, y: CENTER - 95 },
  { x: CENTER - 5, y: CENTER + 92 },
];

export const RadarView: React.FC<Props> = ({ peers = [], onPeerPress }) => {
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;
  const rotate = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const pulseAnim = (anim: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(anim, {
            toValue: 1,
            duration: 2400,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      );

    const rotateAnim = Animated.loop(
      Animated.timing(rotate, {
        toValue: 1,
        duration: 3000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );

    pulseAnim(pulse1, 0).start();
    pulseAnim(pulse2, 1200).start();
    rotateAnim.start();
    return () => {
      pulse1.stopAnimation();
      pulse2.stopAnimation();
      rotate.stopAnimation();
    };
  }, [pulse1, pulse2, rotate]);

  const pulseStyle = (anim: Animated.Value) => ({
    transform: [
      {
        scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
      },
    ],
    opacity: anim.interpolate({
      inputRange: [0, 0.3, 1],
      outputRange: [0, 0.4, 0],
    }),
  });

  const rotateStyle = {
    transform: [
      {
        rotate: rotate.interpolate({
          inputRange: [0, 1],
          outputRange: ['0deg', '360deg'],
        }),
      },
    ],
  };

  const visiblePeers = peers.slice(0, PEER_POSITIONS.length);

  return (
    <View style={styles.container}>
      <View style={styles.ring3} />
      <View style={styles.ring2} />
      <View style={styles.ring1} />

      <Animated.View style={[styles.pulseRing, pulseStyle(pulse1)]} />
      <Animated.View style={[styles.pulseRing, pulseStyle(pulse2)]} />

      <Animated.View style={[styles.sweepContainer, rotateStyle]}>
        <View style={styles.sweep} />
      </Animated.View>

      {visiblePeers.map((peer, i) => {
        const pos = PEER_POSITIONS[i];
        const initial = peer.name.trim().charAt(0).toUpperCase() || '?';
        return (
          <TouchableOpacity
            key={peer.id}
            activeOpacity={0.8}
            onPress={() => onPeerPress?.(peer)}
            accessibilityLabel={`Chat with ${peer.name}`}
            style={[
              styles.peerDot,
              {
                left: pos.x - 20,
                top: pos.y - 20,
                backgroundColor: peer.avatarColor || Colors.teal,
              },
            ]}
          >
            <Text style={styles.peerInitial}>{initial}</Text>
          </TouchableOpacity>
        );
      })}

      <View style={styles.youDot}>
        <Text style={styles.youLabel}>You</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: RADAR_SIZE,
    height: RADAR_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    alignSelf: 'center',
    marginVertical: 8,
  },
  ring1: {
    position: 'absolute',
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 1.5,
    borderColor: Colors.teal,
    opacity: 0.4,
  },
  ring2: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 1,
    borderColor: Colors.teal,
    borderStyle: 'dashed',
    opacity: 0.3,
  },
  ring3: {
    position: 'absolute',
    width: 240,
    height: 240,
    borderRadius: 120,
    borderWidth: 1,
    borderColor: Colors.teal,
    borderStyle: 'dashed',
    opacity: 0.2,
  },
  pulseRing: {
    position: 'absolute',
    width: RADAR_SIZE,
    height: RADAR_SIZE,
    borderRadius: RADAR_SIZE / 2,
    backgroundColor: Colors.teal,
  },
  sweepContainer: {
    position: 'absolute',
    width: RADAR_SIZE,
    height: RADAR_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sweep: {
    position: 'absolute',
    width: RADAR_SIZE / 2,
    height: 1.5,
    right: CENTER,
    top: CENTER - 0.75,
    backgroundColor: Colors.teal,
    opacity: 0.25,
    transformOrigin: 'right center',
  },
  peerDot: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 4,
  },
  peerInitial: {
    color: Colors.white,
    fontSize: 15,
    fontFamily: Fonts.bold,
  },
  youDot: {
    width: YOU_RADIUS * 2,
    height: YOU_RADIUS * 2,
    borderRadius: YOU_RADIUS,
    backgroundColor: Colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.orange,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 10,
    elevation: 8,
  },
  youLabel: {
    color: Colors.white,
    fontSize: 13,
    fontFamily: Fonts.bold,
  },
});
