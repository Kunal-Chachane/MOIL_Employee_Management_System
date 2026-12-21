import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  setDoc,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_FEEDBACK_QUESTIONS, DEFAULT_REMINDER_HOURS } from '../lib/constants';
import {
  AppSetting,
  AppUser,
  AuditLog,
  Employee,
  EmployeeQrCode,
  FeedbackForm,
  FeedbackRequest,
  FeedbackResponse,
  ServerIntegrationStatus,
  SmsDeliveryLog,
  SmsNotification,
  SurveyMonkeySurvey,
  SurveyMonkeySyncLog,
  TrainingProgramme,
  TrainingRecord,
} from '../types';
import { useAuth } from './AuthContext';

interface DataContextValue {
  employees: Employee[];
  programmes: TrainingProgramme[];
  trainingRecords: TrainingRecord[];
  qrCodes: EmployeeQrCode[];
  feedbackForms: FeedbackForm[];
  feedbackRequests: FeedbackRequest[];
  feedbackResponses: FeedbackResponse[];
  smsNotifications: SmsNotification[];
  smsDeliveryLogs: SmsDeliveryLog[];
  surveyMonkeySurveys: SurveyMonkeySurvey[];
  surveyMonkeySyncLogs: SurveyMonkeySyncLog[];
  auditLogs: AuditLog[];
  users: AppUser[];
  settings: AppSetting | null;
  integrationStatus: ServerIntegrationStatus | null;
  loadingData: boolean;
  dataError: string | null;
  refreshIntegrationStatus: () => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { authReady, firebaseUser, profile, isAdmin } = useAuth();

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [programmes, setProgrammes] = useState<TrainingProgramme[]>([]);
  const [trainingRecords, setTrainingRecords] = useState<TrainingRecord[]>([]);
  const [qrCodes, setQrCodes] = useState<EmployeeQrCode[]>([]);
  const [feedbackForms, setFeedbackForms] = useState<FeedbackForm[]>([]);
  const [feedbackRequests, setFeedbackRequests] = useState<FeedbackRequest[]>([]);
  const [feedbackResponses, setFeedbackResponses] = useState<FeedbackResponse[]>([]);
  const [smsNotifications, setSmsNotifications] = useState<SmsNotification[]>([]);
  const [smsDeliveryLogs, setSmsDeliveryLogs] = useState<SmsDeliveryLog[]>([]);
  const [surveyMonkeySurveys, setSurveyMonkeySurveys] = useState<SurveyMonkeySurvey[]>([]);
  const [surveyMonkeySyncLogs, setSurveyMonkeySyncLogs] = useState<SurveyMonkeySyncLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [settings, setSettings] = useState<AppSetting | null>(null);
  const [integrationStatus, setIntegrationStatus] = useState<ServerIntegrationStatus | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const refreshIntegrationStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/integrations/status', { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as ServerIntegrationStatus;
        setIntegrationStatus(data);
      }
    } catch {
      // Server route temporarily unavailable
    }
  }, []);

  useEffect(() => {
    refreshIntegrationStatus();
  }, [refreshIntegrationStatus]);

  const uid = firebaseUser?.uid;
  const active = Boolean(profile?.active);
  const bootstrapRanRef = useRef(false);

  // Automatically create default feedback form template & settings once for Admin
  useEffect(() => {
    if (!authReady || !uid || !isAdmin || bootstrapRanRef.current) return;
    bootstrapRanRef.current = true;
    const now = new Date().toISOString();

    getDoc(doc(db, 'feedback_forms', 'default_moil_standard'))
      .then((snap) => {
        if (!snap.exists()) {
          return setDoc(doc(db, 'feedback_forms', 'default_moil_standard'), {
            name: 'MOIL Standard Training Feedback',
            description:
              'Standard 6-metric training evaluation (Satisfaction, Trainer, Content, Usefulness, Facilities, Learning Outcomes) with suggestions.',
            isDefault: true,
            active: true,
            questions: DEFAULT_FEEDBACK_QUESTIONS,
            createdBy: uid,
            createdAt: now,
            updatedAt: now,
          });
        }
      })
      .catch(() => {
        // Non-fatal if rules or offline temporarily deny
      });

    getDoc(doc(db, 'app_settings', 'config'))
      .then((snap) => {
        if (!snap.exists()) {
          return setDoc(doc(db, 'app_settings', 'config'), {
            smsProvider: 'msg91',
            smsSenderId: '',
            dltEntityId: '',
            dltTemplateId: '',
            reminderScheduleHours: DEFAULT_REMINDER_HOURS,
            autoSendOnComplete: true,
            updatedBy: uid,
            updatedAt: now,
          });
        }
      })
      .catch(() => {
        // Non-fatal if offline temporarily
      });
  }, [authReady, uid, isAdmin]);

  useEffect(() => {
    if (!authReady) return;
    if (!uid || !active) {
      setEmployees([]);
      setProgrammes([]);
      setTrainingRecords([]);
      setQrCodes([]);
      setFeedbackForms([]);
      setFeedbackRequests([]);
      setFeedbackResponses([]);
      setSmsNotifications([]);
      setSmsDeliveryLogs([]);
      setSurveyMonkeySurveys([]);
      setSurveyMonkeySyncLogs([]);
      setAuditLogs([]);
      setUsers([]);
      setSettings(null);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    setDataError(null);
    const unsubs: Unsubscribe[] = [];
    let resolved = 0;
    const totalCore = 7;

    const markLoaded = () => {
      resolved++;
      if (resolved >= totalCore) setLoadingData(false);
    };

    const onErr = (path: string) => (err: Error) => {
      setDataError(`Unable to load ${path}: ${err.message}`);
      setLoadingData(false);
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch {
        // Caught to prevent silent crash of sibling subscriptions
      }
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'employees'), limit(2000)),
        (snap) => {
          setEmployees(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Employee, 'id'>) })),
          );
          markLoaded();
        },
        onErr('employees'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'training_programmes'), limit(500)),
        (snap) => {
          setProgrammes(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrainingProgramme, 'id'>) })),
          );
          markLoaded();
        },
        onErr('training_programmes'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'training_records'), limit(3000)),
        (snap) => {
          setTrainingRecords(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrainingRecord, 'id'>) })),
          );
          markLoaded();
        },
        onErr('training_records'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'employee_qr_codes'), limit(2000)),
        (snap) => {
          setQrCodes(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmployeeQrCode, 'id'>) })),
          );
          markLoaded();
        },
        onErr('employee_qr_codes'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'feedback_forms'), limit(100)),
        (snap) => {
          setFeedbackForms(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeedbackForm, 'id'>) })),
          );
          markLoaded();
        },
        onErr('feedback_forms'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'feedback_requests'), limit(2000)),
        (snap) => {
          setFeedbackRequests(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeedbackRequest, 'id'>) })),
          );
          markLoaded();
        },
        onErr('feedback_requests'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'feedback_responses'), limit(2000)),
        (snap) => {
          setFeedbackResponses(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeedbackResponse, 'id'>) })),
          );
          markLoaded();
        },
        onErr('feedback_responses'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'surveymonkey_surveys'), limit(100)),
        (snap) => {
          setSurveyMonkeySurveys(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SurveyMonkeySurvey, 'id'>),
            })),
          );
        },
        onErr('surveymonkey_surveys'),
      ),
    );

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'sms_notifications'), limit(1000)),
          (snap) => {
            setSmsNotifications(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<SmsNotification, 'id'>),
              })),
            );
          },
          onErr('sms_notifications'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'sms_delivery_logs'), limit(500)),
          (snap) => {
            setSmsDeliveryLogs(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<SmsDeliveryLog, 'id'>),
              })),
            );
          },
          onErr('sms_delivery_logs'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'surveymonkey_sync_logs'), limit(200)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SurveyMonkeySyncLog, 'id'>),
            }));
            list.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            setSurveyMonkeySyncLogs(list);
          },
          onErr('surveymonkey_sync_logs'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'audit_logs'), limit(500)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<AuditLog, 'id'>),
            }));
            list.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            setAuditLogs(list);
          },
          onErr('audit_logs'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), limit(200)),
          (snap) => {
            setUsers(snap.docs.map((d) => d.data() as AppUser));
          },
          onErr('users'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'app_settings'), limit(10)),
          (snap) => {
            const cfg = snap.docs.find((d) => d.id === 'config');
            if (cfg) {
              setSettings({ id: cfg.id, ...(cfg.data() as Omit<AppSetting, 'id'>) });
            } else {
              setSettings(null);
            }
          },
          onErr('app_settings'),
        ),
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, active, isAdmin]);

  return (
    <DataContext.Provider
      value={{
        employees,
        programmes,
        trainingRecords,
        qrCodes,
        feedbackForms,
        feedbackRequests,
        feedbackResponses,
        smsNotifications,
        smsDeliveryLogs,
        surveyMonkeySurveys,
        surveyMonkeySyncLogs,
        auditLogs,
        users,
        settings,
        integrationStatus,
        loadingData,
        dataError,
        refreshIntegrationStatus,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside DataProvider');
  return ctx;
}
