import { useEffect, useRef } from "react";
import { notifyEnd, pageTitle, tabTitle } from "../jobSignal.js";

export function useJobSignal(job, pollError, name) {
  const previous = useRef(null);
  const title = tabTitle(job, { pollError });
  useEffect(() => { document.title = title; }, [title]);
  useEffect(() => () => { document.title = pageTitle; }, []);
  useEffect(() => {
    notifyEnd(previous.current, job, name);
    previous.current = job;
  }, [job]);
}
