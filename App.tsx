
import React, { useState, createContext, useEffect, useCallback, useRef, useMemo } from 'react';
import { User, Evaluation, UserRole, Student, Halaqa, FullBackupData, DeletedItem, MaghribAttendance, Suggestion, StudentBehavior, Matn, SardHalaqa, SardEvaluation, IlmiyyaHalaqa, IlmiyyaAttendance, NewStudentTest, ReviewFeatureConfig, AttendanceStatus, AbsenceReason, MaghribAttendanceStatus, EvaluationType, PerformanceLevel } from './types';
import { INITIAL_USERS, DEFAULT_APP_NAME, DEFAULT_MAGHRIB_PASSWORD } from './constants';
import LoginScreen from './components/LoginScreen';
import SupervisorDashboard from './components/SupervisorDashboard';
import TeacherDashboard from './components/TeacherDashboard';
import Header from './components/Header';
import { HelpModal } from './components/HelpModal';
import UnevaluatedStudentsWarningModal from './components/UnevaluatedStudentsWarningModal';
import PendingSyncLogoutModal from './components/PendingSyncLogoutModal';
import MobileInstallModal from './components/MobileInstallModal';
import ChangePasswordModal from './components/ChangePasswordModal';
import { initializeFirebase, getDb, HARDCODED_FIREBASE_CONFIG } from './utils/firebase';
import { MaghribDashboard } from './components/MaghribDashboard'; 
import { FirebaseSetupWizard } from './components/FirebaseSetupWizard';
import { preloadPagesOnIdle } from './utils/mushafPreload';
import { initSwipeNavigation } from './utils/navigationHistory';
import { PwaUpdater } from './PwaUpdater';
import { findSimilarHalaqa } from './utils/searchUtils';
import { ParentPortal } from './components/ParentPortal';
import { StudentSevenCastlesRouteView, getStudentTasksRouteFromUrl, StudentTasksRouteInfo } from './components/StudentSevenCastlesRouteView';
import { normalizeParentPhone } from './utils/parentReportUtils';
import { getMemorizedPagesData } from './utils/pageUtils';
import { exportFullBackup } from './utils/fullBackup';
import { isTeacherFromOutside } from './utils/categoryUtils';
import { compareStudentsByNumber } from './utils/reportSortUtils';
import {
  safeLocalStorage,
  installSafeStorageGuard,
  idbGetItem,
  idbSetItem,
  idbRemoveItem,
  SYNC_QUEUE_KEY,
  CERTIFICATE_CONFIG_KEY,
  CARD_CONFIG_KEY,
} from './utils/storage';

installSafeStorageGuard();

export const getParentPhoneFromUrl = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    // 1. Check search parameters (?parent=99375259 or ?phone=... or ?p=...)
    const pParam = url.searchParams.get('parent') || url.searchParams.get('phone') || url.searchParams.get('p');
    if (pParam) return decodeURIComponent(pParam).trim();

    // 2. Check hash query params or hash path e.g. #?parent=99375259 or #/parent/99375259 or #parent=99375259
    if (url.hash) {
      const hash = url.hash;
      const hashMatch = hash.match(/^#\/?parent\/([^/?#]+)/i);
      if (hashMatch && hashMatch[1]) return decodeURIComponent(hashMatch[1]).trim();

      const hashParamMatch = hash.match(/[?&#](?:parent|phone|p)=([^&#]+)/i);
      if (hashParamMatch && hashParamMatch[1]) return decodeURIComponent(hashParamMatch[1]).trim();
    }

    // 3. Check pathname e.g. /parent/99375259
    const pathMatch = url.pathname.match(/^\/parent\/([^/?#]+)/i);
    if (pathMatch && pathMatch[1]) return decodeURIComponent(pathMatch[1]).trim();
  } catch (_) {}
  return null;
};

interface Toast {
  message: string;
  type: 'success' | 'error' | 'info';
  id: number;
}

export interface TeacherSessionState {
  activeView: 'menu' | 'evaluate' | 'test' | 'newStudentTest' | 'behaviors' | 'ilmiyya';
  step: string;
  selectedWeek: number | null;
}

export interface SupervisorNavRequest {
  view: 'reports' | 'testReports' | 'management' | 'sevenCastles' | 'documents' | 'suggestions' | 'certificates' | 'cards' | 'settings' | 'overview';
  reportsSubTab?: 'quran' | 'mutoon' | 'sard' | 'upgrades';
  suggestionsSubTab?: 'suggestions' | 'behaviors';
  nonce: number;
}

interface AppContextType {
  users: User[];
  students: Student[];
  halaqas: Halaqa[];
  sardHalaqas: SardHalaqa[];
  ilmiyyaHalaqas: IlmiyyaHalaqa[];
  evaluations: Evaluation[];
  sardEvaluations: SardEvaluation[];
  ilmiyyaAttendances: IlmiyyaAttendance[];
  maghribAttendances: MaghribAttendance[]; 
  suggestions: Suggestion[];
  studentBehaviors: StudentBehavior[];
  matns: Matn[];
  addMatn: (matn: Omit<Matn, "id" | "updatedAt">) => void;
  updateMatn: (matn: Matn) => void;
  deleteMatn: (id: number) => void;
  addStudentBehavior: (behavior: Omit<StudentBehavior, 'id' | 'updatedAt'>) => void;
  updateStudentBehavior: (behavior: StudentBehavior) => void;
  deleteStudentBehavior: (behaviorId: number) => void;
  deleteAllStudentBehaviors: () => void;
  addEvaluation: (evaluation: Omit<Evaluation, 'id' | 'updatedAt'>) => void;
  updateEvaluation: (evaluation: Evaluation) => void;
  deleteEvaluation: (evaluationId: number) => void;
  addSardEvaluation: (evaluation: Omit<SardEvaluation, 'id' | 'updatedAt'>) => void;
  updateSardEvaluation: (evaluation: SardEvaluation) => void;
  deleteSardEvaluation: (evaluationId: number) => void;
  deleteAllSardEvaluations: () => Promise<void>;
  addMaghribAttendance: (attendance: Omit<MaghribAttendance, 'id' | 'updatedAt'>) => void;
  deleteMaghribAttendance: (attendanceId: number) => void; 
  addStudent: (student: Omit<Student, 'id'>) => number;
  updateStudent: (student: Student) => void;
  deleteStudent: (studentId: number) => void;
  resetAllStudentsLevelToAuto: () => void;
  consolidateMemorizedPagesForNewTerm: () => { totalStudents: number; updatedCount: number };
  reorderStudentNumbersByHalaqa?: () => void;
  assignStudentToSardHalaqa: (studentId: number, sardHalaqaId?: number) => void;
  assignStudentToIlmiyyaHalaqa: (studentId: number, ilmiyyaHalaqaId?: number) => void;
  addHalaqa: (halaqa: Omit<Halaqa, 'id'>) => number;
  updateHalaqa: (halaqa: Halaqa) => void;
  deleteHalaqa: (halaqaId: number) => void;
  assignTeacherToHalaqa: (halaqaId: number, teacherId: number) => void;
  addSardHalaqa: (sardHalaqa: Omit<SardHalaqa, 'id'>) => number;
  updateSardHalaqa: (sardHalaqa: SardHalaqa) => void;
  deleteSardHalaqa: (sardHalaqaId: number) => void;
  assignTeacherToSardHalaqa: (sardHalaqaId: number, teacherId: number) => void;
  addIlmiyyaHalaqa: (halaqa: Omit<IlmiyyaHalaqa, 'id'>) => number;
  updateIlmiyyaHalaqa: (halaqa: IlmiyyaHalaqa) => void;
  deleteIlmiyyaHalaqa: (halaqaId: number) => void;
  assignTeachersToIlmiyyaHalaqa: (halaqaId: number, teacherIds: number[]) => void;
  saveIlmiyyaAttendances: (records: Omit<IlmiyyaAttendance, 'id' | 'updatedAt'>[]) => void;
  deleteIlmiyyaAttendance: (id: number) => void;
  addSuggestion: (suggestion: Omit<Suggestion, 'id' | 'updatedAt'>) => void;
  updateSuggestion: (suggestion: Suggestion) => void;
  deleteSuggestion: (suggestionId: number) => void;
  deleteAllSuggestions: () => void;
  deleteAllEvaluations: () => Promise<void>;
  deleteAllData: () => Promise<void>;
  loadMockData: () => void;
  customLogo: string | null;
  setCustomLogo: (logo: string | null) => void;
  addTeacher: (name: string) => number;
  updateTeacher: (teacher: User) => void;
  deleteTeacher: (teacherId: number) => void;
  importFullBackup: (data: FullBackupData) => void;
  supervisorPassword: string;
  setSupervisorPassword: (password: string) => void;
  maghribPassword: string;
  setMaghribPassword: (password: string) => void;
  teacherIbriPassword: string;
  setTeacherIbriPassword: (password: string) => void;
  teacherOutsidePassword: string;
  setTeacherOutsidePassword: (password: string) => void;
  logout: () => void;
  isLoading: boolean;
  isLoadingFirebase: boolean;
  latestWeek: number;
  lastUsedWeek: number | null;
  setLastUsedWeek: (week: number | null) => void;
  isTestActive: boolean;
  setIsTestActive: (active: boolean) => void;
  testScore: number;
  setTestScore: (score: number) => void;
  testName: string;
  setTestName: (name: string) => void;
  testDeductions: { fath: number; tashkeel: number; tajweed: number; passageChange?: number };
  setTestDeductions: (deductions: { fath: number; tashkeel: number; tajweed: number; passageChange?: number }) => void;
  isNewStudentTestActive: boolean;
  setIsNewStudentTestActive: (active: boolean) => void;
  allowTeacherEditOldMemorized?: boolean;
  setAllowTeacherEditOldMemorized?: (allowed: boolean) => void;
  allowTeacherEditSevenCastlesPlan?: boolean;
  setAllowTeacherEditSevenCastlesPlan?: (allowed: boolean) => void;
  showAmeerToTeachers?: boolean;
  setShowAmeerToTeachers?: (show: boolean) => void;
  reviewFeatureConfig?: ReviewFeatureConfig;
  setReviewFeatureConfig?: (config: ReviewFeatureConfig) => void;
  newStudentTestScore: number;
  setNewStudentTestScore: (score: number) => void;
  newStudentPassingRate: number;
  setNewStudentPassingRate: (rate: number) => void;
  newStudentTestDeductions: { fath: number; tashkeel: number; tajweed: number };
  setNewStudentTestDeductions: (deductions: { fath: number; tashkeel: number; tajweed: number }) => void;
  newStudentTests: NewStudentTest[];
  addNewStudentTest: (test: Omit<NewStudentTest, 'id' | 'updatedAt'>) => number;
  updateNewStudentTest: (test: NewStudentTest) => void;
  deleteNewStudentTest: (testId: number) => void;
  deleteAllNewStudentTests?: () => void;
  acceptNewStudent: (testId: number, halaqaId?: number) => void;
  rejectNewStudent: (testId: number) => void;
  initiateLogoutCheck: () => void;
  appName: string;
  setAppName: (name: string) => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
  firebaseConnectionStatus: 'connected' | 'disconnected' | 'error' | 'connecting';
  firebaseConfig: any;
  setFirebaseConfig: (config: any) => void;
  isDistributable: boolean;
  isPublishedConnected: boolean;
  currentUser: User | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  hijriAdjustments: Record<string, number>;
  setHijriAdjustment: (month: number, year: number, offset: number) => void;
  colorMap: Record<string, string>;
  setColorMap: (map: Record<string, string>) => void;
  saveColors: boolean;
  setSaveColors: (save: boolean) => void;
  rankColors: Record<string, string>;
  setRankColors: (colors: Record<string, string>) => void;
  manualRanks: Record<string, number>;
  setManualRanks: (ranks: Record<string, number>) => void;
  certificateConfig: any;
  setCertificateConfig: (config: any) => void;
  cardConfig: any;
  setCardConfig: (config: any) => void;
  testsSummaryFilteredData: any[];
  setTestsSummaryFilteredData: (data: any[]) => void;
  syncSettingsToCloud: () => void;
  resetCloudSettings: () => void;
  teacherSessionState?: TeacherSessionState;
  setTeacherSessionState?: React.Dispatch<React.SetStateAction<TeacherSessionState>>;
  parentReportsEnabled?: boolean;
  setParentReportsEnabled?: (enabled: boolean) => void;
  supervisorNavRequest?: SupervisorNavRequest | null;
  navigateSupervisor?: (req: Omit<SupervisorNavRequest, 'nonce'>) => void;
  supervisorReadNotifications?: string[];
  markNotificationsRead?: (keys: string | string[]) => void;
  markNotificationUnread?: (key: string) => void;
}

export const AppContext = createContext<AppContextType | null>(null);

const THEME_KEY = 'halaqaTheme_v2';
const LOCAL_STORAGE_DATA_KEY = 'halaqaAppData_local_cache';
const CURRENT_USER_KEY = 'halaqaCurrentUser'; 
const SESSION_TIMESTAMP_KEY = 'halaqaSessionStart'; // مفتاح تخزين وقت الدخول
const SESSION_TIMEOUT_MS = 24 * 60 * 60 * 1000; // 24 ساعة بالميلي ثانية

const sanitizeForFirebase = (obj: any): any => {
    if (obj === null || typeof obj !== 'object') {
        return obj === undefined ? null : obj;
    }
    if (Array.isArray(obj)) {
        return obj.map(sanitizeForFirebase);
    }
    const newObj: any = {};
    for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
            const val = obj[key];
            newObj[key] = sanitizeForFirebase(val);
        }
    }
    return newObj;
};

let _lastId = 0;
const generateId = () => {
  const id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  _lastId = _lastId >= id ? _lastId + 1 : id;
  return _lastId;
};

const HALAQA_STUDENT_NUMBER_MIGRATION_KEY = 'halaqaStudentNumByHalaqaAlpha_v2';

const renumberStudentsByHalaqaOrder = (students: Student[], halaqas: Halaqa[]): { updated: Student[]; changed: Student[] } => {
  if (!Array.isArray(students) || students.length === 0) {
    return { updated: students || [], changed: [] };
  }
  const sortedHalaqas = [...(halaqas || [])].sort((a, b) => {
    const catA = (a.category || 'ibri') === 'ibri' ? 0 : 1;
    const catB = (b.category || 'ibri') === 'ibri' ? 0 : 1;
    if (catA !== catB) return catA - catB;
    return String(a.name || '').localeCompare(String(b.name || ''), 'ar', { numeric: true });
  });

  const halaqaIdSet = new Set(sortedHalaqas.map(h => h.id));

  const sortWithinGroup = (a: Student, b: Student) => {
    const nameA = String(a.name || '').trim();
    const nameB = String(b.name || '').trim();
    const cmp = nameA.localeCompare(nameB, 'ar', { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  };

  let nextNum = 1;
  const assignedMap = new Map<number, number>();

  for (const h of sortedHalaqas) {
    const group = students.filter(s => s.halaqaId === h.id).sort(sortWithinGroup);
    for (const s of group) {
      assignedMap.set(s.id, nextNum++);
    }
  }

  const unassigned = students.filter(s => !s.halaqaId || !halaqaIdSet.has(s.halaqaId)).sort(sortWithinGroup);
  for (const s of unassigned) {
    assignedMap.set(s.id, nextNum++);
  }

  const changed: Student[] = [];
  const updated = students.map(st => {
    const targetNum = assignedMap.get(st.id) ?? st.studentNumber ?? 1;
    if (st.studentNumber !== targetNum) {
      const updatedSt = { ...st, studentNumber: targetNum };
      changed.push(updatedSt);
      return updatedSt;
    }
    return st;
  });

  return { updated, changed };
};

const assignMissingStudentNumbers = (students: Student[], halaqas?: Halaqa[]): { updated: Student[]; changed: Student[] } => {
  if (!Array.isArray(students) || students.length === 0) {
    return { updated: students || [], changed: [] };
  }

  // If no student has a number yet and halaqas are available, assign sequentially by halaqa order
  const anyHasNumber = students.some(st => {
    const num = Number(st.studentNumber);
    return !isNaN(num) && num > 0 && Number.isInteger(num);
  });
  if (!anyHasNumber && Array.isArray(halaqas) && halaqas.length > 0) {
    return renumberStudentsByHalaqaOrder(students, halaqas);
  }

  const usedNumbers = new Set<number>();
  let maxNumber = 0;

  const validStudentIds = new Map<number, number>();
  for (const st of students) {
    const num = Number(st.studentNumber);
    if (!isNaN(num) && num > 0 && Number.isInteger(num)) {
      usedNumbers.add(num);
      validStudentIds.set(st.id, num);
      if (num > maxNumber) maxNumber = num;
    }
  }

  // If all students already have valid numbers, preserve them as-is (respecting any supervisor edits)
  if (validStudentIds.size === students.length) {
    return { updated: students, changed: [] };
  }

  const sortedById = [...students].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
  const changed: Student[] = [];
  const assignedMap = new Map<number, number>(validStudentIds);

  for (const st of sortedById) {
    if (!assignedMap.has(st.id)) {
      maxNumber += 1;
      while (usedNumbers.has(maxNumber)) {
        maxNumber += 1;
      }
      usedNumbers.add(maxNumber);
      assignedMap.set(st.id, maxNumber);
    }
  }

  const updated = students.map(st => {
    const targetNum = assignedMap.get(st.id)!;
    if (st.studentNumber !== targetNum) {
      const updatedSt = { ...st, studentNumber: targetNum };
      changed.push(updatedSt);
      return updatedSt;
    }
    return st;
  });

  return { updated, changed };
};

const getInitialStoredData = (): FullBackupData | null => {
  try {
    if (typeof window !== 'undefined' && (window as any).embeddedAppData) {
      try {
        const jsonStr = new TextDecoder().decode(Uint8Array.from(atob((window as any).embeddedAppData), c => c.charCodeAt(0)));
        const parsed = JSON.parse(jsonStr);
        if (parsed) return parsed;
      } catch (e) {
        console.error("Failed to parse embedded data", e);
      }
    }
    if (typeof window !== 'undefined') {
      const localData = localStorage.getItem(LOCAL_STORAGE_DATA_KEY);
      if (localData) {
        return JSON.parse(localData);
      }
    }
  } catch (e) {
    console.error("Failed to load initial local data", e);
  }
  return null;
};

const initialBackupData = getInitialStoredData();

const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
      try {
          const savedUser = localStorage.getItem(CURRENT_USER_KEY);
          const savedTimestamp = localStorage.getItem(SESSION_TIMESTAMP_KEY);
          
          if (savedUser && savedTimestamp) {
              const loginTime = parseInt(savedTimestamp, 10);
              const now = Date.now();
              
              // التحقق مما إذا مرت 24 ساعة
              if (now - loginTime < SESSION_TIMEOUT_MS) {
                  return JSON.parse(savedUser);
              }
          }
          
          // إذا انتهت الجلسة أو لم توجد بيانات، نقوم بتنظيف التخزين
          localStorage.removeItem(CURRENT_USER_KEY);
          localStorage.removeItem(SESSION_TIMESTAMP_KEY);
          return null;
      } catch (e) { return null; }
  });

  const [data, setData] = useState<{
    users: User[];
    halaqas: Halaqa[];
    sardHalaqas: SardHalaqa[];
    ilmiyyaHalaqas: IlmiyyaHalaqa[];
    students: Student[];
    evaluations: Evaluation[];
    sardEvaluations: SardEvaluation[];
    ilmiyyaAttendances: IlmiyyaAttendance[];
    maghribAttendances: MaghribAttendance[];
    suggestions: Suggestion[];
    studentBehaviors: StudentBehavior[];
    matns: Matn[];
    newStudentTests: NewStudentTest[];
  }>(() => ({
    users: initialBackupData?.users || INITIAL_USERS,
    halaqas: initialBackupData?.halaqas || [],
    sardHalaqas: initialBackupData?.sardHalaqas || [],
    ilmiyyaHalaqas: initialBackupData?.ilmiyyaHalaqas || [],
    students: assignMissingStudentNumbers((initialBackupData?.students || []).map(s => ({
      ...s,
      isFromIbri: s.isFromIbri !== undefined ? s.isFromIbri : true,
      manualStudentLevel: undefined,
      manualLevel: undefined,
      studentLevel: undefined,
    })), initialBackupData?.halaqas).updated,
    evaluations: initialBackupData?.evaluations || [],
    sardEvaluations: initialBackupData?.sardEvaluations || [],
    ilmiyyaAttendances: initialBackupData?.ilmiyyaAttendances || [],
    maghribAttendances: initialBackupData?.maghribAttendances || [],
    suggestions: initialBackupData?.suggestions || [],
    studentBehaviors: initialBackupData?.studentBehaviors || [],
    matns: initialBackupData?.matns || [],
    newStudentTests: initialBackupData?.newStudentTests || [],
  }));
  
  const [pendingDeletions, setPendingDeletions] = useState<Set<number>>(new Set());

  const [supervisorPassword, setSupervisorPasswordState] = useState<string>(() => initialBackupData?.supervisorPassword || '123');
  const [maghribPassword, setMaghribPasswordState] = useState<string>(() => initialBackupData?.maghribPassword || '123');
  const [teacherIbriPassword, setTeacherIbriPasswordState] = useState<string>(() => initialBackupData?.teacherIbriPassword || 'Ibri123');
  const [teacherOutsidePassword, setTeacherOutsidePasswordState] = useState<string>(() => initialBackupData?.teacherOutsidePassword || 'Ameen123');
  const [customLogo, setCustomLogoState] = useState<string | null>(() => initialBackupData?.customLogo || null);
  const [appName, setAppNameState] = useState<string>(() => initialBackupData?.appName || DEFAULT_APP_NAME);
  const [hijriAdjustments, setHijriAdjustmentsState] = useState<Record<string, number>>(() => initialBackupData?.hijriAdjustments || {});
  const [colorMap, setColorMapState] = useState<Record<string, string>>(() => initialBackupData?.colorMap || {});
  const [saveColors, setSaveColorsState] = useState<boolean>(() => initialBackupData?.saveColors || false);
  const [rankColors, setRankColorsState] = useState<Record<string, string>>(() => initialBackupData?.rankColors || {});
  const [manualRanks, setManualRanksState] = useState<Record<string, number>>(() => initialBackupData?.manualRanks || {});
  const [certificateConfig, setCertificateConfigState] = useState<any>(() => initialBackupData?.certificateConfig || null);
  const [cardConfig, setCardConfigState] = useState<any>(() => initialBackupData?.cardConfig || null);
  const [testsSummaryFilteredData, setTestsSummaryFilteredData] = useState<any[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'dark';
  });

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);

  const [lastUsedWeek, setLastUsedWeekState] = useState<number | null>(null);
  const [isTestActiveState, setIsTestActiveState] = useState<boolean>(() => initialBackupData?.isTestActive || false);
  const [testScoreState, setTestScoreState] = useState<number>(() => initialBackupData?.testScore || 0);
  const [testNameState, setTestNameState] = useState<string>(() => initialBackupData?.testName || '');
  const [testDeductionsState, setTestDeductionsState] = useState<{ fath: number; tashkeel: number; tajweed: number; passageChange?: number }>(() => initialBackupData?.testDeductions ? { fath: 1, tashkeel: 1, tajweed: 0.5, passageChange: 2, ...initialBackupData.testDeductions } : { fath: 1, tashkeel: 1, tajweed: 0.5, passageChange: 2 });
  const [isNewStudentTestActiveState, setIsNewStudentTestActiveState] = useState<boolean>(() => initialBackupData?.isNewStudentTestActive ?? false);
  const [allowTeacherEditOldMemorizedState, setAllowTeacherEditOldMemorizedState] = useState<boolean>(() => initialBackupData?.allowTeacherEditOldMemorized ?? false);
  const [allowTeacherEditSevenCastlesPlanState, setAllowTeacherEditSevenCastlesPlanState] = useState<boolean>(() => initialBackupData?.allowTeacherEditSevenCastlesPlan ?? false);
  const [showAmeerToTeachersState, setShowAmeerToTeachersState] = useState<boolean>(() => initialBackupData?.showAmeerToTeachers ?? false);
  const [reviewFeatureConfigState, setReviewFeatureConfigState] = useState<ReviewFeatureConfig>(() => {
    if (initialBackupData?.reviewFeatureConfig) return initialBackupData.reviewFeatureConfig;
    try {
      const saved = localStorage.getItem('reviewFeatureConfig');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return { enabled: false, teachers: {} };
  });
  const [newStudentTestScoreState, setNewStudentTestScoreState] = useState<number>(() => initialBackupData?.newStudentTestScore ?? 100);
  const [newStudentPassingRateState, setNewStudentPassingRateState] = useState<number>(() => initialBackupData?.newStudentPassingRate ?? 70);
  const [newStudentTestDeductionsState, setNewStudentTestDeductionsState] = useState<{ fath: number; tashkeel: number; tajweed: number }>(() => initialBackupData?.newStudentTestDeductions || { fath: 1, tashkeel: 1, tajweed: 0.5 });
  const [firebaseConfigState, setFirebaseConfigState] = useState<any>(() => {
    if (initialBackupData?.isDistributable) {
      return initialBackupData?.firebaseConfig || null;
    }
    return initialBackupData?.firebaseConfig || HARDCODED_FIREBASE_CONFIG;
  });
  const [firebaseConnectionStatus, setFirebaseConnectionStatus] = useState<'connected' | 'disconnected' | 'error' | 'connecting'>('disconnected');
  const [syncQueue, setSyncQueue] = useState<any[]>(() => {
    try {
      const queueStr = localStorage.getItem('halaqaSyncQueue');
      const parsed = queueStr ? JSON.parse(queueStr) : [];
      if (!Array.isArray(parsed)) return [];
      // Any record left in localStorage from a previous session was never confirmed uploaded — mark it ready to sync
      const normalized = parsed.map(item =>
        item && typeof item === 'object'
          ? { ...item, inFlight: false, wasOffline: item.silent ? false : true }
          : item
      );
      if (normalized.length > 0) {
        localStorage.setItem('halaqaSyncQueue', JSON.stringify(normalized));
      }
      return normalized;
    } catch (e) {
      return [];
    }
  });
  const [pendingSyncLogoutModalOpen, setPendingSyncLogoutModalOpen] = useState(false);
  const isSyncingRef = useRef(false);
  const firebaseDataSyncedRef = useRef(false);
  const firebaseConfigSyncedRef = useRef(false);

  const readSyncQueueFromStorage = useCallback((): any[] => {
    try {
      const queueStr = safeLocalStorage.getItem(SYNC_QUEUE_KEY);
      const parsed = queueStr ? JSON.parse(queueStr) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, []);

  const persistSyncQueue = useCallback((queue: any[]) => {
    try {
      if (queue.length === 0) {
        safeLocalStorage.removeItem(SYNC_QUEUE_KEY);
        void idbRemoveItem(SYNC_QUEUE_KEY);
      } else {
        safeLocalStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
        void idbSetItem(SYNC_QUEUE_KEY, queue);
      }
    } catch (e) {
      console.error('Failed to persist sync queue:', e);
    }
    setSyncQueue(queue);
  }, []);

  // Recover any offline sync queue items backed up in IndexedDB if localStorage was cleared
  useEffect(() => {
    const existingLocal = readSyncQueueFromStorage();
    if (existingLocal.length === 0) {
      void idbGetItem<any[]>(SYNC_QUEUE_KEY).then((idbQueue) => {
        if (Array.isArray(idbQueue) && idbQueue.length > 0 && readSyncQueueFromStorage().length === 0) {
          const normalized = idbQueue.map(item =>
            item && typeof item === 'object'
              ? { ...item, inFlight: false, wasOffline: item.silent ? false : true }
              : item
          );
          persistSyncQueue(normalized);
        }
      });
    }
  }, [readSyncQueueFromStorage, persistSyncQueue]);

  const removeQueueItemById = useCallback((queueId: string) => {
    const current = readSyncQueueFromStorage();
    const next = current.filter(item => item.queueId !== queueId);
    if (next.length !== current.length) {
      persistSyncQueue(next);
    }
  }, [readSyncQueueFromStorage, persistSyncQueue]);

  const markQueueItemOffline = useCallback((queueId: string) => {
    const current = readSyncQueueFromStorage();
    let changed = false;
    const next = current.map(item => {
      if (item.queueId === queueId) {
        changed = true;
        return { ...item, inFlight: false, wasOffline: !item.silent };
      }
      return item;
    });
    if (changed) {
      persistSyncQueue(next);
    }
  }, [readSyncQueueFromStorage, persistSyncQueue]);

  const processSyncQueue = useCallback(async (): Promise<boolean> => {
    if (isSyncingRef.current) return false;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;

    const initialQueue = readSyncQueueFromStorage();
    if (initialQueue.length === 0) {
      setSyncQueue([]);
      return true;
    }

    // Skip fresh in-flight online writes so normal saves don't race with offline queue recovery
    const now = Date.now();
    const eligibleItems = initialQueue.filter(
      item => item && (!item.inFlight || now - (item.timestamp || 0) > 12000)
    );
    if (eligibleItems.length === 0) {
      return true;
    }

    isSyncingRef.current = true;
    try {
      let db = getDb();
      if (!db && firebaseConfigState && Object.keys(firebaseConfigState).length > 0) {
        try {
          const instance = await initializeFirebase(firebaseConfigState);
          db = instance.db;
        } catch (initErr) {
          console.error('Firebase re-init during sync failed:', initErr);
          return false;
        }
      }
      if (!db) return false;

      try {
        db.goOnline();
      } catch (_) {}

      // Keep the latest write per path in chronological order to avoid redundant overwrites
      const latestByPath = new Map<string, any>();
      for (const item of eligibleItems) {
        if (item && item.path) {
          const existing = latestByPath.get(item.path);
          latestByPath.set(item.path, {
            ...item,
            wasOffline: Boolean(item.wasOffline || existing?.wasOffline),
            silent: Boolean(item.silent && (existing ? existing.silent : true)),
          });
        }
      }
      const dedupedItems = Array.from(latestByPath.values());
      const failedItems: any[] = [];
      let notifiableUploadedCount = 0;

      for (const item of dedupedItems) {
        try {
          await db.ref(item.path).set(sanitizeForFirebase(item.value));
          if (!item.silent && item.wasOffline !== false) {
            notifiableUploadedCount++;
          }
        } catch (itemErr) {
          console.error(`Sync error for path ${item.path}:`, itemErr);
          failedItems.push({ ...item, inFlight: false, wasOffline: !item.silent });
        }
      }

      // Preserve any still-in-flight items and any new items queued while this sync batch was running
      const processedIds = new Set(eligibleItems.map(i => i.queueId).filter(Boolean));
      const latestStorageQueue = readSyncQueueFromStorage();
      const untouchedItems = latestStorageQueue.filter(
        i => i.queueId && !processedIds.has(i.queueId)
      );

      const finalQueue = [...failedItems, ...untouchedItems];
      persistSyncQueue(finalQueue);

      const notifiableFailedCount = failedItems.filter(i => !i.silent).length;
      if (notifiableUploadedCount > 0 && notifiableFailedCount === 0) {
        showToast(`✅ تم مزامنة (${notifiableUploadedCount}) سجل محفوظ محلياً بنجاح`, 'success');
      } else if (notifiableUploadedCount > 0 && notifiableFailedCount > 0) {
        showToast(`📡 تم مزامنة (${notifiableUploadedCount}) سجل وبقي (${notifiableFailedCount}) قيد الانتظار`, 'info');
      }

      return failedItems.length === 0;
    } catch (e) {
      console.error('Sync error:', e);
      return false;
    } finally {
      isSyncingRef.current = false;
    }
  }, [firebaseConfigState, readSyncQueueFromStorage, persistSyncQueue, showToast]);

  const processSyncQueueRef = useRef(processSyncQueue);
  useEffect(() => {
    processSyncQueueRef.current = processSyncQueue;
  }, [processSyncQueue]);

  // مزامنة تلقائية عند اتصال Firebase فقط (وليس أثناء كل حفظ عادي مع وجود الإنترنت)
  useEffect(() => {
    if (firebaseConnectionStatus === 'connected') {
      const queued = readSyncQueueFromStorage();
      const hasReadyItems = queued.some(item => !item.inFlight || Date.now() - (item.timestamp || 0) > 12000);
      if (hasReadyItems) {
        processSyncQueueRef.current();
      }
    }
  }, [firebaseConnectionStatus, readSyncQueueFromStorage]);

  // مزامنة تلقائية عند عودة الإنترنت أو العودة لتبويب التطبيق، وإعادة المحاولة دورياً إذا بقيت سجلات معلقة
  useEffect(() => {
    const handleOnline = () => {
      const db = getDb();
      if (db) {
        try { db.goOnline(); } catch (_) {}
      }
      processSyncQueueRef.current();
    };
    const handleOffline = () => {
      setFirebaseConnectionStatus('disconnected');
    };
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        const queued = readSyncQueueFromStorage();
        if (queued.some(item => !item.inFlight || Date.now() - (item.timestamp || 0) > 12000)) {
          processSyncQueueRef.current();
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const intervalId = window.setInterval(() => {
      if (navigator.onLine) {
        const queued = readSyncQueueFromStorage();
        if (queued.some(item => !item.inFlight || Date.now() - (item.timestamp || 0) > 12000)) {
          processSyncQueueRef.current();
        }
      }
    }, 15000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, [readSyncQueueFromStorage]);
  const [isDistributable, setIsDistributable] = useState(() => !!initialBackupData?.isDistributable);
  const [isPublishedConnected, setIsPublishedConnected] = useState(() => !!initialBackupData?.isPublishedConnected);

  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showMobileInstallModal, setShowMobileInstallModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingFirebase, setIsLoadingFirebase] = useState(false);
  const [unevaluatedStudentsModalOpen, setUnevaluatedStudentsModalOpen] = useState(false);
  const [unevaluatedModalMode, setUnevaluatedModalMode] = useState<'weekly' | 'test'>('weekly');
  const [unevaluatedCheckedWeek, setUnevaluatedCheckedWeek] = useState<number>(1);
  const [unevaluatedTestStudents, setUnevaluatedTestStudents] = useState<string[]>([]);
  const [unevaluatedQuranStudents, setUnevaluatedQuranStudents] = useState<string[]>([]);
  const [unevaluatedMutoonStudents, setUnevaluatedMutoonStudents] = useState<string[]>([]);
  const [unevaluatedSardStudents, setUnevaluatedSardStudents] = useState<string[]>([]);
  const [parentReportsEnabledState, setParentReportsEnabledState] = useState<boolean>(() => initialBackupData?.parentReportsEnabled ?? true);
  const [parentPortalPhone, setParentPortalPhone] = useState<string | null>(() => getParentPhoneFromUrl());
  const [studentTasksRoute, setStudentTasksRoute] = useState<StudentTasksRouteInfo | null>(() => getStudentTasksRouteFromUrl());
  const [supervisorNavRequest, setSupervisorNavRequest] = useState<SupervisorNavRequest | null>(null);
  const [supervisorReadNotifications, setSupervisorReadNotifications] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('supervisorReadNotifications_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.map(String);
      }
    } catch (_) {}
    return [];
  });

  useEffect(() => {
    document.title = 'إعداد حافظ';
    const handleUrlChange = () => {
      setParentPortalPhone(getParentPhoneFromUrl());
      setStudentTasksRoute(getStudentTasksRouteFromUrl());
    };
    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);
    return () => {
      window.removeEventListener('popstate', handleUrlChange);
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, []);

  const [teacherSessionState, setTeacherSessionState] = useState<TeacherSessionState>({
    activeView: 'evaluate',
    step: 'selectHalaqa',
    selectedWeek: null,
  });

  useEffect(() => {
    const root = window.document.documentElement;
    const body = window.document.body;
    const rootDiv = document.getElementById('root');
    const metaTheme = document.querySelector('meta[name="theme-color"]');

    // إجبار المتصفح على احترام وضع التطبيق واستقلاله التام عن إعدادات الهاتف (Android و iPhone)
    root.style.colorScheme = darkMode ? 'dark' : 'light';
    if (body) body.style.colorScheme = darkMode ? 'dark' : 'light';

    // تحديث وسم color-scheme لمنع ميزة التعتيم التلقائي في متصفحات أندرويد (Chrome Auto-Dark Mode)
    let metaColorScheme = document.querySelector('meta[name="color-scheme"]');
    if (!metaColorScheme) {
      metaColorScheme = document.createElement('meta');
      metaColorScheme.setAttribute('name', 'color-scheme');
      document.head.appendChild(metaColorScheme);
    }
    metaColorScheme.setAttribute('content', darkMode ? 'dark' : 'light');

    // شريط الحالة في أجهزة iOS (iPhone/iPad)
    const metaStatusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (metaStatusBar) {
      metaStatusBar.setAttribute('content', darkMode ? 'black-translucent' : 'default');
    }

    if (darkMode) {
      root.classList.add('dark');
      if (body) body.classList.add('dark');
      if (rootDiv) rootDiv.classList.add('dark');
      localStorage.setItem(THEME_KEY, 'dark');
      if (metaTheme) metaTheme.setAttribute('content', '#020617');
    } else {
      root.classList.remove('dark');
      if (body) body.classList.remove('dark');
      if (rootDiv) rootDiv.classList.remove('dark');
      localStorage.setItem(THEME_KEY, 'light');
      if (metaTheme) metaTheme.setAttribute('content', '#006A4E');
    }
  }, [darkMode]);

  const loadData = useCallback(async () => {
    let loadedConfig: FullBackupData | null = null;
    if ((window as any).embeddedAppData) {
       try {
           const jsonStr = new TextDecoder().decode(Uint8Array.from(atob((window as any).embeddedAppData), c => c.charCodeAt(0)));
           loadedConfig = JSON.parse(jsonStr);
       } catch(e) { console.error("Failed to parse embedded data", e); }
    }
    if (!loadedConfig) {
        const localData = localStorage.getItem(LOCAL_STORAGE_DATA_KEY);
        if (localData) { try { loadedConfig = JSON.parse(localData); } catch (e) {} }
    }
    if (loadedConfig) {
      setData(prev => ({
        users: loadedConfig?.users || prev.users || INITIAL_USERS,
        halaqas: loadedConfig?.halaqas || prev.halaqas || [],
        sardHalaqas: loadedConfig?.sardHalaqas || prev.sardHalaqas || [],
        ilmiyyaHalaqas: loadedConfig?.ilmiyyaHalaqas || prev.ilmiyyaHalaqas || [],
        students: assignMissingStudentNumbers(loadedConfig?.students || prev.students || [], loadedConfig?.halaqas || prev.halaqas).updated,
        evaluations: loadedConfig?.evaluations || prev.evaluations || [],
        sardEvaluations: loadedConfig?.sardEvaluations || prev.sardEvaluations || [],
        ilmiyyaAttendances: loadedConfig?.ilmiyyaAttendances || prev.ilmiyyaAttendances || [],
        maghribAttendances: loadedConfig?.maghribAttendances || prev.maghribAttendances || [],
        suggestions: loadedConfig?.suggestions || prev.suggestions || [],
        studentBehaviors: loadedConfig?.studentBehaviors || prev.studentBehaviors || [],
        matns: loadedConfig?.matns || prev.matns || [],
        newStudentTests: loadedConfig?.newStudentTests || prev.newStudentTests || [],
      }));
      if (loadedConfig.appName) setAppNameState(loadedConfig.appName);
      if (loadedConfig.customLogo !== undefined) setCustomLogoState(loadedConfig.customLogo);
      if (loadedConfig.supervisorPassword) setSupervisorPasswordState(loadedConfig.supervisorPassword);
      if (loadedConfig.maghribPassword) setMaghribPasswordState(loadedConfig.maghribPassword);
      if (loadedConfig.teacherIbriPassword) setTeacherIbriPasswordState(loadedConfig.teacherIbriPassword);
      if (loadedConfig.teacherOutsidePassword) setTeacherOutsidePasswordState(loadedConfig.teacherOutsidePassword);
      if (loadedConfig.hijriAdjustments) setHijriAdjustmentsState(loadedConfig.hijriAdjustments);
      if (loadedConfig.isTestActive !== undefined) setIsTestActiveState(loadedConfig.isTestActive);
      if (loadedConfig.testScore !== undefined) setTestScoreState(loadedConfig.testScore);
      if (loadedConfig.testName !== undefined) setTestNameState(loadedConfig.testName);
      if (loadedConfig.isNewStudentTestActive !== undefined) setIsNewStudentTestActiveState(loadedConfig.isNewStudentTestActive);
      if (loadedConfig.newStudentTestScore !== undefined) setNewStudentTestScoreState(loadedConfig.newStudentTestScore);
      if (loadedConfig.newStudentPassingRate !== undefined) setNewStudentPassingRateState(loadedConfig.newStudentPassingRate);
      if (loadedConfig.newStudentTestDeductions !== undefined) setNewStudentTestDeductionsState(loadedConfig.newStudentTestDeductions);
      if (loadedConfig.colorMap !== undefined) setColorMapState(loadedConfig.colorMap);
      if (loadedConfig.saveColors !== undefined) setSaveColorsState(loadedConfig.saveColors);
      if (loadedConfig.rankColors !== undefined) setRankColorsState(loadedConfig.rankColors);
      if (loadedConfig.manualRanks !== undefined) setManualRanksState(loadedConfig.manualRanks);
      if (loadedConfig.certificateConfig !== undefined) setCertificateConfigState(loadedConfig.certificateConfig);
      if (loadedConfig.cardConfig !== undefined) setCardConfigState(loadedConfig.cardConfig);
      if (loadedConfig.parentReportsEnabled !== undefined) setParentReportsEnabledState(loadedConfig.parentReportsEnabled);
      if (loadedConfig.isDistributable) {
          setIsDistributable(true);
          setIsPublishedConnected(!!loadedConfig.isPublishedConnected);
          setFirebaseConfigState(loadedConfig.firebaseConfig || null);
      } else {
          setFirebaseConfigState(loadedConfig.firebaseConfig || HARDCODED_FIREBASE_CONFIG);
      }
    } else {
      setFirebaseConfigState(HARDCODED_FIREBASE_CONFIG);
    }

    // Hydrate full snapshot & large image assets (logo, certificate/card templates) from IndexedDB
    // without overwriting fresher Firebase cloud data
    if (!(window as any).embeddedAppData) {
      try {
        const [idbSnapshot, idbCertConfig, idbCardConfig] = await Promise.all([
          safeLocalStorage.getLargeJson<FullBackupData>(LOCAL_STORAGE_DATA_KEY),
          safeLocalStorage.getLargeJson<any>(CERTIFICATE_CONFIG_KEY),
          safeLocalStorage.getLargeJson<any>(CARD_CONFIG_KEY),
        ]);

        if (idbSnapshot) {
          if (!loadedConfig && !firebaseDataSyncedRef.current) {
            setData(prev => ({
              users: idbSnapshot.users || prev.users || INITIAL_USERS,
              halaqas: idbSnapshot.halaqas || prev.halaqas || [],
              sardHalaqas: idbSnapshot.sardHalaqas || prev.sardHalaqas || [],
              ilmiyyaHalaqas: idbSnapshot.ilmiyyaHalaqas || prev.ilmiyyaHalaqas || [],
              students: assignMissingStudentNumbers(idbSnapshot.students || prev.students || [], idbSnapshot.halaqas || prev.halaqas).updated,
              evaluations: idbSnapshot.evaluations || prev.evaluations || [],
              sardEvaluations: idbSnapshot.sardEvaluations || prev.sardEvaluations || [],
              ilmiyyaAttendances: idbSnapshot.ilmiyyaAttendances || prev.ilmiyyaAttendances || [],
              maghribAttendances: idbSnapshot.maghribAttendances || prev.maghribAttendances || [],
              suggestions: idbSnapshot.suggestions || prev.suggestions || [],
              studentBehaviors: idbSnapshot.studentBehaviors || prev.studentBehaviors || [],
              matns: idbSnapshot.matns || prev.matns || [],
              newStudentTests: idbSnapshot.newStudentTests || prev.newStudentTests || [],
            }));
          }
          if (!firebaseConfigSyncedRef.current) {
            if (idbSnapshot.customLogo) {
              setCustomLogoState(prev => prev || idbSnapshot.customLogo || null);
            }
            if (!loadedConfig) {
              if (idbSnapshot.appName) setAppNameState(idbSnapshot.appName);
              if (idbSnapshot.supervisorPassword) setSupervisorPasswordState(idbSnapshot.supervisorPassword);
              if (idbSnapshot.maghribPassword) setMaghribPasswordState(idbSnapshot.maghribPassword);
              if (idbSnapshot.teacherIbriPassword) setTeacherIbriPasswordState(idbSnapshot.teacherIbriPassword);
              if (idbSnapshot.teacherOutsidePassword) setTeacherOutsidePasswordState(idbSnapshot.teacherOutsidePassword);
              if (idbSnapshot.hijriAdjustments) setHijriAdjustmentsState(idbSnapshot.hijriAdjustments);
              if (idbSnapshot.isTestActive !== undefined) setIsTestActiveState(idbSnapshot.isTestActive);
              if (idbSnapshot.testScore !== undefined) setTestScoreState(idbSnapshot.testScore);
              if (idbSnapshot.testName !== undefined) setTestNameState(idbSnapshot.testName);
              if (idbSnapshot.parentReportsEnabled !== undefined) setParentReportsEnabledState(idbSnapshot.parentReportsEnabled);
            }
          }
        }

        if (!firebaseConfigSyncedRef.current) {
          const fullCert = idbCertConfig || idbSnapshot?.certificateConfig;
          if (fullCert) {
            setCertificateConfigState((prev: any) => (prev && prev.templateImage ? prev : fullCert));
          }
          const fullCard = idbCardConfig || idbSnapshot?.cardConfig;
          if (fullCard) {
            setCardConfigState((prev: any) => (prev && prev.templateImage ? prev : fullCard));
          }
        }
      } catch (e) {
        console.warn('IndexedDB hydration skipped:', e);
      }
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  // التحميل المسبق لصفحات المصحف الشائعة في وقت خمول المتصفح
  useEffect(() => {
    // تفعيل إيماءة الرجوع باللمس (تمرير الإصبع لليسار) وإيماءات الهواتف
    initSwipeNavigation();

    // تحميل أجزاء عم وتبارك والصفحات الشائعة (560 إلى 604) تدريجياً في الخلفية
    const commonPages: number[] = [];
    for (let p = 604; p >= 560; p--) {
      commonPages.push(p);
    }
    preloadPagesOnIdle(commonPages);
  }, []);

  useEffect(() => {
    if (isLoading) return;
    const timer = window.setTimeout(() => {
      const dataToSave: FullBackupData = {
        users: data.users, halaqas: data.halaqas, sardHalaqas: data.sardHalaqas, students: data.students, evaluations: data.evaluations, sardEvaluations: data.sardEvaluations, maghribAttendances: data.maghribAttendances, suggestions: data.suggestions, studentBehaviors: data.studentBehaviors, matns: data.matns, newStudentTests: data.newStudentTests || [],
        customLogo, supervisorPassword, maghribPassword, teacherIbriPassword, teacherOutsidePassword, appName, hijriAdjustments,
        colorMap, saveColors, rankColors, manualRanks, certificateConfig, cardConfig,
        isTestActive: isTestActiveState, testScore: testScoreState, testName: testNameState,
        testDeductions: testDeductionsState,
        isNewStudentTestActive: isNewStudentTestActiveState,
        newStudentTestScore: newStudentTestScoreState,
        newStudentPassingRate: newStudentPassingRateState,
        newStudentTestDeductions: newStudentTestDeductionsState,
        allowTeacherEditOldMemorized: allowTeacherEditOldMemorizedState,
        allowTeacherEditSevenCastlesPlan: allowTeacherEditSevenCastlesPlanState,
        showAmeerToTeachers: showAmeerToTeachersState,
        reviewFeatureConfig: reviewFeatureConfigState,
        parentReportsEnabled: parentReportsEnabledState,
        isDistributable, isPublishedConnected, firebaseConfig: firebaseConfigState
      };
      // Persists full snapshot (including large logos/templates) in IndexedDB + compact copy in localStorage
      safeLocalStorage.setLargeJson(LOCAL_STORAGE_DATA_KEY, dataToSave);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [data, appName, customLogo, supervisorPassword, maghribPassword, teacherIbriPassword, teacherOutsidePassword, hijriAdjustments, colorMap, saveColors, rankColors, manualRanks, certificateConfig, cardConfig, isTestActiveState, testScoreState, testNameState, testDeductionsState, firebaseConfigState, isDistributable, isPublishedConnected, isLoading, allowTeacherEditOldMemorizedState, allowTeacherEditSevenCastlesPlanState, showAmeerToTeachersState, reviewFeatureConfigState, parentReportsEnabledState]);

  useEffect(() => {
    if (!firebaseConfigState || Object.keys(firebaseConfigState).length === 0) {
        setFirebaseConnectionStatus('disconnected');
        return;
    }
    setFirebaseConnectionStatus('connecting');
    setIsLoadingFirebase(true);

    const timeoutId = setTimeout(() => {
        if (isLoadingFirebase) {
            setIsLoadingFirebase(false);
            if (firebaseConnectionStatus === 'connecting') {
                setFirebaseConnectionStatus('disconnected');
                showToast('⚠️ تعذر الاتصال السحابي حالياً، تم التبديل للعمل المحلي.', 'info');
            }
        }
    }, 6000);

    initializeFirebase(firebaseConfigState).then(firebaseInstance => {
        if (!firebaseInstance.db) { 
            setFirebaseConnectionStatus('disconnected'); 
            setIsLoadingFirebase(false);
            return; 
        }
        const db = firebaseInstance.db;

        db.ref('config').on('value', (snapshot: any) => {
          const val = snapshot.val();
          if (val) {
            firebaseConfigSyncedRef.current = true;
            if(val.appName) setAppNameState(val.appName);
            if(val.customLogo !== undefined) setCustomLogoState(val.customLogo);
            if(val.supervisorPassword) setSupervisorPasswordState(val.supervisorPassword);
            if(val.maghribPassword) setMaghribPasswordState(val.maghribPassword);
            if(val.teacherIbriPassword) setTeacherIbriPasswordState(val.teacherIbriPassword);
            if(val.teacherOutsidePassword) setTeacherOutsidePasswordState(val.teacherOutsidePassword);
            if(val.hijriAdjustments) setHijriAdjustmentsState(val.hijriAdjustments);
            if(val.isTestActive !== undefined) setIsTestActiveState(val.isTestActive);
            if(val.testScore !== undefined) setTestScoreState(val.testScore);
            if(val.testName !== undefined) setTestNameState(val.testName);
            if(val.testDeductions !== undefined) setTestDeductionsState(val.testDeductions);
            if(val.isNewStudentTestActive !== undefined) setIsNewStudentTestActiveState(val.isNewStudentTestActive);
            if(val.newStudentTestScore !== undefined) setNewStudentTestScoreState(val.newStudentTestScore);
            if(val.newStudentPassingRate !== undefined) setNewStudentPassingRateState(val.newStudentPassingRate);
            if(val.newStudentTestDeductions !== undefined) setNewStudentTestDeductionsState(val.newStudentTestDeductions);
            if(val.allowTeacherEditOldMemorized !== undefined) setAllowTeacherEditOldMemorizedState(val.allowTeacherEditOldMemorized);
            if(val.allowTeacherEditSevenCastlesPlan !== undefined) setAllowTeacherEditSevenCastlesPlanState(val.allowTeacherEditSevenCastlesPlan);
            if(val.showAmeerToTeachers !== undefined) setShowAmeerToTeachersState(val.showAmeerToTeachers);
            if(val.reviewFeatureConfig !== undefined) setReviewFeatureConfigState(val.reviewFeatureConfig);
            if(val.lastUsedWeek !== undefined) setLastUsedWeekState(val.lastUsedWeek);
            if(val.colorMap !== undefined) setColorMapState(val.colorMap || {});
            if(val.saveColors !== undefined) setSaveColorsState(!!val.saveColors);
            if(val.rankColors !== undefined) setRankColorsState(val.rankColors || {});
            if(val.manualRanks !== undefined) setManualRanksState(val.manualRanks || {});
            if(val.certificateConfig !== undefined) setCertificateConfigState(val.certificateConfig);
            if(val.cardConfig !== undefined) setCardConfigState(val.cardConfig);
            if(val.parentReportsEnabled !== undefined) setParentReportsEnabledState(val.parentReportsEnabled);
            if(Array.isArray(val.supervisorReadNotifications)) {
              const cleaned = val.supervisorReadNotifications.map(String);
              setSupervisorReadNotifications(cleaned);
              try { localStorage.setItem('supervisorReadNotifications_v1', JSON.stringify(cleaned)); } catch (_) {}
            }
          }
          setIsLoadingFirebase(false);
          clearTimeout(timeoutId);
        }, (error: any) => {
            console.error("Firebase Config Listen Error:", error);
            setIsLoadingFirebase(false);
            clearTimeout(timeoutId);
        });

        const syncTable = (table: keyof typeof data, firebasePath: string) => {
            db.ref(firebasePath).on('value', (snapshot: any) => {
                firebaseDataSyncedRef.current = true;
                const val = snapshot.val();
                let items: any[] = [];
                if (val) {
                    items = Object.entries(val).map(([key, item]: [string, any]) => ({
                        ...item,
                        id: parseInt(key) || item.id 
                    }));
                } else {
                    items = (table === 'users') ? INITIAL_USERS : [];
                }

                if (table === 'students') {
                    items = items.map((st: any) => ({
                        ...st,
                        isFromIbri: st.isFromIbri !== undefined ? st.isFromIbri : true
                    }));
                }

                setData(prev => {
                    const filteredItems = items.filter(item => !pendingDeletions.has(item.id));
                    // Merge any locally queued offline writes for this table so they don't disappear before sync finishes
                    const queuedForTable = readSyncQueueFromStorage().filter(
                      q => typeof q?.path === 'string' && q.path.startsWith(`${firebasePath}/`)
                    );
                    if (queuedForTable.length === 0) {
                      return { ...prev, [table]: filteredItems };
                    }
                    let merged = [...filteredItems];
                    for (const qItem of queuedForTable) {
                      const idPart = qItem.path.slice(firebasePath.length + 1);
                      const qId = parseInt(idPart, 10);
                      if (qItem.value === null) {
                        if (!isNaN(qId)) {
                          merged = merged.filter(it => Number(it.id) !== qId);
                        }
                      } else if (qItem.value && typeof qItem.value === 'object') {
                        const targetId = !isNaN(qId) ? qId : qItem.value.id;
                        const existsIdx = merged.findIndex(it => Number(it.id) === Number(targetId));
                        if (existsIdx >= 0) {
                          merged[existsIdx] = { ...qItem.value, id: targetId };
                        } else {
                          merged.push({ ...qItem.value, id: targetId });
                        }
                      }
                    }
                    return { ...prev, [table]: merged };
                });
            }, (err: any) => console.error(`Sync error on ${String(table)}:`, err));
        };

        syncTable('users', 'data/users');
        syncTable('halaqas', 'data/halaqas');
        syncTable('sardHalaqas', 'data/sardHalaqas');
        syncTable('ilmiyyaHalaqas', 'data/ilmiyyaHalaqas');
        syncTable('students', 'data/students');
        syncTable('evaluations', 'data/evaluations');
        syncTable('sardEvaluations', 'data/sardEvaluations');
        syncTable('ilmiyyaAttendances', 'data/ilmiyyaAttendances');
        syncTable('maghribAttendances', 'data/maghribAttendances');
        syncTable('suggestions', 'data/suggestions');
        syncTable('studentBehaviors', 'data/studentBehaviors');
        syncTable('matns', 'data/matns');
        syncTable('newStudentTests', 'data/newStudentTests');

        db.ref('.info/connected').on('value', (snap: any) => {
          if (snap.val() === true) {
            setFirebaseConnectionStatus('connected');
            processSyncQueueRef.current();
          } else if (!navigator.onLine) {
            setFirebaseConnectionStatus('disconnected');
          }
        });

        setFirebaseConnectionStatus('connected');
        processSyncQueueRef.current();
      }).catch(err => {
          console.error("Firebase Sync Error:", err);
          setFirebaseConnectionStatus('error');
          setIsLoadingFirebase(false);
          clearTimeout(timeoutId);
      });

      return () => {
          clearTimeout(timeoutId);
          const db = getDb();
          if (db) { 
            db.ref('.info/connected').off();
            db.ref('data/users').off();
            db.ref('data/halaqas').off();
            db.ref('data/sardHalaqas').off();
            db.ref('data/ilmiyyaHalaqas').off();
            db.ref('data/students').off();
            db.ref('data/evaluations').off();
            db.ref('data/sardEvaluations').off();
            db.ref('data/ilmiyyaAttendances').off();
            db.ref('data/maghribAttendances').off();
            db.ref('data/suggestions').off();
            db.ref('data/studentBehaviors').off();
            db.ref('data/matns').off();
            db.ref('data/newStudentTests').off();
            db.ref('config').off(); 
          }
      };
  }, [firebaseConfigState, pendingDeletions, showToast, readSyncQueueFromStorage]);

  const writeData = (path: string, value: any) => {
    const db = getDb();
    const isSilent = path === 'config/lastUsedWeek';
    const isOnlineNow = Boolean(db && navigator.onLine);
    // Write-ahead local persistence: save to localStorage before network send so closing the tab mid-request never loses data
    const queueId = queueForSync(path, value, {
      notifyOffline: !isOnlineNow && !isSilent,
      inFlight: isOnlineNow,
      wasOffline: !isOnlineNow && !isSilent,
      silent: isSilent,
    });

    if (isOnlineNow && db) {
        const sanitizedValue = sanitizeForFirebase(value);
        db.ref(path).set(sanitizedValue).then(() => {
            removeQueueItemById(queueId);
        }).catch((err: any) => {
            console.error("Write error, kept in local sync queue:", err);
            markQueueItemOffline(queueId);
            if (!isSilent) {
              showToast('📡 تعذر الرفع حالياً، تم الحفظ محلياً وستتم المزامنة تلقائياً', 'info');
            }
        });
    }

    const parts = path.split('/');
    if (parts[0] === 'data' && parts[1]) {
      const table = parts[1] as keyof typeof data;
      if (table in data) {
        const idStr = parts[2];
        setData(prev => {
          const currentList = (prev[table] as any[]) || [];
          if (value === null) {
            if (!idStr) return { ...prev, [table]: [] };
            const id = parseInt(idStr);
            return { ...prev, [table]: currentList.filter(item => item.id !== id) };
          } else if (idStr) {
            const id = parseInt(idStr);
            const exists = currentList.some(item => item.id === id);
            if (exists) {
              return { ...prev, [table]: currentList.map(item => item.id === id ? value : item) };
            } else {
              return { ...prev, [table]: [...currentList, value] };
            }
          }
          return prev;
        });
      }
    }
    
    if (value === null) {
        const idStr = path.split('/').pop();
        if (idStr) {
            const id = parseInt(idStr);
            if (!isNaN(id)) {
                setPendingDeletions(prev => new Set(prev).add(id));
                setTimeout(() => {
                    setPendingDeletions(prev => {
                        const next = new Set(prev);
                        next.delete(id);
                        return next;
                    });
                }, 5000);
            }
        }
    }
  };

  const queueForSync = (
    path: string,
    value: any,
    options: boolean | { notifyOffline?: boolean; inFlight?: boolean; wasOffline?: boolean; silent?: boolean } = true
  ): string => {
    const opts = typeof options === 'boolean'
      ? { notifyOffline: options, inFlight: false, wasOffline: true, silent: false }
      : { notifyOffline: true, inFlight: false, wasOffline: true, silent: false, ...options };
    const queue = readSyncQueueFromStorage();
    const queueId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queue.push({
      queueId,
      path,
      value,
      timestamp: Date.now(),
      inFlight: Boolean(opts.inFlight),
      wasOffline: Boolean(opts.wasOffline),
      silent: Boolean(opts.silent),
    });
    persistSyncQueue(queue);
    if (opts.notifyOffline && !navigator.onLine) {
        showToast('📡 تم الحفظ محلياً (سيتم الرفع تلقائياً عند توفر الإنترنت)', 'info');
    }
    return queueId;
  };

  // دالة مساعدة لمعرفة هل التقييم يحتوي على إنجاز فعلي (صفحات أو أبيات أو مراجعة)
  const hasRealEvaluationContent = (ev: any) => {
    if (!ev) return false;
    if (Number(ev.pages) > 0) return true;
    if (ev.newMemorizedPages && Array.isArray(ev.newMemorizedPages) && ev.newMemorizedPages.length > 0) return true;
    if ((ev.evaluationType === EvaluationType.REVIEW || ev.evaluationType === EvaluationType.SARD) && (ev.testTotalScore !== undefined || (ev.surahs && ev.surahs.length > 0))) return true;
    if (ev.subject === 'mutoon' && ev.evaluationType === EvaluationType.MEMORIZATION && ev.performance && ev.notes !== 'مسجل غائب من إدارة الحضور (برنامج العصر)' && !String(ev.notes || '').includes('مسجل غائب')) return true;
    return false;
  };

  // مزامنة حالة الحضور (حاضر / متأخر / غائب) من الحفظ إلى المتون مباشرة لنفس الأسبوع
  const syncHifzAttendanceToMutoon = (ev: any) => {
    if (!ev || !ev.studentId || !ev.weekNumber || ev.isTest || ev.subject === 'mutoon') return;
    const student = (data.students || []).find(s => s.id === ev.studentId);
    if (!student || !student.isAlAmeen) return;
    const activeMatnsList = (data.matns || []).filter(m => m.isActive !== false);
    if (activeMatnsList.length === 0) return;

    const existingMutoonEvals = (data.evaluations || []).filter(
      e => e.studentId === ev.studentId && Number(e.weekNumber) === Number(ev.weekNumber) && e.subject === 'mutoon' && !e.isTest
    );

    if (ev.attendance === AttendanceStatus.ABSENT) {
      // إذا لم يكن لديه تقييم متون فعلي، نسجله غائباً في المتون مباشرة
      const hasRealMutoon = existingMutoonEvals.some(m => m.attendance !== AttendanceStatus.ABSENT && Number(m.pages) > 0);
      if (!hasRealMutoon) {
        if (existingMutoonEvals.length > 0) {
          existingMutoonEvals.forEach((m, idx) => {
            if (idx === 0) {
              writeData(`data/evaluations/${m.id}`, {
                ...m,
                attendance: AttendanceStatus.ABSENT,
                absenceReason: ev.absenceReason || AbsenceReason.WITHOUT_EXCUSE,
                pages: 0,
                updatedAt: Date.now(),
              });
            } else {
              writeData(`data/evaluations/${m.id}`, null);
            }
          });
        } else {
          const mutoonId = generateId() + 1;
          writeData(`data/evaluations/${mutoonId}`, {
            id: mutoonId,
            studentId: student.id,
            studentName: student.name || '',
            halaqaId: ev.halaqaId || student.halaqaId || 0,
            teacherId: ev.teacherId || 0,
            subject: 'mutoon',
            weekNumber: Number(ev.weekNumber),
            attendance: AttendanceStatus.ABSENT,
            absenceReason: ev.absenceReason || AbsenceReason.WITHOUT_EXCUSE,
            evaluationType: EvaluationType.MEMORIZATION,
            pages: 0,
            surahs: [activeMatnsList[0].name],
            performance: PerformanceLevel.MORE_THAN_FIVE_ERRORS,
            evalFathErrors: 0,
            evalTashkeelErrors: 0,
            evalTajweedErrors: 0,
            notes: ev.notes || undefined,
            evaluationDate: ev.evaluationDate || new Date().toLocaleDateString('ar-EG'),
            updatedAt: Date.now(),
          });
        }
      }
    } else if (ev.attendance === AttendanceStatus.PRESENT || ev.attendance === AttendanceStatus.LATE) {
      // إذا تم تحديده حاضر أو متأخر في الحفظ:
      // 1. نحذف أي سجل غياب تلقائي في المتون لهذا الأسبوع حتى يتمكن المعلم من تقييم المتون مباشرة بالحالة الجديدة
      // 2. إذا كان قد قيّم المتون مسبقاً، نحدّث حالة الحضور فيها (حاضر / متأخر) لتطابق الحفظ مباشرة
      existingMutoonEvals.forEach(m => {
        if (m.attendance === AttendanceStatus.ABSENT && (!m.pages || Number(m.pages) === 0)) {
          writeData(`data/evaluations/${m.id}`, null);
        } else if (m.attendance !== ev.attendance) {
          writeData(`data/evaluations/${m.id}`, {
            ...m,
            attendance: ev.attendance,
            absenceReason: null,
            updatedAt: Date.now(),
          });
        }
      });
    }
  };

  // مزامنة تقييم الحفظ والمتون (برنامج العصر) مع إدارة الحضور وبرنامج المغرب
  const syncEvaluationToMaghribAttendance = (ev: any) => {
    if (!ev || !ev.studentId || !ev.weekNumber || ev.isTest) return;

    // مزامنة الحفظ مع المتون مباشرة
    if (ev.subject !== 'mutoon') {
      syncHifzAttendanceToMutoon(ev);
    }

    const existingAsr = (data.maghribAttendances || []).find(
      m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && m.programType === 'asr'
    );

    if (ev.attendance === AttendanceStatus.ABSENT) {
      const status = ev.absenceReason === AbsenceReason.WITH_EXCUSE 
        ? MaghribAttendanceStatus.EXCUSED 
        : MaghribAttendanceStatus.ABSENT;
      const asrId = existingAsr ? existingAsr.id : generateId();
      writeData(`data/maghribAttendances/${asrId}`, {
        id: asrId,
        studentId: ev.studentId,
        weekNumber: Number(ev.weekNumber),
        status,
        date: ev.evaluationDate || new Date().toISOString().split('T')[0],
        time: new Date().toTimeString().slice(0, 5),
        programType: 'asr',
        updatedAt: Date.now(),
      });

      // التسجيل التلقائي كغائب في برنامج المغرب إن لم يكن مقيماً كحاضر أو متأخر في السرد أو الحلقة العلمية
      const existingSard = (data.sardEvaluations || []).find(
        se => se.studentId === ev.studentId && Number(se.weekNumber) === Number(ev.weekNumber)
      );
      const isPresentInSard = existingSard && (existingSard.attendance === AttendanceStatus.PRESENT || existingSard.attendance === AttendanceStatus.LATE || Number(existingSard.pagesCount) > 0);
      const isPresentInIlmiyya = (data.ilmiyyaAttendances || []).some(
        ia => ia.studentId === ev.studentId && Number(ia.weekNumber) === Number(ev.weekNumber) && ia.status === AttendanceStatus.PRESENT
      );

      if (!isPresentInSard && !isPresentInIlmiyya) {
        const existingMaghrib = (data.maghribAttendances || []).find(
          m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && (m.programType === 'maghrib' || !m.programType)
        );
        if (!existingMaghrib || existingMaghrib.status === MaghribAttendanceStatus.ABSENT || existingMaghrib.status === MaghribAttendanceStatus.EXCUSED) {
          const maghribId = existingMaghrib ? existingMaghrib.id : generateId();
          const maghribAtt = {
            id: maghribId,
            studentId: ev.studentId,
            weekNumber: Number(ev.weekNumber),
            status,
            date: ev.evaluationDate || new Date().toISOString().split('T')[0],
            time: new Date().toTimeString().slice(0, 5),
            programType: 'maghrib',
            updatedAt: Date.now(),
          };
          writeData(`data/maghribAttendances/${maghribId}`, maghribAtt);
          syncAttendanceToEvaluations(maghribAtt);
        }
      }
    } else if (ev.attendance === AttendanceStatus.LATE) {
      // إذا تم تسجيله متأخراً في التقييم، يظهر في إدارة الحضور كـ متأخر
      const asrId = existingAsr ? existingAsr.id : generateId();
      writeData(`data/maghribAttendances/${asrId}`, {
        id: asrId,
        studentId: ev.studentId,
        weekNumber: Number(ev.weekNumber),
        status: MaghribAttendanceStatus.LATE,
        date: existingAsr?.date || new Date().toISOString().split('T')[0],
        time: existingAsr?.time || new Date().toTimeString().slice(0, 5),
        programType: 'asr',
        updatedAt: Date.now(),
      });
    } else if (ev.attendance === AttendanceStatus.PRESENT) {
      // إذا تم تسجيله حاضراً في التقييم، لا يظهر اسمه في إدارة الحضور (يحذف أي سجل غياب أو تأخر سابق له في هذا الأسبوع)
      if (existingAsr) {
        writeData(`data/maghribAttendances/${existingAsr.id}`, null);
      }
    }
  };

  // مزامنة تقييم السرد (برنامج المغرب) مع إدارة الحضور
  const syncSardToMaghribAttendance = (ev: any) => {
    if (!ev || !ev.studentId || !ev.weekNumber) return;
    const existing = (data.maghribAttendances || []).find(
      m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && (m.programType === 'maghrib' || !m.programType)
    );
    if (ev.attendance === AttendanceStatus.ABSENT) {
      const status = ev.absenceReason === AbsenceReason.WITH_EXCUSE 
        ? MaghribAttendanceStatus.EXCUSED 
        : MaghribAttendanceStatus.ABSENT;
      const id = existing ? existing.id : generateId();
      writeData(`data/maghribAttendances/${id}`, {
        id,
        studentId: ev.studentId,
        weekNumber: Number(ev.weekNumber),
        status,
        date: ev.date || new Date().toISOString().split('T')[0],
        time: new Date().toTimeString().slice(0, 5),
        programType: 'maghrib',
        updatedAt: Date.now(),
      });
    } else if (ev.attendance === AttendanceStatus.LATE) {
      const id = existing ? existing.id : generateId();
      writeData(`data/maghribAttendances/${id}`, {
        id,
        studentId: ev.studentId,
        weekNumber: Number(ev.weekNumber),
        status: MaghribAttendanceStatus.LATE,
        date: existing?.date || ev.date || new Date().toISOString().split('T')[0],
        time: existing?.time || new Date().toTimeString().slice(0, 5),
        programType: 'maghrib',
        updatedAt: Date.now(),
      });
    } else if (existing) {
      const isAbsentInIlmiyya = (data.ilmiyyaAttendances || []).some(
        ia => ia.studentId === ev.studentId && Number(ia.weekNumber) === Number(ev.weekNumber) && ia.status === AttendanceStatus.ABSENT
      );
      if (!isAbsentInIlmiyya) {
        writeData(`data/maghribAttendances/${existing.id}`, null);
      }
    }
  };

  // مزامنة تسجيل إدارة الحضور مع استمارة التقييم (مع اعتماد استمارة التقييم كأساس عند وجود تقييم فعلي)
  const syncAttendanceToEvaluations = (att: any) => {
    if (!att || !att.studentId || !att.weekNumber) return;
    const student = (data.students || []).find(s => s.id === att.studentId);
    if (!student) return;

    const isAsr = att.programType === 'asr';
    const isAbsent = att.status === MaghribAttendanceStatus.ABSENT || att.status === MaghribAttendanceStatus.EXCUSED;
    const isLate = att.status === MaghribAttendanceStatus.LATE;
    const absenceReason = att.status === MaghribAttendanceStatus.EXCUSED 
      ? AbsenceReason.WITH_EXCUSE 
      : AbsenceReason.WITHOUT_EXCUSE;

    if (isAsr) {
      // برنامج العصر هو برنامج الحفظ والمتون في التقييم
      const existingEval = (data.evaluations || []).find(
        e => e.studentId === att.studentId && 
             Number(e.weekNumber) === Number(att.weekNumber) && 
             e.subject !== 'mutoon' && 
             !e.isTest
      );

      if (isAbsent) {
        // إذا كان الطالب قد قيّم فعلياً كحاضر أو متأخر في استمارة التقييم، نعتمد استمارة التقييم ولا نمسح تقييمه
        if (existingEval && (existingEval.attendance === AttendanceStatus.PRESENT || existingEval.attendance === AttendanceStatus.LATE || hasRealEvaluationContent(existingEval))) {
          return;
        }

        if (existingEval) {
          if (existingEval.attendance !== AttendanceStatus.ABSENT || existingEval.absenceReason !== absenceReason) {
            writeData(`data/evaluations/${existingEval.id}`, {
              ...existingEval,
              attendance: AttendanceStatus.ABSENT,
              absenceReason,
              updatedAt: Date.now(),
            });
          }
        } else {
          const id = generateId();
          const halaqa = (data.halaqas || []).find(h => h.id === student.halaqaId);
          const newAbsEval = {
            id,
            studentId: student.id,
            halaqaId: student.halaqaId || 0,
            teacherId: halaqa?.teacherId || 0,
            weekNumber: Number(att.weekNumber),
            attendance: AttendanceStatus.ABSENT,
            absenceReason,
            evaluationType: EvaluationType.DID_NOT_MEMORIZE,
            pages: 0,
            notes: 'مسجل غائب من إدارة الحضور (برنامج العصر)',
            evaluationDate: att.date || new Date().toISOString().split('T')[0],
            updatedAt: id,
          };
          writeData(`data/evaluations/${id}`, newAbsEval);
          syncHifzAttendanceToMutoon(newAbsEval);
        }

        // التسجيل التلقائي كغائب في برنامج المغرب إن لم يثبت حضوره بعد
        const existingSard = (data.sardEvaluations || []).find(
          se => se.studentId === att.studentId && Number(se.weekNumber) === Number(att.weekNumber)
        );
        const isPresentInSard = existingSard && (existingSard.attendance === AttendanceStatus.PRESENT || existingSard.attendance === AttendanceStatus.LATE || Number(existingSard.pagesCount) > 0);
        if (!isPresentInSard) {
          const existingMaghrib = (data.maghribAttendances || []).find(
            m => m.studentId === att.studentId && Number(m.weekNumber) === Number(att.weekNumber) && (m.programType === 'maghrib' || !m.programType)
          );
          if (!existingMaghrib || existingMaghrib.status === MaghribAttendanceStatus.ABSENT || existingMaghrib.status === MaghribAttendanceStatus.EXCUSED) {
            const maghribId = existingMaghrib ? existingMaghrib.id : generateId();
            const maghribAtt = {
              id: maghribId,
              studentId: att.studentId,
              weekNumber: Number(att.weekNumber),
              status: att.status,
              date: att.date || new Date().toISOString().split('T')[0],
              time: att.time || new Date().toTimeString().slice(0, 5),
              programType: 'maghrib',
              updatedAt: Date.now(),
            };
            writeData(`data/maghribAttendances/${maghribId}`, maghribAtt);
            syncAttendanceToEvaluations(maghribAtt);
          }
        }
      } else if (isLate) {
        // إذا تم تعديله أو تسجيله كمتأخر في إدارة الحضور
        if (existingEval) {
          if (existingEval.attendance === AttendanceStatus.ABSENT && !hasRealEvaluationContent(existingEval)) {
            // حذف سجل الغياب المؤقت ليتمكن المعلم من تقييمه كمتأخر
            writeData(`data/evaluations/${existingEval.id}`, null);
          } else if (existingEval.attendance !== AttendanceStatus.LATE) {
            const updatedEval = {
              ...existingEval,
              attendance: AttendanceStatus.LATE,
              absenceReason: null,
              updatedAt: Date.now(),
            };
            writeData(`data/evaluations/${existingEval.id}`, updatedEval);
            syncHifzAttendanceToMutoon(updatedEval);
          }
        }
      }
    } else {
      // برنامج المغرب هو برنامج السرد أو الحلقات العلمية
      if (student.sardHalaqaId) {
        const existingSard = (data.sardEvaluations || []).find(
          se => se.studentId === att.studentId && Number(se.weekNumber) === Number(att.weekNumber)
        );
        if (isAbsent) {
          // عدم الكتابة فوق تقييم سرد فعلي مسجل كحاضر أو متأخر
          if (existingSard && (existingSard.attendance === AttendanceStatus.PRESENT || existingSard.attendance === AttendanceStatus.LATE || Number(existingSard.pagesCount) > 0)) {
            return;
          }
          if (existingSard) {
            if (existingSard.attendance !== AttendanceStatus.ABSENT || existingSard.absenceReason !== absenceReason) {
              writeData(`data/sardEvaluations/${existingSard.id}`, {
                ...existingSard,
                attendance: AttendanceStatus.ABSENT,
                absenceReason,
                grade: 'غائب',
                updatedAt: Date.now(),
              });
            }
          } else {
            const id = generateId();
            const sardHalaqa = (data.sardHalaqas || []).find(sh => sh.id === student.sardHalaqaId);
            writeData(`data/sardEvaluations/${id}`, {
              id,
              studentId: student.id,
              sardHalaqaId: student.sardHalaqaId,
              teacherId: sardHalaqa?.teacherId || 0,
              weekNumber: Number(att.weekNumber),
              date: att.date || new Date().toISOString().split('T')[0],
              attendance: AttendanceStatus.ABSENT,
              absenceReason,
              juzList: [],
              surahs: [],
              pageRanges: [],
              pagesCount: 0,
              hesitationErrors: 0,
              fathErrors: 0,
              tajweedErrors: 0,
              totalErrors: 0,
              grade: 'غائب',
              notes: 'مسجل غائب من إدارة الحضور (برنامج المغرب)',
              updatedAt: id,
            });
          }
        } else if (isLate && existingSard) {
          if (existingSard.attendance === AttendanceStatus.ABSENT && (!existingSard.pagesCount || Number(existingSard.pagesCount) === 0)) {
            writeData(`data/sardEvaluations/${existingSard.id}`, null);
          } else if (existingSard.attendance !== AttendanceStatus.LATE) {
            writeData(`data/sardEvaluations/${existingSard.id}`, {
              ...existingSard,
              attendance: AttendanceStatus.LATE,
              absenceReason: undefined,
              updatedAt: Date.now(),
            });
          }
        }
      }

      // الحلقات العلمية (خاصة بطلاب الأمين)
      if (student.isAlAmeen || student.ilmiyyaHalaqaId) {
        const existingIlmiyya = (data.ilmiyyaAttendances || []).find(
          ia => ia.studentId === att.studentId && Number(ia.weekNumber) === Number(att.weekNumber)
        );
        if (isAbsent) {
          if (existingIlmiyya && existingIlmiyya.status === AttendanceStatus.PRESENT) {
            // إذا لم يكن مسجلاً غائباً، نحدّثه فقط إن لم يكن محفوظاً يدوياً من المعلم
          }
          const ilmiyyaHalaqa = (data.ilmiyyaHalaqas || []).find(ih => ih.id === student.ilmiyyaHalaqaId) || data.ilmiyyaHalaqas?.[0];
          const id = existingIlmiyya ? existingIlmiyya.id : generateId();
          writeData(`data/ilmiyyaAttendances/${id}`, {
            id,
            studentId: student.id,
            ilmiyyaHalaqaId: ilmiyyaHalaqa?.id || 0,
            teacherId: ilmiyyaHalaqa?.teacherId || (ilmiyyaHalaqa?.teacherIds?.[0]) || 0,
            weekNumber: Number(att.weekNumber),
            date: att.date || new Date().toISOString().split('T')[0],
            status: AttendanceStatus.ABSENT,
            absenceReason,
            notes: 'مسجل غائب من إدارة الحضور (برنامج المغرب)',
            updatedAt: Date.now(),
          });
        }
      }
    }
  };

  // معالجة وتنقية أي بيانات متعارضة حالياً بين إدارة الحضور واستمارة التقييم (اعتماد استمارة التقييم كأساس)
  const hasReconciledConflictsRef = useRef(false);
  useEffect(() => {
    if (isLoading || isLoadingFirebase || hasReconciledConflictsRef.current) return;
    if (!data.students || data.students.length === 0) return;

    hasReconciledConflictsRef.current = true;

    const evals = data.evaluations || [];
    const sardEvals = data.sardEvaluations || [];
    const maghribAtts = data.maghribAttendances || [];

    // 1. استعادة أي تقييم حقيقي (يحتوي على صفحات أو مراجعة) تم تحويل حالته بالخطأ إلى غائب بسبب إدارة الحضور
    evals.forEach(ev => {
      if (!ev.isTest && ev.attendance === AttendanceStatus.ABSENT && hasRealEvaluationContent(ev)) {
        const asrRec = maghribAtts.find(m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && m.programType === 'asr');
        const restoredAttendance = asrRec?.status === MaghribAttendanceStatus.LATE ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
        const cleanedNotes = String(ev.notes || '').includes('مسجل غائب') ? null : (ev.notes || null);
        writeData(`data/evaluations/${ev.id}`, {
          ...ev,
          attendance: restoredAttendance,
          absenceReason: null,
          notes: cleanedNotes,
          updatedAt: Date.now(),
        });
      }
    });

    // 2. حذف سجلات الغياب الوهمية المكررة إذا كان للطالب تقييم فعلي في نفس الأسبوع والمادة
    evals.forEach(ev => {
      if (!ev.isTest && ev.attendance === AttendanceStatus.ABSENT && !hasRealEvaluationContent(ev)) {
        const hasRealSibling = evals.some(
          other => other.id !== ev.id &&
                   other.studentId === ev.studentId &&
                   Number(other.weekNumber) === Number(ev.weekNumber) &&
                   !other.isTest &&
                   (ev.subject === 'mutoon' ? other.subject === 'mutoon' : other.subject !== 'mutoon') &&
                   (other.attendance === AttendanceStatus.PRESENT || other.attendance === AttendanceStatus.LATE || hasRealEvaluationContent(other))
        );
        if (hasRealSibling) {
          writeData(`data/evaluations/${ev.id}`, null);
        }
      }
    });

    // 3. استعادة تقييمات السرد الفعلية التي تحولت بالخطأ إلى غائب أو حذف المكرر الوهمي
    sardEvals.forEach(se => {
      if (se.attendance === AttendanceStatus.ABSENT && Number(se.pagesCount) > 0 && ((se.juzList && se.juzList.length > 0) || (se.surahs && se.surahs.length > 0) || (se.pageRanges && se.pageRanges.length > 0))) {
        const cleanedNotes = String(se.notes || '').includes('مسجل غائب') ? undefined : se.notes;
        writeData(`data/sardEvaluations/${se.id}`, {
          ...se,
          attendance: AttendanceStatus.PRESENT,
          absenceReason: undefined,
          grade: se.grade === 'غائب' ? 'ممتاز' : se.grade,
          notes: cleanedNotes,
          updatedAt: Date.now(),
        });
      } else if (se.attendance === AttendanceStatus.ABSENT && (!se.pagesCount || Number(se.pagesCount) === 0)) {
        const hasRealSardSibling = sardEvals.some(
          other => other.id !== se.id &&
                   other.studentId === se.studentId &&
                   Number(other.weekNumber) === Number(se.weekNumber) &&
                   (other.attendance === AttendanceStatus.PRESENT || other.attendance === AttendanceStatus.LATE || Number(other.pagesCount) > 0)
        );
        if (hasRealSardSibling) {
          writeData(`data/sardEvaluations/${se.id}`, null);
        }
      }
    });

    // 4. مطابقة سجلات إدارة الحضور مع استمارة التقييم:
    // إذا كان الطالب مقيماً كحاضر في التقييم، نحذف اسمه من إدارة الحضور (إلا إذا كان متأخراً)
    maghribAtts.forEach(m => {
      if (m.programType === 'asr') {
        const studentWeekEvals = evals.filter(
          e => e.studentId === m.studentId && Number(e.weekNumber) === Number(m.weekNumber) && !e.isTest
        );
        const isEvaluatedLate = studentWeekEvals.some(e => e.attendance === AttendanceStatus.LATE);
        const isEvaluatedPresent = studentWeekEvals.some(e => e.attendance === AttendanceStatus.PRESENT || hasRealEvaluationContent(e));

        if (isEvaluatedLate) {
          if (m.status !== MaghribAttendanceStatus.LATE) {
            writeData(`data/maghribAttendances/${m.id}`, { ...m, status: MaghribAttendanceStatus.LATE, updatedAt: Date.now() });
          }
        } else if (isEvaluatedPresent) {
          // الطالب مقيم كحاضر -> لا يظهر اسمه في إدارة الحضور
          writeData(`data/maghribAttendances/${m.id}`, null);
        }
      } else {
        const studentWeekSards = sardEvals.filter(
          se => se.studentId === m.studentId && Number(se.weekNumber) === Number(m.weekNumber)
        );
        const isSardLate = studentWeekSards.some(se => se.attendance === AttendanceStatus.LATE);
        const isSardPresent = studentWeekSards.some(se => se.attendance === AttendanceStatus.PRESENT || Number(se.pagesCount) > 0);

        if (isSardLate) {
          if (m.status !== MaghribAttendanceStatus.LATE) {
            writeData(`data/maghribAttendances/${m.id}`, { ...m, status: MaghribAttendanceStatus.LATE, updatedAt: Date.now() });
          }
        } else if (isSardPresent) {
          writeData(`data/maghribAttendances/${m.id}`, null);
        }
      }
    });

    // 5. إذا كان الطالب مسجلاً كـ (متأخر) في استمارة التقييم وليس له سجل في إدارة الحضور، نضيفه كـ متأخر
    evals.forEach(ev => {
      if (!ev.isTest && ev.attendance === AttendanceStatus.LATE) {
        const hasAsrRec = maghribAtts.some(
          m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && m.programType === 'asr'
        );
        if (!hasAsrRec) {
          const id = generateId();
          writeData(`data/maghribAttendances/${id}`, {
            id,
            studentId: ev.studentId,
            weekNumber: Number(ev.weekNumber),
            status: MaghribAttendanceStatus.LATE,
            date: new Date().toISOString().split('T')[0],
            time: new Date().toTimeString().slice(0, 5),
            programType: 'asr',
            updatedAt: Date.now(),
          });
        }
      }
    });
  }, [isLoading, isLoadingFirebase, data.students, data.evaluations, data.sardEvaluations, data.maghribAttendances]);

  // ضمان امتلاك كل طالب لرقم طالب ثابت وفريد ومزامنته مع قاعدة البيانات، وترحيل الترتيب حسب الحلقات لمرة واحدة
  useEffect(() => {
    if (isLoading || isLoadingFirebase) return;
    if (!data.students || data.students.length === 0) return;

    const alreadyMigratedLocal = typeof window !== 'undefined' && localStorage.getItem(HALAQA_STUDENT_NUMBER_MIGRATION_KEY) === 'true';
    if (!alreadyMigratedLocal && data.halaqas && data.halaqas.length > 0) {
      if (typeof window !== 'undefined') {
        localStorage.setItem(HALAQA_STUDENT_NUMBER_MIGRATION_KEY, 'true');
      }
      const { updated, changed } = renumberStudentsByHalaqaOrder(data.students, data.halaqas);
      if (changed.length > 0) {
        setData(prev => ({ ...prev, students: updated }));
        const db = getDb();
        changed.forEach(st => {
          if (db && navigator.onLine) {
            db.ref(`data/students/${st.id}`).set(sanitizeForFirebase(st)).catch(() => {
              queueForSync(`data/students/${st.id}`, st);
            });
          } else {
            queueForSync(`data/students/${st.id}`, st);
          }
        });
        return;
      }
    }

    const { updated, changed } = assignMissingStudentNumbers(data.students, data.halaqas);
    if (changed.length > 0) {
      setData(prev => ({ ...prev, students: updated }));
      const db = getDb();
      changed.forEach(st => {
        if (db && navigator.onLine) {
          db.ref(`data/students/${st.id}`).set(sanitizeForFirebase(st)).catch(() => {
            queueForSync(`data/students/${st.id}`, st);
          });
        } else {
          queueForSync(`data/students/${st.id}`, st);
        }
      });
    }
  }, [isLoading, isLoadingFirebase, data.students, data.halaqas]);

  const addEvaluation = (ev: any) => {
    if (!ev.isTest) {
      if (ev.subject !== 'mutoon') {
        // إذا كان هناك تقييم سابق لنفس الطالب والأسبوع في الحفظ (مثل سجل غياب من إدارة الحضور)، نستبدله بدلاً من تكراره
        const existingQuranEvals = (data.evaluations || []).filter(
          e => e.studentId === ev.studentId && Number(e.weekNumber) === Number(ev.weekNumber) && e.subject !== 'mutoon' && !e.isTest
        );
        if (existingQuranEvals.length > 0) {
          const primaryId = existingQuranEvals[0].id;
          const updatedEv = { ...ev, id: primaryId, updatedAt: Date.now() };
          writeData(`data/evaluations/${primaryId}`, updatedEv);
          existingQuranEvals.slice(1).forEach(dup => writeData(`data/evaluations/${dup.id}`, null));
          syncEvaluationToMaghribAttendance(updatedEv);
          return;
        }
      } else {
        // في المتون: حذف أي سجل غياب سابق عند إضافة تقييم متون جديد، أو تحديث نفس المتن إن وجد
        const existingMutoonEvals = (data.evaluations || []).filter(
          e => e.studentId === ev.studentId && Number(e.weekNumber) === Number(ev.weekNumber) && e.subject === 'mutoon' && !e.isTest
        );
        if (ev.attendance !== AttendanceStatus.ABSENT) {
          existingMutoonEvals
            .filter(e => e.attendance === AttendanceStatus.ABSENT)
            .forEach(absRec => writeData(`data/evaluations/${absRec.id}`, null));
        }
        const targetMatnName = ev.surahs?.[0];
        const sameMatnEval = targetMatnName
          ? existingMutoonEvals.find(e => e.attendance !== AttendanceStatus.ABSENT && e.surahs?.includes(targetMatnName))
          : existingMutoonEvals.find(e => e.attendance === AttendanceStatus.ABSENT);
        if (sameMatnEval) {
          const updatedEv = { ...ev, id: sameMatnEval.id, updatedAt: Date.now() };
          writeData(`data/evaluations/${sameMatnEval.id}`, updatedEv);
          syncEvaluationToMaghribAttendance(updatedEv);
          return;
        }
      }
    }
    const id = generateId();
    const newEv = { ...ev, id, updatedAt: id };
    writeData(`data/evaluations/${id}`, newEv);
    syncEvaluationToMaghribAttendance(newEv);
  };
  const updateEvaluation = (ev: any) => {
    const updatedEv = { ...ev, updatedAt: Date.now() };
    writeData(`data/evaluations/${ev.id}`, updatedEv);
    syncEvaluationToMaghribAttendance(updatedEv);

    // عند تعديل تقييم متون (مثل تغيير عدد الأبيات من 15 إلى 5)، نُعيد احتساب نطاق الأبيات للأسابيع اللاحقة لنفس الطالب والمتن
    if (updatedEv.subject === 'mutoon' && !updatedEv.isTest && updatedEv.surahs?.[0]) {
      const matnName = updatedEv.surahs[0];
      const sameMatnEvals = (data.evaluations || [])
        .map(e => (e.id === updatedEv.id ? updatedEv : e))
        .filter(
          e =>
            e.studentId === updatedEv.studentId &&
            e.subject === 'mutoon' &&
            !e.isTest &&
            e.evaluationType === EvaluationType.MEMORIZATION &&
            e.surahs?.includes(matnName) &&
            Number(e.pages) > 0
        )
        .sort((a, b) => Number(a.weekNumber) - Number(b.weekNumber) || Number(a.id) - Number(b.id));

      let runningTotal = 0;
      for (const item of sameMatnEvals) {
        const count = Number(item.pages) || 0;
        const expectedFrom = runningTotal + 1;
        const expectedTo = runningTotal + count;
        runningTotal += count;

        if (
          item.id !== updatedEv.id &&
          Number(item.weekNumber) >= Number(updatedEv.weekNumber) &&
          (Number(item.fromAyah) !== expectedFrom || Number(item.toAyah) !== expectedTo)
        ) {
          writeData(`data/evaluations/${item.id}`, {
            ...item,
            fromAyah: expectedFrom,
            toAyah: expectedTo,
            updatedAt: Date.now(),
          });
        }
      }
    }
  };
  const deleteEvaluation = (id: number) => {
    const ev = (data.evaluations || []).find(e => e.id === id);
    writeData(`data/evaluations/${id}`, null);
    if (ev) {
      const existing = (data.maghribAttendances || []).find(
        m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && m.programType === 'asr'
      );
      if (existing) {
        writeData(`data/maghribAttendances/${existing.id}`, null);
      }
      if (ev.subject !== 'mutoon' && ev.attendance === AttendanceStatus.ABSENT) {
        // حذف الغياب التلقائي المرتبط في المتون أيضاً
        const mutoonAbs = (data.evaluations || []).filter(
          e => e.studentId === ev.studentId && Number(e.weekNumber) === Number(ev.weekNumber) && e.subject === 'mutoon' && e.attendance === AttendanceStatus.ABSENT
        );
        mutoonAbs.forEach(m => writeData(`data/evaluations/${m.id}`, null));
      }
    }
  };

  const addSardEvaluation = (ev: any) => {
    const existingSardEvals = (data.sardEvaluations || []).filter(
      se => se.studentId === ev.studentId && Number(se.weekNumber) === Number(ev.weekNumber)
    );
    if (existingSardEvals.length > 0) {
      const primaryId = existingSardEvals[0].id;
      const updatedEv = { ...ev, id: primaryId, updatedAt: Date.now() };
      writeData(`data/sardEvaluations/${primaryId}`, updatedEv);
      existingSardEvals.slice(1).forEach(dup => writeData(`data/sardEvaluations/${dup.id}`, null));
      syncSardToMaghribAttendance(updatedEv);
      return;
    }
    const id = generateId();
    const newEv = { ...ev, id, updatedAt: id };
    writeData(`data/sardEvaluations/${id}`, newEv);
    syncSardToMaghribAttendance(newEv);
  };
  const updateSardEvaluation = (ev: any) => {
    writeData(`data/sardEvaluations/${ev.id}`, { ...ev, updatedAt: Date.now() });
    syncSardToMaghribAttendance(ev);
  };
  const deleteSardEvaluation = (id: number) => {
    const ev = (data.sardEvaluations || []).find(e => e.id === id);
    writeData(`data/sardEvaluations/${id}`, null);
    if (ev) {
      const existing = (data.maghribAttendances || []).find(
        m => m.studentId === ev.studentId && Number(m.weekNumber) === Number(ev.weekNumber) && (m.programType === 'maghrib' || !m.programType)
      );
      if (existing) {
        const isAbsentInIlmiyya = (data.ilmiyyaAttendances || []).some(
          ia => ia.studentId === ev.studentId && Number(ia.weekNumber) === Number(ev.weekNumber) && ia.status === AttendanceStatus.ABSENT
        );
        if (!isAbsentInIlmiyya) {
          writeData(`data/maghribAttendances/${existing.id}`, null);
        }
      }
    }
  };
  const deleteAllSardEvaluations = useCallback(async () => {
    writeData('data/sardEvaluations', null);
  }, []);
  
  const addMaghribAttendance = (att: any) => {
    const existing = (data.maghribAttendances || []).find(m => m.studentId === att.studentId && Number(m.weekNumber) === Number(att.weekNumber) && (m.programType === att.programType || (!m.programType && att.programType === 'maghrib')));
    const id = existing ? existing.id : generateId();
    writeData(`data/maghribAttendances/${id}`, { ...att, id, updatedAt: Date.now() });
    syncAttendanceToEvaluations(att);
  };
  const deleteMaghribAttendance = (id: number) => {
    const att = (data.maghribAttendances || []).find(m => m.id === id);
    writeData(`data/maghribAttendances/${id}`, null);
    if (att) {
      if (att.programType === 'asr') {
        const absentEvals = (data.evaluations || []).filter(
          e => e.studentId === att.studentId && 
               Number(e.weekNumber) === Number(att.weekNumber) && 
               !e.isTest && 
               (e.attendance === AttendanceStatus.ABSENT || e.attendance === AttendanceStatus.LATE)
        );
        absentEvals.forEach(ev => {
          if (ev.attendance === AttendanceStatus.ABSENT && !hasRealEvaluationContent(ev)) {
            writeData(`data/evaluations/${ev.id}`, null);
          } else {
            writeData(`data/evaluations/${ev.id}`, {
              ...ev,
              attendance: AttendanceStatus.PRESENT,
              absenceReason: null,
              updatedAt: Date.now(),
            });
          }
        });
      } else {
        const sardEv = (data.sardEvaluations || []).find(
          se => se.studentId === att.studentId && 
                Number(se.weekNumber) === Number(att.weekNumber) && 
                (se.attendance === AttendanceStatus.ABSENT || se.attendance === AttendanceStatus.LATE)
        );
        if (sardEv) {
          if (sardEv.attendance === AttendanceStatus.ABSENT && (!sardEv.pagesCount || sardEv.grade === 'غائب')) {
            writeData(`data/sardEvaluations/${sardEv.id}`, null);
          } else {
            writeData(`data/sardEvaluations/${sardEv.id}`, {
              ...sardEv,
              attendance: AttendanceStatus.PRESENT,
              absenceReason: undefined,
              updatedAt: Date.now(),
            });
          }
        }
        const ilmiyyaAtt = (data.ilmiyyaAttendances || []).find(
          ia => ia.studentId === att.studentId && 
                Number(ia.weekNumber) === Number(att.weekNumber) &&
                ia.status === AttendanceStatus.ABSENT
        );
        if (ilmiyyaAtt) {
          writeData(`data/ilmiyyaAttendances/${ilmiyyaAtt.id}`, {
            ...ilmiyyaAtt,
            status: AttendanceStatus.PRESENT,
            absenceReason: undefined,
            updatedAt: Date.now(),
          });
        }
      }
    }
  };

  const addStudent = (s: any) => {
    const id = generateId();
    const existingNums = (data.students || [])
      .map(st => Number(st.studentNumber))
      .filter(n => !isNaN(n) && n > 0);
    const maxNum = existingNums.length > 0 ? Math.max(...existingNums) : 0;
    const requestedNum = Number(s.studentNumber);
    const studentNumber = (!isNaN(requestedNum) && requestedNum > 0) ? requestedNum : (maxNum + 1);
    writeData(`data/students/${id}`, { ...s, id, studentNumber, isFromIbri: s.isFromIbri !== undefined ? s.isFromIbri : true, updatedAt: id });
    return id;
  };
  const updateStudent = (s: any) => {
    writeData(`data/students/${s.id}`, { ...s, updatedAt: Date.now() });
    if (s?.id !== undefined && s?.id !== null && typeof s?.name === 'string' && s.name.trim()) {
      const trimmedName = s.name.trim();
      const prevStudent = (data.students || []).find(st => String(st.id) === String(s.id));
      if (!prevStudent || (prevStudent.name || '').trim() !== trimmedName) {
        const db = getDb();
        if (db) {
          const targetIdStr = String(s.id);
          const nowIso = new Date().toISOString();
          db.ref('data/sevenCastlesPlans')
            .once('value')
            .then((snap: any) => {
              const plansObj = snap?.val();
              if (!plansObj || typeof plansObj !== 'object') return;
              const updates: Record<string, any> = {};
              Object.entries(plansObj).forEach(([planKey, planVal]: [string, any]) => {
                if (!planVal || typeof planVal !== 'object') return;
                const matchesStudentId =
                  planVal.studentId !== undefined &&
                  planVal.studentId !== null &&
                  String(planVal.studentId) === targetIdStr;
                const matchesPlanKey = planKey.startsWith(`sc-${targetIdStr}-`);
                if (matchesStudentId || matchesPlanKey) {
                  updates[`${planKey}/studentName`] = trimmedName;
                  updates[`${planKey}/name`] = `خطة القلاع السبع — ${trimmedName}`;
                  updates[`${planKey}/updatedAt`] = nowIso;
                }
              });
              if (Object.keys(updates).length > 0) {
                db.ref('data/sevenCastlesPlans').update(updates).catch(() => {});
              }
            })
            .catch(() => {});
        }
      }
    }
  };
  const deleteStudent = (id: number) => writeData(`data/students/${id}`, null);
  
  const resetAllStudentsLevelToAuto = () => {
    const updatedStudents = (data.students || []).map(s => {
      const copy = { ...s };
      delete copy.manualStudentLevel;
      delete copy.manualLevel;
      delete copy.studentLevel;
      copy.updatedAt = Date.now();
      return copy;
    });

    const toObj = (arr: any[]) => arr.reduce((acc, i) => ({ ...acc, [i.id]: i }), {});
    writeData('data/students', toObj(updatedStudents));
    setData(prev => ({
      ...prev,
      students: updatedStudents
    }));
    showToast(`✅ تم إعادة ضبط مستويات جميع الطلاب لتكون تلقائية بحسب الحفظ (${updatedStudents.length} طالب)`, 'success');
  };

  const consolidateMemorizedPagesForNewTerm = useCallback(() => {
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;

    const backupData: FullBackupData = {
      users: data.users || [],
      halaqas: data.halaqas || [],
      sardHalaqas: data.sardHalaqas || [],
      ilmiyyaHalaqas: data.ilmiyyaHalaqas || [],
      students: data.students || [],
      evaluations: data.evaluations || [],
      sardEvaluations: data.sardEvaluations || [],
      ilmiyyaAttendances: data.ilmiyyaAttendances || [],
      maghribAttendances: data.maghribAttendances || [],
      suggestions: data.suggestions || [],
      studentBehaviors: data.studentBehaviors || [],
      matns: data.matns || [],
      newStudentTests: data.newStudentTests || [],
      customLogo,
      supervisorPassword,
      maghribPassword,
      teacherIbriPassword,
      teacherOutsidePassword,
      appName,
      firebaseConfig: firebaseConfigState,
      hijriAdjustments,
      isTestActive: isTestActiveState,
      testScore: testScoreState,
      testName: testNameState,
      testDeductions: testDeductionsState,
      isNewStudentTestActive: isNewStudentTestActiveState,
      newStudentTestScore: newStudentTestScoreState,
      newStudentPassingRate: newStudentPassingRateState,
      newStudentTestDeductions: newStudentTestDeductionsState,
      allowTeacherEditOldMemorized: allowTeacherEditOldMemorizedState,
      allowTeacherEditSevenCastlesPlan: allowTeacherEditSevenCastlesPlanState,
      showAmeerToTeachers: showAmeerToTeachersState,
      reviewFeatureConfig: reviewFeatureConfigState,
      parentReportsEnabled: parentReportsEnabledState,
      colorMap,
      saveColors,
      rankColors,
      manualRanks,
      certificateConfig,
      cardConfig,
    };

    // إصدار نسخة احتياطية شاملة تلقائياً قبل استبدال بيانات الحفظ القديم
    exportFullBackup(backupData, `نسخة_احتياطية_شاملة_قبل_ترحيل_المحفوظ_لفصل_جديد_${dateStr}`);

    const setToRanges = (pagesSet: Set<number>): string => {
      const sorted = Array.from(pagesSet)
        .filter(n => !isNaN(n) && n >= 1 && n <= 604)
        .sort((a, b) => a - b);
      if (sorted.length === 0) return '';
      const ranges: string[] = [];
      let start = sorted[0];
      let end = sorted[0];
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] === end + 1) {
          end = sorted[i];
        } else {
          ranges.push(start === end ? `${start}` : `${start}-${end}`);
          start = sorted[i];
          end = sorted[i];
        }
      }
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      return ranges.join(', ');
    };

    const timestamp = Date.now();
    const evalsList = data.evaluations || [];
    let updatedCount = 0;

    const updatedStudents = (data.students || []).map(s => {
      const pagesData = getMemorizedPagesData(s, evalsList);
      const combinedRangesStr = setToRanges(pagesData.totalSet);
      if (pagesData.newSet.size > 0 || (s.oldMemorizedPages || '').trim() !== combinedRangesStr) {
        updatedCount++;
      }
      return {
        ...s,
        oldMemorizedPages: combinedRangesStr,
        updatedAt: timestamp,
      };
    });

    const toObj = (arr: any[]) => arr.reduce((acc, i) => ({ ...acc, [i.id]: i }), {});
    writeData('data/students', toObj(updatedStudents));
    setData(prev => ({
      ...prev,
      students: updatedStudents,
    }));

    showToast(
      `✅ تم إصدار نسخة احتياطية تلقائية وترحيل محفوظ (${updatedCount}) طالب إلى الحفظ القديم، وأصبح الحفظ الجديد فارغاً للبدء بفصل جديد`,
      'success'
    );

    return { totalStudents: updatedStudents.length, updatedCount };
  }, [
    data,
    customLogo,
    supervisorPassword,
    maghribPassword,
    teacherIbriPassword,
    teacherOutsidePassword,
    appName,
    firebaseConfigState,
    hijriAdjustments,
    isTestActiveState,
    testScoreState,
    testNameState,
    testDeductionsState,
    isNewStudentTestActiveState,
    newStudentTestScoreState,
    newStudentPassingRateState,
    newStudentTestDeductionsState,
    allowTeacherEditOldMemorizedState,
    allowTeacherEditSevenCastlesPlanState,
    showAmeerToTeachersState,
    reviewFeatureConfigState,
    parentReportsEnabledState,
    colorMap,
    saveColors,
    rankColors,
    manualRanks,
    certificateConfig,
    cardConfig,
    showToast,
  ]);

  const reorderStudentNumbersByHalaqa = useCallback(() => {
    const { updated } = renumberStudentsByHalaqaOrder(data.students || [], data.halaqas || []);
    const now = Date.now();
    const timestamped = updated.map(s => ({ ...s, updatedAt: now }));
    const toObj = (arr: any[]) => arr.reduce((acc, i) => ({ ...acc, [i.id]: i }), {});
    writeData('data/students', toObj(timestamped));
    setData(prev => ({
      ...prev,
      students: timestamped,
    }));
    if (typeof window !== 'undefined') {
      localStorage.setItem(HALAQA_STUDENT_NUMBER_MIGRATION_KEY, 'true');
    }
    showToast(`✅ تم ترقيم جميع الطلاب تسلسلياً حسب ترتيب الحلقات (${timestamped.length} طالب)`, 'success');
  }, [data.students, data.halaqas, showToast]);
  
  const assignStudentToSardHalaqa = (studentId: number, sardHalaqaId?: number) => {
    const s = (data.students || []).find(x => x.id === studentId);
    if (s) {
      writeData(`data/students/${studentId}`, { ...s, sardHalaqaId: sardHalaqaId || null, updatedAt: Date.now() });
    }
  };

  const assignStudentToIlmiyyaHalaqa = (studentId: number, ilmiyyaHalaqaId?: number) => {
    const s = (data.students || []).find(x => x.id === studentId);
    if (s) {
      writeData(`data/students/${studentId}`, { ...s, ilmiyyaHalaqaId: ilmiyyaHalaqaId || null, updatedAt: Date.now() });
    }
  };

  const addHalaqa = (h: any) => {
    const existing = findSimilarHalaqa(h.name, data.halaqas || []);
    if (existing) {
      console.warn(`Halaqa with similar name already exists: "${existing.name}"`);
      return existing.id;
    }
    const id = generateId();
    writeData(`data/halaqas/${id}`, { ...h, id, updatedAt: id });
    return id;
  };
  const updateHalaqa = (h: any) => {
    const conflict = findSimilarHalaqa(h.name, data.halaqas || [], h.id);
    if (conflict) {
      console.warn(`Cannot update halaqa: name "${h.name}" conflicts with existing halaqa "${conflict.name}"`);
      return;
    }
    writeData(`data/halaqas/${h.id}`, { ...h, updatedAt: Date.now() });
  };
  const deleteHalaqa = (id: number) => {
    const studentsInHalaqa = (data.students || []).filter(s => s.halaqaId === id);
    studentsInHalaqa.forEach(s => writeData(`data/students/${s.id}`, null));
    writeData(`data/halaqas/${id}`, null);
  };

  const assignTeacherToHalaqa = (halaqaId: number, teacherId: number) => {
    const h = (data.halaqas || []).find(x => x.id === halaqaId);
    if (h) writeData(`data/halaqas/${halaqaId}`, { ...h, teacherId, updatedAt: Date.now() });
  };

  const addSardHalaqa = (h: any) => {
    const existing = findSimilarHalaqa(h.name, data.sardHalaqas || []);
    if (existing) {
      console.warn(`Sard halaqa with similar name already exists: "${existing.name}"`);
      return existing.id;
    }
    const id = generateId();
    writeData(`data/sardHalaqas/${id}`, { ...h, id, updatedAt: id });
    return id;
  };
  const updateSardHalaqa = (h: any) => {
    const conflict = findSimilarHalaqa(h.name, data.sardHalaqas || [], h.id);
    if (conflict) {
      console.warn(`Cannot update sard halaqa: name "${h.name}" conflicts with existing sard halaqa "${conflict.name}"`);
      return;
    }
    writeData(`data/sardHalaqas/${h.id}`, { ...h, updatedAt: Date.now() });
  };
  const deleteSardHalaqa = (id: number) => {
    const studentsInSardHalaqa = (data.students || []).filter(s => s.sardHalaqaId === id);
    studentsInSardHalaqa.forEach(s => writeData(`data/students/${s.id}`, { ...s, sardHalaqaId: null, updatedAt: Date.now() }));
    writeData(`data/sardHalaqas/${id}`, null);
  };

  const assignTeacherToSardHalaqa = (sardHalaqaId: number, teacherId: number) => {
    const h = (data.sardHalaqas || []).find(x => x.id === sardHalaqaId);
    if (h) writeData(`data/sardHalaqas/${sardHalaqaId}`, { ...h, teacherId, updatedAt: Date.now() });
  };

  const addIlmiyyaHalaqa = (h: any) => {
    const id = generateId();
    writeData(`data/ilmiyyaHalaqas/${id}`, { ...h, id, updatedAt: id });
    return id;
  };
  const updateIlmiyyaHalaqa = (h: any) => {
    writeData(`data/ilmiyyaHalaqas/${h.id}`, { ...h, updatedAt: Date.now() });
  };
  const deleteIlmiyyaHalaqa = (id: number) => {
    const studentsInHalaqa = (data.students || []).filter(s => s.ilmiyyaHalaqaId === id);
    studentsInHalaqa.forEach(s => writeData(`data/students/${s.id}`, { ...s, ilmiyyaHalaqaId: null, updatedAt: Date.now() }));
    writeData(`data/ilmiyyaHalaqas/${id}`, null);
  };
  const assignTeachersToIlmiyyaHalaqa = (halaqaId: number, teacherIds: number[]) => {
    const h = (data.ilmiyyaHalaqas || []).find(x => x.id === halaqaId);
    if (h) {
      writeData(`data/ilmiyyaHalaqas/${halaqaId}`, {
        ...h,
        teacherIds,
        teacherId: teacherIds[0] || 0,
        updatedAt: Date.now()
      });
    }
  };
  const syncIlmiyyaToMaghribAttendance = (records: any[]) => {
    records.forEach(rec => {
      if (!rec || !rec.studentId || !rec.weekNumber) return;
      const existing = (data.maghribAttendances || []).find(
        m => m.studentId === rec.studentId && Number(m.weekNumber) === Number(rec.weekNumber) && (m.programType === 'maghrib' || !m.programType)
      );
      if (rec.status === AttendanceStatus.ABSENT) {
        const status = rec.absenceReason === AbsenceReason.WITH_EXCUSE 
          ? MaghribAttendanceStatus.EXCUSED 
          : MaghribAttendanceStatus.ABSENT;
        const id = existing ? existing.id : generateId();
        writeData(`data/maghribAttendances/${id}`, {
          id,
          studentId: rec.studentId,
          weekNumber: Number(rec.weekNumber),
          status,
          date: rec.date || new Date().toISOString().split('T')[0],
          time: new Date().toTimeString().slice(0, 5),
          programType: 'maghrib',
          updatedAt: Date.now(),
        });
      } else if (existing && existing.status !== MaghribAttendanceStatus.LATE) {
        const isAbsentInSard = (data.sardEvaluations || []).some(
          se => se.studentId === rec.studentId && Number(se.weekNumber) === Number(rec.weekNumber) && se.attendance === AttendanceStatus.ABSENT
        );
        if (!isAbsentInSard) {
          writeData(`data/maghribAttendances/${existing.id}`, null);
        }
      }
    });
  };

  const saveIlmiyyaAttendances = (records: Omit<IlmiyyaAttendance, 'id' | 'updatedAt'>[]) => {
    records.forEach(rec => {
      const existing = (data.ilmiyyaAttendances || []).find(
        a => a.studentId === rec.studentId && Number(a.weekNumber) === Number(rec.weekNumber) && Number(a.ilmiyyaHalaqaId) === Number(rec.ilmiyyaHalaqaId)
      );
      const id = existing ? existing.id : generateId();
      writeData(`data/ilmiyyaAttendances/${id}`, { ...rec, id, updatedAt: Date.now() });
    });
    syncIlmiyyaToMaghribAttendance(records);
  };
  const deleteIlmiyyaAttendance = (id: number) => {
    writeData(`data/ilmiyyaAttendances/${id}`, null);
  };

  const addMatn = (m: any) => {
    const id = generateId();
    writeData(`data/matns/${id}`, { ...m, id, updatedAt: id });
  };
  const updateMatn = (m: any) => writeData(`data/matns/${m.id}`, { ...m, updatedAt: Date.now() });
  const deleteMatn = (id: number) => writeData(`data/matns/${id}`, null);

  const addStudentBehavior = (s: any) => {
    const id = generateId();
    writeData(`data/studentBehaviors/${id}`, { ...s, id, createdAt: Date.now(), updatedAt: id });
  };
  const updateStudentBehavior = (s: any) => writeData(`data/studentBehaviors/${s.id}`, { ...s, updatedAt: Date.now() });
  const deleteStudentBehavior = (id: number) => writeData(`data/studentBehaviors/${id}`, null);

  const addSuggestion = (s: any) => {
    const id = generateId();
    writeData(`data/suggestions/${id}`, { ...s, id, createdAt: Date.now(), updatedAt: id });
  };
  const updateSuggestion = (s: any) => writeData(`data/suggestions/${s.id}`, { ...s, updatedAt: Date.now() });
  const deleteSuggestion = (id: number) => writeData(`data/suggestions/${id}`, null);

  const addTeacher = (n: string) => {
    const id = generateId();
    writeData(`data/users/${id}`, { id, name: n, role: UserRole.TEACHER, updatedAt: id });
    return id;
  };
  const updateTeacher = (u: any) => writeData(`data/users/${u.id}`, { ...u, updatedAt: Date.now() });
  const deleteTeacher = (id: number) => writeData(`data/users/${id}`, null);

  const setIsNewStudentTestActive = useCallback((a: boolean) => {
    setIsNewStudentTestActiveState(a);
    writeData('config/isNewStudentTestActive', a);
  }, [writeData]);

  const setAllowTeacherEditOldMemorized = useCallback((a: boolean) => {
    setAllowTeacherEditOldMemorizedState(a);
    writeData('config/allowTeacherEditOldMemorized', a);
  }, [writeData]);

  const setAllowTeacherEditSevenCastlesPlan = useCallback((a: boolean) => {
    setAllowTeacherEditSevenCastlesPlanState(a);
    writeData('config/allowTeacherEditSevenCastlesPlan', a);
  }, [writeData]);

  const setShowAmeerToTeachers = useCallback((show: boolean) => {
    setShowAmeerToTeachersState(show);
    writeData('config/showAmeerToTeachers', show);
  }, [writeData]);

  const setReviewFeatureConfig = useCallback((config: ReviewFeatureConfig) => {
    setReviewFeatureConfigState(config);
    try {
      localStorage.setItem('reviewFeatureConfig', JSON.stringify(config));
    } catch (e) {}
    writeData('config/reviewFeatureConfig', config);
  }, [writeData]);

  const setNewStudentTestScore = useCallback((score: number) => {
    const safe = isNaN(score) ? 100 : score;
    setNewStudentTestScoreState(safe);
    writeData('config/newStudentTestScore', safe);
  }, [writeData]);

  const setNewStudentPassingRate = useCallback((rate: number) => {
    const safe = isNaN(rate) ? 70 : rate;
    setNewStudentPassingRateState(safe);
    writeData('config/newStudentPassingRate', safe);
  }, [writeData]);

  const setNewStudentTestDeductions = useCallback((deductions: { fath: number; tashkeel: number; tajweed: number }) => {
    const safe = {
      fath: isNaN(deductions?.fath) ? 1 : deductions.fath,
      tashkeel: isNaN(deductions?.tashkeel) ? 1 : deductions.tashkeel,
      tajweed: isNaN(deductions?.tajweed) ? 0.5 : deductions.tajweed,
    };
    setNewStudentTestDeductionsState(safe);
    writeData('config/newStudentTestDeductions', safe);
  }, [writeData]);

  const addNewStudentTest = useCallback((test: Omit<NewStudentTest, 'id' | 'updatedAt'>) => {
    const id = generateId();
    const item: NewStudentTest = { ...test, id, updatedAt: id };
    writeData(`data/newStudentTests/${id}`, item);
    return id;
  }, [writeData]);

  const updateNewStudentTest = useCallback((test: NewStudentTest) => {
    writeData(`data/newStudentTests/${test.id}`, { ...test, updatedAt: Date.now() });
  }, [writeData]);

  const deleteNewStudentTest = useCallback((testId: number) => {
    writeData(`data/newStudentTests/${testId}`, null);
  }, [writeData]);

  const deleteAllNewStudentTests = useCallback(() => {
    writeData('data/newStudentTests', null);
    showToast('🗑️ تم تفريغ تقرير الطلاب الجدد وحذف جميع بيانات الاختبارات بنجاح.', 'success');
  }, [writeData, showToast]);

  const acceptNewStudent = useCallback((testId: number, halaqaId: number = 0) => {
    const currentTest = (data.newStudentTests || []).find(t => t.id === testId);
    if (!currentTest) return;

    const newStudentId = generateId();
    const existingNums = (data.students || [])
      .map(st => Number(st.studentNumber))
      .filter(n => !isNaN(n) && n > 0);
    const maxNum = existingNums.length > 0 ? Math.max(...existingNums) : 0;
    const newStudent: Student = {
      id: newStudentId,
      studentNumber: maxNum + 1,
      name: currentTest.studentName.trim(),
      halaqaId: Number(halaqaId) || 0,
      schoolStage: currentTest.grade.trim() || undefined,
      parentPhone: currentTest.parentPhone.trim() || undefined,
      isFromIbri: true,
      updatedAt: newStudentId,
    };

    writeData(`data/students/${newStudentId}`, newStudent);
    writeData(`data/newStudentTests/${testId}`, {
      ...currentTest,
      status: 'accepted',
      createdStudentId: newStudentId,
      updatedAt: Date.now(),
    });

    showToast(`✅ تم قبول الطالب "${currentTest.studentName}" وإدراجه في قائمة الطلاب بنجاح.`, 'success');
  }, [data.newStudentTests, writeData, showToast]);

  const rejectNewStudent = useCallback((testId: number) => {
    const currentTest = (data.newStudentTests || []).find(t => t.id === testId);
    if (!currentTest) return;

    if (currentTest.createdStudentId) {
      writeData(`data/students/${currentTest.createdStudentId}`, null);
    }

    writeData(`data/newStudentTests/${testId}`, {
      ...currentTest,
      status: 'rejected',
      createdStudentId: null,
      updatedAt: Date.now(),
    });

    showToast(`تم تسجيل عدم قبول الطالب "${currentTest.studentName}".`, 'info');
  }, [data.newStudentTests, writeData, showToast]);

  const handleLogout = () => { 
      setPendingSyncLogoutModalOpen(false);
      setCurrentUser(null); 
      localStorage.removeItem(CURRENT_USER_KEY);
      localStorage.removeItem(SESSION_TIMESTAMP_KEY); // مسح وقت الجلسة
      setUnevaluatedStudentsModalOpen(false); 
      setUnevaluatedModalMode('weekly');
      setUnevaluatedTestStudents([]);
      setUnevaluatedQuranStudents([]);
      setUnevaluatedMutoonStudents([]);
      setUnevaluatedSardStudents([]);
      setTeacherSessionState({
        activeView: 'evaluate',
        step: 'selectHalaqa',
        selectedWeek: null,
      });
  };

  const proceedAfterSyncCheck = () => {
    setPendingSyncLogoutModalOpen(false);
    if (currentUser?.role === UserRole.TEACHER) {
      const { activeView, step, selectedWeek } = teacherSessionState;

      // 1. إذا كان المعلم في القائمة الرئيسية أو السلوكيات أو اختبار طالب جديد أو الحلقة العلمية -> تسجيل خروج فوري
      if (activeView === 'menu' || activeView === 'behaviors' || activeView === 'newStudentTest' || activeView === 'ilmiyya') {
        handleLogout();
        return;
      }

      // 2. إذا كان في شاشة تقييم الاختبار (test): فحص طلاب حلقات الاختبار المسندة للمعلم فقط (بدون رقم أسبوع أو متون أو سرد)
      if (activeView === 'test') {
        const rawHalaqas = data.halaqas || [];
        const rawSardHalaqas = data.sardHalaqas || [];
        const isOutside = isTeacherFromOutside(currentUser.id, currentUser, rawHalaqas, rawSardHalaqas);
        const availableHalaqas = isOutside ? rawHalaqas.filter(h => h.category === 'outside') : rawHalaqas;
        const teacherTestHalaqaIds = new Set(
          availableHalaqas
            .filter(h => (h.testTeacherId !== undefined ? h.testTeacherId === currentUser.id : h.teacherId === currentUser.id))
            .map(h => h.id)
        );

        // إذا لم تكن للمعلم حلقات اختبار مسندة (معلم ضيف/اختبار عام) -> تسجيل خروج فوري
        if (teacherTestHalaqaIds.size === 0) {
          handleLogout();
          return;
        }

        const testWeek = Number(selectedWeek) > 0 ? Number(selectedWeek) : 1;
        const trimmedTestName = (testNameState || '').trim();
        const currentTestName = trimmedTestName || `اختبار أسبوع ${testWeek}`;

        const testedStudentIds = new Set(
          (data.evaluations || [])
            .filter(
              e =>
                Boolean(e.isTest) &&
                Number(e.weekNumber) === testWeek &&
                (e.testName === currentTestName || (!e.testName && !trimmedTestName))
            )
            .map(e => e.studentId)
        );

        const missingTestStudents = (data.students || [])
          .filter(s => teacherTestHalaqaIds.has(s.halaqaId) && !testedStudentIds.has(s.id))
          .sort(compareStudentsByNumber)
          .map(s => s.name);

        if (missingTestStudents.length > 0) {
          setUnevaluatedModalMode('test');
          setUnevaluatedTestStudents(missingTestStudents);
          setUnevaluatedQuranStudents([]);
          setUnevaluatedMutoonStudents([]);
          setUnevaluatedSardStudents([]);
          setUnevaluatedStudentsModalOpen(true);
        } else {
          handleLogout();
        }
        return;
      }

      // 3. إذا كان في شاشة التقييم الأسبوعي (evaluate):
      // تفعيل الرسالة فقط عندما يكون قد سجل رقم الأسبوع وانتقل للصفحة التالية بعد صفحة رقم الأسبوع
      // أما إذا لم يسجل رقم الأسبوع، أو كان في صفحة تسجيل رقم الأسبوع (selectWeek) أو الصفحة السابقة لها (selectHalaqa) فلا داعي لإظهار الرسالة التنبيهية
      if (activeView === 'evaluate') {
        if (!selectedWeek || selectedWeek <= 0 || step === 'selectHalaqa' || step === 'selectWeek') {
          handleLogout();
          return;
        }
      }

      // 4. تحديد الأسبوع المستهدف للتحقق
      const targetWeek = Number(selectedWeek) > 0 ? Number(selectedWeek) : Number(lastUsedWeek);
      if (!targetWeek || targetWeek <= 0) {
        handleLogout();
        return;
      }

      setUnevaluatedCheckedWeek(targetWeek);

      // 1. فحص طلاب حلقات المعلم في القرآن الكريم (استبعاد تقييمات الاختبار)
      const teacherHalaqaIds = (data.halaqas || []).filter(h => h.teacherId === currentUser.id).map(h => h.id);
      const teacherStudents = (data.students || []).filter(s => teacherHalaqaIds.includes(s.halaqaId));
      
      const asrAbsentIds = new Set(
        (data.maghribAttendances || [])
          .filter(m => Number(m.weekNumber) === targetWeek && m.programType === 'asr' && (m.status === MaghribAttendanceStatus.ABSENT || m.status === MaghribAttendanceStatus.EXCUSED))
          .map(m => m.studentId)
      );

      const quranEvaluatedIds = new Set(
        (data.evaluations || [])
          .filter(e => !e.isTest && Number(e.weekNumber) === targetWeek && e.subject !== 'mutoon')
          .map(e => e.studentId)
      );

      const quranAbsentIds = new Set(
        (data.evaluations || [])
          .filter(e => !e.isTest && Number(e.weekNumber) === targetWeek && e.subject !== 'mutoon' && e.attendance === AttendanceStatus.ABSENT)
          .map(e => e.studentId)
      );

      const missingQuranStudents = teacherStudents
        .filter(s => !quranEvaluatedIds.has(s.id) && !asrAbsentIds.has(s.id))
        .map(s => s.name);

      // 2. فحص طلاب المتون إذا كانت مفعلة وللطلاب المتاح لهم المتون (طلاب الأمين)
      const hasActiveMatns = (data.matns || []).some(m => m.isActive !== false);
      const mutoonEvaluatedIds = new Set(
        (data.evaluations || [])
          .filter(e => !e.isTest && Number(e.weekNumber) === targetWeek && e.subject === 'mutoon')
          .map(e => e.studentId)
      );
      const missingMutoonStudents = hasActiveMatns
        ? teacherStudents
            .filter(s => !!s.isAlAmeen && !mutoonEvaluatedIds.has(s.id) && !quranAbsentIds.has(s.id) && !asrAbsentIds.has(s.id))
            .map(s => s.name)
        : [];

      // 3. فحص طلاب السرد التابعين لحلقات السرد الخاصة بالمعلم
      const teacherSardHalaqaIds = (data.sardHalaqas || []).filter(sh => sh.teacherId === currentUser.id).map(sh => sh.id);
      const teacherSardStudents = (data.students || []).filter(s => s.sardHalaqaId && teacherSardHalaqaIds.includes(s.sardHalaqaId));
      const maghribAbsentIds = new Set(
        (data.maghribAttendances || [])
          .filter(m => Number(m.weekNumber) === targetWeek && (m.programType === 'maghrib' || !m.programType) && (m.status === MaghribAttendanceStatus.ABSENT || m.status === MaghribAttendanceStatus.EXCUSED))
          .map(m => m.studentId)
      );
      const sardEvaluatedIds = new Set(
        (data.sardEvaluations || [])
          .filter(se => Number(se.weekNumber) === targetWeek)
          .map(se => se.studentId)
      );
      const missingSardStudents = teacherSardStudents
        .filter(s => !sardEvaluatedIds.has(s.id) && !maghribAbsentIds.has(s.id))
        .map(s => s.name);
      
      if (missingQuranStudents.length > 0 || missingMutoonStudents.length > 0 || missingSardStudents.length > 0) { 
        setUnevaluatedModalMode('weekly');
        setUnevaluatedTestStudents([]);
        setUnevaluatedQuranStudents(missingQuranStudents); 
        setUnevaluatedMutoonStudents(missingMutoonStudents);
        setUnevaluatedSardStudents(missingSardStudents);
        setUnevaluatedStudentsModalOpen(true); 
      } else {
        handleLogout();
      }
    } else {
      handleLogout();
    }
  };

  const initiateLogoutCheck = () => {
    const pendingItems = readSyncQueueFromStorage().filter(item => !item.silent);
    if (pendingItems.length > 0) {
      setSyncQueue(readSyncQueueFromStorage());
      setPendingSyncLogoutModalOpen(true);
      return;
    }
    proceedAfterSyncCheck();
  };
  
  const handleLogin = (user: User) => { 
      if (!user) return;
      setCurrentUser(user); 
      localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
      localStorage.setItem(SESSION_TIMESTAMP_KEY, Date.now().toString()); // تسجيل وقت بدء الجلسة
  };

  const handleImportFullBackup = (d: FullBackupData) => {
      const normalizedStudents = assignMissingStudentNumbers(d.students || [], d.halaqas).updated;
      const db = getDb();
      if (db) {
          const toObj = (arr: any[]) => arr.reduce((acc, i) => ({ ...acc, [i.id]: i }), {});
          const cleanData = sanitizeForFirebase({
              users: toObj(d.users || []),
              halaqas: toObj(d.halaqas || []),
              sardHalaqas: toObj(d.sardHalaqas || []),
              ilmiyyaHalaqas: toObj(d.ilmiyyaHalaqas || []),
              students: toObj(normalizedStudents),
              evaluations: toObj(d.evaluations || []),
              sardEvaluations: toObj(d.sardEvaluations || []),
              ilmiyyaAttendances: toObj(d.ilmiyyaAttendances || []),
              maghribAttendances: toObj(d.maghribAttendances || []),
              suggestions: toObj(d.suggestions || []),
              studentBehaviors: toObj(d.studentBehaviors || []),
              matns: toObj(d.matns || []),
              newStudentTests: toObj(d.newStudentTests || [])
          });
          db.ref('data').set(cleanData);
          db.ref('config').set(sanitizeForFirebase({
              appName: d.appName, customLogo: d.customLogo, supervisorPassword: d.supervisorPassword, maghribPassword: d.maghribPassword, teacherIbriPassword: d.teacherIbriPassword, teacherOutsidePassword: d.teacherOutsidePassword, hijriAdjustments: d.hijriAdjustments, isTestActive: d.isTestActive, testScore: d.testScore, testName: d.testName, lastUsedWeek: d.lastUsedWeek, showAmeerToTeachers: d.showAmeerToTeachers ?? false, allowTeacherEditOldMemorized: d.allowTeacherEditOldMemorized ?? false, allowTeacherEditSevenCastlesPlan: d.allowTeacherEditSevenCastlesPlan ?? false
          }));
      }
      setData({ users: d.users, halaqas: d.halaqas, sardHalaqas: d.sardHalaqas || [], ilmiyyaHalaqas: d.ilmiyyaHalaqas || [], students: normalizedStudents, evaluations: d.evaluations, sardEvaluations: d.sardEvaluations || [], ilmiyyaAttendances: d.ilmiyyaAttendances || [], maghribAttendances: d.maghribAttendances || [], suggestions: d.suggestions || [], studentBehaviors: d.studentBehaviors || [], matns: d.matns || [], newStudentTests: d.newStudentTests || [] });
      if(d.appName) setAppNameState(d.appName);
      if(d.customLogo !== undefined) setCustomLogoState(d.customLogo);
      if(d.supervisorPassword) setSupervisorPasswordState(d.supervisorPassword);
      if(d.maghribPassword) setMaghribPasswordState(d.maghribPassword);
      if(d.teacherIbriPassword) setTeacherIbriPasswordState(d.teacherIbriPassword);
      if(d.teacherOutsidePassword) setTeacherOutsidePasswordState(d.teacherOutsidePassword);
      if(d.hijriAdjustments) setHijriAdjustmentsState(d.hijriAdjustments);
      if(d.isTestActive !== undefined) setIsTestActiveState(d.isTestActive);
      if(d.testScore !== undefined) setTestScoreState(d.testScore);
      if(d.testName !== undefined) setTestNameState(d.testName);
      if(d.testDeductions !== undefined) setTestDeductionsState(d.testDeductions);
      if(d.lastUsedWeek !== undefined) setLastUsedWeekState(d.lastUsedWeek);
      if(d.showAmeerToTeachers !== undefined) setShowAmeerToTeachersState(d.showAmeerToTeachers);
      if(d.allowTeacherEditOldMemorized !== undefined) setAllowTeacherEditOldMemorizedState(d.allowTeacherEditOldMemorized);
      if(d.allowTeacherEditSevenCastlesPlan !== undefined) setAllowTeacherEditSevenCastlesPlanState(d.allowTeacherEditSevenCastlesPlan);
  };

  // وظيفة لتحديث التعديل لشهر معين
  const setHijriAdjustment = (month: number, year: number, offset: number) => {
      const key = `${month}-${year}`;
      const newAdjustments = { ...hijriAdjustments };
      if (offset === 0) {
          delete newAdjustments[key];
      } else {
          newAdjustments[key] = offset;
      }
      setHijriAdjustmentsState(newAdjustments);
      writeData('config/hijriAdjustments', newAdjustments);
  };

  const setAppName = useCallback((n: string) => { setAppNameState(n); writeData('config/appName', n); }, []);
  const setCustomLogo = useCallback((l: string | null) => { setCustomLogoState(l); writeData('config/customLogo', l); }, []);
  const setSupervisorPassword = useCallback((p: string) => { setSupervisorPasswordState(p); writeData('config/supervisorPassword', p); }, []);
  const setMaghribPassword = useCallback((p: string) => { setMaghribPasswordState(p); writeData('config/maghribPassword', p); }, []);
  const setTeacherIbriPassword = useCallback((p: string) => { setTeacherIbriPasswordState(p); writeData('config/teacherIbriPassword', p); }, []);
  const setTeacherOutsidePassword = useCallback((p: string) => { setTeacherOutsidePasswordState(p); writeData('config/teacherOutsidePassword', p); }, []);
  const setLastUsedWeek = useCallback((w: number | null) => {
    setLastUsedWeekState(w);
    if (w !== null) {
      writeData('config/lastUsedWeek', w);
    }
  }, []);
  const setIsTestActive = useCallback((a: boolean) => { setIsTestActiveState(a); writeData('config/isTestActive', a); }, []);
  const setTestScore = useCallback((s: number) => { const safe = isNaN(s) ? 100 : s; setTestScoreState(safe); writeData('config/testScore', safe); }, [writeData]);
  const setTestName = useCallback((s: string) => { setTestNameState(s); writeData('config/testName', s); }, [writeData]);
  const setTestDeductions = useCallback((d: { fath: number; tashkeel: number; tajweed: number; passageChange?: number }) => {
    const safe = {
      fath: isNaN(d?.fath) ? 1 : d.fath,
      tashkeel: isNaN(d?.tashkeel) ? 1 : d.tashkeel,
      tajweed: isNaN(d?.tajweed) ? 0.5 : d.tajweed,
      passageChange: isNaN(d?.passageChange as number) ? 2 : (d.passageChange ?? 2),
    };
    setTestDeductionsState(safe);
    writeData('config/testDeductions', safe);
  }, [writeData]);
  const setParentReportsEnabled = useCallback((enabled: boolean) => {
    setParentReportsEnabledState(enabled);
    writeData('config/parentReportsEnabled', enabled);
  }, [writeData]);
  const navigateSupervisor = useCallback((req: Omit<SupervisorNavRequest, 'nonce'>) => {
    setSupervisorNavRequest({ ...req, nonce: Date.now() });
  }, []);
  const markNotificationsRead = useCallback((keys: string | string[]) => {
    const arr = Array.isArray(keys) ? keys : [keys];
    if (arr.length === 0) return;
    setSupervisorReadNotifications(prev => {
      const nextSet = new Set(prev);
      let changed = false;
      arr.forEach(k => {
        if (k && !nextSet.has(k)) {
          nextSet.add(k);
          changed = true;
        }
      });
      if (!changed) return prev;
      const nextArr = Array.from(nextSet);
      try { localStorage.setItem('supervisorReadNotifications_v1', JSON.stringify(nextArr)); } catch (_) {}
      writeData('config/supervisorReadNotifications', nextArr);
      return nextArr;
    });
  }, [writeData]);
  const markNotificationUnread = useCallback((key: string) => {
    if (!key) return;
    setSupervisorReadNotifications(prev => {
      if (!prev.includes(key)) return prev;
      const nextArr = prev.filter(k => k !== key);
      try { localStorage.setItem('supervisorReadNotifications_v1', JSON.stringify(nextArr)); } catch (_) {}
      writeData('config/supervisorReadNotifications', nextArr);
      return nextArr;
    });
  }, [writeData]);
  const toggleDarkMode = useCallback(() => setDarkMode(prev => !prev), []);
  const setColorMap = useCallback((map: Record<string, string>) => { setColorMapState(map); safeLocalStorage.setItem('testReportColorMap', JSON.stringify(map)); }, []);
  const setSaveColors = useCallback((save: boolean) => { setSaveColorsState(save); safeLocalStorage.setItem('testReportSaveColors', JSON.stringify(save)); }, []);
  const setRankColors = useCallback((colors: Record<string, string>) => { setRankColorsState(colors); safeLocalStorage.setItem('testReportRankColors', JSON.stringify(colors)); }, []);
  const setManualRanks = useCallback((ranks: Record<string, number>) => { setManualRanksState(ranks); safeLocalStorage.setItem('testReportManualRanks', JSON.stringify(ranks)); }, []);
  const setCertificateConfig = useCallback((config: any) => { setCertificateConfigState(config); safeLocalStorage.setLargeJson(CERTIFICATE_CONFIG_KEY, config); }, []);
  const setCardConfig = useCallback((config: any) => { setCardConfigState(config); safeLocalStorage.setLargeJson(CARD_CONFIG_KEY, config); }, []);

  const syncSettingsToCloud = useCallback(() => {
      writeData('config/colorMap', colorMap);
      writeData('config/saveColors', saveColors);
      writeData('config/rankColors', rankColors);
      writeData('config/manualRanks', manualRanks);
      writeData('config/certificateConfig', certificateConfig);
      writeData('config/cardConfig', cardConfig);
      showToast('تم حفظ التنسيقات سحابيا بنجاح', 'success');
  }, [colorMap, saveColors, rankColors, manualRanks, certificateConfig, cardConfig, showToast]);

  const resetCloudSettings = useCallback(() => {
      writeData('config/colorMap', null);
      writeData('config/saveColors', null);
      writeData('config/rankColors', null);
      writeData('config/manualRanks', null);
      writeData('config/certificateConfig', null);
      writeData('config/cardConfig', null);
      
      setColorMapState({});
      setSaveColorsState(false);
      setRankColorsState({});
      setManualRanksState({});
      setCertificateConfigState(null);
      setCardConfigState(null);
      
      showToast('تم استعادة التنسيق الافتراضي', 'success');
  }, [showToast]);

  const deleteAllEvaluations = useCallback(async () => { 
      writeData('data/evaluations', null); 
      writeData('data/maghribAttendances', null); 
      writeData('data/sardEvaluations', null);
  }, []);

  const deleteAllSuggestions = useCallback(() => {
      writeData('data/suggestions', null);
  }, []);

  const deleteAllStudentBehaviors = useCallback(() => {
      writeData('data/studentBehaviors', null);
  }, []);

  const deleteAllData = useCallback(async () => {
      const supervisor = (data.users || []).find(u => u.role === UserRole.SUPERVISOR) || INITIAL_USERS[0];
      writeData('data', { users: { [supervisor.id]: supervisor } });
      writeData('config', { 
          appName: DEFAULT_APP_NAME, 
          supervisorPassword: '123', 
          maghribPassword: '123', 
          teacherIbriPassword: 'Ibri123',
          teacherOutsidePassword: 'Ameen123',
          customLogo: null,
          hijriAdjustments: {},
          isTestActive: false,
          testScore: 0,
          testName: '',
          showAmeerToTeachers: false
      });
  }, [data.users]);

  const contextValue = useMemo(() => ({
    users: data.users || [], students: data.students || [], halaqas: data.halaqas || [], sardHalaqas: data.sardHalaqas || [], ilmiyyaHalaqas: data.ilmiyyaHalaqas || [], evaluations: data.evaluations || [], sardEvaluations: data.sardEvaluations || [], ilmiyyaAttendances: data.ilmiyyaAttendances || [], maghribAttendances: data.maghribAttendances || [], suggestions: data.suggestions || [], studentBehaviors: data.studentBehaviors || [], matns: data.matns || [], newStudentTests: data.newStudentTests || [],
    addEvaluation, updateEvaluation, deleteEvaluation,
    addSardEvaluation, updateSardEvaluation, deleteSardEvaluation, deleteAllSardEvaluations,
    addMaghribAttendance, deleteMaghribAttendance, addStudent, updateStudent, deleteStudent, resetAllStudentsLevelToAuto, consolidateMemorizedPagesForNewTerm, reorderStudentNumbersByHalaqa, assignStudentToSardHalaqa, assignStudentToIlmiyyaHalaqa,
    addHalaqa, updateHalaqa, deleteHalaqa, assignTeacherToHalaqa,
    addSardHalaqa, updateSardHalaqa, deleteSardHalaqa, assignTeacherToSardHalaqa,
    addIlmiyyaHalaqa, updateIlmiyyaHalaqa, deleteIlmiyyaHalaqa, assignTeachersToIlmiyyaHalaqa, saveIlmiyyaAttendances, deleteIlmiyyaAttendance,
    addSuggestion, updateSuggestion, deleteSuggestion, addMatn, updateMatn, deleteMatn,
    addStudentBehavior, updateStudentBehavior, deleteStudentBehavior, deleteAllStudentBehaviors,
    deleteAllSuggestions,
    deleteAllEvaluations,
    deleteAllData,
    loadMockData: () => {},
    customLogo, setCustomLogo,
    addTeacher, updateTeacher, deleteTeacher, importFullBackup: handleImportFullBackup,
    supervisorPassword, setSupervisorPassword,
    maghribPassword, setMaghribPassword,
    teacherIbriPassword, setTeacherIbriPassword,
    teacherOutsidePassword, setTeacherOutsidePassword,
    logout: handleLogout, isLoading, isLoadingFirebase, latestWeek: 0, lastUsedWeek, setLastUsedWeek,
    isTestActive: isTestActiveState, setIsTestActive,
    testScore: testScoreState, setTestScore,
    testName: testNameState, setTestName,
    testDeductions: testDeductionsState, setTestDeductions,
    isNewStudentTestActive: isNewStudentTestActiveState, setIsNewStudentTestActive,
    allowTeacherEditOldMemorized: allowTeacherEditOldMemorizedState, setAllowTeacherEditOldMemorized,
    allowTeacherEditSevenCastlesPlan: allowTeacherEditSevenCastlesPlanState, setAllowTeacherEditSevenCastlesPlan,
    showAmeerToTeachers: showAmeerToTeachersState, setShowAmeerToTeachers,
    reviewFeatureConfig: reviewFeatureConfigState, setReviewFeatureConfig,
    newStudentTestScore: newStudentTestScoreState, setNewStudentTestScore,
    newStudentPassingRate: newStudentPassingRateState, setNewStudentPassingRate,
    newStudentTestDeductions: newStudentTestDeductionsState, setNewStudentTestDeductions,
    addNewStudentTest, updateNewStudentTest, deleteNewStudentTest, deleteAllNewStudentTests, acceptNewStudent, rejectNewStudent,
    initiateLogoutCheck, appName, setAppName,
    darkMode, toggleDarkMode, 
    firebaseConnectionStatus, firebaseConfig: firebaseConfigState, setFirebaseConfig: setFirebaseConfigState,
    isDistributable, isPublishedConnected, currentUser, showToast,
    hijriAdjustments, setHijriAdjustment,
    colorMap, setColorMap,
    saveColors, setSaveColors,
    rankColors, setRankColors,
    manualRanks, setManualRanks,
    certificateConfig, setCertificateConfig,
    cardConfig, setCardConfig,
    testsSummaryFilteredData, setTestsSummaryFilteredData,
    syncSettingsToCloud,
    resetCloudSettings,
    teacherSessionState,
    setTeacherSessionState,
    parentReportsEnabled: parentReportsEnabledState,
    setParentReportsEnabled,
    supervisorNavRequest,
    navigateSupervisor,
    supervisorReadNotifications,
    markNotificationsRead,
    markNotificationUnread
  }), [
    data, addEvaluation, updateEvaluation, deleteEvaluation, addSardEvaluation, updateSardEvaluation, deleteSardEvaluation, deleteAllSardEvaluations, addMaghribAttendance, deleteMaghribAttendance, addStudent, updateStudent, deleteStudent, resetAllStudentsLevelToAuto, consolidateMemorizedPagesForNewTerm, reorderStudentNumbersByHalaqa, assignStudentToSardHalaqa,
    addHalaqa, updateHalaqa, deleteHalaqa, assignTeacherToHalaqa, addSardHalaqa, updateSardHalaqa, deleteSardHalaqa, assignTeacherToSardHalaqa,
    addIlmiyyaHalaqa, updateIlmiyyaHalaqa, deleteIlmiyyaHalaqa, assignTeachersToIlmiyyaHalaqa, saveIlmiyyaAttendances, deleteIlmiyyaAttendance, assignStudentToIlmiyyaHalaqa,
    addSuggestion, updateSuggestion, deleteSuggestion, deleteAllSuggestions, deleteAllEvaluations, deleteAllData,
    addStudentBehavior, updateStudentBehavior, deleteStudentBehavior, deleteAllStudentBehaviors,
    customLogo, setCustomLogo, addTeacher, updateTeacher, deleteTeacher, handleImportFullBackup,
    supervisorPassword, setSupervisorPassword, maghribPassword, setMaghribPassword, teacherIbriPassword, setTeacherIbriPassword, teacherOutsidePassword, setTeacherOutsidePassword,
    handleLogout, isLoading, isLoadingFirebase, lastUsedWeek, setLastUsedWeek,
    isTestActiveState, setIsTestActive, testScoreState, setTestScore, testNameState, setTestName, testDeductionsState, setTestDeductions,
    isNewStudentTestActiveState, setIsNewStudentTestActive, allowTeacherEditOldMemorizedState, setAllowTeacherEditOldMemorized, allowTeacherEditSevenCastlesPlanState, setAllowTeacherEditSevenCastlesPlan, showAmeerToTeachersState, setShowAmeerToTeachers, reviewFeatureConfigState, setReviewFeatureConfig, newStudentTestScoreState, setNewStudentTestScore, newStudentPassingRateState, setNewStudentPassingRate, newStudentTestDeductionsState, setNewStudentTestDeductions,
    addNewStudentTest, updateNewStudentTest, deleteNewStudentTest, deleteAllNewStudentTests, acceptNewStudent, rejectNewStudent,
    initiateLogoutCheck, appName, setAppName, darkMode, toggleDarkMode,
    firebaseConnectionStatus, firebaseConfigState, setFirebaseConfigState,
    isDistributable, isPublishedConnected, currentUser, showToast,
    hijriAdjustments, setHijriAdjustment, colorMap, setColorMap,
    saveColors, setSaveColors, rankColors, setRankColors,
    manualRanks, setManualRanks, certificateConfig, setCertificateConfig,
    cardConfig, setCardConfig,
    testsSummaryFilteredData, setTestsSummaryFilteredData,
    syncSettingsToCloud, resetCloudSettings,
    teacherSessionState, setTeacherSessionState,
    parentReportsEnabledState, setParentReportsEnabled,
    supervisorNavRequest, navigateSupervisor,
    supervisorReadNotifications, markNotificationsRead, markNotificationUnread
  ]);

  if (studentTasksRoute?.active) {
    return (
      <AppContext.Provider value={contextValue}>
        <div className={`min-h-screen min-h-[100dvh] w-full flex-1 transition-colors duration-300 flex flex-col ${darkMode ? 'bg-[#121212] text-white' : 'bg-[#F9F7F2] text-gray-900'}`}>
          <PwaUpdater />
          <StudentSevenCastlesRouteView route={studentTasksRoute} />
        </div>
      </AppContext.Provider>
    );
  }

  if (parentPortalPhone) {
    return (
      <AppContext.Provider value={contextValue}>
        <div className={`min-h-screen min-h-[100dvh] w-full flex-1 transition-colors duration-300 flex flex-col ${darkMode ? 'bg-slate-950 text-white' : 'bg-slate-50 text-gray-900'}`}>
          <PwaUpdater />
          <ParentPortal 
            parentPhone={parentPortalPhone} 
            onExit={() => {
              setParentPortalPhone(null);
              try {
                const cleanUrl = window.location.origin + window.location.pathname;
                window.history.replaceState({}, '', cleanUrl);
              } catch (_) {}
            }} 
          />
        </div>
      </AppContext.Provider>
    );
  }

  return (
    <AppContext.Provider value={contextValue}>

      <div className={`min-h-screen min-h-[100dvh] w-full flex-1 transition-colors duration-300 flex flex-col ${darkMode ? 'bg-slate-950 text-white' : 'bg-green-50 text-gray-900'}`}>
          <PwaUpdater />
          {/* حاوية رسائل التنبيه */}
              <div className="fixed top-6 left-1/2 -translate-x-1/2 z-[10001] flex flex-col gap-3 w-full max-w-sm px-4 pointer-events-none">
                  {toasts.map(toast => (
                <div key={toast.id} className={`pointer-events-auto p-4 rounded-2xl shadow-2xl text-center font-extrabold text-white animate-fade-in border-b-4 ${toast.type === 'success' ? 'bg-green-600 border-green-800' : toast.type === 'error' ? 'bg-red-600 border-red-800' : 'bg-blue-600 border-blue-800'}`}>
                  {toast.message}
                </div>
              ))}
          </div>

          {isDistributable && !firebaseConfigState && !isPublishedConnected && <FirebaseSetupWizard onConfigSave={setFirebaseConfigState} />}
          {!currentUser ? <LoginScreen onLogin={handleLogin} /> : (
            currentUser.role === UserRole.SUPERVISOR ? (
                <>
                <Header user={currentUser} onShowHelp={() => setShowHelpModal(true)} onInitiateLogoutCheck={initiateLogoutCheck} onShowMobileInstallModal={() => setShowMobileInstallModal(true)} onShowChangePassword={() => setShowChangePasswordModal(true)} />
                <main className="px-2 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8 flex-1 pb-16 w-full max-w-full overflow-x-hidden"><SupervisorDashboard /></main>
                </>
            ) : currentUser.role === UserRole.MAGHRIB_ADMIN ? (
                <MaghribDashboard />
            ) : (
                <>
                <Header user={currentUser} onShowHelp={() => setShowHelpModal(true)} onInitiateLogoutCheck={initiateLogoutCheck} onShowMobileInstallModal={() => setShowMobileInstallModal(true)} onShowChangePassword={() => setShowChangePasswordModal(true)} />
                <main className="px-2 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8 flex-1 pb-16 w-full max-w-full overflow-x-hidden"><TeacherDashboard teacherId={currentUser.id} /></main>
                </>
            )
          )}
          {showHelpModal && <HelpModal onClose={() => setShowHelpModal(false)} />}
          {showMobileInstallModal && <MobileInstallModal onClose={() => setShowMobileInstallModal(false)} />}
          {showChangePasswordModal && (
            <ChangePasswordModal onClose={() => setShowChangePasswordModal(false)} supervisorPassword={supervisorPassword} setSupervisorPassword={(p) => { setSupervisorPasswordState(p); writeData('config/supervisorPassword', p); }} />
          )}
          {unevaluatedStudentsModalOpen && (
            <UnevaluatedStudentsWarningModal 
              mode={unevaluatedModalMode}
              testName={testNameState?.trim() || undefined}
              testStudentNames={unevaluatedTestStudents}
              quranStudentNames={unevaluatedQuranStudents} 
              mutoonStudentNames={unevaluatedMutoonStudents} 
              sardStudentNames={unevaluatedSardStudents}
              weekNumber={unevaluatedCheckedWeek} 
              onConfirmLogout={handleLogout} 
              onCancel={() => setUnevaluatedStudentsModalOpen(false)} 
            />
          )}
          {pendingSyncLogoutModalOpen && (
            <PendingSyncLogoutModal
              pendingCount={syncQueue.filter(item => !item.silent).length}
              onRetrySync={processSyncQueue}
              onConfirmLogout={proceedAfterSyncCheck}
              onCancel={() => setPendingSyncLogoutModalOpen(false)}
            />
          )}
      </div>
    </AppContext.Provider>
  );
};

export default App;
