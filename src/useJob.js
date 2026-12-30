import { useEffect, useRef, useState } from "react";
import { onReturn } from "./connection.js";
import { createJobClient, initialJobState } from "./jobClient.js";
import { createJobDetailsClient, emptyJobDetails } from "./jobDetailsClient.js";

export function useJob(scope, options = {}) {
  const [state, setState] = useState(initialJobState);
  const [details, setDetails] = useState(emptyJobDetails);
  const client = useRef(null);
  const detailsClient = useRef(null);
  if (!client.current) client.current = createJobClient(setState, { ...options, scope });
  if (!detailsClient.current) detailsClient.current = createJobDetailsClient(setDetails);
  useEffect(() => {
    client.current.activate();
    detailsClient.current.activate();
    const reconnect = () => { client.current.reconnect(); detailsClient.current.reconnect(); };
    const stop = onReturn(reconnect);
    return () => {
      stop();
      client.current.dispose();
      detailsClient.current.dispose();
    };
  }, []);
  useEffect(() => { detailsClient.current.observe(state.job); }, [state.job]);
  return { ...state, details, detailsClient: detailsClient.current, client: client.current, setError: client.current.setError };
}
