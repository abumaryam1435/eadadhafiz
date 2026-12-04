import React, { useState, useEffect, useContext, useMemo } from 'react';
import { AppContext } from '../App';
import { Student, UserRole } from '../types';
import { getMemorizedPagesData, calculateStudentLevel, getCompletedJuzs, normalizeStudentLevel } from '../utils/pageUtils';
import { formatAndCountJuzs, toEnglishDigits, formatRtlRange, toArabicDigits } from '../utils/juzUtils';
import { surahNames, surahPagesMap, pageSurahsMap, getJuzPages, countQuranPages } from '../utils/quranData';
import Modal from './Modal';
import { DailyAmount } from '../seven-castles/types';
import {
  compressPagesToRanges,
  expandOldMemorizationRanges,
  suggestSmartDefaultPlanStart,
} from '../seven-castles/sevenCastlesGenerator';
import {
  StudentSevenCastlesConfig,
  StudentSevenCastlesConfigForm,
  getNearestDateForWeekday,
} from '../seven-castles/SevenCastlesFormControls';

const ALLOWED_TEACHER_DAILY_AMOUNTS = new Set<string>([
  DailyAmount.QUARTER_PAGE,
  DailyAmount.HALF_PAGE,
  DailyAmount.ONE_PAGE,
  DailyAmount.TWO_PAGES,
  DailyAmount.JUZ_PER_PLAN,
]);

const TEACHER_DAILY_AMOUNT_SHORT_LABELS: Record<string, string> = {
  [DailyAmount.QUARTER_PAGE]: 'ربع صفحة',
  [DailyAmount.HALF_PAGE]: 'نصف صفحة',
  [DailyAmount.ONE_PAGE]: 'صفحة واحدة',
  [DailyAmount.TWO_PAGES]: 'صفحتان',
  [DailyAmount.JUZ_PER_PLAN]: 'جزء لكل خطة',
};

interface StudentProgressInfoProps {
  student: Student;
  subject?: string;
}

interface PageRangeInput {
  start: string;
  end: string;
}

type EditorTab = 'ranges' | 'juzs' | 'surahs';

export const StudentProgressInfo: React.FC<StudentProgressInfoProps> = ({ student, subject }) => {
  const context = useContext(AppContext);
  const { 
    evaluations = [], 
    matns = [], 
    allowTeacherEditOldMemorized = false,
    allowTeacherEditSevenCastlesPlan = false,
    currentUser,
    updateStudent, 
    showToast 
  } = context || {};

  const pagesData = useMemo(() => getMemorizedPagesData(student, evaluations), [student, evaluations]);
  const studentLevel = normalizeStudentLevel(student.manualStudentLevel || student.manualLevel) || calculateStudentLevel(pagesData.totalCount);

  // بيانات خطة القلاع السبع للطالب (افتراضياً من بداية الجزء الذي لم يكتمل حفظه من نهاية المصحف)
  const sevenCastlesOldData = useMemo(() => {
    const rawPages = Array.from(pagesData.totalSet).filter((p) => p >= 1 && p <= 604);
    const oldRanges = compressPagesToRanges(rawPages);
    const oldPages = expandOldMemorizationRanges(oldRanges);
    const defaultConfig = suggestSmartDefaultPlanStart(oldPages);
    return { oldRanges, oldPages, defaultConfig };
  }, [pagesData.totalSet]);

  const effectiveSevenCastlesConfig = useMemo<StudentSevenCastlesConfig>(() => {
    const saved = student.sevenCastlesPlanConfig;
    if (saved && typeof saved === 'object') {
      const safeAmount = ALLOWED_TEACHER_DAILY_AMOUNTS.has(saved.dailyAmount)
        ? (saved.dailyAmount as DailyAmount)
        : DailyAmount.QUARTER_PAGE;
      return {
        dailyAmount: safeAmount,
        sevenCastlesStartMode: saved.sevenCastlesStartMode === 'juz' ? 'juz' : 'page',
        juzNumber: Math.min(30, Math.max(1, Number(saved.juzNumber) || sevenCastlesOldData.defaultConfig.juzNumber)),
        startPage: Math.min(604, Math.max(1, Number(saved.startPage) || sevenCastlesOldData.defaultConfig.startPage)),
        isSevenCastlesDescending: Boolean(saved.isSevenCastlesDescending),
      };
    }
    return sevenCastlesOldData.defaultConfig;
  }, [student.sevenCastlesPlanConfig, sevenCastlesOldData.defaultConfig]);

  const [isEditingSevenCastlesPlan, setIsEditingSevenCastlesPlan] = useState<boolean>(false);
  const [draftSevenCastlesConfig, setDraftSevenCastlesConfig] = useState<StudentSevenCastlesConfig>(
    effectiveSevenCastlesConfig
  );
  const [isSavingSevenCastlesPlan, setIsSavingSevenCastlesPlan] = useState<boolean>(false);

  const openSevenCastlesPlanModal = () => {
    setDraftSevenCastlesConfig(effectiveSevenCastlesConfig);
    setIsEditingSevenCastlesPlan(true);
  };

  const handleSaveSevenCastlesPlan = () => {
    if (!updateStudent) return;
    setIsSavingSevenCastlesPlan(true);
    try {
      const updatedRole: 'teacher' | 'supervisor' =
        currentUser?.role === UserRole.SUPERVISOR ? 'supervisor' : 'teacher';
      updateStudent({
        ...student,
        sevenCastlesPlanConfig: {
          dailyAmount: draftSevenCastlesConfig.dailyAmount,
          sevenCastlesStartMode: draftSevenCastlesConfig.sevenCastlesStartMode,
          juzNumber: draftSevenCastlesConfig.juzNumber,
          startPage: draftSevenCastlesConfig.startPage,
          isSevenCastlesDescending: draftSevenCastlesConfig.isSevenCastlesDescending,
          updatedByTeacherId: currentUser?.id,
          updatedByTeacherName: currentUser?.name,
          updatedByRole: updatedRole,
          updatedAt: Date.now(),
        },
        updatedAt: Date.now(),
      });
      setIsEditingSevenCastlesPlan(false);
      if (showToast) {
        showToast(`✅ تم حفظ إعدادات خطة القلاع السبع للطالب "${student.name}" بنجاح.`, 'success');
      }
    } finally {
      setIsSavingSevenCastlesPlan(false);
    }
  };

  const handleResetSevenCastlesPlanToDefault = () => {
    setDraftSevenCastlesConfig(sevenCastlesOldData.defaultConfig);
  };
  
  // State for editor mode and tabs
  const [isEditingRanges, setIsEditingRanges] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<EditorTab>('ranges');
  const [surahSearch, setSurahSearch] = useState<string>('');
  const [rangeStartSurah, setRangeStartSurah] = useState<number>(56);
  const [rangeEndSurah, setRangeEndSurah] = useState<number>(114);

  // Core synchronized state: a Set of active page numbers (1 to 604)
  const [activePagesSet, setActivePagesSet] = useState<Set<number>>(new Set());
  
  // Explicit text ranges list for the "ranges" tab
  const [ranges, setRanges] = useState<PageRangeInput[]>([{ start: '', end: '' }]);
  
  // Modal and saving states
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [calculatedRangesString, setCalculatedRangesString] = useState<string>('');
  const [calculatedPagesCount, setCalculatedPagesCount] = useState<number>(0);

  // Helper: Convert a page Set to merged PageRangeInput array
  const pagesSetToRangeInputs = (pageSet: Set<number>): PageRangeInput[] => {
    const sorted = Array.from(pageSet).sort((a, b) => a - b);
    if (sorted.length === 0) {
      return [{ start: '', end: '' }];
    }
    const result: PageRangeInput[] = [];
    let curStart = sorted[0];
    let curEnd = sorted[0];

    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === curEnd + 1) {
        curEnd = sorted[i];
      } else {
        result.push({ start: String(curStart), end: String(curEnd) });
        curStart = sorted[i];
        curEnd = sorted[i];
      }
    }
    result.push({ start: String(curStart), end: String(curEnd) });
    return result;
  };

  // Helper: Convert RangeInput array to a Set of pages
  const rangeInputsToPagesSet = (rangeList: PageRangeInput[]): Set<number> => {
    const set = new Set<number>();
    rangeList.forEach(r => {
      let s = parseInt(r.start.trim() || r.end.trim(), 10);
      let e = parseInt(r.end.trim() || r.start.trim(), 10);
      if (isNaN(s)) s = e;
      if (isNaN(e)) e = s;
      if (!isNaN(s) && !isNaN(e)) {
        const start = Math.max(1, Math.min(s, e));
        const end = Math.min(604, Math.max(s, e));
        for (let p = start; p <= end; p++) {
          set.add(p);
        }
      }
    });
    return set;
  };

  // Parse existing student.oldMemorizedPages when student changes or edit mode opens
  const parseCurrentStudentRanges = () => {
    if (!student.oldMemorizedPages) {
      setActivePagesSet(new Set());
      setRanges([{ start: '', end: '' }]);
      return;
    }
    const cleaned = toEnglishDigits(student.oldMemorizedPages.replace(/[\u200E\u200F\u202A-\u202E]/g, ''));
    const parts = cleaned.split(/[,،]/).map(p => p.trim()).filter(Boolean);
    const parsed: PageRangeInput[] = [];
    const pSet = new Set<number>();

    for (const part of parts) {
      const match = part.split(/[-–—]/).map(x => x.trim());
      if (match.length === 2 && match[0] && match[1]) {
        const s = parseInt(match[0], 10);
        const e = parseInt(match[1], 10);
        if (!isNaN(s) && !isNaN(e)) {
          parsed.push({ start: String(s), end: String(e) });
          const start = Math.max(1, Math.min(s, e));
          const end = Math.min(604, Math.max(s, e));
          for (let p = start; p <= end; p++) pSet.add(p);
        }
      } else if (match.length === 1 && match[0]) {
        const num = parseInt(match[0], 10);
        if (!isNaN(num) && num >= 1 && num <= 604) {
          parsed.push({ start: String(num), end: String(num) });
          pSet.add(num);
        }
      }
    }

    setRanges(parsed.length > 0 ? parsed : [{ start: '', end: '' }]);
    setActivePagesSet(pSet);
  };

  useEffect(() => {
    parseCurrentStudentRanges();
    setIsEditingRanges(false);
  }, [student.id, student.oldMemorizedPages]);

  // Handle digit sanitizer (converts Arabic/Hindi digits to standard English 0-9)
  const sanitizeDigitInput = (value: string): string => {
    const englishDigits = toEnglishDigits(value);
    const numbersOnly = englishDigits.replace(/[^\d]/g, '');
    if (!numbersOnly) return '';
    const num = parseInt(numbersOnly, 10);
    if (isNaN(num)) return '';
    if (num > 604) return '604';
    return String(num);
  };

  // When teacher edits ranges in the Ranges tab
  const handleRangeChange = (index: number, field: 'start' | 'end', value: string) => {
    const cleanVal = sanitizeDigitInput(value);
    const nextRanges = [...ranges];
    nextRanges[index] = { ...nextRanges[index], [field]: cleanVal };
    setRanges(nextRanges);

    // Sync to activePagesSet
    const newSet = rangeInputsToPagesSet(nextRanges);
    setActivePagesSet(newSet);
  };

  const handleAddRange = () => {
    setRanges(prev => [...prev, { start: '', end: '' }]);
  };

  const handleRemoveRange = (index: number) => {
    const nextRanges = ranges.filter((_, i) => i !== index);
    const finalRanges = nextRanges.length > 0 ? nextRanges : [{ start: '', end: '' }];
    setRanges(finalRanges);
    setActivePagesSet(rangeInputsToPagesSet(finalRanges));
  };

  // Toggle all pages of a specific Juz (1-30)
  const handleToggleJuz = (juzNumber: number) => {
    const jPages = getJuzPages(juzNumber);
    const newSet = new Set(activePagesSet);
    const isAllSelected = jPages.every(p => newSet.has(p));

    if (isAllSelected) {
      // Deselect all pages in this Juz
      jPages.forEach(p => newSet.delete(p));
    } else {
      // Select all pages in this Juz
      jPages.forEach(p => newSet.add(p));
    }

    setActivePagesSet(newSet);
    setRanges(pagesSetToRangeInputs(newSet));
  };

  // Select/Deselect all 30 Juzs
  const handleSelectAllJuzs = () => {
    const allSet = new Set<number>();
    for (let p = 1; p <= 604; p++) allSet.add(p);
    setActivePagesSet(allSet);
    setRanges(pagesSetToRangeInputs(allSet));
  };

  const handleClearAllPages = () => {
    const emptySet = new Set<number>();
    setActivePagesSet(emptySet);
    setRanges([{ start: '', end: '' }]);
  };

  // Toggle all pages of a specific Surah (1-114)
  const handleToggleSurah = (surahId: number) => {
    const sPages = surahPagesMap[surahId] || [];
    if (sPages.length === 0) return;

    const newSet = new Set(activePagesSet);
    const isAllSelected = sPages.every(p => newSet.has(p));

    if (isAllSelected) {
      // Deselect pages in this Surah unless a shared boundary page belongs to another selected Surah
      sPages.forEach(p => {
        const otherSurahsOnPage = (pageSurahsMap[p] || []).filter(id => id !== surahId);
        const isNeededByOtherSelectedSurah = otherSurahsOnPage.some(otherId => {
          const otherPages = surahPagesMap[otherId] || [];
          return otherPages.length > 0 && otherPages.every(op => op === p || newSet.has(op));
        });
        if (!isNeededByOtherSelectedSurah) {
          newSet.delete(p);
        }
      });
    } else {
      // Select all pages in this Surah
      sPages.forEach(p => newSet.add(p));
    }

    setActivePagesSet(newSet);
    setRanges(pagesSetToRangeInputs(newSet));
  };

  // Select a range of Surahs (e.g., from Al-Waqi'ah 56 to An-Nas 114)
  const handleSelectSurahRange = () => {
    const startId = Math.min(rangeStartSurah, rangeEndSurah);
    const endId = Math.max(rangeStartSurah, rangeEndSurah);
    const newSet = new Set(activePagesSet);
    for (let id = startId; id <= endId; id++) {
      const sPages = surahPagesMap[id] || [];
      sPages.forEach(p => newSet.add(p));
    }
    setActivePagesSet(newSet);
    setRanges(pagesSetToRangeInputs(newSet));
  };

  // Generate formatted string representation from activePagesSet
  const generateCleanStringAndCount = () => {
    const sortedPages = Array.from(activePagesSet).sort((a, b) => a - b);
    if (sortedPages.length === 0) {
      return { formattedString: '', totalPages: 0 };
    }

    const segments: string[] = [];
    let curStart = sortedPages[0];
    let curEnd = sortedPages[0];

    for (let i = 1; i < sortedPages.length; i++) {
      if (sortedPages[i] === curEnd + 1) {
        curEnd = sortedPages[i];
      } else {
        segments.push(curStart === curEnd ? `${curStart}` : `${curStart}-${curEnd}`);
        curStart = sortedPages[i];
        curEnd = sortedPages[i];
      }
    }
    segments.push(curStart === curEnd ? `${curStart}` : `${curStart}-${curEnd}`);

    return {
      formattedString: segments.join(', '),
      totalPages: countQuranPages(activePagesSet)
    };
  };

  const handleOpenConfirm = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const { formattedString, totalPages } = generateCleanStringAndCount();
    setCalculatedRangesString(formattedString);
    setCalculatedPagesCount(totalPages);
    setShowConfirmModal(true);
  };

  const handleConfirmSave = async () => {
    if (!updateStudent) return;
    setIsSaving(true);
    try {
      await updateStudent({
        ...student,
        oldMemorizedPages: calculatedRangesString || undefined,
        updatedAt: Date.now()
      });
      setShowConfirmModal(false);
      setIsEditingRanges(false);
      if (showToast) {
        showToast(`✅ تم تعديل وحفظ المحفوظ القديم للطالب "${student.name}" بنجاح`, 'success');
      }
    } catch (err) {
      console.error("Failed to update student old memorized pages:", err);
      if (showToast) {
        showToast('❌ حدث خطأ أثناء حفظ التعديل', 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Surahs filtered by search keyword
  const filteredSurahsList = useMemo(() => {
    const list = [];
    for (let sId = 1; sId <= 114; sId++) {
      const name = surahNames[sId];
      if (!name) continue;
      if (!surahSearch.trim()) {
        list.push({ id: sId, name, pages: surahPagesMap[sId] || [] });
      } else {
        const cleanSearch = surahSearch.trim().replace(/^(سورة|سوره)\s+/, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
        const cleanName = name.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
        if (cleanName.includes(cleanSearch) || String(sId) === cleanSearch) {
          list.push({ id: sId, name, pages: surahPagesMap[sId] || [] });
        }
      }
    }
    return list;
  }, [surahSearch]);

  const mutoonProgress = useMemo(() => {
     if (subject !== 'mutoon') return null;
     const counts: Record<string, number> = {};
     evaluations.forEach(e => {
         if (e.studentId === student.id && e.subject === 'mutoon' && e.evaluationType === 'memorization') {
             if (e.surahs && e.surahs.length > 0 && e.pages) {
                 e.surahs.forEach(matnName => {
                     counts[matnName] = (counts[matnName] || 0) + e.pages!;
                 });
             }
         }
     });
     return counts;
  }, [student.id, evaluations, subject]);

  if (subject === 'mutoon' && mutoonProgress) {
      const mutoonKeys = Object.keys(mutoonProgress);
  
      return (
        <div className="flex flex-col gap-2 mt-2 mb-4 bg-gray-50 dark:bg-gray-800/50 p-3 rounded-xl border border-gray-100 dark:border-gray-700">
            <h4 className="font-bold text-xs text-gray-500 dark:text-gray-400 mb-1">معلومات تقدم الطالب في المتون</h4>
            <div className="w-full mt-1 space-y-1.5">
                <div className="bg-blue-100 text-blue-800 p-2.5 rounded-md font-bold dark:bg-blue-900/50 dark:text-blue-200 border border-blue-200 dark:border-blue-800 text-xs leading-relaxed break-words whitespace-normal space-y-1.5">
                    <div className="flex items-center gap-1.5 pb-1 border-b border-blue-200/70 dark:border-blue-800/70">
                        <span className="font-extrabold text-blue-950 dark:text-blue-100">✨ الأبيات المحفوظة</span>
                    </div>
                    {mutoonKeys.length > 0 ? (
                        <ul className="space-y-1 mt-1">
                            {mutoonKeys.map(matnName => {
                                const matn = matns?.find(m => m.name === matnName);
                                const total = matn ? matn.linesCount : '?';
                                return (
                                    <li key={matnName}>
                                        <span className="text-blue-900 dark:text-blue-100 underline decoration-blue-300 dark:decoration-blue-700 underline-offset-4 ml-1">{matnName}:</span>
                                        {mutoonProgress[matnName]} أبيات (من مجموع {total} أبيات)
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <div>لا يوجد حفظ متون مسجل حتى الآن.</div>
                    )}
                </div>
            </div>
        </div>
      );
  }

  const oldCompletedJuzs = getCompletedJuzs(pagesData.oldSet);
  const newCompletedJuzs = getCompletedJuzs(pagesData.newSet);
  const oldJuzsFormatted = formatAndCountJuzs(oldCompletedJuzs.map(String));
  const newJuzsFormatted = formatAndCountJuzs(newCompletedJuzs.map(String));

  if (!context) return null;

  return (
    <>
      {/* Confirmation Modal */}
      {showConfirmModal && (
        <Modal
          isOpen={showConfirmModal}
          title="تأكيد تعديل المحفوظ السابق"
          onClose={() => !isSaving && setShowConfirmModal(false)}
          maxWidth="max-w-md"
          zIndex="z-[10020]"
        >
          <div className="p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-3 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-800">
              <span className="text-3xl">📖</span>
              <div>
                <h4 className="font-black text-sm sm:text-base text-emerald-950 dark:text-emerald-100">
                  تعديل المحفوظ السابق للطالب: <span className="text-emerald-700 dark:text-emerald-400">{student.name}</span>
                </h4>
                <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                  يرجى مراجعة وتأكيد النطاقات الجديدة المسجلة
                </p>
              </div>
            </div>

            <div className="bg-gray-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-gray-200 dark:border-slate-700 space-y-3 text-xs sm:text-sm">
              <div className="flex justify-between items-center pb-2 border-b border-gray-200 dark:border-slate-700">
                <span className="font-bold text-gray-500 dark:text-gray-400">النطاقات الجديدة:</span>
                <span className="font-black text-emerald-800 dark:text-emerald-300 dir-ltr text-left">
                  {calculatedRangesString ? formatRtlRange(calculatedRangesString) : 'لا يوجد (تفريغ المحفوظ)'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="font-bold text-gray-500 dark:text-gray-400">إجمالي الصفحات:</span>
                <span className="font-black bg-emerald-100 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 px-2.5 py-1 rounded-lg">
                  {calculatedPagesCount} صفحة
                </span>
              </div>
            </div>

            <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl text-amber-900 dark:text-amber-200 text-xs font-semibold leading-relaxed">
              ⚠️ تنبيه: سيتم تحديث بيانات المحفوظ السابق للطالب فوراً وإعادة احتساب المستوى والأجزاء المكتملة بناءً عليه.
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={isSaving}
                className="flex-1 py-2.5 px-4 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-gray-200 font-bold rounded-xl transition-all"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={isSaving}
                className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-lg hover:shadow-emerald-500/25 active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                {isSaving ? 'جاري الحفظ...' : '✅ تأكيد وتعديل'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* نافذة مستقلة لتعديل المحفوظ القديم للطالب */}
      {allowTeacherEditOldMemorized && isEditingRanges && (
        <Modal
          isOpen={isEditingRanges}
          onClose={() => {
            parseCurrentStudentRanges();
            setIsEditingRanges(false);
          }}
          title={
            <div className="flex items-center gap-2">
              <span className="text-xl">📖</span>
              <div>
                <h3 className="font-black text-sm sm:text-base text-emerald-950 dark:text-emerald-100 leading-tight">
                  تعديل المحفوظ القديم
                </h3>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold leading-tight mt-0.5">
                  الطالب: {student.name}
                </p>
              </div>
            </div>
          }
          maxWidth="max-w-2xl sm:max-w-3xl"
          zIndex="z-[10010]"
          footer={
            <div className="flex items-center justify-between w-full gap-2">
              <div className="text-xs font-bold text-emerald-950 dark:text-emerald-100 flex items-center gap-1.5">
                <span>📊 المجموع المحدد:</span>
                <span className="bg-emerald-100 dark:bg-emerald-900/60 px-2.5 py-1 rounded-md text-emerald-800 dark:text-emerald-200 font-black">
                  {countQuranPages(activePagesSet)} صفحة
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    parseCurrentStudentRanges();
                    setIsEditingRanges(false);
                  }}
                  className="px-4 py-2 bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 text-gray-700 dark:text-gray-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleOpenConfirm}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
                >
                  <span>💾</span>
                  <span>حفظ التعديل</span>
                </button>
              </div>
            </div>
          }
        >
          <div className="p-3.5 sm:p-5 space-y-4">
            {/* ملخص الوضع الحالي */}
            <div className="bg-emerald-50 dark:bg-emerald-950/40 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-emerald-800 dark:text-emerald-300 font-bold">المحفوظ القديم الحالي:</span>
                <span className="font-black bg-white dark:bg-slate-800 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100">
                  {pagesData.oldStr || 'لا يوجد'}
                </span>
              </div>
              {oldCompletedJuzs.length > 0 && (
                <div className="flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-300">
                  <span className="font-bold">الأجزاء المكتملة:</span>
                  <span className="font-extrabold">{oldJuzsFormatted.formatted} (العدد: {oldJuzsFormatted.count})</span>
                </div>
              )}
            </div>

            {/* التبويبات الثلاثة المترابطة مع ملاءمة شاشات الهواتف */}
            <div className="grid grid-cols-3 gap-1 bg-emerald-200/50 dark:bg-slate-800 p-1 rounded-xl border border-emerald-300/60 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setActiveTab('ranges')}
                className={`py-2 px-1 text-[11px] sm:text-xs font-black rounded-lg transition-all flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 ${
                  activeTab === 'ranges'
                    ? 'bg-white dark:bg-emerald-700 text-emerald-900 dark:text-white shadow-sm'
                    : 'text-emerald-800 dark:text-gray-300 hover:bg-emerald-100/60 dark:hover:bg-slate-700'
                }`}
              >
                <span className="text-sm">🔢</span>
                <span>النطاقات</span>
              </button>
              
              <button
                type="button"
                onClick={() => setActiveTab('juzs')}
                className={`py-2 px-1 text-[11px] sm:text-xs font-black rounded-lg transition-all flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 ${
                  activeTab === 'juzs'
                    ? 'bg-white dark:bg-emerald-700 text-emerald-900 dark:text-white shadow-sm'
                    : 'text-emerald-800 dark:text-gray-300 hover:bg-emerald-100/60 dark:hover:bg-slate-700'
                }`}
              >
                <span className="text-sm">📚</span>
                <span>الأجزاء (1-30)</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('surahs')}
                className={`py-2 px-1 text-[11px] sm:text-xs font-black rounded-lg transition-all flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 ${
                  activeTab === 'surahs'
                    ? 'bg-white dark:bg-emerald-700 text-emerald-900 dark:text-white shadow-sm'
                    : 'text-emerald-800 dark:text-gray-300 hover:bg-emerald-100/60 dark:hover:bg-slate-700'
                }`}
              >
                <span className="text-sm">📜</span>
                <span>السور (1-114)</span>
              </button>
            </div>

            {/* 1. تبويب النطاقات (الصفحات) */}
            {activeTab === 'ranges' && (
              <div className="space-y-2.5">
                <div className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                  أدخل بداية ونهاية كل نطاق (1 - 604):
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto p-1">
                  {ranges.map((range, index) => (
                    <div key={index} className="flex items-center gap-1.5 sm:gap-2 bg-white dark:bg-slate-800 p-2 sm:p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-700 shadow-sm">
                      <span className="text-[10px] sm:text-[11px] font-bold text-gray-500 dark:text-gray-400 min-w-[46px] sm:min-w-[55px] shrink-0">
                        نطاق {index + 1}:
                      </span>
                      
                      <div className="flex-1 flex items-center gap-1 sm:gap-1.5">
                        <div className="flex-1 min-w-0">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={range.start}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => handleRangeChange(index, 'start', e.target.value)}
                            placeholder="من"
                            className="w-full text-center px-1 sm:px-2 py-2 text-sm sm:text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-slate-700 text-gray-900 dark:text-gray-100 placeholder:font-normal placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-emerald-500 focus:bg-white outline-none touch-manipulation"
                          />
                        </div>
                        <span className="text-gray-400 font-normal text-xs px-0.5 shrink-0">إلى</span>
                        <div className="flex-1 min-w-0">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={range.end}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => handleRangeChange(index, 'end', e.target.value)}
                            placeholder="إلى"
                            className="w-full text-center px-1 sm:px-2 py-2 text-sm sm:text-xs font-bold rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-slate-700 text-gray-900 dark:text-gray-100 placeholder:font-normal placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-emerald-500 focus:bg-white outline-none touch-manipulation"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveRange(index)}
                        className="p-2 sm:p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-all shrink-0 active:scale-90"
                        title="حذف هذا النطاق"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleAddRange}
                  className="w-full sm:w-auto px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 touch-manipulation"
                >
                  <span>➕</span>
                  <span>إضافة نطاق آخر</span>
                </button>
              </div>
            )}

            {/* 2. تبويب التحديد السريع بالأجزاء (1 - 30) */}
            {activeTab === 'juzs' && (
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                    انقر على الجزء لتحديده أو إلغاء تحديده:
                  </span>
                  <div className="flex gap-1.5 self-end sm:self-auto">
                    <button
                      type="button"
                      onClick={handleSelectAllJuzs}
                      className="text-[10px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-2.5 py-1 rounded-lg transition-all shadow-sm active:scale-95 touch-manipulation cursor-pointer"
                    >
                      تحديد الكل (30 جزء)
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAllPages}
                      className="text-[10px] bg-gray-200 dark:bg-slate-700 hover:bg-gray-300 text-gray-700 dark:text-gray-300 font-bold px-2.5 py-1 rounded-lg transition-all active:scale-95 touch-manipulation cursor-pointer"
                    >
                      تفريغ الكل
                    </button>
                  </div>
                </div>

                {/* شبكة الأجزاء 1 إلى 30 المتجاوبة مع شاشات الهواتف */}
                <div className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-10 gap-1 sm:gap-1.5 max-h-64 overflow-y-auto p-1 bg-white/70 dark:bg-slate-900/50 rounded-xl border border-emerald-200 dark:border-emerald-800/60 touch-manipulation">
                  {Array.from({ length: 30 }, (_, i) => i + 1).map(juzNum => {
                    const jPages = getJuzPages(juzNum);
                    const selectedCount = jPages.filter(p => activePagesSet.has(p)).length;
                    const isFull = selectedCount === jPages.length;
                    const isPartial = selectedCount > 0 && selectedCount < jPages.length;

                    return (
                      <button
                        key={juzNum}
                        type="button"
                        onClick={() => handleToggleJuz(juzNum)}
                        className={`py-2 px-1 min-h-[46px] rounded-lg text-xs font-black transition-all flex flex-col items-center justify-center border active:scale-95 select-none cursor-pointer ${
                          isFull
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                            : isPartial
                            ? 'bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-950/60 dark:text-amber-200'
                            : 'bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        <span className="text-[11px] leading-tight">جـ {juzNum}</span>
                        <span className="text-[9px] font-normal opacity-85 mt-0.5">
                          {isFull ? 'مكتمل' : isPartial ? `${selectedCount}ص` : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. تبويب التحديد بالسور (1 - 114) */}
            {activeTab === 'surahs' && (
              <div className="space-y-2.5">
                {/* تحديد نطاق سور سريع (من سورة ... إلى سورة ...) */}
                <div className="flex flex-wrap items-center gap-1.5 bg-emerald-100/70 dark:bg-emerald-950/40 p-2 rounded-xl border border-emerald-200 dark:border-emerald-800/60">
                  <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200 shrink-0">
                    تحديد نطاق سور:
                  </span>
                  <div className="flex items-center gap-1 flex-1 min-w-[200px]">
                    <span className="text-[11px] text-gray-600 dark:text-gray-300">من</span>
                    <select
                      value={rangeStartSurah}
                      onChange={(e) => setRangeStartSurah(Number(e.target.value))}
                      className="flex-1 px-2 py-1 text-xs font-bold rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 outline-none"
                    >
                      {surahNames.slice(1).map((name, idx) => {
                        const id = idx + 1;
                        return (
                          <option key={id} value={id}>
                            {id}. {name}
                          </option>
                        );
                      })}
                    </select>
                    <span className="text-[11px] text-gray-600 dark:text-gray-300">إلى</span>
                    <select
                      value={rangeEndSurah}
                      onChange={(e) => setRangeEndSurah(Number(e.target.value))}
                      className="flex-1 px-2 py-1 text-xs font-bold rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 outline-none"
                    >
                      {surahNames.slice(1).map((name, idx) => {
                        const id = idx + 1;
                        return (
                          <option key={id} value={id}>
                            {id}. {name}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectSurahRange}
                    className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition cursor-pointer shrink-0"
                  >
                    + إضافة النطاق
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5">
                  <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                    أو اختر السور فردياً لتحديد صفحاتها تلقائياً:
                  </span>
                  <div className="relative flex items-center w-full sm:w-56">
                    <input
                      type="text"
                      value={surahSearch}
                      onChange={(e) => setSurahSearch(e.target.value)}
                      placeholder="🔍 ابحث عن سورة بالاسم أو الرقم..."
                      className="w-full px-2.5 pl-7 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-emerald-500 touch-manipulation"
                    />
                    {surahSearch && (
                      <button
                        type="button"
                        onClick={() => setSurahSearch('')}
                        className="absolute left-1.5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-600 dark:text-gray-200 flex items-center justify-center text-[10px] font-bold transition-colors cursor-pointer"
                        title="مسح البحث"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {/* شبكة السور المتجاوبة مع الهواتف */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5 max-h-64 overflow-y-auto p-1 bg-white/70 dark:bg-slate-900/50 rounded-xl border border-emerald-200 dark:border-emerald-800/60 touch-manipulation">
                  {filteredSurahsList.map(surah => {
                    const sPages = surah.pages;
                    const effectiveSelectedPages = sPages.filter(p => {
                      if (!activePagesSet.has(p)) return false;
                      if (sPages.length <= 1) return true;
                      const surahsOnPage = pageSurahsMap[p] || [];
                      if (surahsOnPage.length <= 1) return true;
                      const firstP = sPages[0];
                      const lastP = sPages[sPages.length - 1];
                      if (p === firstP) return activePagesSet.has(p + 1);
                      if (p === lastP) return activePagesSet.has(p - 1);
                      return true;
                    });
                    const selectedCount = effectiveSelectedPages.length;
                    const isFull = sPages.length > 0 && selectedCount === sPages.length;
                    const isPartial = selectedCount > 0 && selectedCount < sPages.length;

                    return (
                      <button
                        key={surah.id}
                        type="button"
                        onClick={() => handleToggleSurah(surah.id)}
                        className={`p-2 min-h-[42px] rounded-lg text-xs font-bold transition-all text-right flex items-center justify-between border active:scale-95 select-none cursor-pointer ${
                          isFull
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                            : isPartial
                            ? 'bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-950/60 dark:text-amber-200'
                            : 'bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        <span className="truncate flex-1 pl-1">
                          <span className="text-[10px] opacity-70 ml-1">#{surah.id}</span>
                          {surah.name}
                        </span>
                        <span className="text-[10px] font-mono shrink-0 mr-1">
                          {isFull ? '✓' : isPartial ? `${selectedCount}ص` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* نافذة إعداد خطة القلاع السبع للطالب (تظهر للمعلم عند تفعيل المشرف للصلاحية) */}
      {allowTeacherEditSevenCastlesPlan && isEditingSevenCastlesPlan && (
        <Modal
          isOpen={isEditingSevenCastlesPlan}
          onClose={() => setIsEditingSevenCastlesPlan(false)}
          title={
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xl shrink-0">🏰</span>
              <div className="min-w-0">
                <h3 className="font-black text-sm sm:text-base text-amber-950 dark:text-amber-100 leading-tight truncate">
                  إعداد خطة القلاع السبع
                </h3>
                <p className="text-[11px] text-amber-700 dark:text-amber-400 font-bold leading-tight mt-0.5 truncate">
                  الطالب: {student.name}
                </p>
              </div>
            </div>
          }
          maxWidth="max-w-xl sm:max-w-2xl"
        >
          <div className="space-y-3.5 text-right" dir="rtl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-2xl p-3">
              <p className="text-[11px] sm:text-xs font-bold text-amber-900 dark:text-amber-200 leading-relaxed">
                حدّد مقدار الحفظ الجديد وبداية الخطة المناسبة للطالب؛ وستظهر اختياراتك مباشرة للمشرف في تبويب خطط القلاع السبع.
              </p>
              <button
                type="button"
                onClick={handleResetSevenCastlesPlanToDefault}
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-amber-100 dark:hover:bg-slate-700 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-[11px] font-extrabold transition-all active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
              >
                ↺ البداية الافتراضية
              </button>
            </div>

            <div className="max-h-[58dvh] overflow-y-auto overscroll-contain pl-0.5 custom-scrollbar">
              <StudentSevenCastlesConfigForm
                studentName={student.name}
                oldMemorizationRanges={sevenCastlesOldData.oldRanges}
                oldMemorizedPages={sevenCastlesOldData.oldPages}
                config={draftSevenCastlesConfig}
                startDate={getNearestDateForWeekday(5)}
                onChange={setDraftSevenCastlesConfig}
                showSystemInfo={false}
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
              <button
                type="button"
                onClick={() => setIsEditingSevenCastlesPlan(false)}
                disabled={isSavingSevenCastlesPlan}
                className="min-h-[42px] px-4 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-gray-200 text-xs sm:text-sm font-bold transition-all cursor-pointer sm:w-32"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSaveSevenCastlesPlan}
                disabled={isSavingSevenCastlesPlan}
                className="min-h-[42px] flex-1 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-md active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <span>{isSavingSevenCastlesPlan ? 'جاري الحفظ...' : '💾 حفظ إعدادات الخطة'}</span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      <div className="flex flex-col gap-2 my-1.5 bg-gray-50/90 dark:bg-gray-800/60 p-2.5 sm:p-3 rounded-2xl border border-gray-200/80 dark:border-gray-700 shadow-2xs">
        {/* الهيدر مع المستوى وأزرار الصلاحيات المتاحة للمعلم */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 pb-1.5 border-b border-gray-200/70 dark:border-gray-700/70">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <span className="text-xs font-black text-gray-800 dark:text-gray-200">📊 تقدم الطالب:</span>
            <span className="bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 rounded-md font-bold text-[11px]">
              {studentLevel}
            </span>
          </div>
          {(allowTeacherEditOldMemorized || allowTeacherEditSevenCastlesPlan) && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {allowTeacherEditOldMemorized && (
                <button
                  type="button"
                  onClick={() => {
                    parseCurrentStudentRanges();
                    setIsEditingRanges(true);
                  }}
                  className="text-[10.5px] sm:text-[11px] font-bold px-2.5 py-1 min-h-[28px] rounded-lg transition-all flex items-center gap-1 cursor-pointer active:scale-95 touch-manipulation bg-emerald-100 hover:bg-emerald-200 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 shrink-0 whitespace-nowrap"
                  title="تعديل المحفوظ القديم للطالب"
                >
                  <span>✏️ تعديل المحفوظ</span>
                </button>
              )}
              {allowTeacherEditSevenCastlesPlan && (
                <button
                  type="button"
                  onClick={openSevenCastlesPlanModal}
                  className="text-[10.5px] sm:text-[11px] font-bold px-2.5 py-1 min-h-[28px] rounded-lg transition-all flex items-center gap-1 cursor-pointer active:scale-95 touch-manipulation bg-amber-100 hover:bg-amber-200 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200 border border-amber-300 dark:border-amber-700 shrink-0 whitespace-nowrap"
                  title="تحديد مقدار الحفظ الجديد وبداية خطة القلاع السبع للطالب"
                >
                  <span>🏰 خطة الحفظ</span>
                  {student.sevenCastlesPlanConfig && (
                    <span className="text-emerald-700 dark:text-emerald-400 font-black">✓</span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* شبكة الحفظ القديم والجديد جنباً إلى جنب مع عرض كامل للنطاقات بدون اقتصاص */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          {/* صندوق الحفظ القديم */}
          <div className="min-w-0 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 p-2 sm:p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/80 flex flex-col justify-start gap-1.5 shadow-2xs">
            <div className="font-black text-[11px] sm:text-xs text-emerald-950 dark:text-emerald-100 pb-1 border-b border-emerald-200/60 dark:border-emerald-800/60 flex items-center justify-between gap-1">
              <div className="flex items-center gap-1 min-w-0">
                <span>📖</span>
                <span>الحفظ القديم</span>
              </div>
              {pagesData.oldCount > 0 && (
                <span className="text-[9.5px] sm:text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-100/90 dark:bg-emerald-900/60 px-1.5 py-0.5 rounded shrink-0">
                  {toArabicDigits(pagesData.oldCount)} ص
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1 text-[11px] min-w-0">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-emerald-800/80 dark:text-emerald-300/80 font-bold text-[10px]">الصفحات:</span>
                <div
                  dir="rtl"
                  className="w-full font-black bg-white dark:bg-slate-800 px-2 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100 text-right whitespace-normal break-words leading-relaxed text-[11px] sm:text-xs"
                >
                  {pagesData.oldStr || 'لا يوجد'}
                </div>
              </div>
              {oldCompletedJuzs.length > 0 && (
                <div className="flex flex-wrap items-baseline justify-between gap-1 text-[10px] text-emerald-800/90 dark:text-emerald-300/90 pt-0.5 min-w-0">
                  <span className="font-bold shrink-0 text-[9.5px]">الأجزاء:</span>
                  <span className="font-extrabold text-emerald-950 dark:text-emerald-100 whitespace-normal break-words leading-snug text-[10.5px] sm:text-[11px]">
                    {oldJuzsFormatted.formatted} ({toArabicDigits(oldJuzsFormatted.count)})
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* صندوق الحفظ الجديد */}
          <div className="min-w-0 bg-blue-50/90 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 p-2 sm:p-2.5 rounded-xl border border-blue-200 dark:border-blue-800/80 flex flex-col justify-start gap-1.5 shadow-2xs">
            <div className="font-black text-[11px] sm:text-xs text-blue-950 dark:text-blue-100 pb-1 border-b border-blue-200/60 dark:border-blue-800/60 flex items-center justify-between gap-1">
              <div className="flex items-center gap-1 min-w-0">
                <span>✨</span>
                <span>الحفظ الجديد</span>
              </div>
              {pagesData.newCount > 0 && (
                <span className="text-[9.5px] sm:text-[10px] font-extrabold text-blue-700 dark:text-blue-300 bg-blue-100/90 dark:bg-blue-900/60 px-1.5 py-0.5 rounded shrink-0">
                  {toArabicDigits(pagesData.newCount)} ص
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1 text-[11px] min-w-0">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-blue-800/80 dark:text-blue-300/80 font-bold text-[10px]">الصفحات:</span>
                <div
                  dir="rtl"
                  className="w-full font-black bg-white dark:bg-slate-800 px-2 py-1 rounded-lg border border-blue-200 dark:border-blue-800 text-blue-950 dark:text-blue-100 text-right whitespace-normal break-words leading-relaxed text-[11px] sm:text-xs"
                >
                  {pagesData.newStr || 'لا يوجد'}
                </div>
              </div>
              {newCompletedJuzs.length > 0 && (
                <div className="flex flex-wrap items-baseline justify-between gap-1 text-[10px] text-blue-800/90 dark:text-blue-300/90 pt-0.5 min-w-0">
                  <span className="font-bold shrink-0 text-[9.5px]">الأجزاء:</span>
                  <span className="font-extrabold text-blue-950 dark:text-blue-100 whitespace-normal break-words leading-snug text-[10.5px] sm:text-[11px]">
                    {newJuzsFormatted.formatted} ({toArabicDigits(newJuzsFormatted.count)})
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* شريط ملخص خطة القلاع السبع عند تفعيل الصلاحية للمعلم */}
        {allowTeacherEditSevenCastlesPlan && (
          <button
            type="button"
            onClick={openSevenCastlesPlanModal}
            className="w-full text-right bg-amber-50/90 hover:bg-amber-100/80 dark:bg-amber-950/30 dark:hover:bg-amber-950/50 border border-amber-300/80 dark:border-amber-700/60 rounded-xl px-2.5 py-2 transition-all active:scale-[0.99] cursor-pointer flex flex-wrap items-center justify-between gap-1.5"
          >
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold text-amber-950 dark:text-amber-200 min-w-0">
              <span className="shrink-0">🏰 خطة القلاع:</span>
              <span className="bg-white dark:bg-slate-800 px-1.5 py-0.5 rounded-md border border-amber-200 dark:border-amber-800 text-[10.5px] font-black text-amber-900 dark:text-amber-300">
                {TEACHER_DAILY_AMOUNT_SHORT_LABELS[effectiveSevenCastlesConfig.dailyAmount] || 'ربع صفحة'}
              </span>
              <span className="bg-white dark:bg-slate-800 px-1.5 py-0.5 rounded-md border border-amber-200 dark:border-amber-800 text-[10.5px] font-black text-emerald-800 dark:text-emerald-300">
                البداية: ج {toArabicDigits(effectiveSevenCastlesConfig.juzNumber)} • ص {toArabicDigits(effectiveSevenCastlesConfig.startPage)} ({effectiveSevenCastlesConfig.isSevenCastlesDescending ? 'تنازلي' : 'تصاعدي'})
              </span>
            </div>
            <span className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
              student.sevenCastlesPlanConfig
                ? 'bg-emerald-600 text-white'
                : 'bg-amber-200/80 text-amber-950 dark:bg-amber-900/60 dark:text-amber-200'
            }`}>
              {student.sevenCastlesPlanConfig ? '✓ تم التحديد (تعديل)' : 'افتراضي (تعديل)'}
            </span>
          </button>
        )}
      </div>
    </>
  );
};
