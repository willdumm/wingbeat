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
  STREAM_BAND_OPACITY, streamBandPaths, streamBucketAt, streamBucketSpan, streamBucketValues, streamXTicks, streamYTicks,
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
  // The tapped bucket, by its start: kept while a bucket starts then (Mode, Scale and the home
  // base change its values, not its time), gone when none does.
  const [pickedStart, setPickedStart] = useState<number | null>(null);
  const plot = useMemo<PlotRect | null>(() => (width > MARGIN.left + MARGIN.right
    ? { left: MARGIN.left, top: MARGIN.top, width: width - MARGIN.left - MARGIN.right, height: HEIGHT - MARGIN.top - MARGIN.bottom }
    : null), [width]);
  const bands = useMemo(() => (plot ? streamBandPaths(model, opts.normalized, plot) : []), [model, opts.normalized, plot]);
  const picked = pickedStart === null ? -1 : model.buckets.findIndex((b) => b.start === pickedStart);
  const readout = picked < 0 ? null : streamBucketValues(model, picked, opts);
  const span = plot && picked >= 0 ? streamBucketSpan(model, plot, picked) : null;
  const bottom = plot ? plot.top + plot.height : 0;
  const textStyle = { color: t['text-secondary'], fontSize: 13 };

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ gap: px(t['space-3']) }}>
      {plot && (
        <Pressable accessibilityLabel="Stream graph" accessibilityHint="Shows the values at the tapped time"
          onPress={(e) => {
            const j = streamBucketAt(model, plot, e.nativeEvent.locationX);
            setPickedStart(j === null || j === picked ? null : model.buckets[j].start);
          }}>
          <Svg width={width} height={HEIGHT}>
            <Rect x={plot.left} y={plot.top} width={plot.width} height={plot.height} fill={t['surface-0']} rx={1} />
            {/* Keyed by place: rounded labels can repeat. */}
            {streamYTicks(model, opts, plot).map((tick, i) => (
              <G key={i}>
                <Line x1={plot.left} y1={tick.at} x2={plot.left + plot.width} y2={tick.at} stroke={t['border-subtle']} strokeWidth={1} />
                <SvgText x={plot.left - 5} y={tick.at + 4} textAnchor="end" fill={t['text-faint']} fontSize={AXIS_FONT}>{tick.label}</SvgText>
              </G>
            ))}
            <Defs>
              <ClipPath id="stream-plot"><Rect x={plot.left} y={plot.top} width={plot.width} height={plot.height} /></ClipPath>
            </Defs>
            <G clipPath="url(#stream-plot)">
              {bands.flatMap((paths, ri) => paths.map((d, k) => (
                <Path key={`${model.series[ri].name}-${k}`} d={d} fill={model.series[ri].color} fillOpacity={STREAM_BAND_OPACITY} />
              )))}
            </G>
            {span && <Rect x={span.left} y={plot.top} width={span.width} height={plot.height} fill={t['text-primary']} fillOpacity={0.12} />}
            <Line x1={plot.left} y1={plot.top} x2={plot.left} y2={bottom} stroke={t['border']} strokeWidth={1} />
            <Line x1={plot.left} y1={bottom} x2={plot.left + plot.width} y2={bottom} stroke={t['border']} strokeWidth={1} />
            {streamXTicks(model, plot).map((tick, i) => (
              <G key={i}>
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
            <Text style={textStyle}>{s.name}</Text>
          </View>
        ))}
      </View>
      {readout ? (
        <View style={{ gap: px(t['space-1']) }}>
          <Text style={{ ...textStyle, color: t['text-primary'], fontWeight: '600' }}>{readout.label}</Text>
          {readout.values.length === 0 && <Text style={textStyle}>No flights</Text>}
          {readout.values.map((v) => (
            <View key={v.name} style={{ flexDirection: 'row', alignItems: 'center', gap: px(t['space-2']) }}>
              <Swatch color={v.color} />
              <Text style={{ ...textStyle, flex: 1 }}>{v.name}</Text>
              <Text style={{ ...textStyle, fontVariant: ['tabular-nums'] }}>{v.value}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={{ ...textStyle, color: t['text-faint'] }}>Tap the graph for its values at that time.</Text>
      )}
    </View>
  );
}
