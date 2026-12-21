import React, { useEffect, useRef, useState } from 'react';
import { Download, Printer, X, FileText, AlertCircle } from 'lucide-react';
import type { PdfDocumentPayload } from '../lib/pdfReports';
import { MOIL_LOGO_URL } from '../lib/constants';

interface PdfPreviewModalProps {
  document: PdfDocumentPayload | null;
  onClose: () => void;
}

export function PdfPreviewModal({ document: pdfDoc, onClose }: PdfPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [printNotice, setPrintNotice] = useState<string>('');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setPrintNotice('');
    if (!pdfDoc) {
      setBlobUrl('');
      return;
    }
    const url = URL.createObjectURL(pdfDoc.blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [pdfDoc]);

  useEffect(() => {
    if (!pdfDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pdfDoc, onClose]);

  if (!pdfDoc) return null;

  const sizeKb = Math.max(1, Math.round(pdfDoc.blob.size / 1024));

  const handleDownload = () => {
    if (!blobUrl) return;
    const a = window.document.createElement('a');
    a.href = blobUrl;
    a.download = pdfDoc.fileName;
    window.document.body.appendChild(a);
    a.click();
    window.document.body.removeChild(a);
  };

  const handlePrint = () => {
    setPrintNotice('');
    try {
      const win = iframeRef.current?.contentWindow;
      if (!win) {
        setPrintNotice('Preview is still loading. Click Download PDF if printing is unavailable.');
        return;
      }
      win.focus();
      win.print();
    } catch {
      setPrintNotice(
        'Direct print was blocked by the browser PDF viewer. Click Download PDF and print from your viewer.',
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-3 sm:p-5 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={pdfDoc.title}
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#0F2744] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={MOIL_LOGO_URL}
              alt="MOIL Limited official logo"
              className="w-9 h-9 rounded-full bg-white p-0.5 object-contain shrink-0"
            />
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-semibold truncate flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-red-400 shrink-0" />
                <span className="truncate">{pdfDoc.title}</span>
              </h3>
              <p className="text-[11px] text-slate-300 tabular-nums truncate">
                {pdfDoc.subtitle ? `${pdfDoc.subtitle} · ` : ''}
                {pdfDoc.pageCount} {pdfDoc.pageCount === 1 ? 'page' : 'pages'} · {sizeKb.toLocaleString()} KB
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/25 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print PDF
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#B91C1C] hover:bg-[#991B1B] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-md cursor-pointer"
              aria-label="Close PDF preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {printNotice && (
          <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-800 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{printNotice}</span>
          </div>
        )}

        {/* Embedded PDF Viewer */}
        <div className="flex-1 bg-slate-200/70 relative min-h-0">
          {blobUrl ? (
            <iframe
              ref={iframeRef}
              src={`${blobUrl}#toolbar=1&navpanes=0`}
              title={pdfDoc.title}
              className="w-full h-full border-0"
            />
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-slate-600">
              Preparing PDF preview...
            </div>
          )}
        </div>

        {/* Footer tip */}
        <div className="px-5 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
          <span className="truncate font-mono">{pdfDoc.fileName}</span>
          <span className="hidden sm:inline whitespace-nowrap">
            Use the toolbar above or press Escape to close
          </span>
        </div>
      </div>
    </div>
  );
}

interface PdfPreviewContextValue {
  openPdfPreview: (doc: PdfDocumentPayload) => void;
  closePdfPreview: () => void;
}

const PdfPreviewContext = React.createContext<PdfPreviewContextValue>({
  openPdfPreview: () => {},
  closePdfPreview: () => {},
});

export function PdfPreviewProvider({ children }: { children: React.ReactNode }) {
  const [activeDoc, setActiveDoc] = useState<PdfDocumentPayload | null>(null);
  return (
    <PdfPreviewContext.Provider
      value={{
        openPdfPreview: (doc) => setActiveDoc(doc),
        closePdfPreview: () => setActiveDoc(null),
      }}
    >
      {children}
      <PdfPreviewModal document={activeDoc} onClose={() => setActiveDoc(null)} />
    </PdfPreviewContext.Provider>
  );
}

export function usePdfPreview(): PdfPreviewContextValue {
  return React.useContext(PdfPreviewContext);
}
