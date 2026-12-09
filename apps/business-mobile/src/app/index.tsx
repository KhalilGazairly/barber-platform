import { Redirect } from 'expo-router';
import { Loading } from '@barber/mobile-core';
import { useSession } from '../lib/session';

export default function Index() {
  const s = useSession();
  if (!s.ready) return <Loading />;
  if (!s.user) return <Redirect href="/login" />;
  if (!s.membership || !s.branchId) return <Redirect href="/select" />;
  return <Redirect href="/(tabs)" />;
}
