/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DataProvider, useData } from './context/DataContext';
import { ToastProvider, useToast } from './components/Toast';
import { PdfPreviewProvider } from './components/PdfPreviewModal';
import { MOIL_LOGO_URL } from './lib/constants';
import { preloadMoilLogoDataUrl } from './lib/logoAsset';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { AppShell } from './components/AppShell';
import { ExcelImportModal } from './components/ExcelImportModal';
import { PublicFeedbackView } from './components/PublicFeedbackView';
import { EmployeeProfileDrawer } from './components/EmployeeProfileDrawer';
import { DashboardModule } from './modules/DashboardModule';
import { EmployeesModule } from './modules/EmployeesModule';
import { TrainingsModule } from './modules/TrainingsModule';
import { TrainingCalendarModule } from './modules/TrainingCalendarModule';
import { TrainingRecordsModule } from './modules/TrainingRecordsModule';
import { QrCodesModule } from './modules/QrCodesModule';
import { FeedbackModule } from './modules/FeedbackModule';
import { FeedbackAnalyticsModule } from './modules/FeedbackAnalyticsModule';
import { SmsModule } from './modules/SmsModule';
import { SurveyMonkeyModule } from './modules/SurveyMonkeyModule';
import { ReportsModule } from './modules/ReportsModule';
import { UsersModule } from './modules/UsersModule';
import { AuditLogsModule } from './modules/AuditLogsModule';
import { SettingsModule } from './modules/SettingsModule';
import { Employee, NavSectionId } from './types';
import { run24And48HourWarningSweep } from './lib/feedbackAlerts';

function MainWorkspace() {
  const { authReady, firebaseUser, profile, isAdmin, role, logout } = useAuth();
  const { qrCodes, employees, feedbackRequests, integrationStatus } = useData();
  const { notify } = useToast();

  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [globalSearch, setGlobalSearch] = useState('');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [scannedEmployee, setScannedEmployee] = useState<Employee | null>(null);
  const [handledScan, setHandledScan] = useState(false);
  const sweepInFlightRef = useRef(false);

  // Automatic 24-hour & 48-hour feedback warning watcher (Admin only, real gateways only)
  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    if (!integrationStatus?.sms.configured && !integrationStatus?.email.configured) return;

    const runCheck = async () => {
      if (sweepInFlightRef.current || feedbackRequests.length === 0) return;
      sweepInFlightRef.current = true;
      try {
        const res = await run24And48HourWarningSweep({
          feedbackRequests,
          employees,
          integrationStatus,
          firebaseUid: firebaseUser.uid,
          userRole: role || 'admin',
        });
        if (res.warnings24Sent > 0 || res.warnings48Sent > 0) {
          notify(
            'info',
            'Auto feedback warnings sent',
            `24h: ${res.warnings24Sent} · 48h: ${res.warnings48Sent} (${res.smsSent} SMS, ${res.emailSent} Email)`,
          );
        }
      } catch {
        // Silent retry on next interval
      } finally {
        sweepInFlightRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void runCheck();
    }, 10000);
    const interval = window.setInterval(() => {
      void runCheck();
    }, 15 * 60 * 1000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [authReady, firebaseUser, isAdmin, role, integrationStatus, feedbackRequests, employees, notify]);

  // Handle permanent Employee QR scan URL (?scan=<token>) after sign-in
  useEffect(() => {
    if (handledScan || !authReady || !firebaseUser || employees.length === 0 || qrCodes.length === 0) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const token = params.get('scan');
    if (!token) return;

    setHandledScan(true);
    const match = qrCodes.find((q) => q.id === token);
    if (!match) {
      notify('error', 'QR token invalid', 'No matching employee QR token found.');
      return;
    }
    if (!match.active) {
      notify('error', 'QR token revoked', 'This employee QR card has been revoked by an administrator.');
      return;
    }
    const emp = employees.find((e) => e.id === match.employeeDocId);
    if (emp) {
      setScannedEmployee(emp);
      notify('success', 'QR identity verified', `Showing profile for ${emp.employeeName}.`);
    }
  }, [handledScan, authReady, firebaseUser, employees, qrCodes, notify]);

  useEffect(() => {
    void preloadMoilLogoDataUrl();
  }, []);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-slate-600">
        <div className="flex flex-col items-center gap-3">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-14 h-14 rounded-full bg-white p-0.5 object-contain shadow-sm ring-1 ring-slate-200"
          />
          <Loader2 className="w-5 h-5 animate-spin text-[#0F2744]" />
          <p className="text-sm font-medium">Loading MOIL Employee 360...</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <LoginView />;
  }

  if (profile && !profile.active) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-[#B91C1C] mx-auto" />
          <h1 className="text-lg font-semibold text-slate-900">Account Disabled</h1>
          <p className="text-sm text-slate-600">
            Access for {profile.email} has been disabled by an administrator. Contact MOIL HR IT
            to restore access.
          </p>
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 text-sm font-medium text-white bg-[#0F2744] rounded-md cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const renderSection = () => {
    switch (activeSection) {
      case 'dashboard':
        return <DashboardModule onOpenExcelImport={() => setImportModalOpen(true)} />;
      case 'employees':
        return (
          <EmployeesModule
            mode="manage"
            globalSearch={globalSearch}
            onOpenExcelImport={() => setImportModalOpen(true)}
          />
        );
      case 'directory':
        return (
          <EmployeesModule
            mode="directory"
            globalSearch={globalSearch}
            onOpenExcelImport={() => setImportModalOpen(true)}
          />
        );
      case 'trainings':
        return <TrainingsModule onJumpToFeedback={() => setActiveSection('feedback')} />;
      case 'training-calendar':
        return <TrainingCalendarModule />;
      case 'training-records':
        return <TrainingRecordsModule />;
      case 'qr-codes':
        return <QrCodesModule />;
      case 'feedback':
        return <FeedbackModule />;
      case 'feedback-analytics':
        return <FeedbackAnalyticsModule />;
      case 'sms':
        return <SmsModule />;
      case 'surveymonkey':
        return <SurveyMonkeyModule />;
      case 'reports':
        return <ReportsModule />;
      case 'users':
        return <UsersModule />;
      case 'audit-logs':
        return <AuditLogsModule />;
      case 'settings':
        return <SettingsModule />;
      default:
        return <DashboardModule onOpenExcelImport={() => setImportModalOpen(true)} />;
    }
  };

  return (
    <>
      <AppShell
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        globalSearch={globalSearch}
        onGlobalSearchChange={setGlobalSearch}
        onOpenExcelImport={() => setImportModalOpen(true)}
      >
        {renderSection()}
      </AppShell>

      <ExcelImportModal open={importModalOpen} onClose={() => setImportModalOpen(false)} />

      <EmployeeProfileDrawer
        employee={scannedEmployee}
        onClose={() => setScannedEmployee(null)}
      />
    </>
  );
}

export default function App() {
  // Check for standalone mobile Feedback QR link (?feedback=<requestId>) before auth gate
  const feedbackToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('feedback')
      : null;

  if (feedbackToken) {
    return (
      <ErrorBoundary>
        <PublicFeedbackView requestId={feedbackToken} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <ToastProvider>
        <PdfPreviewProvider>
          <AuthProvider>
            <DataProvider>
              <MainWorkspace />
            </DataProvider>
          </AuthProvider>
        </PdfPreviewProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
