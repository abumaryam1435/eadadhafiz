export enum UserRole {
  SUPERVISOR = "supervisor",
  TEACHER = "teacher",
  MAGHRIB_ADMIN = "maghrib_admin",
}

export enum AttendanceStatus {
  PRESENT = "present",
  ABSENT = "absent",
  LATE = "late",
  UNPREPARED = "unprepared",
}

export enum MaghribAttendanceStatus {
  ABSENT = "maghrib_absent",
  EXCUSED = "maghrib_excused",
  LATE = "maghrib_late",
}

export enum AbsenceReason {
  WITH_EXCUSE = "with_excuse",
  WITHOUT_EXCUSE = "without_excuse",
}

export enum EvaluationType {
  MEMORIZATION = "memorization",
  REVIEW = "review",
  SARD = "sard",
  DID_NOT_MEMORIZE = "did_not_memorize",
}

export enum PerformanceLevel {
  EXCELLENT = "excellent",
  ONE_ERROR = "one_error",
  TWO_ERRORS = "two_errors",
  THREE_ERRORS = "3 أخطاء",
  FOUR_ERRORS = "4 أخطاء",
  FIVE_ERRORS = "5 أخطاء",
  MORE_THAN_FIVE_ERRORS = "more_than_five_errors",
}

export enum PeriodicReviewStatus {
  COMMITTED = "committed",
  NOT_COMMITTED = "not_committed",
  NOT_ASSIGNED = "not_assigned",
}

export interface User {
  id: number;
  name: string;
  role: UserRole;
  updatedAt?: number;
  canViewBehaviors?: boolean;
  behaviorsPassword?: string;
  category?: 'ibri' | 'outside'; // جامع عبري أو خارج جامع عبري
}

export interface Halaqa {
  id: number;
  name: string;
  teacherId: number;
  testTeacherId?: number;
  updatedAt?: number;
  ameerStudentId?: number; // أمير الحلقة
  deputyAmeerStudentId?: number; // نائب أمير الحلقة
  category?: 'ibri' | 'outside'; // جامع عبري أو خارج جامع عبري
}

export interface StudentSevenCastlesPlanConfig {
  dailyAmount: string;
  sevenCastlesStartMode: 'juz' | 'page';
  juzNumber: number;
  startPage: number;
  isSevenCastlesDescending: boolean;
  updatedByTeacherId?: number;
  updatedByTeacherName?: string;
  updatedByRole?: 'teacher' | 'supervisor';
  updatedAt?: number;
}

export interface Student {
  id: number;
  studentNumber?: number; // رقم الطالب الثابت
  name: string;
  halaqaId: number;
  sardHalaqaId?: number; // حلقة السرد
  ilmiyyaHalaqaId?: number; // الحلقة العلمية (خاصة بطلاب الأمين)
  schoolStage?: string;
  parentPhone?: string; // هاتف ولي الأمر
  manualStudentLevel?: string;
  oldMemorizedPages?: string;
  updatedAt?: number;
  isAlAmeen?: boolean;
  isFromIbri?: boolean;
  useManualData?: boolean;
  manualSurahs?: string[];
  manualParts?: (number | string)[];
  manualSavedParts?: (number | string)[];
  manualLevel?: string;
  studentLevel?: string;
  sevenCastlesPlanConfig?: StudentSevenCastlesPlanConfig | null;
}

export interface IlmiyyaHalaqa {
  id: number;
  name: string;
  teacherId?: number; // المعلم الرئيسي
  teacherIds?: number[]; // قائمة المعلمين المكلفين (للمناوبة)
  category?: 'ibri' | 'outside' | 'shared';
  updatedAt?: number;
}

export interface IlmiyyaAttendance {
  id: number;
  studentId: number;
  ilmiyyaHalaqaId: number;
  teacherId?: number;
  weekNumber: number;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  absenceReason?: AbsenceReason;
  notes?: string;
  updatedAt: number;
}

export interface SardHalaqa {
  id: number;
  name: string;
  teacherId: number;
  category?: 'ibri' | 'outside';
  updatedAt?: number;
  ameerStudentId?: number; // أمير حلقة السرد
  deputyAmeerStudentId?: number; // نائب أمير حلقة السرد
}

export interface SardPageRange {
  fromPage: number;
  toPage: number;
}

export interface SardEvaluation {
  id: number;
  studentId: number;
  sardHalaqaId?: number;
  teacherId?: number;
  weekNumber?: number;
  date: string; // YYYY-MM-DD
  attendance?: AttendanceStatus;
  absenceReason?: AbsenceReason;
  activityName?: string; // اسم النشاط عند عدم وجود سرد قرآني (مثل: إيمانيات، حلقة متنوعة)
  juzList: number[]; // الأجزاء المختارة مثل [1, 2]
  pageRanges: SardPageRange[]; // نطاقات الصفحات
  surahs?: string[]; // السور المسردة (إن وجدت)
  pagesCount: number; // إجمالي عدد الصفحات المسردة
  hesitationErrors: number; // التشكيل (والتردد)
  fathErrors: number; // الفتح واللحن الجلي
  tajweedErrors: number; // التجويد واللحن الخفي
  totalErrors: number; // إجمالي الأخطاء
  grade: string; // التقدير (ممتاز مع الشرف | ممتاز | جيد جداً | ضعيف)
  performance?: string; // أداء إضافي إن وجد
  notes?: string;
  updatedAt: number;
}

export interface Evaluation {
  subject?: 'quran' | 'mutoon';
  linesCount?: number;
  matns?: string[];
  fromLine?: string | number;
  toLine?: string | number;
  id: number;
  studentId: number;
  halaqaId: number;
  teacherId?: number;
  weekNumber: number;
  attendance: AttendanceStatus;
  absenceReason?: AbsenceReason;
  evaluationType?: EvaluationType;
  pages?: number;
  fromAyah?: string | number;
  toAyah?: string | number;
  surahs?: string[];
  newMemorizedPages?: number[];
  evalFathErrors?: number;
  evalTashkeelErrors?: number;
  evalTajweedErrors?: number;
  performance?: PerformanceLevel;
  periodicReview?: PeriodicReviewStatus;
  notes?: string;
  evaluationDate?: string; // تاريخ التلقائي
  isTest?: boolean;
  testName?: string;
  testFathErrors?: number;
  testTashkeelErrors?: number;
  testTajweedErrors?: number;
  testPassageChanges?: number;
  testTotalScore?: number;
  testMaxScore?: number;
  testPassagesDetails?: TestPassageGrade[];
  evalStatus?: string;
  updatedAt: number;
}

export interface TestPassageGrade {
  passageNumber: number;
  fath: number;
  tashkeel: number;
  tajweed: number;
  notMemorized: boolean;
  completed: boolean;
  score: number;
  maxScore: number;
}

export interface MaghribAttendance {
  id: number;
  studentId: number;
  weekNumber: number;
  status: MaghribAttendanceStatus;
  date?: string; // تاريخ يدوي/تلقائي
  time?: string; // وقت يدوي/تلقائي
  programType?: "maghrib" | "asr";
  updatedAt: number;
}

export interface DeletedItem {
  id: number;
  type: "student" | "halaqa" | "user" | "evaluation";
  timestamp: number;
}

export interface Suggestion {
  id: number;
  teacherId: number;
  teacherName: string;
  type: 'text' | 'voice';
  content?: string;
  audioUrl?: string; // Base64 audio string
  attachments?: { name: string; type: string; data: string }[]; // Base64 attachments
  createdAt: number;
  updatedAt?: number;
  reviewed?: boolean;
  teacherReadBy?: number[];
}

export interface StudentBehavior {
  id: number;
  studentId: number;
  studentName: string;
  teacherId: number;
  teacherName: string;
  content: string;
  createdAt: number;
  updatedAt?: number;
  reviewed?: boolean;
  teacherReadBy?: number[];
}

export interface Matn {
  id: number;
  name: string;
  linesCount: number;
  linesText?: string;
  verses?: string[];
  isActive?: boolean; // تفعيل/إلغاء تفعيل المتن في التقييم
  updatedAt?: number;
}

export interface TestDeductions {
  fath: number;
  tashkeel: number;
  tajweed: number;
  passageChange?: number;
}

export interface NewStudentTest {
  id: number;
  studentName: string; // الاسم
  grade: string; // الصف / المرحلة الدراسية
  parentPhone: string; // رقم ولي الأمر
  teacherId: number; // المعلم المختبر
  teacherName?: string;
  testDate: string; // تاريخ الاختبار
  surahs?: string[]; // السور التي اختبر فيها
  pages?: number[]; // الصفحات
  fathErrors: number; // أخطاء الفتح
  tashkeelErrors: number; // أخطاء التشكيل
  tajweedErrors: number; // أخطاء التجويد
  score: number; // الدرجة المحصلة
  maxScore: number; // الدرجة الكلية للاختبار
  percentage: number; // النسبة المئوية
  passingRate: number; // نسبة القبول المحددة
  isPassed: boolean; // هل حقق نسبة القبول
  status: 'pending' | 'accepted' | 'rejected'; // حالة القبول
  createdStudentId?: number; // معرف الطالب بعد إدراجه في الطلاب
  notes?: string; // ملاحظات وتوصيات
  updatedAt?: number;
}

export interface FullBackupData {
  users: User[];
  halaqas: Halaqa[];
  students: Student[];
  evaluations: Evaluation[];
  sardHalaqas?: SardHalaqa[];
  sardEvaluations?: SardEvaluation[];
  ilmiyyaHalaqas?: IlmiyyaHalaqa[];
  ilmiyyaAttendances?: IlmiyyaAttendance[];
  maghribAttendances?: MaghribAttendance[];
  deletedItems?: DeletedItem[];
  suggestions?: Suggestion[];
  studentBehaviors?: StudentBehavior[];
  matns?: Matn[];
  newStudentTests?: NewStudentTest[];
  customLogo: string | null;
  supervisorPassword?: string;
  maghribPassword?: string;
  teacherIbriPassword?: string;
  teacherOutsidePassword?: string;
  appName?: string;
  firebaseConfig?: any;
  configUpdatedAt?: number;
  isTestActive?: boolean;
  testScore?: number;
  testName?: string;
  testDeductions?: TestDeductions;
  isNewStudentTestActive?: boolean;
  newStudentTestScore?: number;
  newStudentPassingRate?: number;
  newStudentTestDeductions?: TestDeductions;
  allowTeacherEditOldMemorized?: boolean;
  allowTeacherEditSevenCastlesPlan?: boolean;
  lastUsedWeek?: number | null;
  isDistributable?: boolean;
  isPublishedConnected?: boolean;
  hijriAdjustments?: Record<string, number>;
  colorMap?: Record<string, string>;
  saveColors?: boolean;
  reportVisibleColumns?: string[];
  testReportVisibleColumns?: string[];
  rankColors?: Record<string, string>;
  manualRanks?: Record<string, number>;
  certificateConfig?: any;
  cardConfig?: any;
  showAmeerToTeachers?: boolean;
  reviewFeatureConfig?: ReviewFeatureConfig;
  parentReportsEnabled?: boolean;
}

export interface TeacherReviewPermission {
  enabled?: boolean;
  allStudents: boolean;
  studentIds?: number[];
}

export interface ReviewFeatureConfig {
  enabled: boolean;
  teachers?: Record<string | number, TeacherReviewPermission>;
}

export interface DocumentCategory {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  description?: string;
  createdAt: number;
}

export interface SupervisorDocument {
  id: string;
  title: string;
  categoryId: string;
  categoryName?: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  createdAt: number;
  updatedAt?: number;
  notes?: string;
  thumbnail?: string;
  blobKey: string;
  storageUrl?: string;
}

export type ScoreFilterMode = 
  | 'all'
  | 'gte'
  | 'gt'
  | 'lte'
  | 'lt'
  | 'between'
  | 'eq'
  | 'passed'
  | 'failed'
  | 'excellent'
  | 'very_good'
  | 'good'
  | 'no_score';

export interface ScoreFilterConfig {
  mode: ScoreFilterMode;
  val1?: number | string;
  val2?: number | string;
  targetTest?: string;
}


