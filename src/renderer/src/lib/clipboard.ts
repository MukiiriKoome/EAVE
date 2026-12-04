/**
 * Reliably copies plain text to the system clipboard in both focused and
 * unfocused Electron windows (such as a non-focusable floating overlay).
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (window.eave?.app?.copyText) {
      window.eave.app.copyText(text);
      return true;
    }
  } catch {
    // Fall through to standard Web Clipboard API if Electron preload isn't present.
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back below when the document is unfocused.
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
