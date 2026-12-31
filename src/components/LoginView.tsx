import React, { useState } from 'react';
import { ShieldCheck, QrCode, FileSpreadsheet, BarChart3, ArrowRight, AlertCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MOIL_COMPANY_PROFILE, MOIL_LOGO_URL } from '../lib/constants';
import { PWAInstallButton } from './PWAInstallButton';

export function LoginView() {
  const { signInWithGoogle, authError } = useAuth();
  const [signingIn, setSigningIn] = useState(false);

  const handleLogin = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#F8FAFC]">
      {/* Visual Hero Panel */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between p-12 bg-[#0F2744] overflow-hidden">
        <img
          src="/src/assets/images/moil_login_backdrop_1797864124469.jpg"
          alt="Central India manganese mining terraced benches at dawn"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#09182B]/95 via-[#0F2744]/72 to-[#09182B]/65" />

        <div className="relative z-10 flex items-center gap-3.5">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-12 h-12 rounded-full bg-white p-0.5 object-contain shrink-0 shadow-md"
          />
          <div>
            <p className="font-display font-bold text-white text-xl leading-tight tracking-tight">
              MOIL Employee 360
            </p>
            <p className="text-xs text-slate-200">
              {MOIL_COMPANY_PROFILE.classification} · {MOIL_COMPANY_PROFILE.headquarters}
            </p>
          </div>
        </div>

        <div className="relative z-10 max-w-xl">
          <h1
            className="font-display text-4xl font-semibold text-white leading-tight mb-4"
            style={{ textWrap: 'balance' }}
          >
            Employee records, training analytics, and feedback operations in one portal.
          </h1>
          <p className="text-base text-slate-200 leading-relaxed mb-6">
            {MOIL_COMPANY_PROFILE.description}
          </p>

          <div className="grid grid-cols-3 gap-6 border-y border-white/15 py-4 mb-6">
            <div>
              <p className="font-display text-2xl font-bold text-white tabular-nums">
                {MOIL_COMPANY_PROFILE.marketShare}
              </p>
              <p className="text-xs text-slate-300 mt-0.5">India manganese market share</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-white tabular-nums">
                {MOIL_COMPANY_PROFILE.totalMines} Mines
              </p>
              <p className="text-xs text-slate-300 mt-0.5">{MOIL_COMPANY_PROFILE.regions}</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-white">Miniratna</p>
              <p className="text-xs text-slate-300 mt-0.5">HQ: {MOIL_COMPANY_PROFILE.headquarters}</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6">
            <div>
              <FileSpreadsheet className="w-5 h-5 text-red-400 mb-2" />
              <p className="text-sm font-medium text-white">Exact Excel Sync</p>
              <p className="text-xs text-slate-300 mt-0.5">26-column preservation</p>
            </div>
            <div>
              <QrCode className="w-5 h-5 text-red-400 mb-2" />
              <p className="text-sm font-medium text-white">Secure QR Identity</p>
              <p className="text-xs text-slate-300 mt-0.5">Non-sensitive token cards</p>
            </div>
            <div>
              <BarChart3 className="w-5 h-5 text-red-400 mb-2" />
              <p className="text-sm font-medium text-white">Live Mine Analytics</p>
              <p className="text-xs text-slate-300 mt-0.5">Maps, heatmaps &amp; reports</p>
            </div>
          </div>
        </div>

        <p className="relative z-10 text-xs text-slate-400">
          Authorized personnel only · Role-based access protected via Firebase Authentication
        </p>
      </div>

      {/* Sign-In Panel */}
      <div className="lg:col-span-5 flex flex-col justify-center items-center p-6 sm:p-12 bg-white">
        <div className="w-full max-w-sm">
          <div className="flex lg:hidden items-center gap-3 mb-6">
            <img
              src={MOIL_LOGO_URL}
              alt="MOIL Limited official logo"
              className="w-11 h-11 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
            />
            <div>
              <p className="font-display font-bold text-[#0F2744] text-base leading-tight">
                MOIL Employee 360
              </p>
              <p className="text-xs text-slate-500">
                {MOIL_COMPANY_PROFILE.classification} · {MOIL_COMPANY_PROFILE.headquarters}
              </p>
            </div>
          </div>

          <p className="lg:hidden text-xs text-slate-600 leading-relaxed mb-6 pb-5 border-b border-slate-100">
            {MOIL_COMPANY_PROFILE.description}
          </p>

          <h2 className="font-display text-2xl font-semibold text-slate-900 mb-2">
            Sign in to portal
          </h2>
          <p className="text-sm text-slate-600 mb-8 leading-relaxed">
            Use your authorized Google account to access employee management, training records,
            QR identification, and analytics.
          </p>

          {authError && (
            <div className="mb-5 p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2.5 text-sm text-[#B91C1C]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{authError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogin}
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-3 px-5 py-3 bg-[#0F2744] hover:bg-[#1A3A63] active:scale-[0.99] text-white text-sm font-medium rounded-md shadow-xs transition-all disabled:opacity-60 cursor-pointer"
          >
            <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <div className="mt-3">
            <PWAInstallButton variant="login" />
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200">
            <div className="flex items-start gap-2.5 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-[#0F2744] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Access is partitioned into Admin and Viewer roles. All employee imports, updates,
                QR revocations, and exports are logged in the audit trail.
              </p>
            </div>
          </div>

          <p className="mt-6 text-center text-xs text-slate-500">
            Developed by <span className="font-semibold text-[#0F2744]">Kunal Chachane</span>
          </p>
        </div>
      </div>
    </div>
  );
}
