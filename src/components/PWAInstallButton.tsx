import React, { useState } from 'react';
import { Download, Smartphone, Share, PlusSquare, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { MOIL_LOGO_URL } from '../lib/constants';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar' | 'login';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const isSidebar = variant === 'sidebar';
  const isLogin = variant === 'login';

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  // Show direct install button when browser supports beforeinstallprompt, or guided instructions for iOS/unsupported browsers
  const showButton = isInstallable || isIOS || isSidebar;
  if (!showButton) {
    return null;
  }

  const buttonClass = isSidebar
    ? 'w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium bg-white/10 hover:bg-white/18 text-white transition-colors cursor-pointer'
    : isLogin
      ? 'w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-xs font-medium border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[#0F2744] transition-colors cursor-pointer'
      : 'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2744] bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer';

  return (
    <>
      <button type="button" onClick={handleClick} className={buttonClass}>
        {isInstallable ? (
          <Download className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>
          {isInstallable ? 'Install App' : isIOS ? 'Add to Phone' : 'Install on Phone / PC'}
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-2xl border border-slate-200 text-slate-800 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src={MOIL_LOGO_URL}
                  alt="MOIL Limited official logo"
                  className="w-10 h-10 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
                />
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Install MOIL Employee 360
                  </h3>
                  <p className="text-xs text-slate-500">Works as an app on Phone &amp; PC</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <p className="font-semibold text-[#0F2744]">iPhone / iPad (Safari):</p>
                <p className="flex items-center gap-2">
                  <Share className="w-4 h-4 text-[#0F2744] shrink-0" />
                  <span>1. Tap the <strong>Share</strong> icon in Safari toolbar.</span>
                </p>
                <p className="flex items-center gap-2">
                  <PlusSquare className="w-4 h-4 text-[#0F2744] shrink-0" />
                  <span>2. Scroll down and tap <strong>Add to Home Screen</strong>.</span>
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-700">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                  <p className="font-semibold text-[#0F2744]">Android Phone (Chrome):</p>
                  <p>Tap menu (⋮) → <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                  <p className="font-semibold text-[#0F2744]">Windows / Mac PC (Chrome or Edge):</p>
                  <p>Click the <strong>Install icon</strong> in the browser address bar.</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                  <p className="font-semibold text-[#0F2744]">iPhone / iPad (Safari):</p>
                  <p>Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.</p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 text-xs font-semibold text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
