export type UserRole = 'admin' | 'viewer';

export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  photoURL?: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface Employee {
  id: string;
  empNo: string;
  employeeName: string;
  grade?: string;
  designation?: string;
  batch?: string;
  mineName: string;
  gender?: string;
  executiveCategory?: string;
  employmentStatus?: string;
  employeeGroup?: string;
  employeeSubgroup?: string;
  employeeSubgroupText?: string;
  department?: string;
  personnelSubareaText?: string;
  nameOfDepartment?: string;
  dateOfRetirement?: string;
  caste?: string;
  mobileNumber?: string;
  emailId?: string;
  totalTrainings?: number;
  qrTokenId?: string;
  deleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type TrainingStatus = 'Scheduled' | 'Ongoing' | 'Completed';
export type LocationType = 'Inside' | 'Outside' | '';

export interface TrainingProgramme {
  id: string;
  trainingId: string;
  name: string;
  venue?: string;
  organizer?: string;
  dateFrom?: string;
  dateTo?: string;
  locationType?: LocationType;
  mineName?: string;
  department?: string;
  status: TrainingStatus;
  feedbackFormId?: string;
  participantCount: number;
  description?: string;
  completedAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingRecord {
  id: string;
  srNo?: string;
  empNo: string;
  employeeDocId?: string;
  employeeName: string;
  grade?: string;
  designation?: string;
  batch?: string;
  mineName?: string;
  gender?: string;
  executiveCategory?: string;
  trainingProgrammeId?: string;
  trainingName: string;
  venue?: string;
  trainingDateFrom?: string;
  trainingDateTo?: string;
  organizedBy?: string;
  outsideInside?: string;
  employmentStatus?: string;
  employeeGroup?: string;
  employeeSubgroup?: string;
  employeeSubgroupText?: string;
  department?: string;
  personnelSubareaText?: string;
  nameOfDepartment?: string;
  dateOfRetirement?: string;
  caste?: string;
  mobileNumber?: string;
  emailId?: string;
  attendanceStatus?: 'Present' | 'Absent' | 'Completed' | 'Nominated';
  feedbackStatus?: 'Pending' | 'Submitted' | 'Reopened' | 'Not Requested';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeQrCode {
  id: string;
  employeeDocId: string;
  empNo: string;
  employeeName?: string;
  mineName?: string;
  tokenHash: string;
  tokenPreview: string;
  active: boolean;
  regeneratedCount: number;
  note?: string;
  revokedAt?: string;
  generatedBy: string;
  generatedAt: string;
  updatedAt: string;
}

export type QuestionType =
  | 'star_rating'
  | 'rating_1_5'
  | 'single_choice'
  | 'multiple_choice'
  | 'yes_no'
  | 'text';

export interface FeedbackQuestion {
  id: string;
  label: string;
  type: QuestionType;
  required: boolean;
  options?: string[];
  coreMetricKey?:
    | 'overallSatisfaction'
    | 'trainerKnowledge'
    | 'contentQuality'
    | 'usefulness'
    | 'facilities'
    | 'learningOutcomes'
    | 'suggestions';
}

export interface FeedbackForm {
  id: string;
  name: string;
  description?: string;
  isDefault: boolean;
  active: boolean;
  questions: FeedbackQuestion[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type FeedbackRequestStatus = 'Pending' | 'Submitted' | 'Reopened';

export interface FeedbackRequest {
  id: string;
  employeeDocId: string;
  empNo: string;
  employeeName: string;
  mineName?: string;
  department?: string;
  executiveCategory?: string;
  maskedMobile?: string;
  maskedEmail?: string;
  trainingProgrammeId: string;
  trainingId?: string;
  trainingName: string;
  feedbackFormId?: string;
  status: FeedbackRequestStatus;
  smsStatus?: string;
  emailStatus?: string;
  deadlineAt?: string;
  lastAlertChannel?: 'SMS' | 'Email' | 'Both';
  reminderCount?: number;
  maxReminders?: number;
  lastReminderAt?: string;
  nextReminderAt?: string;
  submittedAt?: string;
  reopenedAt?: string;
  reopenedBy?: string;
  source: 'Internal' | 'SurveyMonkey';
  surveyMonkeyResponseId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackResponse {
  id: string;
  feedbackRequestId: string;
  employeeDocId?: string;
  empNo: string;
  employeeName?: string;
  mineName?: string;
  department?: string;
  trainingProgrammeId: string;
  trainingId?: string;
  trainingName?: string;
  overallSatisfaction: number;
  trainerKnowledge: number;
  contentQuality: number;
  usefulness: number;
  facilities: number;
  learningOutcomes: number;
  averageRating: number;
  suggestions?: string;
  customAnswers?: Record<string, string | number | string[]>;
  source: 'Internal' | 'SurveyMonkey';
  externalResponseId?: string;
  submittedAt: string;
}

export type SmsStatus =
  | 'Pending'
  | 'Sent'
  | 'Delivered'
  | 'Failed'
  | 'InvalidNumber'
  | 'Cancelled';

export type SmsMessageType =
  | 'Invitation'
  | 'Reminder_24h'
  | 'Reminder_48h'
  | 'Reminder_72h'
  | 'Manual';

export interface SmsNotification {
  id: string;
  feedbackRequestId: string;
  empNo: string;
  employeeName?: string;
  mobileNumber: string;
  mineName?: string;
  trainingProgrammeId?: string;
  trainingName?: string;
  messageType: SmsMessageType;
  messageBody?: string;
  provider: 'MSG91' | 'Twilio' | 'Fast2SMS' | 'NotConfigured';
  status: SmsStatus;
  providerMessageId?: string;
  dltTemplateId?: string;
  errorMessage?: string;
  scheduledAt?: string;
  sentAt?: string;
  deliveredAt?: string;
  retryCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface SmsDeliveryLog {
  id: string;
  smsNotificationId: string;
  status: string;
  providerResponse?: string;
  recordedBy: string;
  timestamp: string;
}

export interface SurveyMonkeySurvey {
  id: string;
  surveyId: string;
  title: string;
  nickname?: string;
  questionCount?: number;
  responseCount?: number;
  selectedForTrainingIds?: string[];
  customVariablesConfigured?: boolean;
  syncedAt?: string;
  updatedAt: string;
}

export interface SurveyMonkeySyncLog {
  id: string;
  surveyId?: string;
  syncType: 'Manual' | 'Webhook' | 'Auto';
  status: 'Success' | 'Partial' | 'Failed' | 'Unconfigured';
  importedCount: number;
  skippedDuplicates: number;
  errorCount: number;
  errorMessage?: string;
  triggeredBy: string;
  timestamp: string;
}

export interface AuditLog {
  id: string;
  userId: string;
  userEmail: string;
  userRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  description: string;
  timestamp: string;
}

export interface AppSetting {
  id: string;
  smsProvider: 'msg91' | 'twilio';
  smsSenderId?: string;
  dltEntityId?: string;
  dltTemplateId?: string;
  reminderScheduleHours: number[];
  autoSendOnComplete: boolean;
  surveyMonkeySurveyId?: string;
  surveyMonkeyAutoSync?: boolean;
  updatedBy: string;
  updatedAt: string;
}

export type NavSectionId =
  | 'dashboard'
  | 'employees'
  | 'directory'
  | 'trainings'
  | 'training-calendar'
  | 'training-records'
  | 'qr-codes'
  | 'feedback'
  | 'feedback-analytics'
  | 'sms'
  | 'surveymonkey'
  | 'reports'
  | 'users'
  | 'audit-logs'
  | 'settings';

export interface MineCoordinate {
  key: string;
  name: string;
  district: string;
  state: string;
  lat: number;
  lng: number;
  type: 'Underground' | 'Opencast' | 'Opencast & Underground' | 'Corporate HQ';
  sourceNote: string;
}

export interface ServerIntegrationStatus {
  sms: {
    provider: 'msg91' | 'twilio' | 'fast2sms';
    configured: boolean;
    missingVars: string[];
    dltConfigured: boolean;
    senderId: string | null;
  };
  email: {
    provider: 'gmail' | 'resend' | 'sendgrid';
    configured: boolean;
    missingVars: string[];
    fromAddress: string | null;
  };
  surveyMonkey: {
    configured: boolean;
    connected: boolean;
    missingVars: string[];
    callbackUrl: string;
    webhookSecretConfigured: boolean;
  };
  appUrl: string;
}
