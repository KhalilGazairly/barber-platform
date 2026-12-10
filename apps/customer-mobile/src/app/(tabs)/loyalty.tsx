import { Alert, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button, Card, EmptyState, ErrorView, Figure, IconTile, Loading, Row, Screen, Section, StripeBand, Text, errorMessage, formatDate, formatNumber, haptic, useCountUp, useI18n, useTheme,
} from '@barber/mobile-core';
import { api } from '../../lib/api';
import { serviceName, useServices } from '../../lib/use-salon';

const newKey = () => `redeem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export default function Loyalty() {
  const { t, lang } = useI18n();
  const theme = useTheme();
  const qc = useQueryClient();
  const rewards = useQuery({ queryKey: ['loyalty', 'rewards'], queryFn: api.loyalty.rewards });
  const summary = useQuery({ queryKey: ['loyalty', 'summary'], queryFn: api.loyalty.summary });
  const memberships = useQuery({ queryKey: ['memberships'], queryFn: api.loyalty.memberships });
  const services = useServices();
  const redeem = useMutation({
    mutationFn: (rewardId: string) => api.loyalty.redeem(rewardId, newKey()),
    onSuccess: (r) => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ['loyalty'] });
      Alert.alert(r.code, t('loyalty.showCode'));
    },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  const balance = useCountUp(rewards.data?.balance ?? 0);
  if (rewards.isLoading) return <Loading />;
  if (rewards.error) return <ErrorView error={rewards.error} onRetry={rewards.refetch} />;
  const r = rewards.data!;
  if (!r.program_active) return <Screen><EmptyState icon="gift-outline" title={t('loyalty.inactive')} body={t('loyalty.inactiveHint')} /></Screen>;
  const next = [...r.rewards].sort((a, b) => a.points_cost - b.points_cost).find((x) => x.points_cost > r.balance);

  return (
    <Screen>
      <View style={{ backgroundColor: palette.ink, borderRadius: theme.radius.lg, overflow: 'hidden' }}>
        <View style={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text color={palette.brassLight}>{t('loyalty.balance')}</Text>
            <Ionicons name="gift" size={22} color={palette.brass} />
          </Row>
          <Figure size={44} color={palette.brass} testID="balance" value={formatNumber(balance, lang)} />
          {next ? (
            <>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: palette.graphite, overflow: 'hidden' }}>
                <View style={{ width: `${Math.round(Math.min(1, r.balance / next.points_cost) * 100)}%`, height: '100%', backgroundColor: palette.brass }} />
              </View>
              <Text variant="caption" color={palette.cloud}>
                {t('home.pointsLeft', { n: formatNumber(next.points_cost - r.balance, lang), reward: (lang === 'en' && next.name_en) || next.name_ar })}
              </Text>
            </>
          ) : null}
        </View>
        <StripeBand height={10} />
      </View>

      {r.active_codes.length ? (
        <Section title={t('loyalty.codes')}>
          {r.active_codes.map((c) => (
            <Card key={c.id} style={{ borderStyle: 'dashed', borderWidth: 2, borderColor: theme.colors.primary }}>
              <Text variant="title" style={{ letterSpacing: 2, textAlign: 'center' }}>{c.code}</Text>
              <Text muted>{(lang === 'en' && c.reward_snapshot.name_en) || c.reward_snapshot.name_ar} · {formatDate(c.expires_at, lang)}</Text>
            </Card>
          ))}
        </Section>
      ) : null}

      <Section title={t('loyalty.rewards')}>
        {r.rewards.map((rw) => (
          <Card key={rw.id}>
            <Row style={{ gap: theme.spacing.md }}>
              <IconTile name={r.balance >= rw.points_cost ? 'gift' : 'gift-outline'} tone={r.balance >= rw.points_cost ? 'brass' : 'oxblood'} />
              <View style={{ flex: 1 }}>
                <Text bold>{(lang === 'en' && rw.name_en) || rw.name_ar}</Text>
                <Text variant="caption" muted>{t('loyalty.cost', { n: formatNumber(rw.points_cost, lang) })}</Text>
              </View>
            </Row>
            <Button variant="secondary" title={t('loyalty.redeem')} disabled={r.balance < rw.points_cost}
              loading={redeem.isPending && redeem.variables === rw.id}
              onPress={() => Alert.alert(t('loyalty.redeem'), (lang === 'en' && rw.name_en) || rw.name_ar, [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('common.confirm'), onPress: () => redeem.mutate(rw.id) },
              ])} />
          </Card>
        ))}
      </Section>

      {memberships.data?.length ? (
        <Section title={t('loyalty.memberships')}>
          {memberships.data.map((m) => (
            <Card key={m.id}>
              <Text bold>{(lang === 'en' && m.plan_snapshot.name_en) || m.plan_snapshot.name_ar}</Text>
              <Text muted>{formatDate(m.ends_at, lang)}</Text>
              {m.entitlements.map((e) => {
                const svc = services.data?.find((x) => x.id === e.service_id);
                return (
                  <Text key={e.service_id} muted>
                    {svc ? serviceName(svc, lang) : ''}: {e.remaining == null ? t('loyalty.unlimited') : t('loyalty.remaining', { n: e.remaining })}
                  </Text>
                );
              })}
            </Card>
          ))}
        </Section>
      ) : null}

      {summary.data?.transactions.length ? (
        <Section title={t('loyalty.history')}>
          {summary.data.transactions.slice(0, 20).map((tx) => (
            <Row key={tx.id} style={{ justifyContent: 'space-between' }}>
              <Text muted>{formatDate(tx.created_at, lang, { day: 'numeric', month: 'short' })} · {tx.reason ?? tx.type}</Text>
              <Text bold color={tx.points >= 0 ? theme.colors.success : theme.colors.danger}>{tx.points > 0 ? '+' : ''}{formatNumber(tx.points, lang)}</Text>
            </Row>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
