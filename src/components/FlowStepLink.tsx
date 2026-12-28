import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, ExternalLink } from 'lucide-react';
import { copyPlainText } from '../utils/clipboard';

type FlowStepLinkProps = {
  url: string;
  label: string;
  compact?: boolean;
  openExternally?: boolean;
};

export function FlowStepLink({ url, label, compact = false, openExternally = false }: FlowStepLinkProps) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [feedback, setFeedback] = useState<{ href: string; success: boolean } | null>(null);
  const trimmedUrl = url.trim();
  const href = openExternally && trimmedUrl && !/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmedUrl)
    ? `https://${trimmedUrl}`
    : trimmedUrl;

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  if (!href) return null;

  const openLink = async () => {
    if (window.electron?.openExternal) {
      await window.electron.openExternal(href);
    } else {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  };

  const copyLink = async () => {
    try {
      await copyPlainText(linkRef.current?.href ?? href, window.electron, navigator.clipboard);
      setFeedback({ href, success: true });
    } catch {
      setFeedback({ href, success: false });
    }
  };

  const copyStatus = feedback?.href === href ? feedback.success : undefined;
  const statusText = copyStatus === true ? 'Skopiowano link' : copyStatus === false ? 'Nie udało się skopiować linku' : '';
  const CopyIcon = copyStatus === true ? Check : copyStatus === false ? AlertCircle : Copy;
  const size = compact ? 12 : 15;
  const linkClasses = compact
    ? 'gap-1 rounded-lg border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 dark:hover:bg-emerald-900/50'
    : 'gap-2 rounded-xl border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300 dark:hover:bg-indigo-900/50';
  const linkClassName = `inline-flex min-w-0 items-center border font-semibold transition ${linkClasses}`;
  const linkContent = (
    <>
      <ExternalLink size={size} className="shrink-0" />
      <span className="truncate">{label}</span>
    </>
  );

  return (
    <span className="inline-flex min-w-0 max-w-full items-stretch gap-1 align-middle">
      {openExternally ? (
        <button type="button" className={linkClassName} onClick={() => void openLink()}>
          {linkContent}
        </button>
      ) : (
        <a ref={linkRef} href={href} target="_blank" rel="noreferrer" className={linkClassName}>
          {linkContent}
        </a>
      )}
      <button
        type="button"
        className={`inline-flex shrink-0 items-center justify-center border border-gray-200 text-gray-500 transition hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 ${compact ? 'w-7 rounded-lg' : 'w-9 rounded-xl'}`}
        title={statusText || 'Kopiuj adres linku'}
        aria-label={`Kopiuj adres linku: ${label}`}
        onClick={() => void copyLink()}
      >
        <CopyIcon size={size} aria-hidden="true" className={copyStatus === true ? 'text-emerald-600 dark:text-emerald-400' : copyStatus === false ? 'text-red-600 dark:text-red-400' : ''} />
      </button>
      <span role="status" className="sr-only">{statusText}</span>
    </span>
  );
}
