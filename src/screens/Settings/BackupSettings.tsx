import { Surface } from "../../components/ui/PageLayout";
import { notify, notifyRemoval, operationError } from "../../services/feedback";
import { TextInput } from "../../components/ui/Controls";
import { useRef, useState } from "react";
import { Download, Upload, Database } from "../../components/icons";
import { exportData } from "../../services/backup";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { OperationFeedback } from "../../components/ui/Feedback";
import { BackupRepo, type BackupPreview } from "../../db/repositories/BackupRepo";
import {
  milestones,
  planBackup,
  type ConflictChoices,
  type ImportMode,
} from "../../db/backupMerge";
import "./BackupSettings.css";

const quantity = (count: number, item: string, plural = item + "s") =>
  count + " " + (count === 1 ? item : plural);
const display = (value: unknown) =>
  typeof value === "string" ? value || "(Empty)" : (JSON.stringify(value) ?? "(Not recorded)");
export function BackupSettings() {
  const [exporting, setExporting] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [progress, setProgress] = useState("");
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<BackupPreview>();
  const [mode, setMode] = useState<ImportMode>("merge");
  const [choices, setChoices] = useState<ConflictChoices>({});
  const [confirmReplace, setConfirmReplace] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const controller = useRef<AbortController | null>(null);
  const commitGuard = useRef(false);
  const plan = preview ? planBackup(preview.data, preview.before, mode, choices) : undefined;
  const busy = preparing || committing;
  const sessions = preview?.data.logs.flatMap((log) => log.playSessions ?? []) ?? [];
  const completions = preview?.data.logs.flatMap(milestones) ?? [];
  function close() {
    controller.current?.abort();
    controller.current = null;
    setPreparing(false);
    setFileName("");
    setPreview(undefined);
    setDialogError("");
    setConfirmReplace(false);
  }
  async function handleExport() {
    if (exporting || busy) return;
    setExporting(true);
    setError("");
    try {
      const saved = await exportData();
      if (saved)
        notify(window.desktop?.saveBackup ? "Backup saved" : "Backup download started", {
          intent: "success",
        });
    } catch (err) {
      setError(
        operationError(err, "Could not export your backup. Check available storage and try again.")
      );
    } finally {
      setExporting(false);
    }
  }
  async function prepare(file: File) {
    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;
    setFileName(file.name);
    setPreparing(true);
    setProgress("Reading backup...");
    setPreview(undefined);
    setError("");
    setDialogError("");
    setReceipt("");
    setChoices({});
    setMode("merge");
    setConfirmReplace(false);
    try {
      const text = await file.text();
      const next = await BackupRepo.previewBackup(
        text,
        (pct, message) => {
          if (!abort.signal.aborted) setProgress(message + " " + pct + "%");
        },
        abort.signal
      );
      if (!abort.signal.aborted) setPreview(next);
    } catch (failure) {
      if (!abort.signal.aborted)
        setDialogError(
          operationError(
            failure,
            "Cannot read this backup. Choose a supported Gamelog JSON file."
          ) + " Your library was not changed."
        );
    } finally {
      if (!abort.signal.aborted) setPreparing(false);
    }
  }
  async function commit() {
    if (!preview || commitGuard.current || exporting) return;
    if (mode === "replace" && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    commitGuard.current = true;
    setCommitting(true);
    setDialogError("");
    setProgress("Saving collection and recovery copy...");
    try {
      const { recoveryId, plan: saved } = await BackupRepo.applyPreview(preview, mode, choices);
      setReceipt(
        saved.added || saved.updated || saved.removed
          ? saved.added +
              " added · " +
              saved.updated +
              " updated · " +
              saved.removed +
              " removed · " +
              saved.unchanged +
              " unchanged. Recovery copy available in Recently removed."
          : "No changes were needed. This collection already contains the selected records."
      );
      notifyRemoval("Backup imported", recoveryId);
      close();
    } catch (failure) {
      const name = (failure as { name?: string })?.name;
      setDialogError(
        (name === "QuotaExceededError"
          ? "There is not enough storage to save both the collection and its recovery copy. Free up storage and retry."
          : operationError(failure, "Could not restore the backup. Check storage and try again.")) +
          " Your library was not changed."
      );
    } finally {
      setCommitting(false);
      commitGuard.current = false;
    }
  }
  return (
    <Surface className="settings-card">
      <div className="settings-card-header">
        <Database size={24} color="var(--app-accent)" />
        <h2>Backup and restore</h2>
      </div>
      <p className="settings-card-description">
        Portable backups include your games, logs, play sessions, completion milestones, lists and
        tags. Full v2 backups work offline on macOS and Windows; older files may need catalog
        details. Preferences, credentials, derived AI caches, active timers and recovery copies stay
        on this device.
      </p>
      {window.desktop?.openBackupFolder && (
        <p className="settings-card-description">
          Gamelog saves a daily backup while the app is open in its Application Support folder.
        </p>
      )}
      <div className="backup-actions">
        {window.desktop?.openBackupFolder && (
          <Button
            variant="secondary"
            onClick={() =>
              void window.desktop
                ?.openBackupFolder?.()
                .catch((failure) =>
                  setError(operationError(failure, "Could not open the backup folder."))
                )
            }
          >
            Open backup folder
          </Button>
        )}
        <Button
          variant="secondary"
          loading={exporting}
          disabled={busy}
          onClick={() => void handleExport()}
        >
          <Download size={18} />
          Export backup
        </Button>
        <Button
          ref={importButton}
          variant="primary"
          disabled={busy || exporting}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={18} />
          Import backup...
        </Button>
        <TextInput
          type="file"
          accept=".json,application/json"
          ref={fileInputRef}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void prepare(file);
          }}
          style={{ display: "none" }}
        />
      </div>
      <OperationFeedback error={error} />
      {receipt && (
        <div className="backup-receipt" role="status">
          <strong>Import completed successfully!</strong>
          <p>{receipt}</p>
        </div>
      )}
      <Modal
        isOpen={Boolean(fileName)}
        title={confirmReplace ? "Replace your collection?" : "Review backup"}
        onClose={close}
        busy={committing}
        initialFocusRef={cancelButton}
        restoreFocusRef={importButton}
        width={680}
      >
        <div className="backup-preview">
          <p className="backup-filename">{fileName}</p>
          <OperationFeedback
            error={dialogError}
            busy={busy}
            message={busy ? progress : undefined}
          />
          {preview && plan && !confirmReplace && !committing && (
            <>
              <p role="status">
                Format v{preview.data.version} · {quantity(preview.data.games.length, "game")} ·{" "}
                {quantity(preview.data.logs.length, "log")} ·{" "}
                {quantity(preview.data.lists.length, "list")} ·{" "}
                {quantity(preview.data.tags?.length ?? 0, "tag")}
              </p>
              <p>
                {quantity(sessions.length, "recorded session")} (
                {sessions.filter((session) => session.durationMinutes === undefined).length} unknown
                duration) · {quantity(completions.length, "completion milestone")} (
                {completions.filter((item) => !item.date).length} undated)
              </p>
              {completions.length > 0 && (
                <p>
                  All milestones are preserved in your backup. This version of macOS Activity and
                  Statistics still summarize a single finish per game; the full milestone editor and
                  statistics are planned separately.
                </p>
              )}
              <details className="backup-contents">
                <summary tabIndex={0}>View games and lists in this backup</summary>
                <h3>Games</h3>
                {preview.data.games.length ? (
                  <ul>
                    {preview.data.games.map((game) => (
                      <li key={game.igdbId}>
                        {game.title} ({game.releaseYear || "Unknown year"}) · ID {game.igdbId}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No games recorded.</p>
                )}
                <h3>Lists</h3>
                {preview.data.lists.length ? (
                  <ul>
                    {preview.data.lists.map((list) => (
                      <li key={list.id}>
                        {list.name} · {quantity(list.gameIds.length, "game")}
                        {list.isRanked ? " · Ranked" : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No lists recorded.</p>
                )}
              </details>
              <fieldset className="backup-mode">
                <legend>How should this backup be restored?</legend>
                <label>
                  <input
                    type="radio"
                    name="backup-mode"
                    checked={mode === "merge"}
                    onChange={() => setMode("merge")}
                  />{" "}
                  Merge — keep your collection and add missing records
                </label>
                <label>
                  <input
                    type="radio"
                    name="backup-mode"
                    checked={mode === "replace"}
                    onChange={() => setMode("replace")}
                  />{" "}
                  Replace — restore only the records in this backup
                </label>
              </fieldset>
              <p role="status">
                {plan.added} added · {plan.updated} updated · {plan.removed} removed ·{" "}
                {plan.unchanged} unchanged
              </p>
              {plan.missingTags > 0 && (
                <p role="status">
                  {plan.missingTags} legacy tag definitions are missing. Their original IDs will be
                  kept as placeholder names; rename them after restoring.
                </p>
              )}
              {mode === "merge" && (
                <p>
                  Distinct recorded history is preserved. Identical legacy sessions without IDs are
                  matched by date, duration and multiplicity; if their details differ, both are
                  kept. Your existing personal values are kept unless you choose the backup value.
                </p>
              )}
              {mode === "merge" && plan.conflicts.length > 0 && (
                <section aria-label="Conflicting values">
                  <h3>Review {quantity(plan.conflicts.length, "conflict")}</h3>
                  {plan.conflicts.map((conflict) => (
                    <fieldset key={conflict.key} className="backup-conflict">
                      <legend>
                        {conflict.label} — {conflict.field}
                      </legend>
                      <label>
                        <input
                          type="radio"
                          name={conflict.key}
                          checked={choices[conflict.key] !== "incoming"}
                          onChange={() =>
                            setChoices((current) => ({ ...current, [conflict.key]: "local" }))
                          }
                        />{" "}
                        Keep current: <span>{display(conflict.local)}</span>
                      </label>
                      <label>
                        <input
                          type="radio"
                          name={conflict.key}
                          checked={choices[conflict.key] === "incoming"}
                          onChange={() =>
                            setChoices((current) => ({ ...current, [conflict.key]: "incoming" }))
                          }
                        />{" "}
                        Use backup: <span>{display(conflict.incoming)}</span>
                      </label>
                    </fieldset>
                  ))}
                </section>
              )}
            </>
          )}
          {confirmReplace && plan && (
            <p>
              This replaces your active games, logs, lists and tags ({plan.removed} records removed,{" "}
              {plan.updated} changed). A recovery copy will be saved before the changes commit.
              Preferences are not changed.
            </p>
          )}
        </div>
        <div className="backup-dialog-footer">
          <Button
            variant="secondary"
            ref={cancelButton}
            disabled={committing}
            onClick={() => (confirmReplace ? setConfirmReplace(false) : close())}
          >
            {confirmReplace ? "Back" : "Cancel"}
          </Button>
          {preview && (
            <Button
              variant={mode === "replace" ? "danger" : "primary"}
              disabled={busy}
              loading={committing}
              onClick={() => void commit()}
            >
              {mode === "merge"
                ? "Merge (Add & Update)"
                : confirmReplace
                  ? "Replace collection"
                  : "Continue to replace"}
            </Button>
          )}
        </div>
      </Modal>
    </Surface>
  );
}
