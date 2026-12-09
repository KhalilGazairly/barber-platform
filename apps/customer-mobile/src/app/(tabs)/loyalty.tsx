import { Alert } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Empty, ErrorView, Loading, Row, Screen, Section, Text, errorMessage, formatDate, formatNumber, useI18n } from '@barber/mobile-core';
import { api } from '../../lib/api';
import { serviceName, useServices } from '../../lib/use-salon';

const newKey = () => `redeem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export default function Loyalty() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const rewards = useQuery({ queryKey: ['loyalty', 'rewards'], queryFn: api.loyalty.rewards });
  const summary = useQuery({ queryKey: ['loyalty', 'summary'], queryFn: api.loyalty.summary });
  const memberships = useQuery({ queryKey: ['memberships'], queryFn: api.loyalty.memberships });
  const services = useServices();
  const redeem = useMutation({
    mutationFn: (rewardId: string) => api.loyalty.redeem(rewardId, newKey()),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['loyalty'] });
      Alert.alert(r.code, t('loyalty.showCode'));
    },
    onError: (e) => Alert.alert(errorMessage(e, t)),
  });

  if (rewards.isLoading) return <Loading />;
  if (rewards.error) return <ErrorView error={rewards.error} onRetry={rewards.refetch} />;
  const r = rewards.data!;
  if (!r.program_active) return <Screen><Empty text={t('loyalty.inactive')} /></Screen>;

  return (
    <Screen>
      <Card>
        <Text muted>{t('loyalty.balance')}</Text>
        <Text variant="display" testID="balance">{formatNumber(r.balance, lang)}</Text>
      </Card>

      {r.active_codes.length ? (
        <Section title={t('loyalty.codes')}>
          {r.active_codes.map((c) => (
            <Card key={c.id}>
              <Text variant="title" style={{ letterSpacing: 2 }}>{c.code}</Text>
              <Text muted>{(lang === 'en' && c.reward_snapshot.name_en) || c.reward_snapshot.name_ar} · {formatDate(c.expires_at, lang)}</Text>
            </Card>
          ))}
        </Section>
      ) : null}

      <Section title={t('loyalty.rewards')}>
        {r.rewards.map((rw) => (
          <Card key={rw.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text bold>{(lang === 'en' && rw.name_en) || rw.name_ar}</Text>
              <Text>{t('loyalty.cost', { n: formatNumber(rw.points_cost, lang) })}</Text>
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
              <Text bold color={tx.points >= 0 ? '#1e8e3e' : '#c0392b'}>{tx.points > 0 ? '+' : ''}{formatNumber(tx.points, lang)}</Text>
            </Row>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
