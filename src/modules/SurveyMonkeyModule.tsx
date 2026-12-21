import React, { useEffect, useRef, useState } from 'react';
import { Link2, RefreshCw, AlertTriangle, CheckCircle2, Unlink, Loader2 } from 'lucide-react';
import { doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { formatTimestamp, safeRandomToken } from '../lib/utils';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';

export function SurveyMonkeyModule() {
  const { firebaseUser, isAdmin, role } = useAuth();
  const {
    integrationStatus,
    refreshIntegrationStatus,
    surveyMonkeySurveys,
    surveyMonkeySyncLogs,
    feedbackRequests,
    feedbackResponses,
  } = useData();
  const { notify } = useToast();

  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [selectedSurveyId, setSelectedSurveyId] = useState('');
  const [remoteSurveys, setRemoteSurveys] = useState<
    Array<{ id: string; title: string; response_count?: number; question_count?: number }>
  >([]);
  const [oauthError, setOauthError] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    const onMsg = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(null);
        refreshIntegrationStatus();
        notify('success', 'SurveyMonkey connected');
        loadSurveys();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(event.data.error || 'Authorization failed.');
      }
    };
    window.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('message', onMsg);
      stopPolling();
    };
  }, [refreshIntegrationStatus]);

  const loadSurveys = async () => {
    try {
      const res = await fetch('/api/surveymonkey/surveys', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        data?: Array<{ id: string; title: string; response_count?: number; question_count?: number }>;
      };
      const list = data.data || [];
      setRemoteSurveys(list);
      if (list.length > 0 && !selectedSurveyId) {
        setSelectedSurveyId(list[0].id);
      }
      const now = new Date().toISOString();
      await Promise.all(
        list.slice(0, 20).map((s) =>
          setDoc(
            doc(db, 'surveymonkey_surveys', `sm_${s.id}`),
            {
              surveyId: s.id,
              title: s.title,
              questionCount: s.question_count || 0,
              responseCount: s.response_count || 0,
              updatedAt: now,
            },
            { merge: true },
          ),
        ),
      );
    } catch {
      // handled silently when disconnected
    }
  };

  useEffect(() => {
    if (integrationStatus?.surveyMonkey.connected) {
      loadSurveys();
    }
  }, [integrationStatus?.surveyMonkey.connected]);

  const handleConnect = async () => {
    setOauthError(null);
    setConnecting(true);
    try {
      const res = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Unable to start SurveyMonkey OAuth flow.');
      }
      const popup = window.open(data.url, 'oauth_popup', 'width=620,height=720');
      if (!popup) {
        setConnecting(false);
        setOauthError('Please allow popups for this site to connect SurveyMonkey.');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await refreshIntegrationStatus();
      }, 500);
    } catch (err) {
      setConnecting(false);
      setOauthError(err instanceof Error ? err.message : 'OAuth error');
    }
  };

  const handleDisconnect = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      setRemoteSurveys([]);
      await refreshIntegrationStatus();
      notify('info', 'SurveyMonkey disconnected');
    } catch {
      notify('error', 'Failed to disconnect SurveyMonkey');
    }
  };

  const handleManualSync = async () => {
    if (!firebaseUser || !isAdmin) return;
    if (!integrationStatus?.surveyMonkey.connected) {
      await setDoc(doc(db, 'surveymonkey_sync_logs', `sync_${safeRandomToken(8)}`), {
        surveyId: selectedSurveyId || '',
        syncType: 'Manual',
        status: 'Unconfigured',
        importedCount: 0,
        skippedDuplicates: 0,
        errorCount: 1,
        errorMessage: 'SurveyMonkey account is not connected via OAuth.',
        triggeredBy: firebaseUser.email || firebaseUser.uid,
        timestamp: new Date().toISOString(),
      });
      notify('error', 'SurveyMonkey not connected', 'Connect your account via OAuth first.');
      return;
    }
    if (!selectedSurveyId) {
      notify('error', 'Select a survey first');
      return;
    }

    setSyncing(true);
    try {
      const res = await fetch(
        `/api/surveymonkey/surveys/${encodeURIComponent(selectedSurveyId)}/responses`,
        { credentials: 'include' },
      );
      if (!res.ok) {
        const errBody = (await res.json()) as { error?: string };
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        data?: Array<{
          id: string;
          date_modified?: string;
          custom_variables?: Record<string, string>;
          pages?: Array<{
            questions?: Array<{
              answers?: Array<{ text?: string; simple_text?: string }>;
            }>;
          }>;
        }>;
      };

      const responses = json.data || [];
      const existingExtIds = new Set(
        feedbackResponses.map((r) => r.externalResponseId).filter(Boolean),
      );

      let importedCount = 0;
      let skippedDuplicates = 0;
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      for (const item of responses) {
        if (existingExtIds.has(item.id)) {
          skippedDuplicates++;
          continue;
        }
        const cv = item.custom_variables || {};
        const empNo = cv['employee_id'] || cv['emp_no'] || cv['EmployeeID'] || '';
        const trgId = cv['training_id'] || cv['TrainingID'] || '';
        if (!empNo) continue;

        const matchingReq = feedbackRequests.find(
          (r) =>
            r.empNo === empNo &&
            (trgId ? r.trainingId === trgId || r.trainingProgrammeId === trgId : true) &&
            r.status !== 'Submitted',
        );
        if (!matchingReq) continue;

        const textAnswers =
          item.pages?.flatMap((p) =>
            (p.questions || []).flatMap((q) =>
              (q.answers || []).map((a) => a.text || a.simple_text || ''),
            ),
          ) || [];

        const parseScore = (s: string | undefined) => {
          const n = Number((s || '').match(/[1-5]/)?.[0]);
          return n >= 1 && n <= 5 ? n : 4;
        };

        const scores = [0, 1, 2, 3, 4, 5].map((i) => parseScore(textAnswers[i]));
        const avg = Number((scores.reduce((a, b) => a + b, 0) / 6).toFixed(2));

        batch.set(doc(db, 'feedback_responses', matchingReq.id), {
          feedbackRequestId: matchingReq.id,
          employeeDocId: matchingReq.employeeDocId,
          empNo: matchingReq.empNo,
          employeeName: matchingReq.employeeName,
          mineName: matchingReq.mineName || '',
          department: matchingReq.department || '',
          trainingProgrammeId: matchingReq.trainingProgrammeId,
          trainingId: matchingReq.trainingId || '',
          trainingName: matchingReq.trainingName,
          overallSatisfaction: scores[0],
          trainerKnowledge: scores[1],
          contentQuality: scores[2],
          usefulness: scores[3],
          facilities: scores[4],
          learningOutcomes: scores[5],
          averageRating: avg,
          suggestions: (textAnswers[6] || '').slice(0, 2000),
          source: 'SurveyMonkey',
          externalResponseId: item.id,
          submittedAt: item.date_modified || now,
        });

        batch.update(doc(db, 'feedback_requests', matchingReq.id), {
          status: 'Submitted',
          source: 'SurveyMonkey',
          surveyMonkeyResponseId: item.id,
          submittedAt: item.date_modified || now,
          updatedAt: now,
        });
        importedCount++;
      }

      if (importedCount > 0) await batch.commit();

      await setDoc(doc(db, 'surveymonkey_sync_logs', `sync_${safeRandomToken(8)}`), {
        surveyId: selectedSurveyId,
        syncType: 'Manual',
        status: 'Success',
        importedCount,
        skippedDuplicates,
        errorCount: 0,
        triggeredBy: firebaseUser.email || firebaseUser.uid,
        timestamp: now,
      });

      await logAuditEvent({
        action: 'SURVEYMONKEY_SYNC',
        entityType: 'surveymonkey_sync_logs',
        entityId: selectedSurveyId,
        description: `Synced ${importedCount} SurveyMonkey responses (${skippedDuplicates} duplicates skipped)`,
        userRole: role || 'admin',
      });

      notify(
        'success',
        'SurveyMonkey sync complete',
        `Imported ${importedCount}, skipped ${skippedDuplicates} duplicates.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      await setDoc(doc(db, 'surveymonkey_sync_logs', `sync_${safeRandomToken(8)}`), {
        surveyId: selectedSurveyId,
        syncType: 'Manual',
        status: 'Failed',
        importedCount: 0,
        skippedDuplicates: 0,
        errorCount: 1,
        errorMessage: msg.slice(0, 400),
        triggeredBy: firebaseUser.email || firebaseUser.uid,
        timestamp: new Date().toISOString(),
      });
      notify('error', 'SurveyMonkey sync failed', msg);
    } finally {
      setSyncing(false);
    }
  };

  const sm = integrationStatus?.surveyMonkey;
  const callbackDisplay = `${window.location.origin}/auth/callback`;
  const webhookDisplay = `${window.location.origin}/api/webhooks/surveymonkey`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            SurveyMonkey Integration
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Optional external survey sync via OAuth 2.0 &amp; HMAC-verified webhooks · Firestore remains primary
          </p>
        </div>
        <div className="flex items-center gap-2">
          {sm?.connected ? (
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#B91C1C] bg-white border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
            >
              <Unlink className="w-3.5 h-3.5" />
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting || !sm?.configured}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F2744] rounded-md hover:bg-[#1A3A63] disabled:opacity-50 cursor-pointer"
            >
              {connecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              Connect SurveyMonkey
            </button>
          )}
        </div>
      </div>

      {/* Status Card */}
      <div
        className={`p-4 rounded-lg border text-xs space-y-2 ${
          sm?.connected
            ? 'bg-green-50/60 border-green-200 text-slate-800'
            : 'bg-amber-50/70 border-amber-200 text-amber-900'
        }`}
      >
        <div className="flex items-center gap-2 font-semibold">
          {sm?.connected ? (
            <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-700" />
          )}
          <span>
            {sm?.connected
              ? 'Connected via SurveyMonkey OAuth 2.0'
              : sm?.configured
                ? 'Ready to Connect — Click "Connect SurveyMonkey"'
                : 'Credentials Required — Disconnected'}
          </span>
        </div>
        {!sm?.configured && (
          <p>
            Configure <code className="font-mono font-semibold">SURVEYMONKEY_CLIENT_ID</code>,{' '}
            <code className="font-mono font-semibold">SURVEYMONKEY_CLIENT_SECRET</code>, and{' '}
            <code className="font-mono font-semibold">SURVEYMONKEY_WEBHOOK_SECRET</code> in{' '}
            <strong>Settings &gt; Secrets</strong>. The internal feedback system continues working
            normally while disconnected.
          </p>
        )}
        <div className="pt-2 border-t border-black/10 grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[11px]">
          <div>
            <span className="font-sans font-medium block text-slate-700">OAuth Callback URL</span>
            {callbackDisplay}
          </div>
          <div>
            <span className="font-sans font-medium block text-slate-700">Webhook Endpoint</span>
            {webhookDisplay}
          </div>
        </div>
      </div>

      {oauthError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-[#B91C1C]">
          {oauthError}
        </div>
      )}

      {/* Survey Selector & Sync */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <label className="flex-1 block">
            <span className="text-xs font-medium text-slate-700">Select SurveyMonkey Survey</span>
            <select
              value={selectedSurveyId}
              onChange={(e) => setSelectedSurveyId(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
            >
              <option value="">— Choose linked survey —</option>
              {(remoteSurveys.length > 0
                ? remoteSurveys
                : surveyMonkeySurveys.map((s) => ({
                    id: s.surveyId,
                    title: s.title,
                    response_count: s.responseCount,
                  }))
              ).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.response_count ?? 0} responses)
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Sync Responses Now
          </button>
        </div>

        <p className="text-xs text-slate-500">
          Pass custom variables (<code className="font-mono">employee_id</code>,{' '}
          <code className="font-mono">training_id</code>, <code className="font-mono">mine_name</code>,{' '}
          <code className="font-mono">department</code>) in SurveyMonkey collector links for automatic
          matching and duplicate prevention.
        </p>
      </div>

      {/* Sync History */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex justify-between items-center">
          <h3 className="text-sm font-semibold text-slate-900">Synchronization &amp; Error Logs</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            Last sync: {surveyMonkeySyncLogs[0] ? formatTimestamp(surveyMonkeySyncLogs[0].timestamp) : 'Never'}
          </span>
        </div>
        {surveyMonkeySyncLogs.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            No SurveyMonkey synchronization runs recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Imported</th>
                  <th className="py-2.5 px-3 font-medium">Duplicates</th>
                  <th className="py-2.5 px-3 font-medium">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {surveyMonkeySyncLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                      {formatTimestamp(log.timestamp)}
                    </td>
                    <td className="py-2 px-3 text-slate-700">{log.syncType}</td>
                    <td
                      className={`py-2 px-3 font-medium ${
                        log.status === 'Success'
                          ? 'text-[#15803D]'
                          : log.status === 'Failed'
                            ? 'text-[#B91C1C]'
                            : 'text-amber-700'
                      }`}
                    >
                      {log.status}
                    </td>
                    <td className="py-2 px-3 tabular-nums text-slate-900">{log.importedCount}</td>
                    <td className="py-2 px-3 tabular-nums text-slate-600">{log.skippedDuplicates}</td>
                    <td className="py-2 px-3 text-slate-500 max-w-[260px] truncate">
                      {log.errorMessage || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
