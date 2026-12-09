type NativeTextClipboard = {
  writeClipboardText?: (text: string) => Promise<{ success: boolean }>;
};

type BrowserTextClipboard = Pick<Clipboard, 'writeText'>;

/** Prefer the desktop clipboard: the browser clipboard can reject writes when the renderer loses focus. */
export async function copyPlainText(text: string, native: NativeTextClipboard | undefined, browser: BrowserTextClipboard | undefined): Promise<void> {
  if (native?.writeClipboardText) {
    const result = await native.writeClipboardText(text);
    if (!result.success) throw new Error('Nie udało się zapisać tekstu do schowka.');
    return;
  }

  if (!browser) throw new Error('Schowek jest niedostępny.');
  await browser.writeText(text);
}
