import { useEffect, useRef, useState } from "react";
import { browserStorage, localClientId, newSubmissionId, readStored, writeStored } from "../../submissionIdentity.js";
import { instagramApi, ownerRead } from "./instagramQueue.js";
import { sourceLink } from "./videoPart.js";

const receiptContract = "InstagramQueueReceipt";

export function useInstagramSubmission(projectId, enabled, workspace) {
  const scope = `clipr:instagram-queue:${projectId}`;
  const storage = browserStorage();
  const [state, setState] = useState({ receipt: null, busy: false, error: "", retry: false });
  const identity = useRef(readStored(storage, scope));
  const active = useRef(null);

  function remember(value) {
    const stored = readStored(storage, scope);
    if (value || stored?.idempotency_key === identity.current?.idempotency_key) writeStored(storage, scope, value);
    identity.current = value;
  }

  function run(task) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const deadline = setTimeout(() => controller.abort(), 30000);
    setState({ receipt: null, busy: true, error: "", retry: false });
    task(controller.signal).then(receipt => {
      if (active.current !== controller) return;
      if (receipt) remember(null);
      setState({ receipt, busy: false, error: "", retry: false });
    }).catch(error => {
      if (active.current !== controller) return;
      setState({ receipt: null, busy: false, retry: Boolean(identity.current), error: controller.signal.aborted
        ? "Waiting for a queue receipt timed out. Check the saved submission before trying again." : error.message });
    }).finally(() => {
      clearTimeout(deadline);
      if (active.current === controller) active.current = null;
    });
  }

  async function findReceipt(signal) {
    if (!identity.current) return null;
    try {
      return await ownerRead(() => instagramApi(`projects/${projectId}/queue/recover`,
        { method: "POST", body: identity.current, signal, contract: receiptContract }), signal);
    } catch (error) {
      if (error.code === "intake_missing") return null;
      throw error;
    }
  }

  const recover = () => run(async signal => {
    const receipt = await findReceipt(signal);
    if (!receipt && identity.current) throw new Error("No receipt yet. Confirm the settings and queue the link again to reuse the same submission.");
    return receipt;
  });

  useEffect(() => {
    if (enabled && identity.current) run(findReceipt);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [enabled, projectId]);

  return { ...state, recover, submit(consent, approvedDraft) {
    if (!enabled) return;
    run(async signal => {
      if (identity.current) {
        const receipt = await findReceipt(signal);
        if (receipt) return receipt;
      }
      const saved = await workspace.client.flush();
      if (signal.aborted) throw signal.reason;
      if (!saved || Object.entries(approvedDraft).some(([key, value]) =>
        (saved.draft[key] ?? null) !== (value ?? null)) || saved.draft.source_asset_id) {
        throw new Error("The saved clip settings changed. Review them and confirm again.");
      }
      remember(identity.current || { client_id: localClientId(storage), idempotency_key: newSubmissionId() });
      const body = { ...identity.current, expected_revision: saved.project.current_revision,
        source_url: sourceLink(saved.draft), consent };
      try {
        return await instagramApi(`projects/${projectId}/queue`,
          { method: "POST", signal, body, contract: receiptContract });
      } catch (error) {
        if (error.code === "idempotency_conflict") {
          const receipt = await findReceipt(signal);
          if (receipt) return receipt;
        }
        if (error.status >= 400 && error.status < 500 && ![401, 403, 408, 409, 429].includes(error.status)) remember(null);
        throw error;
      }
    });
  } };
}
