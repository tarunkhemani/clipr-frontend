function ClipChoice({ legend, name, options, value, onChange, disabled, invalid, children }) {
  return <fieldset className={`clip-layout${invalid ? " needs-choice" : ""}`} disabled={disabled}>
    <legend>{legend}</legend>
    <div className="clip-layout-options">
      {options.map(([enabled, label]) => <label key={label}>
        <input type="radio" name={name} checked={value === enabled} onChange={() => onChange(enabled)} />{label}
      </label>)}
    </div>
    {children && <p>{children}</p>}
  </fieldset>;
}

export function ClipLayoutChoice({ includeGameplay, gameplay, onGameChange, savedLegacy, invalid, ...props }) {
  return <>
    <ClipChoice {...props} name="clip-layout" value={includeGameplay}
      options={[[false, "Clip only"], [true, "With looping gameplay"]]} />
    {includeGameplay && <ClipChoice legend="Which gameplay?" name="gameplay" disabled={props.disabled} invalid={invalid}
      options={[["gta", "GTA"], ["subway", "Subway Surfers"]]} value={gameplay} onChange={onGameChange}>
      {!gameplay && (savedLegacy ? "This clip keeps its original gameplay until you choose a replacement."
        : "Choose a game for all clips from this video. Only your original audio plays.")}
      {gameplay === "gta" && <>Uses the first 2 minutes 15 seconds at 1× speed by default. Only your original audio plays.
        {" "}The creator requests a description credit for the cropped footage from{" "}
        <a href="https://www.youtube.com/watch?v=74voi0vlxHE" target="_blank" rel="noreferrer">OrbitalNCG + (CC BY)</a>.</>}
      {gameplay === "subway" && "Gameplay starts at 1.5× speed. Only your original audio plays."}
    </ClipChoice>}
  </>;
}

export function ClipCaptionChoice({ includeCaptions, ...props }) {
  return <ClipChoice {...props} name="clip-captions" value={includeCaptions}
    options={[[true, "With captions"], [false, "Without captions"]]} />;
}
