import { Check, Copy, Share2, X } from 'lucide-react';
import { useState } from 'react';

import { copyTextToClipboard } from './procurementCopyText';

interface OrderCopyPreviewModalProps {
  description?: string;
  onClose: () => void;
  open: boolean;
  text: string;
  title: string;
}

export function OrderCopyPreviewModal({
  description,
  onClose,
  open,
  text,
  title,
}: OrderCopyPreviewModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text);
    setCopied(ok);
    if (ok) {
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="order-copy-preview-title">
      <section className="ui-dialog-panel flex max-h-[84vh] max-w-lg flex-col p-4 sm:p-5">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Share2 className="h-5 w-5 shrink-0 text-brand-600" aria-hidden="true" />
              <h2 className="truncate text-lg font-bold text-slate-900" id="order-copy-preview-title">{title}</h2>
            </div>
            {description ? <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p> : null}
          </div>
          <button aria-label="关闭预览" className="ui-icon-button h-9 w-9 shrink-0" onClick={onClose} type="button">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 text-slate-800">{text}</pre>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button className="ui-button-secondary min-h-11" onClick={onClose} type="button">
            关闭
          </button>
          <button className="ui-button-primary min-h-11" onClick={() => void handleCopy()} type="button">
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? '已复制，可去微信粘贴' : '一键复制发微信群'}
          </button>
        </div>
      </section>
    </div>
  );
}
