import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Tooltip } from "@deepseek-ai/dsh-client-ui-primitives";
import type { AudioDeviceRpcEntry, RecordingRpcView } from "../recording/rpc-contract.js";
import type { PanelViewProps } from "./RecordingPanelView.js";
import type { MeetingReferenceLocaleKey } from "./meeting-reference-locales.js";
import { recordingIcons, recordingWavePaths } from "./recording-icon-assets.js";
import styles from "./RecordingPanel.module.css";

export function RecordingIcon({ name }: { readonly name: keyof typeof recordingIcons }) {
  const asset = recordingIcons[name];
  return name === "stop" ? <img className={styles.actionIcon} src={asset} alt="" />
    : <span aria-hidden="true" className={`${styles.icon} ${styles[name] ?? ""}`}
      style={{ maskImage: `url("${asset}")` }} />;
}

function Wave({ view, translate }: Pick<PanelViewProps, "view" | "translate">) {
  const moving = view?.phase === "recording" && [view.mic, view.system]
    .some(track => track.state === "on" && track.errorCode === null);
  return <svg className={styles.wave} data-recording-wave={moving ? "moving" : "still"}
    viewBox="0 0 18 18" width="18" height="18" role="img" aria-label={translate("panel.activity")}>
    {recordingWavePaths.map((path, index) => <path key={index} d={path} fill="currentColor" />)}
  </svg>;
}

/** True while a live meeting is being captured, paused or not. */
export function isCapturing(view: RecordingRpcView | null): boolean {
  return view?.phase === "recording" || view?.phase === "paused";
}

function MainControl({ pending, pendingAction, run, translate, view }: Pick<PanelViewProps, "pending" | "pendingAction" | "run" | "translate" | "view">) {
  const capturing = isCapturing(view);
  // Only start/stop put the main control into a busy state; a pause in flight
  // leaves the run control alone and disables itself.
  const busyPhase = pendingAction === "start" || pendingAction === "stop"
    ? pendingAction === "start" ? "starting" : "finalizing"
    : view?.phase === "starting" || view?.phase === "finalizing" ? view.phase : null;
  const busy = busyPhase !== null;
  const stopping = busyPhase === "finalizing" && view?.recordingEndedAtMs == null;
  const label = translate(stopping ? "panel.stopping"
    : busyPhase !== null ? `phase.${busyPhase}` as MeetingReferenceLocaleKey
      : capturing ? "panel.stop" : view ? "panel.startNew" : "panel.start");
  return <Tooltip label={label}>
    <Button variant="ghost" className={styles.mainControl} aria-label={label}
      disabled={pending || busy} onClick={() => void run(capturing && view
        ? { action: "stop", meeting_id: view.meetingId } : { action: "start" })}>
      {busy ? <span className={styles.spinner} aria-hidden="true" />
        : <RecordingIcon name={capturing ? "stop" : "play"} />}
      {view?.phase === "recording" && !busy && <Wave view={view} translate={translate} />}
    </Button>
  </Tooltip>;
}

/**
 * Why importing is unavailable right now, or null when it is allowed. A
 * disabled button is skipped by the mouse and the keyboard, so the reason has
 * to travel in the tooltip, and the click handler repeats the same test rather
 * than relying on the attribute alone.
 */
export function importBlockedReason(
  view: RecordingRpcView | null,
  pending: boolean,
): MeetingReferenceLocaleKey | null {
  if (pending) return "panel.importDisabled.busy";
  if (view?.phase === "recording" || view?.phase === "paused") return "panel.importDisabled.recording";
  if (view?.phase === "starting" || view?.phase === "finalizing") return "panel.importDisabled.processing";
  return null;
}

function ImportControl({ importAudio, importPending, pending, translate, view }: Pick<PanelViewProps,
"importAudio" | "importPending" | "pending" | "translate" | "view">) {
  const running = importPending === true;
  // One import at a time: a second press while the picker is open is ignored.
  const [pressed, setPressed] = useState(false);
  const inFlight = useRef(false);
  const blocked = running || pressed ? "panel.importDisabled.busy" as const : importBlockedReason(view, pending);
  const press = () => {
    if (blocked !== null || inFlight.current) return;
    inFlight.current = true;
    setPressed(true);
    void Promise.resolve(importAudio?.()).finally(() => { inFlight.current = false; setPressed(false); });
  };
  const label = translate(running ? "panel.importBusy" : "panel.import");
  // A blocked button keeps its name in the tooltip and adds the reason; an idle
  // one explains what pressing it will do.
  const hint = translate(blocked ?? "panel.importing");
  return <Tooltip label={blocked === null ? hint : `${label} · ${hint}`}>
    <Button variant="ghost" className={`${styles.control} ${blocked !== null ? styles.off : ""}`}
      aria-label={label} aria-busy={running} aria-disabled={blocked !== null} disabled={blocked !== null}
      onClick={press}>
      {running ? <span className={styles.spinner} aria-hidden="true" />
        : <RecordingIcon name="ingest" />}
    </Button>
  </Tooltip>;
}

/**
 * Pausing is not stopping: the meeting, its clock and its draft all survive, so
 * the control only exists while one is being captured and turns into its
 * reverse when the meeting is paused.
 */
function PauseControl({ pending, pendingAction, run, translate, view }: Pick<PanelViewProps, "pending" | "pendingAction" | "run" | "translate" | "view">) {
  // Always visible: the control keeps its place so the row does not reflow when
  // a recording starts, and it says what it will do.
  const paused = view?.phase === "paused";
  const label = paused ? translate("panel.resume") : translate("panel.pause");
  const busyLabel = pendingAction === "pause" ? translate("panel.pausing") : translate("panel.resuming");
  const busy = pendingAction === "pause" || pendingAction === "resume";
  return <Tooltip label={busy ? busyLabel : label}>
    <Button variant="ghost" className={styles.control} aria-label={label} aria-pressed={paused}
      disabled={pending || busy || !isCapturing(view) || view === null}
      onClick={() => void run({
        action: paused ? "resume" : "pause", meeting_id: view?.meetingId ?? "",
      })}>
      {busy ? <span className={styles.spinner} aria-hidden="true" />
        : <RecordingIcon name={paused ? "resume" : "pause"} />}
    </Button>
  </Tooltip>;
}

function Chevron() {
  return <svg aria-hidden="true" viewBox="0 0 12 12" width="12" height="12" className={styles.caretIcon}>
    <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

/** The menu needs roughly this much room above the header before it flips below the control. */
const MENU_CLEARANCE = 260;

export function opensBelow(anchorTop: number, clearance = MENU_CLEARANCE): boolean {
  return anchorTop < clearance;
}

function DeviceMenu({ anchor, devices, menuRef, onChoose, onClose, selectedUID, track, translate }: {
  readonly anchor: HTMLElement | null;
  readonly devices: readonly AudioDeviceRpcEntry[] | null;
  readonly menuRef: React.RefObject<HTMLDivElement | null>;
  readonly onChoose: (uid: string) => void;
  readonly onClose: () => void;
  readonly selectedUID: string;
  readonly track: "mic" | "system";
  readonly translate: PanelViewProps["translate"];
}) {
  const options = devices?.filter(device => track === "mic" ? device.input_channels > 0 : device.output_channels > 0);
  const [below, setBelow] = useState(false);
  // The panel floats near the bottom of the window, so the menu normally opens upwards;
  // it flips below the control when there is not enough room above.
  useLayoutEffect(() => {
    if (anchor === null) return;
    setBelow(opensBelow(anchor.getBoundingClientRect().top));
  }, [anchor]);
  const item = (uid: string, name: string) => <button key={uid} type="button" role="menuitemradio"
    aria-checked={selectedUID === uid} className={styles.menuItem}
    onClick={() => { onChoose(uid); onClose(); }}>
    <span className={styles.menuCheck}>{selectedUID === uid ? "✓" : ""}</span>{name}
  </button>;
  return <div ref={menuRef} className={styles.menu} data-below={below ? "true" : undefined} role="menu"
    aria-label={translate(track === "mic" ? "panel.micDevice" : "panel.systemDevice")}>
    {item("", translate("panel.deviceDefault"))}
    {options === undefined
      ? <span className={styles.menuEmpty} role="menuitem" aria-disabled="true">{translate("panel.devicesUnavailable")}</span>
      : options.map(device => item(device.uid, device.name))}
  </div>;
}

function TrackButton({ devices, pending, pendingAction, refreshDevices, run, selectDevice, selectedDevices,
  track, translate, view }: PanelViewProps & { readonly track: "mic" | "system" }) {
  const state = view?.[track];
  const available = view?.phase === "recording" && pendingAction !== "stop";
  const requested = available && (state?.requested ?? false);
  const action = track === "mic"
    ? requested ? "mic_off" as const : "mic_on" as const
    : requested ? "system_off" as const : "system_on" as const;
  const label = translate(track === "mic"
    ? requested ? "panel.micOn" : "panel.micOff"
    : requested ? "panel.systemOn" : "panel.systemOff");
  const icon = track === "mic" ? requested ? "mic" : "micOff" : requested ? "system" : "systemOff";
  const selectedUID = track === "mic" ? selectedDevices.mic : selectedDevices.system;
  const [open, setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const toggleMenu = useCallback(() => {
    setOpen(current => !current);
    void refreshDevices();
  }, [refreshDevices]);
  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      const target = event.target as Node;
      if (event instanceof MouseEvent && (group.current?.contains(target) === true
        || menu.current?.contains(target) === true)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [open]);
  const chooseDevice = (uid: string) => { void selectDevice(track, uid); };
  const selectedName = devices?.devices.find(device => device.uid === selectedUID)?.name;
  const caretLabel = translate(track === "mic" ? "panel.micDevice" : "panel.systemDevice");
  return <div className={styles.split} ref={group}>
    <Tooltip label={selectedName === undefined ? label : `${label} · ${selectedName}`}>
      <Button variant="ghost" className={`${styles.control} ${styles.splitMain} ${!requested ? styles.off : ""} ${available && state?.errorCode != null ? styles.warning : ""}`}
        aria-label={label} aria-pressed={requested} disabled={pending || !available}
        onClick={() => view && void run({ action, meeting_id: view.meetingId })}>
        <RecordingIcon name={icon} />
      </Button>
    </Tooltip>
    <Button variant="ghost" className={`${styles.caret} ${open ? styles.caretOpen : ""}`} aria-label={caretLabel}
      aria-haspopup="menu" aria-expanded={open} onClick={toggleMenu}>
      <Chevron />
    </Button>
    {open && <DeviceMenu anchor={group.current} devices={devices?.devices ?? null} menuRef={menu}
      selectedUID={selectedUID} track={track} translate={translate} onChoose={chooseDevice}
      onClose={() => setOpen(false)} />}
  </div>;
}

/**
 * The transport row: import, start or stop, pause or resume, the two tracks,
 * and the reference.
 */
export function RecordingControls(props: PanelViewProps) {
  const canReference = props.hasRecordingHistory || props.view?.recordingStartedAtMs != null;
  return <>
    <ImportControl {...props} />
    <MainControl {...props} />
    <PauseControl {...props} />
    <TrackButton {...props} track="mic" /><TrackButton {...props} track="system" />
    <Tooltip label={props.translate("panel.join")}>
      <Button variant="ghost" className={`${styles.control} ${!canReference ? styles.off : ""}`}
        aria-label={props.translate("panel.join")} disabled={props.pending || !canReference}
        onClick={() => void props.join()}><RecordingIcon name="mention" /></Button>
    </Tooltip>
  </>;
}
