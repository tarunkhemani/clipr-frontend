import { useEffect, useId } from "react";
import { useVoices } from "../hooks/useVoices.js";
import { styles as s } from "../ui/styles.js";

export function VoiceSelect({ value, onChange, onAvailabilityChange }) {
  const inputId = useId();
  const { data, loading, error, refresh } = useVoices();
  const voices = data || [], listed = voices.some(voice => voice.key === value);
  const ready = listed && !loading && !error;
  useEffect(() => { onAvailabilityChange?.(ready); }, [ready, onAvailabilityChange]);
  return <div className="voice-select" aria-busy={loading}>
    <label htmlFor={inputId} style={s.optionLabel}>Narration voice</label>
    <select id={inputId} style={s.select} value={value} disabled={!voices.length || loading}
      onChange={event => onChange(event.target.value)}>
      {!listed && <option value={value} disabled>{loading ? "Loading voices…" : "Saved voice · not confirmed"}</option>}
      {voices.map(voice => <option key={voice.key} value={voice.key}>{voice.label}</option>)}
    </select>
    {loading && <p className="job-muted" role="status">Loading available voices…</p>}
    {error && <div className="job-notice" role="alert"><p>{error} Your saved voice is kept.</p>
      <button type="button" className="job-button" disabled={loading} onClick={refresh}>Retry loading voices</button></div>}
    {!loading && !error && !listed && voices.length > 0 && <div className="job-notice" role="alert">
      <p>Your saved voice is no longer listed. Choose an available voice or reload the list.</p>
      <button type="button" className="job-button" onClick={refresh}>Reload voices</button></div>}
  </div>;
}
