/**
 * LPU Campus Helpline & Emergency Assistance Directory
 * Sourced from verified LPU Campus Helpline Board entries.
 */

export type EmergencyCategory = 'medical' | 'security' | 'fire' | 'anti_ragging';

export interface EmergencyContact {
  id: string;
  name: string;
  role: string;
  phone: string | null;
  displayPhone: string;
  availableHours: string;
  is24x7: boolean;
  isPrimaryEmergency?: boolean;
  verificationPending?: boolean;
  category: EmergencyCategory;
  note?: string;
}

export const EMERGENCY_CATEGORY_META: Record<
  EmergencyCategory,
  { label: string; shortLabel: string; accentColor: string }
> = {
  medical: {
    label: 'Medical',
    shortLabel: 'Medical',
    accentColor: 'rose',
  },
  security: {
    label: 'Security',
    shortLabel: 'Security',
    accentColor: 'blue',
  },
  fire: {
    label: 'Fire Department',
    shortLabel: 'Fire',
    accentColor: 'orange',
  },
  anti_ragging: {
    label: 'Anti-Ragging',
    shortLabel: 'Anti-Ragging',
    accentColor: 'purple',
  },
};

export const VERIFIED_EMERGENCY_CONTACTS: EmergencyContact[] = [
  // --- MEDICAL ---
  {
    id: 'med-uni-hospital-24x7',
    name: 'Uni Hospital Reception (24×7)',
    role: '24×7 Medical Reception & Emergency Desk',
    phone: '+911824444079',
    displayPhone: '01824-444079',
    availableHours: '24×7 round-the-clock',
    is24x7: true,
    category: 'medical',
  },
  {
    id: 'med-uni-hospital-reception',
    name: 'Uni Hospital Reception',
    role: 'Campus Hospital Front Desk',
    phone: '+911824501227',
    displayPhone: '01824-501227',
    availableHours: 'Campus Hospital Helpline',
    is24x7: false,
    category: 'medical',
  },
  {
    id: 'med-resident-officer',
    name: 'Resident Medical Officer',
    role: 'On-Duty Campus Physician',
    phone: '+919878426880',
    displayPhone: '98784-26880',
    availableHours: 'Resident Medical Duty',
    is24x7: false,
    category: 'medical',
  },
  {
    id: 'med-officer',
    name: 'Medical Officer',
    role: 'Campus Medical Care Officer',
    phone: '+919815364977',
    displayPhone: '98153-64977',
    availableHours: 'Medical Officer Line',
    is24x7: false,
    category: 'medical',
  },
  {
    id: 'med-nursing-1',
    name: 'Nursing Staff',
    role: 'On-Campus Nursing Desk',
    phone: '+917508182840',
    displayPhone: '75081-82840',
    availableHours: 'Nursing Support Line',
    is24x7: false,
    category: 'medical',
  },
  {
    id: 'med-nursing-2',
    name: 'Nursing Staff',
    role: 'On-Campus Nursing Support',
    phone: '+919780036450',
    displayPhone: '97800-36450',
    availableHours: 'Nursing Support Line',
    is24x7: false,
    category: 'medical',
  },

  // --- SECURITY ---
  {
    id: 'sec-emergency-24x7',
    name: 'Emergency Number (24×7)',
    role: 'Primary 24×7 Campus Security Emergency',
    phone: '+919501110448',
    displayPhone: '95011-10448',
    availableHours: '24×7 round-the-clock',
    is24x7: true,
    isPrimaryEmergency: true,
    category: 'security',
  },
  {
    id: 'sec-emergency-landline',
    name: 'Security Emergency',
    role: 'Campus Security Control Desk',
    phone: '+911824444020',
    displayPhone: '01824-444020',
    availableHours: 'Security Control Line',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-chief-mobile',
    name: 'Chief Security Officer',
    role: 'Chief Security Officer (Mobile)',
    phone: '+919780005945',
    displayPhone: '97800-05945',
    availableHours: 'Security Command',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-chief-landline',
    name: 'Chief Security Officer',
    role: 'Chief Security Officer (Landline)',
    phone: '+911824444095',
    displayPhone: '01824-444095',
    availableHours: 'Security Command',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-sso-sector-1',
    name: 'Senior Security Officer Sector 1',
    role: 'Sector 1 Field Security Officer',
    phone: '+919878426874',
    displayPhone: '98784-26874',
    availableHours: 'Sector 1 Security',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-office-sector-1',
    name: 'Sector 1 Office',
    role: 'Sector 1 Security Office',
    phone: '+911824444365',
    displayPhone: '01824-444365',
    availableHours: 'Sector 1 Office',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-so-sector-2',
    name: 'Security Officer Sector 2',
    role: 'Sector 2 Field Security Officer',
    phone: '+919855722332',
    displayPhone: '98557-22332',
    availableHours: 'Sector 2 Security',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-office-sector-2',
    name: 'Sector 2 Office',
    role: 'Sector 2 Security Office',
    phone: '+911824444272',
    displayPhone: '01824-444272',
    availableHours: 'Sector 2 Office',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-sso-sector-3',
    name: 'Senior Security Officer Sector 3',
    role: 'Sector 3 Field Security Officer',
    phone: '+919876644331',
    displayPhone: '98766-44331',
    availableHours: 'Sector 3 Security',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-office-sector-3',
    name: 'Sector 3 Office',
    role: 'Sector 3 Security Office',
    phone: '+911824444545',
    displayPhone: '01824-444545',
    availableHours: 'Sector 3 Office',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-sso-sector-4',
    name: 'Senior Security Officer Sector 4',
    role: 'Sector 4 Field Security Officer',
    phone: '+919878977600',
    displayPhone: '98789-77600',
    availableHours: 'Sector 4 Security',
    is24x7: false,
    category: 'security',
  },
  {
    id: 'sec-office-sector-4',
    name: 'Sector 4 Office',
    role: 'Sector 4 Security Office',
    phone: '+911824444035',
    displayPhone: '01824-444035',
    availableHours: 'Sector 4 Office',
    is24x7: false,
    category: 'security',
  },

  // --- FIRE DEPARTMENT ---
  {
    id: 'fire-tender-24x7',
    name: 'Fire Tender (24×7)',
    role: '24×7 Campus Fire Tender Dispatch',
    phone: '+917508183870',
    displayPhone: '75081-83870',
    availableHours: '24×7 round-the-clock',
    is24x7: true,
    category: 'fire',
  },
  {
    id: 'fire-dept-landline',
    name: 'Fire Department Landline',
    role: 'Campus Fire Station Desk',
    phone: '+911824444201',
    displayPhone: '01824-444201',
    availableHours: 'Fire Department Desk',
    is24x7: false,
    category: 'fire',
  },
  {
    id: 'fire-pending-1',
    name: 'Fire Department Contact (Unreadable Entry 1)',
    role: 'Helpline board entry awaiting clear verification',
    phone: null,
    displayPhone: 'Pending Verification',
    availableHours: 'Inactive until verified',
    is24x7: false,
    verificationPending: true,
    category: 'fire',
    note: 'Kept inactive because label/digits on the reference board are unclear.',
  },
  {
    id: 'fire-pending-2',
    name: 'Fire Department Contact (Unreadable Entry 2)',
    role: 'Helpline board entry awaiting clear verification',
    phone: null,
    displayPhone: 'Pending Verification',
    availableHours: 'Inactive until verified',
    is24x7: false,
    verificationPending: true,
    category: 'fire',
    note: 'Kept inactive because label/digits on the reference board are unclear.',
  },

  // --- ANTI-RAGGING ---
  {
    id: 'anti-ragging-helpline',
    name: 'Anti-Ragging Helpline',
    role: 'Confidential Anti-Ragging Response Helpline',
    phone: '+919876644331',
    displayPhone: '98766-44331',
    availableHours: 'Campus Anti-Ragging Cell',
    is24x7: false,
    category: 'anti_ragging',
  },
];

export const PRIMARY_EMERGENCY_CONTACT: EmergencyContact =
  VERIFIED_EMERGENCY_CONTACTS.find((c) => c.isPrimaryEmergency) ||
  VERIFIED_EMERGENCY_CONTACTS[0];
