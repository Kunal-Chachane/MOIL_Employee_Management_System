import React from 'react';
import { Download, CheckCircle2, AlertTriangle, Database, ShieldCheck, FileText, Trash2, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { downloadExcelTemplate, exportRowsToExcel } from '../lib/excel';
import { firebaseConfig } from '../lib/firebase';
import { CronSchedulerPanel } from '../components/CronSchedulerPanel';
import { formatGenderFull, formatTrainingDuration, getTrainingDurationDays } from '../lib/utils';
import { buildAllEmployeesDirectoryPdf, buildCompleteExcelDataPdf } from '../lib/pdfReports';
import { usePdfPreview } from '../components/PdfPreviewModal';
import {
  clearImportedDatabaseData,
  DatabaseResetProgress,
  DatabaseResetResult,
} from '../lib/databaseReset';
import { useToast } from '../components/Toast';
import { MOIL_COMPANY_PROFILE, MOIL_LOGO_URL } from '../lib/constants';

export function SettingsModule() {
  const { connectionOk, profile, isAdmin, role } = useAuth();
  const {
    employees,
    trainingRecords,
    programmes,
    feedbackRequests,
    feedbackResponses,
    qrCodes,
    smsNotifications,
    integrationStatus,
  } = useData();
  const { openPdfPreview } = usePdfPreview();
  const { notify } = useToast();
  const [pdfBusy, setPdfBusy] = React.useState(false);
  const [showResetConfirm, setShowResetConfirm] = React.useState(false);
  const [resetPhrase, setResetPhrase] = React.useState('');
  const [resetting, setResetting] = React.useState(false);
  const [resetProgress, setResetProgress] = React.useState<DatabaseResetProgress | null>(null);
  const [resetResult, setResetResult] = React.useState<DatabaseResetResult | null>(null);
  const [resetError, setResetError] = React.useState<string | null>(null);

  const totalResettable =
    employees.length +
    trainingRecords.length +
    programmes.length +
    qrCodes.length +
    feedbackRequests.length +
    feedbackResponses.length +
    smsNotifications.length;

  const handleResetDatabase = async () => {
    if (!isAdmin || resetPhrase.trim().toUpperCase() !== 'DELETE' || resetting) return;
    setResetting(true);
    setResetError(null);
    setResetResult(null);
    setResetProgress(null);
    try {
      const res = await clearImportedDatabaseData({
        userRole: role || 'admin',
        onProgress: (p) => setResetProgress(p),
      });
      setResetResult(res);
      setShowResetConfirm(false);
      setResetPhrase('');
      notify(
        'success',
        'Old database cleared',
        `Deleted ${res.totalDeleted} records in ${(res.durationMs / 1000).toFixed(1)}s. Ready for fresh Excel import.`,
      );
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Failed to clear old database records.');
    } finally {
      setResetting(false);
      setResetProgress(null);
    }
  };

  const handleFullBackup = () => {
    const rows = trainingRecords.map((r) => ({
      'Sr. No.': r.srNo || '',
      'Emp No.': r.empNo,
      'Employee Name': r.employeeName,
      Grade: r.grade || '',
      Designation: r.designation || '',
      Batch: r.batch || '',
      'Mine Name': r.mineName || '',
      Gender: formatGenderFull(r.gender) === '—' ? '' : formatGenderFull(r.gender),
      'Executive / Non Executive': r.executiveCategory || '',
      'Training Name': r.trainingName,
      Venue: r.venue || '',
      'Training Date From': r.trainingDateFrom || '',
      'Training Date To': r.trainingDateTo || '',
      Duration: formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo),
      'Duration (Days)': getTrainingDurationDays(r.trainingDateFrom, r.trainingDateTo) ?? '',
      'Organized By': r.organizedBy || '',
      'Outside / Inside': r.outsideInside || '',
      'Employment Status': r.employmentStatus || '',
      'Employee Group': r.employeeGroup || '',
      'Employee Subgroup': r.employeeSubgroup || '',
      'Employee Subgroup Text': r.employeeSubgroupText || '',
      Department: r.department || '',
      'Personnel Subarea Text': r.personnelSubareaText || '',
      'Name of Department': r.nameOfDepartment || '',
      'Date of Retirement': r.dateOfRetirement || '',
      Caste: r.caste || '',
      'Mobile Number': r.mobileNumber || '',
      'Email ID': r.emailId || '',
    }));
    if (rows.length > 0) {
      exportRowsToExcel(rows, 'Completed Training Details', 'MOIL_Employee_360_Full_Database.xlsx');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="font-display text-xl font-semibold text-slate-900">
          Settings &amp; Configuration Guide
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Service readiness, database backup, Excel templates, and deployment checklist
        </p>
      </div>

      {/* Organization Profile */}
      <div className="surface-card p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        <img
          src={MOIL_LOGO_URL}
          alt="MOIL Limited official logo"
          className="w-16 h-16 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
        />
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="font-display text-base font-semibold text-[#0F2744]">
              {MOIL_COMPANY_PROFILE.fullName}
            </h3>
            <span className="text-xs font-medium text-slate-500">
              {MOIL_COMPANY_PROFILE.classification} · {MOIL_COMPANY_PROFILE.headquarters}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {MOIL_COMPANY_PROFILE.description}
          </p>
          <p className="text-[11px] font-medium text-slate-500 tabular-nums">
            Market Share: <strong className="text-slate-800">{MOIL_COMPANY_PROFILE.marketShare}</strong> · Operating{' '}
            <strong className="text-slate-800">{MOIL_COMPANY_PROFILE.totalMines} Mines</strong> in{' '}
            {MOIL_COMPANY_PROFILE.regions}
          </p>
        </div>
      </div>

      {/* Live Service Readiness */}
      <div className="surface-card divide-y divide-slate-100">
        <div className="p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Database className="w-4 h-4 text-[#0F2744]" />
            <div>
              <p className="text-sm font-medium text-slate-900">Firebase Firestore</p>
              <p className="text-xs text-slate-500 font-mono">
                {firebaseConfig.projectId} · DB: {firebaseConfig.firestoreDatabaseId}
              </p>
            </div>
          </div>
          <span
            className={`text-xs font-medium inline-flex items-center gap-1 ${
              connectionOk === false ? 'text-[#B91C1C]' : 'text-[#15803D]'
            }`}
          >
            {connectionOk === false ? (
              <AlertTriangle className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            {connectionOk === false ? 'Offline' : 'Connected'}
          </span>
        </div>

        <div className="p-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-slate-900">SMS Gateway</p>
            <p className="text-xs text-slate-500">
              Provider: {(integrationStatus?.sms.provider || 'msg91').toUpperCase()}
              {integrationStatus?.sms.missingVars.length
                ? ` · Missing: ${integrationStatus.sms.missingVars.join(', ')}`
                : ''}
            </p>
          </div>
          <span
            className={`text-xs font-medium ${
              integrationStatus?.sms.configured ? 'text-[#15803D]' : 'text-amber-700'
            }`}
          >
            {integrationStatus?.sms.configured ? 'Configured' : 'Not Configured'}
          </span>
        </div>

        <div className="p-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-slate-900">Email Gateway</p>
            <p className="text-xs text-slate-500">
              Provider: {(integrationStatus?.email.provider || 'resend').toUpperCase()}
              {integrationStatus?.email.missingVars.length
                ? ` · Missing: ${integrationStatus.email.missingVars.join(', ')}`
                : ''}
            </p>
          </div>
          <span
            className={`text-xs font-medium ${
              integrationStatus?.email.configured ? 'text-[#15803D]' : 'text-amber-700'
            }`}
          >
            {integrationStatus?.email.configured ? 'Configured' : 'Not Configured'}
          </span>
        </div>

        <div className="p-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-slate-900">SurveyMonkey OAuth 2.0</p>
            <p className="text-xs text-slate-500">
              {integrationStatus?.surveyMonkey.connected
                ? 'OAuth session active'
                : integrationStatus?.surveyMonkey.configured
                  ? 'Credentials ready · Click Connect in SurveyMonkey module'
                  : `Missing: ${(integrationStatus?.surveyMonkey.missingVars || ['SURVEYMONKEY_CLIENT_ID', 'SURVEYMONKEY_CLIENT_SECRET']).join(', ')}`}
            </p>
          </div>
          <span
            className={`text-xs font-medium ${
              integrationStatus?.surveyMonkey.connected
                ? 'text-[#15803D]'
                : integrationStatus?.surveyMonkey.configured
                  ? 'text-[#0F2744]'
                  : 'text-amber-700'
            }`}
          >
            {integrationStatus?.surveyMonkey.connected
              ? 'Connected'
              : integrationStatus?.surveyMonkey.configured
                ? 'Ready'
                : 'Not Configured'}
          </span>
        </div>

        <div className="p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-4 h-4 text-[#0F2744]" />
            <div>
              <p className="text-sm font-medium text-slate-900">Signed-in Account</p>
              <p className="text-xs text-slate-500">
                {profile?.email} · Role: <strong className="capitalize">{profile?.role}</strong>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Background Cron Scheduler Simulation */}
      <CronSchedulerPanel />

      {/* Data Tools */}
      <div className="surface-card p-5 space-y-4">
        <h3 className="font-display text-sm font-semibold text-slate-900">
          Excel Templates &amp; Complete Database Export
        </h3>
        <p className="text-xs text-slate-600 tabular-nums">
          Current Firestore records: {employees.filter((e) => !e.deleted).length} active employees ·{' '}
          {programmes.length} programmes · {trainingRecords.length} training records.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={downloadExcelTemplate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download Blank 26-Column Template
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={handleFullBackup}
                disabled={trainingRecords.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F2744] rounded-md hover:bg-[#1A3A63] disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Full Database (.xlsx)
              </button>
              <button
                type="button"
                disabled={trainingRecords.length === 0 || pdfBusy}
                onClick={() => {
                  const payload = buildCompleteExcelDataPdf({
                    title: 'Complete MOIL Excel Dataset (All 26 Columns + Duration)',
                    records: trainingRecords,
                    isAdmin,
                    fileName: 'MOIL_Full_Database_All_Columns.pdf',
                  });
                  openPdfPreview(payload);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#B91C1C] rounded-md hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Full Excel Data (.pdf)
              </button>
              <button
                type="button"
                disabled={employees.filter((e) => !e.deleted).length === 0 || pdfBusy}
                onClick={async () => {
                  setPdfBusy(true);
                  try {
                    const active = employees.filter((e) => !e.deleted);
                    const payload = await buildAllEmployeesDirectoryPdf({
                      title: 'Complete Employee 360 Reports Pack',
                      employees: active,
                      trainingRecords,
                      feedbackRequests,
                      feedbackResponses,
                      qrCodes,
                      isAdmin,
                      fileName: 'MOIL_All_Employee_Reports.pdf',
                    });
                    openPdfPreview(payload);
                  } finally {
                    setPdfBusy(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                {pdfBusy ? 'Preparing PDF...' : 'All Employee Reports (.pdf)'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Database Reset (Admin Only) */}
      {isAdmin && (
        <div className="surface-card border-red-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#B91C1C] flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                Clear Old Imported Data (Reset for New Excel)
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Removes all old records from Employees, Training Records, Programmes, QR Codes,
                Feedback Requests/Responses, and pending Alerts so you can upload a fresh Excel
                workbook cleanly. Admin accounts, app settings, and audit logs are preserved.
              </p>
            </div>
            {!showResetConfirm && (
              <button
                type="button"
                onClick={() => {
                  setResetResult(null);
                  setResetError(null);
                  setShowResetConfirm(true);
                }}
                disabled={resetting || totalResettable === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Old Database
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
              <span className="text-slate-500 block">Employees</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">{employees.length}</span>
            </div>
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
              <span className="text-slate-500 block">Training Records</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">{trainingRecords.length}</span>
            </div>
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
              <span className="text-slate-500 block">Programmes</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">{programmes.length}</span>
            </div>
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
              <span className="text-slate-500 block">QR &amp; Feedback</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {qrCodes.length + feedbackRequests.length + feedbackResponses.length + smsNotifications.length}
              </span>
            </div>
          </div>

          {resetError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-[#B91C1C] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{resetError}</span>
            </div>
          )}

          {resetResult && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-[#15803D] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Cleared <strong>{resetResult.totalDeleted}</strong> old records in{' '}
                {(resetResult.durationMs / 1000).toFixed(1)}s. You can now import your new Excel sheet.
              </span>
            </div>
          )}

          {showResetConfirm && (
            <div className="p-4 bg-red-50/70 border border-red-200 rounded-md space-y-3">
              <p className="text-xs text-[#991B1B]">
                Please download an Excel backup above if needed. To permanently delete all{' '}
                <strong className="tabular-nums">{totalResettable}</strong> loaded records across the
                7 operational collections, type <strong className="font-mono">DELETE</strong> below:
              </p>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <input
                  type="text"
                  value={resetPhrase}
                  onChange={(e) => setResetPhrase(e.target.value)}
                  placeholder="Type DELETE to confirm"
                  disabled={resetting}
                  className="px-3 py-1.5 text-xs font-mono border border-red-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/30 sm:w-52"
                />
                <button
                  type="button"
                  onClick={handleResetDatabase}
                  disabled={resetting || resetPhrase.trim().toUpperCase() !== 'DELETE'}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-50 cursor-pointer"
                >
                  {resetting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {resetting ? 'Deleting Old Data...' : 'Permanently Delete Old Data'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowResetConfirm(false);
                    setResetPhrase('');
                  }}
                  disabled={resetting}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              {resetting && resetProgress && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#991B1B]">
                    <span>
                      Deleting {resetProgress.currentLabel} (
                      {resetProgress.completedCollections + 1}/{resetProgress.totalCollections})...
                    </span>
                    <span className="font-mono tabular-nums">{resetProgress.deletedSoFar} deleted</span>
                  </div>
                  <div className="w-full h-1.5 bg-red-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#B91C1C] transition-all"
                      style={{
                        width: `${Math.round(
                          ((resetProgress.completedCollections + 0.3) /
                            Math.max(1, resetProgress.totalCollections)) *
                            100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Environment Variable Documentation */}
      <div className="surface-card p-5 space-y-2 text-xs text-slate-600">
        <h3 className="font-display text-sm font-semibold text-slate-900">
          Environment Variables &amp; Setup Checklist
        </h3>
        <p>
          Configure optional third-party secrets strictly in <strong>Settings &gt; Secrets</strong>{' '}
          (never in frontend <code className="font-mono">VITE_</code> variables):
        </p>
        <ul className="list-disc pl-5 space-y-1 font-mono text-[11px] text-slate-700 pt-1">
          <li>SMS_PROVIDER (&quot;fast2sms&quot;, &quot;msg91&quot;, or &quot;twilio&quot;)</li>
          <li>FAST2SMS_API_KEY (simple Indian SMS gateway)</li>
          <li>MSG91_AUTH_KEY, MSG91_SENDER_ID, MSG91_DLT_ENTITY_ID, MSG91_DLT_TEMPLATE_ID</li>
          <li>TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER</li>
          <li>EMAIL_PROVIDER (&quot;gmail&quot;, &quot;resend&quot;, or &quot;sendgrid&quot;)</li>
          <li>GMAIL_USER, GMAIL_APP_PASSWORD (free Gmail SMTP via 16-char App Password)</li>
          <li>EMAIL_FROM, RESEND_API_KEY, SENDGRID_API_KEY (for Resend / SendGrid)</li>
          <li>CRON_JOB_SECRET (optional bearer key for /api/sms/cron-check)</li>
          <li>SURVEYMONKEY_CLIENT_ID, SURVEYMONKEY_CLIENT_SECRET, SURVEYMONKEY_WEBHOOK_SECRET</li>
          <li>QR_TOKEN_SECRET (optional HMAC signing secret for permanent QR tokens)</li>
        </ul>
      </div>
    </div>
  );
}
