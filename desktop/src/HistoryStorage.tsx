import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { dateTime, exactBytes, readableBytes, whole } from "./history";

type Storage = { bytes: number | null; days: number | null };
type Expiry = { before: number; appRows: number; interfaceRows: number };
type Draft = { expected: number | null; days: number | null };

function policyLabel(days: number | null) {
  return days === null ? "Keep all history" : `Keep ${days} days`;
}

export function HistoryStorage() {
  const [isOpen, setOpen] = useState(false);
  const [storage, setStorage] = useState<Storage>();
  const [storageError, setStorageError] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const [expiry, setExpiry] = useState<Expiry>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmTitle = useRef<HTMLHeadingElement>(null);
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const version = revision.current;
      try {
        const result = await invoke<Storage>("history_storage");
        if (active && version === revision.current) {
          setStorage(result);
          setStorageError("");
        }
      } catch (error) {
        if (active && version === revision.current) setStorageError(String(error));
      }
      if (active) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useLayoutEffect(() => {
    if (isOpen) dialog.current?.showModal();
  }, [isOpen]);

  useEffect(() => {
    if (expiry) confirmTitle.current?.focus();
  }, [expiry]);

  function open() {
    const days = storage?.days ?? null;
    setDraft(storage?.bytes != null && !storageError ? { expected: days, days } : undefined);
    setExpiry(undefined);
    setError("");
    setOpen(true);
  }

  async function submit() {
    if (!draft || busy || draft.days === draft.expected) return;
    setBusy(true);
    setError("");
    try {
      if (shorter && !expiry) {
        setExpiry(await invoke<Expiry>("preview_history_retention", { days: draft.days }));
        return;
      }
      await invoke("save_history_retention", { expected: draft.expected, days: draft.days });
      revision.current++;
      setStorage((current) => current && { ...current, days: draft.days });
      dialog.current?.close();
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  const size = storage?.bytes == null ? null : String(storage.bytes);
  const currentPolicy = policyLabel(storage?.days ?? null);
  const shorter = draft && draft.days !== null && (draft.expected === null || draft.days < draft.expected);
  const options = [7, 30, 90, 365];
  if (draft?.days != null && !options.includes(draft.days)) options.push(draft.days);

  return (
    <section aria-labelledby="storage-title">
      <h2 id="storage-title">History Storage</h2>
      <p className="muted" role="status">{storageError ? "Unavailable" : size === null
        ? storage ? "No database" : "Checking…"
        : `${readableBytes(size)} · ${currentPolicy}`}</p>
      <button type="button" className="history-storage-trigger" aria-haspopup="dialog"
        disabled={!storage && !storageError} onClick={open}>
        Manage Retention
      </button>
      <dialog className="history-storage-dialog" ref={dialog} aria-labelledby="history-storage-title"
        onClose={() => setOpen(false)}
        onCancel={(event) => { if (busy) event.preventDefault(); }}>
        <h2 id="history-storage-title">History Storage</h2>
        {storageError ? <p role="alert">{storageError}</p> : !storage ? (
          <p role="status">Checking history storage…</p>
        ) : size === null ? (
          <p>The recorder creates the database. New recordings keep all history by default.</p>
        ) : (
          <>
            <p><strong>{exactBytes(size)}</strong> for the database and its SQLite sidecar files.</p>
            <p className="muted">SQLite reuses space from expired samples. The file may stay the same size.</p>
          </>
        )}
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          {draft && (expiry ? (
            <div className="history-expiry">
              <h3 tabIndex={-1} ref={confirmTitle}>Confirm {policyLabel(draft.days).toLowerCase()}</h3>
              <p>
                As of this preview, the recorder would permanently remove {whole.format(expiry.appRows)}
                {" application samples and "}{whole.format(expiry.interfaceRows)} interface samples before{" "}
                <time dateTime={new Date(expiry.before * 1000).toISOString()}>{dateTime(expiry.before)} UTC</time>.
                The cutoff moves as recording continues.
              </p>
            </div>
          ) : (
            <label className="history-retention">
              Retention for this database
              <select disabled={busy} value={draft.days ?? ""} onChange={(event) => {
                setError("");
                setDraft({ ...draft, days: event.target.value ? Number(event.target.value) : null });
              }}>
                <option value="">Keep all history</option>
                {options.map((days) => <option key={days} value={days}>{policyLabel(days)}</option>)}
              </select>
            </label>
          ))}
          {error && <p className="history-storage-error" role="alert">{error}</p>}
          <div className="history-storage-actions">
            <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>
              {draft ? "Cancel" : "Close"}
            </button>
            {draft && (
              <button type="submit" disabled={busy || draft.days === draft.expected}>
                {busy ? "Working…" : expiry ? "Confirm retention"
                  : shorter ? "Review expiry" : "Save retention"}
              </button>
            )}
          </div>
        </form>
      </dialog>
    </section>
  );
}
