import { ComponentProps, ReactNode, useEffect, useState } from 'react';
import { Image, View, ViewStyle } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Polygon } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@barber/design-system';
import { font } from './fonts';
import { useTheme } from './theme';
import { Text } from './components';

/** The barber-pole stripe order: oxblood, paper, brass, paper. */
const POLE = [palette.oxblood, palette.paper, palette.brassDark, palette.paper];

function stripes(width: number, from: number, to: number, band: number, rise: number) {
  const out: { points: string; fill: string }[] = [];
  const start = Math.floor(from / band) - 1;
  for (let i = start; i * band < to; i++) {
    const y = i * band;
    out.push({
      points: `0,${y + rise} ${width},${y} ${width},${y + band} 0,${y + rise + band}`,
      fill: POLE[((i % 4) + 4) % 4],
    });
  }
  return out;
}

/**
 * The shop's barber pole. Spinning, it is the app's loading indicator; still, it is the brand mark.
 * With reduced motion it never spins.
 */
export function BarberPole({ height = 56, spinning = true }: { height?: number; spinning?: boolean }) {
  const reduce = useReducedMotion();
  const w = Math.round(height * 0.34);
  const band = Math.max(5, Math.round(w * 0.55));
  const period = band * 4;
  const rise = w * 0.9;
  const shift = useSharedValue(0);
  const spin = spinning && !reduce;
  useEffect(() => {
    if (spin) shift.value = withRepeat(withTiming(period, { duration: 1400, easing: Easing.linear }), -1, false);
    else { cancelAnimation(shift); shift.value = 0; }
    return () => cancelAnimation(shift);
  }, [spin, period, shift]);
  const moving = useAnimatedStyle(() => ({ transform: [{ translateY: shift.value }] }));
  const cap: ViewStyle = { width: w + 8, height: Math.max(5, w * 0.32), borderRadius: 3, backgroundColor: palette.ink };

  return (
    <View accessibilityRole="image" style={{ alignItems: 'center' }}>
      <View style={{ width: w * 0.62, height: w * 0.62, borderRadius: w, backgroundColor: palette.brass, marginBottom: -1 }} />
      <View style={cap} />
      <View style={{ width: w, height, overflow: 'hidden', backgroundColor: palette.paper }}>
        <Animated.View style={[{ position: 'absolute', top: -period - rise, left: 0 }, moving]}>
          <Svg width={w} height={height + period + rise * 2}>
            {stripes(w, 0, height + period + rise * 2, band, rise).map((s, i) => <Polygon key={i} points={s.points} fill={s.fill} />)}
          </Svg>
        </Animated.View>
        {/* glass highlight */}
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: w * 0.18, width: Math.max(2, w * 0.12), backgroundColor: 'rgba(255,255,255,0.45)' }} />
      </View>
      <View style={cap} />
    </View>
  );
}

/** A thin strip of pole stripes, used as the edge of the hero and the top of tickets. */
export function StripeBand({ height = 8, style }: { height?: number; style?: ViewStyle }) {
  const band = height * 1.6;
  const width = 900;
  const polys: { points: string; fill: string }[] = [];
  for (let i = -2, x = -height; x < width; i++, x += band) {
    polys.push({ points: `${x},${height} ${x + height},0 ${x + height + band},0 ${x + band},${height}`, fill: POLE[((i % 4) + 4) % 4] });
  }
  return (
    <View style={[{ height, overflow: 'hidden', width: '100%' }, style]}>
      <Svg width={width} height={height}>{polys.map((p, i) => <Polygon key={i} points={p.points} fill={p.fill} />)}</Svg>
    </View>
  );
}

/** Avatar colours: brass, oxblood, slate, olive, pole-blue and walnut. */
const MONO = [palette.brassDark, palette.oxblood, palette.slate, '#4F6B5A', '#2F4A5E', '#6B4A2F'];
/** FNV-1a: spreads short Arabic names across the colours better than a simple rolling hash. */
function hash(s: string) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();

/**
 * A person's photo, or their first letter on a colour picked from their name, so each barber
 * keeps the same face across screens even before photos are uploaded.
 */
export function Avatar({ name, uri, size = 48, ring }: { name: string; uri?: string | null; size?: number; ring?: boolean }) {
  const [failed, setFailed] = useState(false);
  const t = useTheme();
  const frame: ViewStyle = {
    width: size, height: size, borderRadius: size / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
    backgroundColor: MONO[hash(name) % MONO.length], borderWidth: ring ? 3 : 0, borderColor: t.colors.primary,
  };
  return (
    <View style={frame} accessibilityLabel={name}>
      {uri && !failed
        ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} onError={() => setFailed(true)} />
        : <Text color={palette.paper} style={{ ...font('bold'), fontSize: size * 0.42, lineHeight: size * 0.7, textAlign: 'center' }}>{initial(name)}</Text>}
    </View>
  );
}

/** Salon logo, or its first letter on brass in a rounded square. */
export function SalonMark({ name, uri, size = 56 }: { name: string; uri?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, overflow: 'hidden', backgroundColor: palette.brass, alignItems: 'center', justifyContent: 'center' }}>
      {uri && !failed
        ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} onError={() => setFailed(true)} />
        : <Text color={palette.ink} style={{ ...font('bold'), fontSize: size * 0.46, lineHeight: size * 0.75, textAlign: 'center' }}>{initial(name)}</Text>}
    </View>
  );
}

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** A rounded tile holding an icon: service rows, action tiles, empty states. */
export function IconTile({ name, size = 44, tone = 'brass' }: { name: IconName; size?: number; tone?: 'brass' | 'ink' | 'oxblood' }) {
  const t = useTheme();
  const bg = tone === 'ink' ? t.colors.surfaceAlt : tone === 'oxblood' ? 'rgba(122,46,46,0.28)' : t.colors.primarySoft;
  const fg = tone === 'oxblood' ? '#E39A8F' : t.colors.primary;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: bg, borderWidth: 1, borderColor: tone === 'brass' ? 'rgba(201,160,99,0.28)' : t.colors.border, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={name} size={size * 0.5} color={fg} />
    </View>
  );
}

/** An empty screen that says what to do next, with an optional action. */
export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: t.spacing.xxl, paddingHorizontal: t.spacing.lg, gap: t.spacing.md }}>
      <IconTile name={icon} size={72} />
      <Text variant="title" style={{ textAlign: 'center' }}>{title}</Text>
      {body ? <Text muted style={{ textAlign: 'center' }}>{body}</Text> : null}
      {action ? <View style={{ alignSelf: 'stretch' }}>{action}</View> : null}
    </View>
  );
}
