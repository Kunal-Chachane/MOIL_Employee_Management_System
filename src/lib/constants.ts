import { FeedbackQuestion, MineCoordinate, NavSectionId } from '../types';

export const BOOTSTRAP_ADMIN_EMAIL = 'kunalchachane59@gmail.com';

export const MOIL_LOGO_URL = '/assets/aistudio/square-image_a60cc2a0.jpg';

export const MOIL_COMPANY_PROFILE = {
  shortName: 'MOIL Limited',
  fullName: 'MOIL (Manganese Ore India Limited)',
  classification: 'Miniratna Government Enterprise',
  headquarters: 'Nagpur, India',
  marketShare: '50%',
  totalMines: 11,
  regions: 'Maharashtra & Madhya Pradesh',
  description:
    'MOIL is a miniratna government manganese ore mining company headquartered in Nagpur, India. With a market share of 50%, it is the largest producer of manganese ore in India. MOIL operates 11 mines in adjoining districts of Maharashtra and Madhya Pradesh.',
} as const;

export const EXCEL_SOURCE_SHEET_NAME = 'Completed Training Details';

export const EXCEL_REQUIRED_COLUMNS = [
  'Sr. No.',
  'Emp No.',
  'Employee Name',
  'Grade',
  'Designation',
  'Batch',
  'Mine Name',
  'M/F',
  'Executive / Non Executive',
  'Training Name',
  'Venue',
  'Training Date From',
  'Training Date To',
  'Organized By',
  'Outside / Inside',
  'Employment Status',
  'Employee Group',
  'Employee Subgroup',
  'Employee Subgroup Text',
  'Department',
  'Personnel Subarea Text',
  'Name of Department',
  'Date of Retirement',
  'Caste',
  'Mobile Number',
  'Email ID',
] as const;

// Verified MOIL Limited geographical coordinates (mindat.org, moil.nic.in, forestsclearance.nic.in, ibm.gov.in)
export const VERIFIED_MOIL_MINES: MineCoordinate[] = [
  {
    key: 'nagpur',
    name: 'MOIL Bhawan (HQ)',
    district: 'Nagpur',
    state: 'Maharashtra',
    lat: 21.168855,
    lng: 79.07668,
    type: 'Corporate HQ',
    sourceNote: 'moil.nic.in (1-A, Katol Road, Nagpur)',
  },
  {
    key: 'balaghat',
    name: 'Balaghat',
    district: 'Balaghat',
    state: 'Madhya Pradesh',
    lat: 21.8333,
    lng: 80.2333,
    type: 'Underground',
    sourceNote: 'forestsclearance.nic.in / mindat.org (Bharweli)',
  },
  {
    key: 'ukwa',
    name: 'Ukwa',
    district: 'Balaghat',
    state: 'Madhya Pradesh',
    lat: 21.9742,
    lng: 80.4664,
    type: 'Underground',
    sourceNote: 'mindat.org',
  },
  {
    key: 'tirodi',
    name: 'Tirodi',
    district: 'Balaghat',
    state: 'Madhya Pradesh',
    lat: 21.6836,
    lng: 79.725,
    type: 'Opencast & Underground',
    sourceNote: 'ibm.gov.in / geoview.info',
  },
  {
    key: 'munsar',
    name: 'Munsar',
    district: 'Nagpur',
    state: 'Maharashtra',
    lat: 21.4042,
    lng: 79.2792,
    type: 'Opencast & Underground',
    sourceNote: 'environmentclearance.nic.in / ecmpcb.in',
  },
  {
    key: 'chikla',
    name: 'Chikla',
    district: 'Bhandara',
    state: 'Maharashtra',
    lat: 21.5442,
    lng: 79.7683,
    type: 'Underground',
    sourceNote: 'forestsclearance.nic.in / mindat.org',
  },
  {
    key: 'dongri buzurg',
    name: 'Dongri Buzurg',
    district: 'Bhandara',
    state: 'Maharashtra',
    lat: 21.5486,
    lng: 79.6828,
    type: 'Opencast',
    sourceNote: 'mindat.org',
  },
  {
    key: 'gumgaon',
    name: 'Gumgaon',
    district: 'Nagpur',
    state: 'Maharashtra',
    lat: 21.3995,
    lng: 78.9836,
    type: 'Underground',
    sourceNote: 'mindat.org / thediggings.com',
  },
  {
    key: 'kandri',
    name: 'Kandri',
    district: 'Nagpur',
    state: 'Maharashtra',
    lat: 21.4117,
    lng: 79.2663,
    type: 'Underground',
    sourceNote: 'mindat.org',
  },
  {
    key: 'beldongri',
    name: 'Beldongri',
    district: 'Nagpur',
    state: 'Maharashtra',
    lat: 21.3403,
    lng: 79.2925,
    type: 'Underground',
    sourceNote: 'mindat.org',
  },
  {
    key: 'sitasaongi',
    name: 'Sitasaongi',
    district: 'Bhandara',
    state: 'Maharashtra',
    lat: 21.5325,
    lng: 79.7469,
    type: 'Opencast & Underground',
    sourceNote: 'mindat.org',
  },
];

export function matchMineCoordinate(mineName: string | undefined): MineCoordinate | null {
  if (!mineName) return null;
  const normalized = mineName.toLowerCase().replace(/[^a-z\s]/g, ' ').trim();
  for (const mine of VERIFIED_MOIL_MINES) {
    if (normalized.includes(mine.key) || mine.key.includes(normalized)) {
      return mine;
    }
  }
  if (normalized.includes('head office') || normalized.includes('h.o') || normalized.includes('ho') || normalized.includes('bhawan')) {
    return VERIFIED_MOIL_MINES[0];
  }
  if (normalized.includes('dongri') || normalized.includes('dongari')) {
    return VERIFIED_MOIL_MINES.find((m) => m.key === 'dongri buzurg') || null;
  }
  if (normalized.includes('bharweli')) {
    return VERIFIED_MOIL_MINES.find((m) => m.key === 'balaghat') || null;
  }
  return null;
}

export const DEFAULT_FEEDBACK_QUESTIONS: FeedbackQuestion[] = [
  {
    id: 'q_overall',
    label: 'Overall Satisfaction',
    type: 'rating_1_5',
    required: true,
    coreMetricKey: 'overallSatisfaction',
  },
  {
    id: 'q_trainer',
    label: 'Trainer Knowledge',
    type: 'rating_1_5',
    required: true,
    coreMetricKey: 'trainerKnowledge',
  },
  {
    id: 'q_content',
    label: 'Training Content Quality',
    type: 'rating_1_5',
    required: true,
    coreMetricKey: 'contentQuality',
  },
  {
    id: 'q_usefulness',
    label: 'Training Usefulness',
    type: 'rating_1_5',
    required: true,
    coreMetricKey: 'usefulness',
  },
  {
    id: 'q_facilities',
    label: 'Training Facilities',
    type: 'rating_1_5',
    required: true,
    coreMetricKey: 'facilities',
  },
  {
    id: 'q_outcomes',
    label: 'Learning Outcomes',
    type: 'rating_1_5',
    required: true,
    coreMetricKey: 'learningOutcomes',
  },
  {
    id: 'q_suggestions',
    label: 'Suggestions and Comments',
    type: 'text',
    required: false,
    coreMetricKey: 'suggestions',
  },
];

export const NAV_ITEMS: Array<{
  id: NavSectionId;
  label: string;
  group: 'Core' | 'Training & QR' | 'Feedback & Integrations' | 'Administration';
  adminOnly?: boolean;
}> = [
  { id: 'dashboard', label: 'Dashboard', group: 'Core' },
  { id: 'employees', label: 'Employee Management', group: 'Core' },
  { id: 'directory', label: 'Employee Directory', group: 'Core' },
  { id: 'trainings', label: 'Training Management', group: 'Training & QR' },
  { id: 'training-calendar', label: 'Training Calendar', group: 'Training & QR' },
  { id: 'training-records', label: 'Training Records', group: 'Training & QR' },
  { id: 'qr-codes', label: 'Employee QR Codes', group: 'Training & QR' },
  { id: 'feedback', label: 'Feedback Management', group: 'Feedback & Integrations' },
  { id: 'feedback-analytics', label: 'Feedback Analytics', group: 'Feedback & Integrations' },
  { id: 'sms', label: 'SMS & Email Alerts', group: 'Feedback & Integrations', adminOnly: true },
  { id: 'surveymonkey', label: 'SurveyMonkey Integration', group: 'Feedback & Integrations', adminOnly: true },
  { id: 'reports', label: 'Reports & Exports', group: 'Administration' },
  { id: 'users', label: 'User Management', group: 'Administration', adminOnly: true },
  { id: 'audit-logs', label: 'Audit Logs', group: 'Administration', adminOnly: true },
  { id: 'settings', label: 'Settings', group: 'Administration' },
];

export const MOIL_CHART_COLORS = [
  '#0F2744', // Deep Navy
  '#B91C1C', // MOIL Crimson
  '#1D4ED8', // Royal Blue
  '#0D9488', // Deep Teal
  '#B45309', // Amber Ochre
  '#475569', // Slate
  '#7C3AED', // Indigo Violet
  '#15803D', // Forest Green
];

export const DEFAULT_REMINDER_HOURS = [24, 48, 72];
