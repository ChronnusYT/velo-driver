import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import { Avatar, Icon, Row, T, colors, fonts, radius } from './ui';
import { photoStatusLabel, submitProfilePhoto, type MyPhoto } from '@/lib/profile-photo';
import { errorMessage, supabase } from '@/lib/supabase';

/**
 * Cabeçalho do menu (motorista e passageiro), no azul-marinho da marca:
 * foto aprovada (ou iniciais), nome, selos e números. O botão da câmera
 * envia uma foto nova, que só aparece depois da aprovação da gestão.
 */
export function ProfileHeader({
  uid,
  name,
  subtitle,
  badges,
  stats,
  photo,
  onPhotoSent,
  onPress,
}: {
  uid: string | undefined;
  name: string;
  subtitle?: string | null;
  badges?: ReactNode;
  stats: { value: string; label: string }[];
  photo: MyPhoto;
  onPhotoSent: () => void;
  onPress?: () => void;
}) {
  const [sending, setSending] = useState(false);

  async function send() {
    if (!uid) return;
    setSending(true);
    try {
      await submitProfilePhoto(uid);
      onPhotoSent();
      Alert.alert('Foto enviada', 'A equipe VELO vai conferir a foto. Ela aparece no app assim que for aprovada.');
    } catch (e) {
      const msg = errorMessage(e);
      if (msg !== 'CANCELADA') Alert.alert('Não foi possível enviar', msg);
    } finally {
      setSending(false);
    }
  }

  function askPhoto() {
    Alert.alert(
      'Foto de perfil',
      'Tire a foto agora, com a câmera da frente: rosto de frente e bem iluminado. Óculos pode. Não pode balaclava nem rosto coberto, e tem que ser você. A equipe VELO aprova antes de aparecer.',
      [
        { text: 'Tirar foto agora', onPress: () => send() },
        { text: 'Cancelar', style: 'cancel' },
      ],
    );
  }

  const pending = photo.status === 'pending';
  const rejected = photo.status === 'rejected';

  return (
    <View style={styles.card}>
      <Row gap={14} style={{ alignItems: 'center' }}>
        <View>
          {photo.url ? (
            <Image source={{ uri: photo.url }} style={styles.photo} contentFit="cover" accessibilityLabel={`Foto de ${name}`} />
          ) : (
            <Avatar name={name} size={68} />
          )}
          <Pressable
            onPress={askPhoto}
            disabled={sending}
            style={styles.camera}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Trocar foto de perfil">
            {sending ? <ActivityIndicator size="small" color={colors.ctaText} /> : <Icon name="camera" size={15} color={colors.ctaText} />}
          </Pressable>
        </View>
        <Pressable style={{ flex: 1, gap: 4 }} onPress={onPress} disabled={!onPress} accessibilityRole="button" accessibilityLabel="Abrir meu perfil">
          <T style={styles.name} numberOfLines={1}>
            {name}
          </T>
          {subtitle ? (
            <T style={styles.sub} numberOfLines={1}>
              {subtitle}
            </T>
          ) : null}
          {badges ? <Row gap={6} style={{ flexWrap: 'wrap', marginTop: 2 }}>{badges}</Row> : null}
        </Pressable>
        {onPress && <Icon name="chevron-forward" size={20} color={colors.darkMuted} />}
      </Row>

      {(pending || rejected) && (
        <Row gap={8} style={[styles.notice, rejected && { backgroundColor: 'rgba(255,107,107,0.16)' }]}>
          <Icon name={rejected ? 'alert-circle-outline' : 'time-outline'} size={16} color={rejected ? colors.dangerBright : colors.amber} />
          <T style={styles.noticeText}>
            {rejected
              ? `${photoStatusLabel.rejected}${photo.note ? `: ${photo.note}` : ''}. Toque na câmera para enviar outra.`
              : `${photoStatusLabel.pending}. Ela aparece aqui assim que a equipe aprovar.`}
          </T>
        </Row>
      )}

      <View style={styles.stats}>
        {stats.map((s, i) => (
          <View key={s.label} style={[styles.stat, i > 0 && styles.statSep]}>
            <T style={styles.statValue}>{s.value}</T>
            <T style={styles.statLabel}>{s.label}</T>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.navy, borderRadius: radius.lg, padding: 18, gap: 16 },
  photo: { width: 68, height: 68, borderRadius: 34, borderWidth: 2, borderColor: colors.brandBright },
  camera: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.cta,
    borderWidth: 2,
    borderColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontFamily: fonts.display, fontSize: 19, color: '#FFFFFF' },
  sub: { fontFamily: fonts.regular, fontSize: 13, color: colors.darkMuted },
  notice: { backgroundColor: 'rgba(245,165,36,0.14)', borderRadius: radius.sm, padding: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: colors.darkText },
  stats: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: radius.md, paddingVertical: 12 },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 4 },
  statSep: { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.12)' },
  statValue: { fontFamily: fonts.display, fontSize: 17, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  statLabel: { fontFamily: fonts.regular, fontSize: 11, color: colors.darkMuted, textAlign: 'center' },
});

/** Avatar da outra pessoa da corrida: foto aprovada pela gestão ou as iniciais. */
export function PhotoAvatar({ name, path, size = 48 }: { name?: string | null; path?: string | null; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!path) return;
    supabase.storage
      .from('avatars')
      .createSignedUrl(path, 60 * 60)
      .then(({ data }) => {
        if (alive) setUrl(data?.signedUrl ?? null);
      });
    return () => {
      alive = false;
    };
  }, [path]);
  if (!path || !url) return <Avatar name={name} size={size} />;
  return (
    <Image
      source={{ uri: url }}
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: colors.brandBright }}
      contentFit="cover"
      accessibilityLabel={name ? `Foto de ${name}` : 'Foto'}
    />
  );
}
