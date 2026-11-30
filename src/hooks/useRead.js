import { useEffect, useRef, useState } from "react";
import { createReadClient, emptyRead } from "../readClient.js";

export function useRead(load, timeoutMessage) {
  const [state, setState] = useState(emptyRead);
  const client = useRef(null);
  if (!client.current) client.current = createReadClient(load, setState, { timeoutMessage });
  useEffect(() => {
    client.current.activate();
    const reconnect = () => client.current.reconnect();
    addEventListener("online", reconnect);
    return () => { removeEventListener("online", reconnect); client.current.dispose(); };
  }, []);
  return { ...state, refresh: client.current.refresh };
}
