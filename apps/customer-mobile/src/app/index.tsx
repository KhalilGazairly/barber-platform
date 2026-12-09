import { Redirect } from 'expo-router';
import { Loading } from '@barber/mobile-core';
import { useSession } from '../lib/session';

export default function Index() {
  const s = useSession();
  if (!s.ready) return <Loading />;
  if (!s.salonId) return <Redirect href="/salons" />;
  if (!s.signedIn) return <Redirect href="/login" />;
  return <Redirect href="/(tabs)" />;
}
