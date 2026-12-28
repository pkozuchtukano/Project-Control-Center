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

type HtmlClipboardData = { html: string; text: string };
type NativeHtmlClipboard = {
  writeClipboardHtml?: (data: HtmlClipboardData) => Promise<{ success: boolean }>;
};

/** Preserve formatted HTML and its plain text representation. */
export async function copyHtml(data: HtmlClipboardData, native: NativeHtmlClipboard | undefined, browser: Pick<Clipboard, 'write'> | undefined): Promise<void> {
  if (native?.writeClipboardHtml) {
    const result = await native.writeClipboardHtml(data);
    if (!result.success) throw new Error('Nie udało się zapisać sformatowanej treści do schowka.');
    return;
  }

  if (!browser?.write || typeof ClipboardItem === 'undefined') throw new Error('Schowek HTML jest niedostępny.');
  await browser.write([new ClipboardItem({
    'text/html': new Blob([data.html], { type: 'text/html' }),
    'text/plain': new Blob([data.text], { type: 'text/plain' }),
  })]);
}

type RtfClipboardData = { rtf: string; text: string };

/** Word can read RTF tab stops without receiving any table markup. */
export async function copyRtf(data: RtfClipboardData, native: { writeClipboardRtf?: (data: RtfClipboardData) => Promise<{ success: boolean }> } | undefined): Promise<void> {
  if (!native?.writeClipboardRtf) throw new Error('Schowek RTF jest niedostępny.');
  const result = await native.writeClipboardRtf(data);
  if (!result.success) throw new Error('Nie udało się zapisać tekstu RTF do schowka.');
}
