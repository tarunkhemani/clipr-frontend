import { useEffect, useRef, useState } from "react";
import { onReturn } from "../connection.js";
import { createReadClient, emptyRead } from "../readClient.js";

export function useRead(load, timeoutMessage) {
  const [state, setState] = useState(emptyRead);
  const client = useRef(null);
  if (!client.current) client.current = createReadClient(load, setState, { timeoutMessage });
  useEffect(() => {
    client.current.activate();
    const stop = onReturn(() => client.current.reconnect());
    return () => { stop(); client.current.dispose(); };
  }, []);
  return { ...state, refresh: client.current.refresh };
}
