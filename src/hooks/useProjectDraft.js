import { useEffect, useRef, useState } from "react";
import { createDraftClient } from "../draftClient.js";

export function useProjectDraft(projectId) {
  const [state, setState] = useState({ loading: true, workspace: null, draft: null, name: "", error: "", conflict: null, dirty: false, saving: false });
  const client = useRef(null);
  if (!client.current) client.current = createDraftClient(setState, { projectId });
  useEffect(() => {
    client.current.activate();
    return () => client.current.dispose();
  }, []);
  return { ...state, client: client.current };
}
