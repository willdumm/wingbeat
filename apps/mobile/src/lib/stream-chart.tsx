/**
 * The analytics stream graph, drawn with react-native-svg from core's model and geometry
 * (@wingbeat/core/streamgraph, as the web's SVG is): the stacked region bands, the axes, a
 * legend, and a tapped bucket's values, as the web's hover tooltip shows them. `@expo/ui`'s
 * Chart takes one series and can't stack areas. Sized to the width it's given; the bands'
 * colors are fixed, the chrome follows the theme's tokens.
 */
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import {
  streamBandPaths, streamBucketAt, streamBucketValues, streamXTicks, streamYTicks,
  type PlotRect, type StreamModel, type StreamOptions,
} from '@wingbeat/core/streamgraph';
import { px, useTokens } from './theme';

const HEIGHT = 220;
const MARGIN = { top: 8, right: 8, bottom: 22, left: 40 };
const AXIS_FONT = 10;

/** A region's color swatch (the legend's, the readout's). */
function Swatch({ color }: { color: string }) {
  return <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: color }} />;
}

export function StreamChart({ model, opts }: { model: StreamModel; opts: StreamOptions }) {
  const t = useTokens();
  const [width, setWidth] = useState(0);
  // A bucket index: kept across option changes (the same time, its new values), dropped when
  // the buckets no longer reach it.
  const [picked, setPicked] = useState<number | null>(null);
  const plot = useMemo<PlotRect | null>(() => (width > MARGIN.left + MARGIN.right
    ? { left: MARGIN.left, top: MARGIN.top, width: width - MARGIN.left - MARGIN.right, height: HEIGHT - MARGIN.top - MARGIN.bottom }
    : null), [width]);
  const bands = useMemo(() => (plot ? streamBandPaths(model, opts.normalized, plot) : []), [model, opts.normalized, plot]);
  const pick = picked !== null && picked < model.buckets.length ? picked : null;
  const bucket = pick === null ? null : streamBucketValues(model, pick, opts);
  const bottom = plot ? plot.top + plot.height : 0;
  const label = { color: t['text-secondary'], fontSize: 13 };

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ gap: px(t['space-3']) }}>
      {plot && (
        <Pressable accessibilityLabel="Stream graph" accessibilityHint="Shows the values at the tapped time"
          onPress={(e) => {
            const j = streamBucketAt(model, plot, e.nativeEvent.locationX);
            setPicked(j === pick ? null : j);
          }}>
          <Svg width={width} height={HEIGHT}>
            <Rect x={plot.left} y={plot.top} width={plot.width} height={plot.height} fill={t['surface-0']} rx={1} />
            {streamYTicks(model, opts, plot).map((tick) => (
              <G key={tick.label}>
                <Line x1={plot.left} y1={tick.at} x2={plot.left + plot.width} y2={tick.at} stroke={t['border-subtle']} strokeWidth={1} />
                <SvgText x={plot.left - 5} y={tick.at + 4} textAnchor="end" fill={t['text-faint']} fontSize={AXIS_FONT}>{tick.label}</SvgText>
              </G>
            ))}
            <Defs>
              <ClipPath id="stream-plot"><Rect x={plot.left} y={plot.top} width={plot.width} height={plot.height} /></ClipPath>
            </Defs>
            <G clipPath="url(#stream-plot)">
              {bands.flatMap((paths, ri) => paths.map((d, k) => (
                <Path key={`${model.series[ri].name}-${k}`} d={d} fill={model.series[ri].color} fillOpacity={0.82} />
              )))}
            </G>
            {pick !== null && (() => {
              const bw = plot.width / model.buckets.length;
              return <Rect x={plot.left + pick * bw} y={plot.top} width={bw} height={plot.height} fill={t['text-primary']} fillOpacity={0.12} />;
            })()}
            <Line x1={plot.left} y1={plot.top} x2={plot.left} y2={bottom} stroke={t['border']} strokeWidth={1} />
            <Line x1={plot.left} y1={bottom} x2={plot.left + plot.width} y2={bottom} stroke={t['border']} strokeWidth={1} />
            {streamXTicks(model, plot).map((tick) => (
              <G key={tick.label}>
                <Line x1={tick.at} y1={bottom} x2={tick.at} y2={bottom + 4} stroke={t['border']} strokeWidth={1} />
                <SvgText x={tick.at} y={bottom + 15} textAnchor="middle" fill={t['text-faint']} fontSize={AXIS_FONT}>{tick.label}</SvgText>
              </G>
            ))}
          </Svg>
        </Pressable>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: px(t['space-3']), rowGap: px(t['space-1']) }}>
        {model.series.map((s) => (
          <View key={s.name} style={{ flexDirection: 'row', alignItems: 'center', gap: px(t['space-1']) }}>
            <Swatch color={s.color} />
            <Text style={label}>{s.name}</Text>
          </View>
        ))}
      </View>
      {bucket ? (
        <View style={{ gap: px(t['space-1']) }}>
          <Text style={{ ...label, color: t['text-primary'], fontWeight: '600' }}>{bucket.label}</Text>
          {bucket.values.length === 0 && <Text style={label}>No flights</Text>}
          {bucket.values.map((v) => (
            <View key={v.name} style={{ flexDirection: 'row', alignItems: 'center', gap: px(t['space-2']) }}>
              <Swatch color={v.color} />
              <Text style={{ ...label, flex: 1 }}>{v.name}</Text>
              <Text style={{ ...label, fontVariant: ['tabular-nums'] }}>{v.value}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={{ ...label, color: t['text-faint'] }}>Tap the graph for its values at that time.</Text>
      )}
    </View>
  );
}
