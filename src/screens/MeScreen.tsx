import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  Alert,
  TextInput,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Colors, Fonts, Spacing, Radius } from '../theme';
import { Avatar } from '../components/Avatar';
import {
  getDeviceName,
  setDeviceName,
  getSettings,
  saveSettings,
  clearAllChats,
} from '../services/storage';
import {
  getStatus,
  setDiscoverable,
  updateDeviceName,
} from '../services/p2p';
import { AppSettings, P2PStatus } from '../types';

export const MeScreen: React.FC = () => {
  const [deviceName, setDeviceNameState] = useState('My Device');
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [p2pStatus, setP2pStatus] = useState<P2PStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings>({
    discoverable: true,
    encryptMessages: true,
    autoAcceptFiles: false,
  });

  useEffect(() => {
    getDeviceName().then(n => {
      const resolved = n || 'My Device';
      setDeviceNameState(resolved);
      setDraftName(resolved);
    });
    getSettings().then(s => setSettings(s));
  }, []);

  useFocusEffect(
    useCallback(() => {
      getStatus()
        .then(s => setP2pStatus(s))
        .catch(() => undefined);
    }, []),
  );

  const updateSetting = useCallback(
    async <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      const updated = { ...settings, [key]: value };
      setSettings(updated);
      await saveSettings(updated);
      if (key === 'discoverable') {
        await setDiscoverable(Boolean(value));
        const nextStatus = await getStatus().catch(() => null);
        if (nextStatus) {
          setP2pStatus(nextStatus);
        }
      }
    },
    [settings],
  );

  const handleSaveName = useCallback(async () => {
    const trimmed = draftName.trim();
    if (trimmed.length < 2) {
      Alert.alert('Invalid name', 'Device name must be at least 2 characters.');
      return;
    }
    setDeviceNameState(trimmed);
    setEditingName(false);
    await setDeviceName(trimmed);
    await updateDeviceName(trimmed);
  }, [draftName]);

  const handleClearChats = useCallback(() => {
    Alert.alert(
      'Clear all chats?',
      'This will permanently delete all your messages. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await clearAllChats();
            Alert.alert('Done', 'All chats have been cleared.');
          },
        },
      ],
    );
  }, []);

  const networkSummary = p2pStatus?.running
    ? `${p2pStatus.localIp || 'LAN'} · TCP :${p2pStatus.port}`
    : 'mDNS standby';

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Me</Text>

        <View style={styles.identityCard}>
          <Avatar name={deviceName} size={56} />
          <View style={styles.identityInfo}>
            {editingName ? (
              <View style={styles.editRow}>
                <TextInput
                  style={styles.nameInput}
                  value={draftName}
                  onChangeText={setDraftName}
                  maxLength={30}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={handleSaveName}
                />
                <TouchableOpacity
                  style={styles.saveNameBtn}
                  onPress={handleSaveName}
                >
                  <Text style={styles.saveNameText}>Save</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.nameRow}>
                <Text style={styles.identityName}>{deviceName}</Text>
                <TouchableOpacity
                  onPress={() => {
                    setDraftName(deviceName);
                    setEditingName(true);
                  }}
                >
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              </View>
            )}
            <Text style={styles.identitySubtitle}>
              Visible via mDNS · {networkSummary}
            </Text>
          </View>
        </View>

        <View style={styles.settingsCard}>
          <SettingRow
            label="Discoverable"
            subtitle="Advertise this device via mDNS on local Wi-Fi"
            value={settings.discoverable}
            onToggle={v => updateSetting('discoverable', v)}
          />
          <View style={styles.settingDivider} />
          <SettingRow
            label="Encrypt messages"
            subtitle="Local LAN key exchange (coming next)"
            value={settings.encryptMessages}
            onToggle={v => updateSetting('encryptMessages', v)}
          />
          <View style={styles.settingDivider} />
          <SettingRow
            label="Auto-accept files"
            subtitle="Ask before receiving anything"
            value={settings.autoAcceptFiles}
            onToggle={v => updateSetting('autoAcceptFiles', v)}
          />
        </View>

        <View style={styles.privacyNote}>
          <Text style={styles.privacyText}>
            <Text style={styles.privacyBold}>Your data stays here. </Text>
            Chats are stored only on this phone and travel directly over your
            local network. No account, no server.
          </Text>
        </View>

        <TouchableOpacity
          style={styles.clearBtn}
          onPress={handleClearChats}
          activeOpacity={0.8}
          accessibilityLabel="Clear all chats"
        >
          <Text style={styles.clearBtnText}>Clear all chats</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

// ─── Setting Row ──────────────────────────────────────────────────────────────

type SettingRowProps = {
  label: string;
  subtitle: string;
  value: boolean;
  onToggle: (v: boolean) => void;
};

const SettingRow: React.FC<SettingRowProps> = ({
  label,
  subtitle,
  value,
  onToggle,
}) => (
  <View style={styles.settingRow}>
    <View style={styles.settingText}>
      <Text style={styles.settingLabel}>{label}</Text>
      <Text style={styles.settingSubtitle}>{subtitle}</Text>
    </View>
    <Switch
      value={value}
      onValueChange={onToggle}
      trackColor={{ false: Colors.border, true: Colors.teal }}
      thumbColor={Colors.white}
      ios_backgroundColor={Colors.border}
      accessibilityLabel={label}
    />
  </View>
);

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxl,
    gap: Spacing.md,
  },
  title: {
    fontSize: 30,
    fontFamily: Fonts.extraBold,
    color: Colors.ink,
    letterSpacing: -0.5,
    marginBottom: 4,
  },
  identityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.ink,
    borderRadius: 18,
    padding: Spacing.md,
    gap: 14,
  },
  identityInfo: { flex: 1 },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nameInput: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.12)',
    color: Colors.white,
    fontFamily: Fonts.semiBold,
    fontSize: 16,
    borderRadius: Radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  saveNameBtn: {
    backgroundColor: Colors.teal,
    borderRadius: Radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  saveNameText: {
    color: Colors.white,
    fontFamily: Fonts.semiBold,
    fontSize: 13,
  },
  editLink: {
    color: Colors.teal,
    fontFamily: Fonts.semiBold,
    fontSize: 13,
  },
  identityName: {
    fontSize: 18,
    fontFamily: Fonts.bold,
    color: Colors.white,
    flexShrink: 1,
  },
  identitySubtitle: {
    fontSize: 13,
    fontFamily: Fonts.regular,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 4,
    lineHeight: 18,
  },
  settingsCard: {
    backgroundColor: Colors.white,
    borderRadius: Radius.lg,
    overflow: 'hidden',
    shadowColor: Colors.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 14,
    minHeight: 68,
  },
  settingText: { flex: 1 },
  settingLabel: {
    fontSize: 15,
    fontFamily: Fonts.semiBold,
    color: Colors.ink,
  },
  settingSubtitle: {
    fontSize: 13,
    fontFamily: Fonts.regular,
    color: Colors.muted,
    marginTop: 2,
    lineHeight: 18,
  },
  settingDivider: {
    height: 1,
    backgroundColor: Colors.border,
    marginHorizontal: Spacing.md,
  },
  privacyNote: {
    backgroundColor: Colors.tealLight,
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  privacyText: {
    fontSize: 14,
    fontFamily: Fonts.regular,
    color: Colors.ink,
    lineHeight: 21,
  },
  privacyBold: {
    fontFamily: Fonts.bold,
  },
  clearBtn: {
    borderWidth: 1.5,
    borderColor: Colors.ink,
    borderRadius: Radius.lg,
    paddingVertical: 15,
    alignItems: 'center',
    backgroundColor: Colors.white,
    minHeight: 52,
    justifyContent: 'center',
  },
  clearBtnText: {
    fontSize: 16,
    fontFamily: Fonts.semiBold,
    color: Colors.ink,
  },
});
