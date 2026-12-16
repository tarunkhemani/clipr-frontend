const rates = [["1/1", "1×"], ["5/4", "1.25×"], ["3/2", "1.5×"], ["2/1", "2×"]];

export function SpeedChoice({ label, value, disabled, onChange }) {
  return <label>{label}{" "}
    <select value={value ?? "1/1"} disabled={disabled} onChange={event => onChange(event.target.value)}>
      {rates.map(([rate, text]) => <option key={rate} value={rate}>{text}</option>)}
    </select>
  </label>;
}
