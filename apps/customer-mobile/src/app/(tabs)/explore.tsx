import { Card, ErrorView, Loading, Row, Screen, Section, Text, formatMoney, useI18n } from '@barber/mobile-core';
import { serviceName, useSalonProfile, useServices, useStaff } from '../../lib/use-salon';

export default function Explore() {
  const { t, lang } = useI18n();
  const salon = useSalonProfile();
  const services = useServices();
  const staff = useStaff();
  if (salon.isLoading || services.isLoading || staff.isLoading) return <Loading />;
  if (salon.error || services.error) return <ErrorView error={salon.error ?? services.error} onRetry={() => { void salon.refetch(); void services.refetch(); }} />;

  return (
    <Screen>
      {salon.data?.description ? <Text muted>{salon.data.description}</Text> : null}
      <Section title={t('book.services')}>
        {services.data?.map((s) => (
          <Card key={s.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text bold>{serviceName(s, lang)}</Text>
              <Text>{formatMoney(s.price, lang)}</Text>
            </Row>
            <Text muted>{t('book.duration')}: {t('common.minutes', { n: s.duration_minutes })}</Text>
          </Card>
        ))}
      </Section>
      <Section title={t('book.barber')}>
        {staff.data?.map((b) => (
          <Card key={b.id}>
            <Text bold>{b.display_name}</Text>
            {b.title ? <Text muted>{b.title}</Text> : null}
          </Card>
        ))}
      </Section>
      <Section title={t('book.branch')}>
        {salon.data?.branches.map((b) => (
          <Card key={b.id}>
            <Text bold>{b.name}</Text>
            <Text muted>{[b.address_line, b.city].filter(Boolean).join('، ')}</Text>
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
