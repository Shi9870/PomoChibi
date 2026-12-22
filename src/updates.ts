// 設定 › 更新: whether a newer version is out, and installing it.
//
// A check downloads one small file (latest.json) from GitHub over HTTPS. It
// sends nothing about the user's settings or use; GitHub sees what any
// download shows it: the IP address, and the current version. The installer
// it names is checked against the public key built into the app before it
// runs, and the installer shows its usual pages, so nothing installs unseen.
// Installing quits the app (the plugin exits once the installer starts).
//
// The app checks once at startup unless the user turns that off; a developer
// build never checks by itself and never installs.

/** An update the server announced. */
export type UpdateInfo = {
  version: string;
  notes: string;
  /** Downloads and starts the installer; `fraction` is null while the size is unknown. */
  install(onProgress: (fraction: number | null) => void): Promise<void>;
};

export type UpdatesDeps = {
  currentVersion: string;
  /** A developer build: no check at startup, and no installing. */
  development: boolean;
  check(): Promise<UpdateInfo | null>;
  /** Tells the user something in the speech bubble. */
  notify(text: string): void;
};

export const AUTO_CHECK_KEY = "pomo-chibi.update-check.v1";
/** How long after startup the automatic check waits, so it does not slow the start. */
export const STARTUP_CHECK_DELAY_MS = 10_000;

/** Checking at startup is on unless the user turned it off. */
export function autoCheckEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_CHECK_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveAutoCheck(enabled: boolean): void {
  if (enabled) localStorage.removeItem(AUTO_CHECK_KEY);
  else localStorage.setItem(AUTO_CHECK_KEY, "off");
}

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "failed" }
  | { kind: "available"; update: UpdateInfo }
  | { kind: "installing"; update: UpdateInfo; fraction: number | null }
  | { kind: "install-failed"; update: UpdateInfo };

/** What the 更新 page says in each state. */
export function statusText(state: UpdateState): string {
  switch (state.kind) {
    case "idle": return "";
    case "checking": return "正在檢查更新…";
    case "latest": return "目前已是最新版本。";
    case "failed": return "無法檢查更新，請確認網路連線後再試一次。";
    case "available": return `有新版本 ${state.update.version}。下載後小精靈會關閉並開啟安裝程式，照著畫面完成即可，設定會保留。`;
    case "installing":
      return state.fraction === null
        ? "正在下載新版本…"
        : `正在下載新版本… ${Math.floor(state.fraction * 100)}%`;
    case "install-failed": return "下載或驗證新版本失敗，請稍後再試一次。";
  }
}

export function createUpdates(deps: UpdatesDeps) {
  let state: UpdateState = { kind: "idle" };
  const listeners = new Set<(state: UpdateState) => void>();

  function set(next: UpdateState): void {
    state = next;
    for (const listener of listeners) listener(state);
  }

  /** Checks the server. A check already running, or an install, is not repeated. */
  async function checkNow(): Promise<UpdateState> {
    if (state.kind === "checking" || state.kind === "installing") return state;
    set({ kind: "checking" });
    try {
      const update = await deps.check();
      set(update ? { kind: "available", update } : { kind: "latest" });
    } catch {
      set({ kind: "failed" });
    }
    return state;
  }

  async function install(): Promise<void> {
    if (deps.development) return;
    if (state.kind !== "available" && state.kind !== "install-failed") return;
    const { update } = state;
    set({ kind: "installing", update, fraction: null });
    deps.notify(`正在下載 ${update.version}，完成後會開啟安裝程式。`);
    try {
      await update.install((fraction) => {
        if (state.kind === "installing") set({ kind: "installing", update, fraction });
      });
    } catch {
      set({ kind: "install-failed", update });
      deps.notify("更新失敗，請稍後到 設定 › 更新 再試一次。");
    }
  }

  return {
    currentVersion: deps.currentVersion,
    development: deps.development,
    get state(): UpdateState { return state; },
    onChange(listener: (state: UpdateState) => void): void { listeners.add(listener); },
    checkNow,
    install,
    /** The automatic check: quiet unless a new version is out. */
    async checkAtStartup(): Promise<void> {
      if (deps.development || !autoCheckEnabled()) return;
      const result = await checkNow();
      if (result.kind === "available") {
        deps.notify(`有新版本 ${result.update.version}，可到 設定 › 更新 安裝。`);
      }
    },
  };
}

export type Updates = ReturnType<typeof createUpdates>;
