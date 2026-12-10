function ClipChoice({ legend, name, options, value, onChange, disabled, children }) {
  return <fieldset className="clip-layout" disabled={disabled}>
    <legend>{legend}</legend>
    <div className="clip-layout-options">
      {options.map(([enabled, label]) => <label key={label}>
        <input type="radio" name={name} checked={value === enabled} onChange={() => onChange(enabled)} />{label}
      </label>)}
    </div>
    {children && <p>{children}</p>}
  </fieldset>;
}

export function ClipLayoutChoice({ includeGameplay, ...props }) {
  return <ClipChoice {...props} name="clip-layout" value={includeGameplay}
    options={[[false, "Clip only"], [true, "With looping gameplay"]]} />;
}

export function ClipCaptionChoice({ includeCaptions, ...props }) {
  return <ClipChoice {...props} name="clip-captions" value={includeCaptions}
    options={[[true, "With captions"], [false, "Without captions"]]} />;
}
