import { useState } from "react";
import { canNotify, chooseNotice, wantsNotice } from "../jobSignal.js";

export function NotifyChoice() {
  const [on, setOn] = useState(() => wantsNotice());
  const [available, setAvailable] = useState(() => canNotify());
  if (!available) return null;
  return <p className="job-muted job-notify">
    <button type="button" className="job-button" aria-pressed={on} onClick={async () => {
      setOn(await chooseNotice(!on));
      setAvailable(canNotify());
    }}>{on ? "Notification on" : "Notify me when it’s done"}</button>
    <span>{on ? "Keep this tab open. It can be in the background." : "The tab title also shows the progress."}</span>
  </p>;
}
