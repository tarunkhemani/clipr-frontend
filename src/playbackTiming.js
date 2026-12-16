// The saved timeline uses integer microseconds. Convert only at the browser boundary.
export const secondsToUs = (seconds, durationUs) => Math.max(0, Math.min(durationUs,
  Number.isFinite(seconds) ? Math.round(seconds * 1_000_000) : 0));

export function outputTimeUs(manifest, sequenceUs) {
  const [numerator, denominator] = (manifest.clip_rate ?? "1/1").split("/").map(Number);
  return Math.ceil(sequenceUs * denominator / numerator);
}

export function sequenceTimeUs(manifest, outputUs) {
  const [numerator, denominator] = (manifest.clip_rate ?? "1/1").split("/").map(Number);
  return Math.min(manifest.sequence.duration_us, Math.floor(outputUs * numerator / denominator));
}

export function formatTime(timeUs) {
  if (!Number.isSafeInteger(timeUs) || timeUs < 0) return "—";
  const ms = Math.floor(timeUs / 1000), seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return (hours ? String(hours).padStart(2, "0") + ":" : "") +
    String(minutes % 60).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0") + "." + String(ms % 1000).padStart(3, "0");
}

export function activeGroupIndex(groups, timeUs) {
  let left = 0, right = groups.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (groups[middle].timeline.start_us <= timeUs) left = middle + 1;
    else right = middle;
  }
  const index = left - 1;
  return index >= 0 && timeUs < groups[index].timeline.end_us ? index : -1;
}

export function activeWordIds(group, timeUs) {
  return new Set((group?.words || []).filter(word => word.timeline.start_us <= timeUs && timeUs < word.timeline.end_us).map(word => word.id));
}

export function sourceClocks(manifest, outputUs) {
  if (outputUs > (manifest.output_duration_us ?? manifest.sequence.duration_us)) return [];
  const timeUs = sequenceTimeUs(manifest, outputUs);
  const sequence = manifest.sequence, sourceById = new Map(manifest.sources.map(source => [source.asset_id, source]));
  const active = item => item.timeline.start_us <= timeUs &&
    (timeUs < item.timeline.end_us || (timeUs === sequence.duration_us && item.timeline.end_us === timeUs));
  function clock(item, label) {
    if (!item?.source) return null;
    let sourceUs = item.source.start_us + timeUs - item.timeline.start_us;
    const durationUs = sourceById.get(item.asset_id)?.duration_us;
    const loop = manifest.loop_asset_ids.includes(item.asset_id);
    if (loop && durationUs > 0) sourceUs %= durationUs;
    return { label, assetId: item.asset_id, timeUs: sourceUs, loop };
  }
  const visual = sequence.items.find(active);
  const narration = sequence.audio.find(item => item.role === "narration" && active(item));
  return [clock(visual, "Source"), clock(narration, "Narration")].filter(Boolean);
}

export function sourceSeekOptions(manifest, assetId, sourceUs) {
  if (!Number.isSafeInteger(sourceUs) || sourceUs < 0) return [];
  return manifest.sequence.items.filter(item => item.asset_id === assetId && item.source &&
    !manifest.loop_asset_ids.includes(assetId) && item.source.start_us <= sourceUs && sourceUs < item.source.end_us)
    .map(item => ({ itemId: item.id, timeUs: outputTimeUs(manifest, item.timeline.start_us + sourceUs - item.source.start_us) }));
}

const escapeCue = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/[\r\n]+/gu, " ");
const vttTime = us => {
  const ms = Math.round(us / 1000), seconds = Math.floor(ms / 1000);
  return String(Math.floor(seconds / 3600)).padStart(2, "0") + ":" + String(Math.floor(seconds / 60) % 60).padStart(2, "0") +
    ":" + String(seconds % 60).padStart(2, "0") + "." + String(ms % 1000).padStart(3, "0");
};

export function captionVtt(track) {
  const cues = ["WEBVTT", ""];
  for (const group of track?.groups || []) {
    const boundaries = [...new Set([group.timeline.start_us, group.timeline.end_us,
      ...group.words.flatMap(word => [word.timeline.start_us, word.timeline.end_us])])]
      .filter(time => group.timeline.start_us <= time && time <= group.timeline.end_us).sort((a, b) => a - b);
    for (let index = 0; index < boundaries.length - 1; index += 1) {
      const start = boundaries[index], end = boundaries[index + 1];
      if (vttTime(start) === vttTime(end)) continue; // WebVTT's clock is milliseconds; saved seeking retains microseconds.
      const active = activeWordIds(group, start);
      const text = group.words.length ? group.words.map(word => active.has(word.id) ?
        "<c.active>" + escapeCue(word.text) + "</c>" : escapeCue(word.text)).join(" ") : escapeCue(group.text);
      cues.push(group.id + "-" + index, vttTime(start) + " --> " + vttTime(end) + " line:75% align:center", text, "");
    }
  }
  return cues.join("\n");
}
