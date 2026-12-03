import { useEffect, useRef, useState } from "react";
import type { LoadRequest, LoadResponse, BrowseResponse, DiscoverResponse } from "../api";
import { loadExperiment, browseDirectory, discoverFiles } from "../api";

interface Props {
  onLoaded: (resp: LoadResponse) => void;
}

type FileRole = "reactor" | "ir" | "oxygen" | "none";

// ── hh:mm:ss unit ──────────────────────────────────────────────────────────

function TimeUnit({
  value,
  onChange,
  max,
  label,
  name,
}: {
  value: number;
  onChange: (v: number) => void;
  max: number;
  label: string;
  /** Spoken unit name, e.g. "seconds"; the visible label is just "s". */
  name: string;
}) {
  const clamp = (v: number) => Math.min(max, Math.max(0, Math.trunc(v)));
  return (
    <div className="time-unit">
      <button
        type="button"
        className="btn btn-icon"
        aria-label={`Decrease ${name}`}
        onClick={() => onChange(clamp(value - 1))}
      >
        −
      </button>
      {/* Typed entry: −25 s used to take 25 clicks. Arrow keys step it. */}
      <input
        type="number"
        className="time-value"
        inputMode="numeric"
        min={0}
        max={max}
        value={String(value).padStart(2, "0")}
        aria-label={name[0].toUpperCase() + name.slice(1)}
        onChange={(e) => {
          const n = e.target.valueAsNumber;
          onChange(Number.isNaN(n) ? 0 : clamp(n));
        }}
        onFocus={(e) => e.target.select()}
      />
      <button
        type="button"
        className="btn btn-icon"
        aria-label={`Increase ${name}`}
        onClick={() => onChange(clamp(value + 1))}
      >
        +
      </button>
      <span className="time-label" aria-hidden="true">{label}</span>
    </div>
  );
}

// ── pill toggle group ──────────────────────────────────────────────────────

/** One-of-N pills; aria-pressed exposes which one is selected. */
function PillGroup<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
  label,
}: {
  options: readonly { value: T; label: string; ariaLabel?: string; color?: string }[];
  value: T;
  onChange: (v: T) => void;
  labelledBy?: string;
  label?: string;
}) {
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-label={label}
      className="pill-group"
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            aria-label={opt.ariaLabel}
            className={`role-btn${active ? " role-btn--active" : ""}`}
            style={
              active
                ? {
                    background: opt.color ?? "var(--color-primary)",
                    borderColor: opt.color ?? "var(--color-primary)",
                  }
                : undefined
            }
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Turn `API 500: {"detail": "..."}` from apiFetch into the detail text. */
function loadErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const m = msg.match(/^API \d+: ([\s\S]*)$/);
  if (m) {
    try {
      const detail = JSON.parse(m[1]).detail;
      if (typeof detail === "string") return detail;
    } catch {
      // not JSON: show the body as it came
    }
    return m[1];
  }
  return msg;
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** Build initial role map from auto-discovery results. */
function initRoles(disc: DiscoverResponse): Record<string, FileRole> {
  const roles: Record<string, FileRole> = {};
  const allFiles = [...disc.all_txt, ...disc.all_csv];
  const reactorBasenames = new Set(
    disc.reactor_files.map((p) => p.split("/").pop()!),
  );
  const irBasename = disc.ir_file?.split("/").pop() ?? null;
  const oxyBasename = disc.oxygen_file?.split("/").pop() ?? null;

  for (const f of allFiles) {
    if (reactorBasenames.has(f)) roles[f] = "reactor";
    else if (f === irBasename) roles[f] = "ir";
    else if (f === oxyBasename) roles[f] = "oxygen";
    else roles[f] = "none";
  }
  return roles;
}

// ── main component ─────────────────────────────────────────────────────────

export default function FileSelector({ onLoaded }: Props) {
  const [dataDir, setDataDir] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoverResponse | null>(null);

  // manual file role overrides
  const [roles, setRoles] = useState<Record<string, FileRole>>({});
  const [expanded, setExpanded] = useState(false);

  // browser state
  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<BrowseResponse | null>(null);

  // offset
  const [negative, setNegative] = useState(false);
  const [hh, setHH] = useState(0);
  const [mm, setMM] = useState(0);
  const [ss, setSS] = useState(0);

  // catalyst type and CO2 MFC column selection
  const [catalystType, setCatalystType] = useState<"CZA" | "ZA">("CZA");
  const [co2MfcCol, setCo2MfcCol] = useState<string | null>(null);

  // CO2 MFC options: the channels named in this folder's reactor export,
  // falling back to the known names before a folder is picked
  const co2MfcOptions = discovered?.co2_mfc_cols?.length
    ? discovered.co2_mfc_cols
    : [
        "5#10%CO2 RSP",
        "4#CO2 RSP",
        "2#flueCO2 RSP",
        "2#pureCO2 RSP",
        "5#flueCO2 RSP",
      ];

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // auto-discover when dataDir changes
  useEffect(() => {
    if (dataDir) {
      discoverFiles(dataDir)
        .then((d) => {
          setDiscovered(d);
          setRoles(initRoles(d));
          setExpanded(false);
          // a channel picked for the last folder may not exist in this one
          setCo2MfcCol(null);
        })
        .catch(() => {
          setDiscovered(null);
          setRoles({});
        });
    } else {
      setDiscovered(null);
      setRoles({});
    }
  }, [dataDir]);

  // Keyboard focus for the folder browser: the clicked folder row is replaced
  // when its contents load, so focus moves to the new list's first row, and
  // back to Browse when the panel closes.
  const browseBtnRef = useRef<HTMLButtonElement>(null);
  const browserPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (browsing && browseData) {
      browserPanelRef.current
        ?.querySelector<HTMLButtonElement>(".browser-entry")
        ?.focus();
    }
  }, [browsing, browseData]);

  function openBrowser() {
    setBrowsing(true);
    browseDirectory(dataDir ?? ".").then(setBrowseData);
  }

  function navigateTo(path: string) {
    browseDirectory(path).then(setBrowseData);
  }

  function closeBrowser() {
    setBrowsing(false);
    browseBtnRef.current?.focus();
  }

  function selectDir() {
    if (browseData) {
      setDataDir(browseData.path);
      closeBrowser();
    }
  }

  function setRole(file: string, role: FileRole) {
    setRoles((prev) => {
      const next = { ...prev };
      // ir and oxygen are single-select: clear any previous assignment
      if (role === "ir" || role === "oxygen") {
        for (const k of Object.keys(next)) {
          if (next[k] === role) next[k] = "none";
        }
      }
      next[file] = role;
      return next;
    });
  }

  // derive file lists from roles
  const reactorFiles = discovered
    ? Object.entries(roles)
        .filter(([, r]) => r === "reactor")
        .map(([f]) => `${discovered.path}/${f}`)
    : [];
  const irFile = discovered
    ? Object.entries(roles).find(([, r]) => r === "ir")?.[0] ?? null
    : null;
  const oxygenFile = discovered
    ? Object.entries(roles).find(([, r]) => r === "oxygen")?.[0] ?? null
    : null;

  async function handleLoad() {
    if (!discovered || !irFile) return;
    setLoading(true);
    setError(null);
    try {
      const req: LoadRequest = {
        reactor_files: reactorFiles,
        ir_file: `${discovered.path}/${irFile}`,
        oxygen_file: oxygenFile
          ? `${discovered.path}/${oxygenFile}`
          : undefined,
        offset_hours: (negative ? -1 : 1) * (hh + mm / 60 + ss / 3600),
        catalyst_type: catalystType,
        co2_mfc_col: co2MfcCol ?? undefined,
      };
      const resp = await loadExperiment(req);
      onLoaded(resp);
    } catch (e) {
      setError(loadErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  const canLoad = reactorFiles.length > 0 && irFile != null;

  const allFiles = discovered
    ? [...discovered.all_txt, ...discovered.all_csv]
    : [];

  const roleCounts = {
    reactor: Object.values(roles).filter((r) => r === "reactor").length,
    ir: Object.values(roles).filter((r) => r === "ir").length,
    oxygen: Object.values(roles).filter((r) => r === "oxygen").length,
  };

  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h3 className="card-header">Load Experiment</h3>

      {/* ── data directory ── */}
      <div style={{ marginBottom: 14 }}>
        <span className="field-label" id="data-dir-label">Data Directory</span>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <code className="code-display" aria-labelledby="data-dir-label">
            {dataDir ?? "(none selected)"}
          </code>
          <button
            ref={browseBtnRef}
            type="button"
            className="btn"
            aria-expanded={browsing}
            onClick={openBrowser}
          >
            Browse
          </button>
        </div>
      </div>

      {/* ── directory browser ── */}
      {browsing && browseData && (
        <div
          className="browser-panel"
          ref={browserPanelRef}
          role="group"
          aria-label="Choose data directory"
          onKeyDown={(e) => {
            if (e.key === "Escape") closeBrowser();
          }}
        >
          <div className="browser-path">{browseData.path}</div>

          {browseData.parent && (
            <button
              type="button"
              className="browser-entry browser-entry--parent"
              aria-label=".. (parent folder)"
              onClick={() => navigateTo(browseData.parent!)}
            >
              <span aria-hidden="true">⬆</span> ..
            </button>
          )}

          {browseData.dirs.map((d) => (
            <button
              key={d}
              type="button"
              className="browser-entry"
              onClick={() => navigateTo(`${browseData.path}/${d}`)}
            >
              <span aria-hidden="true">📁</span> {d}
            </button>
          ))}

          <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-primary" onClick={selectDir}>
              Select This Directory
            </button>
            <button type="button" className="btn" onClick={closeBrowser}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ── discovered files summary + expandable detail ── */}
      {discovered && allFiles.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <button
            type="button"
            className="discovery-toggle"
            aria-expanded={expanded}
            aria-controls="discovery-panel"
            onClick={() => setExpanded(!expanded)}
          >
            <span
              className="discovery-arrow"
              aria-hidden="true"
              style={{ transform: expanded ? "rotate(90deg)" : "rotate(0deg)" }}
            >
              ▶
            </span>
            <span>
              Found: {roleCounts.reactor} reactor file
              {roleCounts.reactor !== 1 ? "s" : ""}
              {roleCounts.ir ? ", 1 IR file" : ", ⚠ no IR file"}
              {roleCounts.oxygen ? ", 1 oxygen file" : ""}
              <span style={{ color: "var(--color-text-muted)", marginLeft: 6 }}>
                ({allFiles.length} file{allFiles.length !== 1 ? "s" : ""} in
                directory)
              </span>
            </span>
          </button>

          {expanded && (
            <div className="discovery-panel" id="discovery-panel">
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  gap: "6px 12px",
                  alignItems: "center",
                }}
              >
                {allFiles.map((f) => (
                  <FileRoleRow
                    key={f}
                    file={f}
                    role={roles[f] ?? "none"}
                    onChange={(r) => setRole(f, r)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── offset hh:mm:ss ── */}
      <div style={{ marginBottom: 16 }}>
        <span className="field-label" id="offset-label">Time Offset</span>
        <div role="group" aria-labelledby="offset-label">
          {/* Sign as labelled pills: a bare "+"/"−" button here read as one
              more stepper, and the − steppers stop at 00. */}
          <div style={{ marginBottom: 6 }}>
            <PillGroup
              label="Offset direction"
              options={[
                { value: "positive", label: "+ Positive" },
                { value: "negative", label: "− Negative" },
              ]}
              value={negative ? "negative" : "positive"}
              onChange={(v) => setNegative(v === "negative")}
            />
          </div>
          <div className="time-row">
            <TimeUnit value={hh} onChange={setHH} max={99} label="h" name="hours" />
            <span className="time-separator" aria-hidden="true">:</span>
            <TimeUnit value={mm} onChange={setMM} max={59} label="m" name="minutes" />
            <span className="time-separator" aria-hidden="true">:</span>
            <TimeUnit value={ss} onChange={setSS} max={59} label="s" name="seconds" />
          </div>
        </div>
      </div>

      {/* ── catalyst type ── */}
      <div style={{ marginBottom: 16 }}>
        <span className="field-label" id="catalyst-label">Catalyst Type</span>
        <PillGroup
          labelledBy="catalyst-label"
          options={[
            { value: "CZA", label: "CZA (Pressure Swing)" },
            { value: "ZA", label: "ZA (Atmospheric)" },
          ]}
          value={catalystType}
          onChange={setCatalystType}
        />
      </div>

      {/* ── CO2 MFC column selector ── */}
      <div style={{ marginBottom: 16 }}>
        <label htmlFor="co2-mfc-select">CO₂ MFC (for Capture detection)</label>
        <select
          id="co2-mfc-select"
          value={co2MfcCol ?? ""}
          onChange={(e) => setCo2MfcCol(e.target.value || null)}
          style={{
            display: "block",
            marginTop: 4,
            padding: "6px 10px",
            borderRadius: 6,
            border: "1px solid var(--color-border)",
            background: "var(--color-bg)",
            color: "var(--color-text)",
            fontSize: "0.85rem",
          }}
        >
          <option value="">Auto / None</option>
          {co2MfcOptions.map((col) => (
            <option key={col} value={col}>{col}</option>
          ))}
        </select>
      </div>

      <button
        type="button"
        className="btn btn-primary"
        onClick={handleLoad}
        disabled={loading || !canLoad}
      >
        {loading ? "Loading…" : "Load Experiment"}
      </button>
      {/* Mounted empty so the screen reader announces the error when it fills. */}
      <p className="error-text" role="alert">
        {error && `Couldn't load the experiment: ${error}`}
      </p>
    </div>
  );
}

// ── file role selector row ─────────────────────────────────────────────────

// Active pills carry white 11 px text, so each colour holds ≥ 4.5:1 with white.
const ROLE_OPTIONS: {
  value: FileRole;
  label: string;
  ariaLabel?: string;
  color: string;
}[] = [
  { value: "reactor", label: "Reactor", color: "var(--color-primary)" },
  { value: "ir", label: "IR", color: "#047857" },
  { value: "oxygen", label: "O₂", color: "#b45309" },
  { value: "none", label: "—", ariaLabel: "None", color: "#64748b" },
];

function FileRoleRow({
  file,
  role,
  onChange,
}: {
  file: string;
  role: FileRole;
  onChange: (r: FileRole) => void;
}) {
  return (
    <>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "0.75rem",
          color: role === "none" ? "var(--color-text-muted)" : "var(--color-text)",
        }}
      >
        {file}
      </span>
      <PillGroup
        label={`Role of ${file}`}
        options={ROLE_OPTIONS}
        value={role}
        onChange={onChange}
      />
    </>
  );
}
