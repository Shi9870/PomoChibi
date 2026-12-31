import { defaults, events, importSound, names, type Cue, type Sounds, type SoundSettings } from "./sounds";
import type { PopupFocus } from "./popupFocus";

const labels = { focus: "專注開始", rest: "休息開始", water: "喝水提醒", movement: "起身走動" };

export function createSoundPanel(sounds: Sounds, focus: PopupFocus) {
  const dialog = document.querySelector<HTMLDialogElement>("#sound-settings")!;
  const form = dialog.querySelector("form")!;
  const volume = dialog.querySelector<HTMLInputElement>("#sound-volume")!;
  const output = dialog.querySelector("output")!;
  const timer = dialog.querySelector<HTMLInputElement>("#timer-sound")!;
  const fields = dialog.querySelector("fieldset")!;
  const error = dialog.querySelector<HTMLElement>("[role=alert]")!;
  let draft: SoundSettings = defaults();
  let session = 0;

  function message(text: string) {
    error.textContent = text;
    if (text) error.scrollIntoView({ block: "nearest" });
  }
  function button(text: string, handler: () => void) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.onclick = handler;
    return b;
  }

  function buildRow(id: Cue) {
    const row = dialog.querySelector<HTMLElement>("#sound-" + id)!;
    const label = document.createElement("label");
    const toggle = document.createElement("input");
    const select = document.createElement("select");
    const custom = document.createElement("div");
    const controls = document.createElement("div");
    controls.className = "tone-controls";
    custom.className = "tone-file";
    const file = document.createElement("input");
    file.type = "file";
    file.hidden = true;
    file.accept = ".wav,.mp3,.ogg";
    select.setAttribute("aria-label", labels[id] + "音色");
    for (const name of [...names, "自訂…"]) select.add(new Option(name));
    toggle.type = "checkbox";
    const life = id === "water" || id === "movement";
    if (life) {
      label.className = "consent-option";
      label.append(toggle);
      toggle.onchange = () => {
        draft[id] = toggle.checked;
        sounds.stopPreview();
        refresh();
      };
    }
    label.append(labels[id]);
    const preview = button("▶ 試聽", () => {
      message("");
      try { sounds.preview(id, draft); }
      catch { message("無法試聽，請檢查音訊裝置。"); }
    });
    preview.setAttribute("aria-label", "試聽" + labels[id]);
    controls.append(select, preview);
    row.append(label, controls, file, custom);

    function pick() {
      focus.pickingFile(true);
      try { file.showPicker(); }
      catch { focus.pickingFile(false); message("無法開啟檔案，請再試一次。"); }
    }
    file.oncancel = () => focus.pickingFile(false);
    file.onchange = async () => {
      focus.pickingFile(false);
      const selected = file.files?.[0];
      file.value = "";
      if (!selected || !dialog.open) return;
      const run = session;
      fields.disabled = true;
      sounds.stopPreview();
      try {
        const clip = await importSound(selected);
        if (run !== session) return;
        draft.tones[id] = clip;
        message("");
        refresh();
      } catch (e) {
        if (run === session) message(e instanceof Error && !(e instanceof DOMException)
          ? e.message : "無法播放這個檔案，請換一個音效。");
      } finally {
        if (run === session) fields.disabled = false;
      }
    };
    select.onchange = () => {
      if (select.selectedIndex === names.length) {
        refresh();
        pick();
      } else {
        sounds.stopPreview();
        draft.tones[id] = select.selectedIndex;
        message("");
        refresh();
      }
    };

    function refresh() {
      const tone = draft.tones[id];
      if (life) toggle.checked = draft[id];
      preview.disabled = select.disabled = !(life ? draft[id] : draft.timer);
      select.selectedIndex = typeof tone === "number" ? tone : names.length;
      custom.replaceChildren();
      if (typeof tone !== "number") {
        const filename = document.createElement("p");
        filename.textContent = tone.name;
        custom.append(filename, button("更換", pick), button("移除", () => {
          sounds.stopPreview();
          draft.tones[id] = defaults().tones[id];
          message("");
          refresh();
          select.focus();
        }));
      }
    }
    return refresh;
  }

  const rows = events.map(buildRow);
  function render() {
    volume.value = String(draft.volume);
    output.value = draft.volume + "%";
    timer.checked = draft.timer;
    rows.forEach(update => update());
  }

  timer.onchange = () => {
    sounds.stopPreview();
    draft.timer = timer.checked;
    render();
  };
  volume.oninput = () => {
    draft.volume = Number(volume.value);
    output.value = draft.volume + "%";
    sounds.volume(draft.volume);
  };
  dialog.querySelector<HTMLButtonElement>("#sound-reset")!.onclick = () => {
    sounds.stopPreview();
    draft = defaults();
    render();
    message("已恢復預設，請按儲存以保留。");
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (fields.disabled) return;
    fields.disabled = true;
    const run = session;
    try {
      await sounds.save(draft);
      if (run === session) dialog.close();
    } catch {
      if (run === session) {
        fields.disabled = false;
        message("未能儲存，請確認磁碟空間後再試。");
      }
    }
  };
  dialog.addEventListener("close", () => {
    session++;
    sounds.stopPreview();
    focus.pickingFile(false);
    draft = defaults();
    render();
  });

  return async function load() {
    const run = ++session;
    fields.disabled = true;
    message("");
    const next = await sounds.draft();
    if (run !== session) return;
    draft = next;
    render();
    fields.disabled = false;
    dialog.scrollTop = 0;
    if (sounds.failed()) message("無法讀取上次的聲音設定，暫用內建音效。");
  };
}
