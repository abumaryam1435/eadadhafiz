import React, { useState, useContext, useMemo, useEffect, useRef, useCallback } from 'react';
import { AppContext } from '../App';
import { Student, Evaluation, AttendanceStatus, UserRole, TestPassageGrade } from '../types';
import { isSmartMatch } from '../utils/searchUtils';
import { StudentProgressInfo } from './StudentProgressInfo';
import MushafReaderModal from './MushafReaderModal';
import { surahNames, surahPagesMap } from '../utils/quranData';
import { getMemorizedPagesData, getStudentTestPassagesInfo, calculateStudentLevel, normalizeStudentLevel } from '../utils/pageUtils';
import { toArabicDigits, parseSafeNumber, safeInputNumber } from '../utils/juzUtils';
import { preloadMushafPages } from '../utils/mushafPreload';
import { generateSuggestedTestPassages, SuggestedTestPassage, formatPassageDescription } from '../utils/testPassageGenerator';
import { registerBackHandler } from '../utils/navigationHistory';
import { isTeacherFromOutside, isStudentFromOutside } from '../utils/categoryUtils';
import { compareStudentsByNumber } from '../utils/reportSortUtils';
import { 
  BookOpen, 
  Check, 
  Shuffle, 
  Sparkles, 
  ArrowLeft, 
  Target,
  Ban,
  Lock
} from 'lucide-react';

const roundTestScore = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const formatTestScoreAr = (value: number): string =>
  toArabicDigits(roundTestScore(value));

const computePassageRawScore = (
  grade: Pick<TestPassageGrade, 'fath' | 'tashkeel' | 'tajweed' | 'notMemorized'>,
  passageMax: number,
  fathDed: number,
  tashkeelDed: number,
  tajweedDed: number
): number => {
  if (grade.notMemorized) return 0;
  const deduction =
    (grade.fath || 0) * fathDed +
    (grade.tashkeel || 0) * tashkeelDed +
    (grade.tajweed || 0) * tajweedDed;
  return Math.max(0, passageMax - deduction);
};

const createInitialPassageGrades = (
  count: number,
  passageMax: number
): Record<number, TestPassageGrade> => {
  const map: Record<number, TestPassageGrade> = {};
  for (let i = 1; i <= count; i++) {
    map[i] = {
      passageNumber: i,
      fath: 0,
      tashkeel: 0,
      tajweed: 0,
      notMemorized: false,
      completed: false,
      score: roundTestScore(passageMax),
      maxScore: roundTestScore(passageMax),
    };
  }
  return map;
};

interface TestEvaluationFormProps {
  teacherId: number;
  onFormSubmit: (action: 'add' | 'update' | 'delete') => void;
  onReturnToMenu?: () => void;
}

export const TestEvaluationForm: React.FC<TestEvaluationFormProps> = ({ teacherId, onFormSubmit, onReturnToMenu }) => {
  const context = useContext(AppContext);

  const rawStudents = context?.students || [];
  const rawHalaqas = context?.halaqas || [];
  const rawSardHalaqas = context?.sardHalaqas || [];
  const evaluations = context?.evaluations || [];
  const addEvaluation = context?.addEvaluation || (async () => {});
  const updateEvaluation = context?.updateEvaluation || (async () => {});
  const deleteEvaluation = context?.deleteEvaluation || (async () => {});
  const setLastUsedWeek = context?.setLastUsedWeek || (() => {});
  const testScore = context?.testScore;
  const testName = context?.testName;
  const testDeductions = context?.testDeductions;
  const currentUser = context?.currentUser;

  // فحص ما إذا كان المعلم من خارج جامع عبري
  const isOutsideTeacher = useMemo(() => {
    return isTeacherFromOutside(teacherId, currentUser, rawHalaqas, rawSardHalaqas);
  }, [teacherId, currentUser, rawHalaqas, rawSardHalaqas]);

  // الطلاب المتاحون: إذا كان المعلم من خارج جامع عبري، يظهر له طلاب خارج جامع عبري فقط
  const students = useMemo(() => {
    if (!isOutsideTeacher) return rawStudents;
    return rawStudents.filter(s => isStudentFromOutside(s, rawHalaqas, rawSardHalaqas));
  }, [isOutsideTeacher, rawStudents, rawHalaqas, rawSardHalaqas]);

  // حلقات الحفظ المتاحة: إذا كان المعلم من خارج جامع عبري، تظهر له حلقات خارج عبري فقط
  const halaqas = useMemo(() => {
    if (!isOutsideTeacher) return rawHalaqas;
    return rawHalaqas.filter(h => h.category === 'outside');
  }, [isOutsideTeacher, rawHalaqas]);

  const showAmeerToTeachers = context?.showAmeerToTeachers ?? false;
  const canSeeAmeer = currentUser?.role === UserRole.SUPERVISOR || showAmeerToTeachers;

  const [currentStep, setCurrentStep] = useState<'selectStudent' | 'test'>('selectStudent');
  const [selectedWeek, setSelectedWeek] = useState<number | null>(1);
  const [activeStudent, setActiveStudent] = useState<Student | null>(null);

  useEffect(() => {
    if (context?.setTeacherSessionState) {
      context.setTeacherSessionState({
        activeView: 'test',
        step: currentStep,
        selectedWeek: selectedWeek,
      });
    }
  }, [currentStep, selectedWeek, context?.setTeacherSessionState]);

  const [passageGrades, setPassageGrades] = useState<Record<number, TestPassageGrade>>({});
  const [activePassageNumber, setActivePassageNumber] = useState<number>(1);
  const [passageNotice, setPassageNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const [notes, setNotes] = useState('');

  const [studentSearch, setStudentSearch] = useState('');
  const [isGuest, setIsGuest] = useState(false);
  const [existingEvaluation, setExistingEvaluation] = useState<Evaluation | null>(null);

  const [selectedSurahs, setSelectedSurahs] = useState<string[]>([]);
  const [isSurahsModified, setIsSurahsModified] = useState(false);
  const [isMushafOpen, setIsMushafOpen] = useState(false);

  // Suggested Test Passages Feature State (الافتراضي عدم التفعيل حسب الرغبة)
  const [isSuggestedPassagesEnabled, setIsSuggestedPassagesEnabled] = useState<boolean>(false);
  const [suggestedPassages, setSuggestedPassages] = useState<SuggestedTestPassage[]>([]);
  const [activePassageForMushaf, setActivePassageForMushaf] = useState<SuggestedTestPassage | null>(null);

  const activeStudentPassagesInfo = useMemo(() => {
    if (!activeStudent) return null;
    return getStudentTestPassagesInfo(activeStudent, evaluations);
  }, [activeStudent, evaluations]);

  const totalTestMaxScore = testScore ?? 20;
  const requiredPassages = activeStudentPassagesInfo?.requiredPassages ?? 3;
  const passageMaxScore = totalTestMaxScore / Math.max(1, requiredPassages);
  const fathDeduction = testDeductions?.fath ?? 1;
  const tashkeelDeduction = testDeductions?.tashkeel ?? 1;
  const tajweedDeduction = testDeductions?.tajweed ?? 0.5;

  const showPassageNotice = useCallback((message: string) => {
    setPassageNotice(message);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setPassageNotice(null);
      noticeTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const getPassageGrade = useCallback(
    (pNum: number): TestPassageGrade => {
      const existing = passageGrades[pNum];
      if (existing) return existing;
      return {
        passageNumber: pNum,
        fath: 0,
        tashkeel: 0,
        tajweed: 0,
        notMemorized: false,
        completed: false,
        score: roundTestScore(passageMaxScore),
        maxScore: roundTestScore(passageMaxScore),
      };
    },
    [passageGrades, passageMaxScore]
  );

  const completedPassages = useMemo(() => {
    const list: number[] = [];
    for (let i = 1; i <= requiredPassages; i++) {
      if (passageGrades[i]?.completed) {
        list.push(i);
      }
    }
    return list;
  }, [passageGrades, requiredPassages]);

  const allPassagesCompleted =
    requiredPassages > 0 && completedPassages.length === requiredPassages;

  const isPassageUnlocked = useCallback(
    (pNum: number): boolean => {
      if (pNum <= 1) return true;
      for (let prev = 1; prev < pNum; prev++) {
        if (!passageGrades[prev]?.completed) return false;
      }
      return true;
    },
    [passageGrades]
  );

  const passageScoresMap = useMemo(() => {
    const map: Record<number, number> = {};
    for (let i = 1; i <= requiredPassages; i++) {
      const g = getPassageGrade(i);
      map[i] = computePassageRawScore(
        g,
        passageMaxScore,
        fathDeduction,
        tashkeelDeduction,
        tajweedDeduction
      );
    }
    return map;
  }, [requiredPassages, getPassageGrade, passageMaxScore, fathDeduction, tashkeelDeduction, tajweedDeduction]);

  const { totalFath, totalTashkeel, totalTajweed, totalNotMemorizedCount, currentScore } = useMemo(() => {
    let f = 0;
    let ts = 0;
    let tj = 0;
    let nm = 0;
    let rawSum = 0;
    for (let i = 1; i <= requiredPassages; i++) {
      const g = getPassageGrade(i);
      f += g.fath || 0;
      ts += g.tashkeel || 0;
      tj += g.tajweed || 0;
      if (g.notMemorized) nm += 1;
      rawSum += passageScoresMap[i] ?? passageMaxScore;
    }
    return {
      totalFath: f,
      totalTashkeel: ts,
      totalTajweed: tj,
      totalNotMemorizedCount: nm,
      currentScore: Math.max(0, roundTestScore(rawSum)),
    };
  }, [requiredPassages, getPassageGrade, passageScoresMap, passageMaxScore]);

  const activeGrade = getPassageGrade(activePassageNumber);
  const activePassageRawScore = passageScoresMap[activePassageNumber] ?? passageMaxScore;
  const activePassageScore = roundTestScore(activePassageRawScore);
  const activePassageExhausted = activeGrade.notMemorized || activePassageRawScore <= 1e-9;

  const syncPassageSelection = useCallback(
    (targetNum: number) => {
      const clamped = Math.max(1, Math.min(requiredPassages, targetNum));
      setActivePassageNumber(clamped);
      if (isSuggestedPassagesEnabled && suggestedPassages.length > 0 && isMushafOpen) {
        const nextObj = suggestedPassages.find((p) => p.passageNumber === clamped) || null;
        if (nextObj) {
          setActivePassageForMushaf(nextObj);
        }
      }
    },
    [requiredPassages, isSuggestedPassagesEnabled, suggestedPassages, isMushafOpen]
  );

  const handleSelectPassageNumber = useCallback(
    (pNum: number) => {
      if (!isPassageUnlocked(pNum)) return;
      syncPassageSelection(pNum);
    },
    [isPassageUnlocked, syncPassageSelection]
  );

  const togglePassage = useCallback(
    (num: number) => {
      if (!isPassageUnlocked(num)) return;
      const cur = getPassageGrade(num);
      const willComplete = !cur.completed;
      setPassageGrades((prev) => ({
        ...prev,
        [num]: {
          ...cur,
          completed: willComplete,
          notMemorized: willComplete ? cur.notMemorized : false,
        },
      }));
      if (willComplete) {
        if (num < requiredPassages) {
          syncPassageSelection(num + 1);
          showPassageNotice(
            `تم اعتماد المقطع ${toArabicDigits(num)} ✅ — الانتقال للمقطع ${toArabicDigits(num + 1)}`
          );
        } else {
          showPassageNotice('تم تقييم جميع المقاطع ✅ يمكنك الآن حفظ النتيجة');
        }
      } else {
        syncPassageSelection(num);
      }
    },
    [isPassageUnlocked, getPassageGrade, requiredPassages, syncPassageSelection, showPassageNotice]
  );

  const handleTogglePassageNotMemorized = useCallback(
    (num: number) => {
      if (!isPassageUnlocked(num)) return;
      const cur = getPassageGrade(num);
      const nextNotMem = !cur.notMemorized;
      setPassageGrades((prev) => ({
        ...prev,
        [num]: {
          ...cur,
          fath: nextNotMem ? 0 : cur.fath,
          tashkeel: nextNotMem ? 0 : cur.tashkeel,
          tajweed: nextNotMem ? 0 : cur.tajweed,
          notMemorized: nextNotMem,
          completed: nextNotMem ? true : false,
          score: nextNotMem ? 0 : roundTestScore(passageMaxScore),
          maxScore: roundTestScore(passageMaxScore),
        },
      }));
      if (nextNotMem) {
        if (num < requiredPassages) {
          syncPassageSelection(num + 1);
          showPassageNotice(
            `المقطع ${toArabicDigits(num)}: غير حافظ (-${formatTestScoreAr(passageMaxScore)}) — الانتقال للمقطع ${toArabicDigits(num + 1)}`
          );
        } else {
          showPassageNotice(
            `المقطع ${toArabicDigits(num)}: غير حافظ (-${formatTestScoreAr(passageMaxScore)}) — اكتمل تقييم جميع المقاطع ✓`
          );
        }
      } else {
        syncPassageSelection(num);
      }
    },
    [isPassageUnlocked, getPassageGrade, passageMaxScore, requiredPassages, syncPassageSelection, showPassageNotice]
  );

  const updateActivePassageError = useCallback(
    (field: 'fath' | 'tashkeel' | 'tajweed', valOrUpdater: number | ((prev: number) => number)) => {
      const pNum = activePassageNumber;
      const cur = getPassageGrade(pNum);
      if (cur.notMemorized) return;

      const isIncrementAction = typeof valOrUpdater === 'function';
      const prevVal = cur[field] || 0;
      const computedNext = isIncrementAction ? valOrUpdater(prevVal) : valOrUpdater;
      const nextVal = Math.max(0, Number(computedNext) || 0);

      const curRawScore = computePassageRawScore(
        cur,
        passageMaxScore,
        fathDeduction,
        tashkeelDeduction,
        tajweedDeduction
      );
      if (nextVal > prevVal && curRawScore <= 1e-9) {
        return;
      }

      const updated: TestPassageGrade = {
        ...cur,
        [field]: nextVal,
      };
      const newRawScore = computePassageRawScore(
        updated,
        passageMaxScore,
        fathDeduction,
        tashkeelDeduction,
        tajweedDeduction
      );
      const reachedZero = newRawScore <= 1e-9;

      if (reachedZero) {
        updated.completed = true;
      }
      updated.score = roundTestScore(newRawScore);
      updated.maxScore = roundTestScore(passageMaxScore);

      setPassageGrades((prev) => ({
        ...prev,
        [pNum]: updated,
      }));

      if (reachedZero && nextVal > prevVal) {
        if (pNum < requiredPassages) {
          if (isIncrementAction) {
            syncPassageSelection(pNum + 1);
          }
          showPassageNotice(
            `انتهت درجة المقطع ${toArabicDigits(pNum)} (٠ / ${formatTestScoreAr(passageMaxScore)}) — الانتقال للمقطع ${toArabicDigits(pNum + 1)}`
          );
        } else {
          showPassageNotice(
            `انتهت درجة المقطع ${toArabicDigits(pNum)} (٠ / ${formatTestScoreAr(passageMaxScore)}) — اكتمل تقييم جميع المقاطع ✓`
          );
        }
      }
    },
    [
      activePassageNumber,
      getPassageGrade,
      passageMaxScore,
      fathDeduction,
      tashkeelDeduction,
      tajweedDeduction,
      requiredPassages,
      syncPassageSelection,
      showPassageNotice,
    ]
  );

  const setActiveFath = useCallback(
    (val: number | ((prev: number) => number)) => updateActivePassageError('fath', val),
    [updateActivePassageError]
  );
  const setActiveTashkeel = useCallback(
    (val: number | ((prev: number) => number)) => updateActivePassageError('tashkeel', val),
    [updateActivePassageError]
  );
  const setActiveTajweed = useCallback(
    (val: number | ((prev: number) => number)) => updateActivePassageError('tajweed', val),
    [updateActivePassageError]
  );

  const { newPages, previousWeekPages } = useMemo(() => {
    const newP = new Set<number>();
    const prevP = new Set<number>();
    
    if (activeStudent) {
      const studentPages = getMemorizedPagesData(activeStudent, evaluations);
      
      // إذا قام المعلم بتعديل سور الاختبار يدوياً، نعتمدها كنطاق الاختبار
      if (isSurahsModified && selectedSurahs.length > 0) {
        selectedSurahs.forEach(surah => {
          const sIndex = surahNames.indexOf(surah);
          if (sIndex > 0 && surahPagesMap[sIndex]) {
            surahPagesMap[sIndex].forEach(p => newP.add(p));
          }
        });
        
        // بقية صفحات المحفوظ الفعلي للطالب
        studentPages.totalSet.forEach(p => {
          if (!newP.has(p)) {
            prevP.add(p);
          }
        });
      } else {
        // الافتراضي: المحفوظ الفعلي الدقيق للطالب (الجديد + القديم) لتوزيع عادل تماماً على كامل المحفوظ
        studentPages.newSet.forEach(p => newP.add(p));
        studentPages.oldSet.forEach(p => {
          if (!newP.has(p)) {
            prevP.add(p);
          }
        });
      }
    }

    return { 
      newPages: Array.from(newP).sort((a, b) => a - b), 
      previousWeekPages: Array.from(prevP).sort((a, b) => a - b)
    };
  }, [activeStudent, selectedSurahs, isSurahsModified, evaluations]);

  // التحميل المسبق التلقائي لصفحات المصحف المصورة الخاصة بالاختبار في الخلفية فور اختيار الطالب
  useEffect(() => {
    const pagesToPreload = [...newPages, ...previousWeekPages];
    if (pagesToPreload.length > 0) {
      preloadMushafPages(pagesToPreload);
    }
  }, [newPages, previousWeekPages]);

  // توليد المقاطع المقترحة تلقائياً عند اختيار الطالب أو تغير نطاق صفحاته وتحميل صفحاتها مسبقاً
  useEffect(() => {
    if (activeStudent && activeStudentPassagesInfo) {
      const allStudentPages = Array.from(new Set([...newPages, ...previousWeekPages])).sort((a, b) => a - b);
      if (allStudentPages.length > 0) {
        const generated = generateSuggestedTestPassages(allStudentPages, activeStudentPassagesInfo.requiredPassages);
        setSuggestedPassages(generated);
        const passagePages = generated.flatMap(p => p.pages);
        if (passagePages.length > 0) {
          preloadMushafPages(passagePages);
        }
      } else {
        setSuggestedPassages([]);
      }
    } else {
      setSuggestedPassages([]);
    }
  }, [activeStudent?.id, activeStudentPassagesInfo?.requiredPassages, newPages.length, previousWeekPages.length]);

  const handleRegeneratePassages = () => {
    if (activeStudent && activeStudentPassagesInfo) {
      const allStudentPages = Array.from(new Set([...newPages, ...previousWeekPages])).sort((a, b) => a - b);
      const generated = generateSuggestedTestPassages(allStudentPages, activeStudentPassagesInfo.requiredPassages);
      setSuggestedPassages(generated);
      const passagePages = generated.flatMap(p => p.pages);
      if (passagePages.length > 0) {
        preloadMushafPages(passagePages);
      }
    }
  };

  const bottomSectionRef = useRef<HTMLDivElement>(null);
  const openedSuggestedPassageRef = useRef(false);

  const scrollToBottomSection = useCallback(() => {
    setTimeout(() => {
      if (bottomSectionRef.current) {
        bottomSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }
      window.scrollTo({
        top: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
        behavior: 'smooth'
      });
    }, 120);
  }, []);

  const handleCloseMushaf = useCallback(() => {
    setIsMushafOpen(false);
    if (isSuggestedPassagesEnabled && openedSuggestedPassageRef.current) {
      openedSuggestedPassageRef.current = false;
      scrollToBottomSection();
    }
  }, [isSuggestedPassagesEnabled, scrollToBottomSection]);

  const handleOpenPassageInMushaf = (passage: SuggestedTestPassage) => {
    if (!isPassageUnlocked(passage.passageNumber)) return;
    openedSuggestedPassageRef.current = true;
    setActivePassageNumber(passage.passageNumber);
    setActivePassageForMushaf(passage);
    setIsMushafOpen(true);
  };

  const handleOpenGeneralMushaf = () => {
    if (isSuggestedPassagesEnabled) {
      openedSuggestedPassageRef.current = true;
    }
    setActivePassageForMushaf(null);
    setIsMushafOpen(true);
  };

  const [isSurahOpen, setIsSurahOpen] = useState(false);
  const [surahSearchTerm, setSurahSearchTerm] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const calculateAutoSurahs = (student: Student) => {
    const regularEvaluations = evaluations.filter(e => e.studentId === student.id && !e.isTest && e.attendance === AttendanceStatus.PRESENT);
    const surahsSet = new Set<string>();
    regularEvaluations.forEach(e => {
        (e.surahs || []).forEach(s => surahsSet.add(s as string));
    });
    return Array.from(surahsSet);
  };

  // Test HALAQAS for this teacher
  const testHalaqas = useMemo(() => halaqas.filter(h => {
      // Teacher is responsible for testing if testTeacherId === teacherId
      // OR if testTeacherId is undefined and teacherId === teacherId
      return (h.testTeacherId !== undefined ? h.testTeacherId === teacherId : h.teacherId === teacherId);
  }).sort((a, b) => a.name.localeCompare(b.name, 'ar', { numeric: true })), [halaqas, teacherId]);

  const isFloating = testHalaqas.length === 0;

  const baseStudents = useMemo(() => {
    if (isGuest || isFloating) return [...students].sort(compareStudentsByNumber);
    const halaqaIds = new Set(testHalaqas.map(h => h.id));
    return students.filter(s => halaqaIds.has(s.halaqaId)).sort(compareStudentsByNumber);
  }, [students, testHalaqas, isGuest, isFloating]);

  const filteredStudents = useMemo(() => {
    return baseStudents.filter(s => isSmartMatch(s.name, studentSearch) || String(s.studentNumber ?? '').includes(studentSearch.trim()));
  }, [baseStudents, studentSearch]);

  // Test evaluations for this week
  const currentTestName = testName || `اختبار أسبوع ${selectedWeek}`;
  const weekEvaluations = useMemo(() => evaluations.filter(e => e.weekNumber === selectedWeek && e.isTest && (e.testName === currentTestName || (!e.testName && !testName))), [evaluations, selectedWeek, currentTestName, testName]);

  const loadExistingEvaluation = (student: Student) => {
    const stPassagesInfo = getStudentTestPassagesInfo(student, evaluations);
    const reqCount = stPassagesInfo.requiredPassages;
    const perPassageMax = totalTestMaxScore / Math.max(1, reqCount);
    setPassageNotice(null);

    const evaluation = weekEvaluations.find(e => e.studentId === student.id);
    if (evaluation) {
      setExistingEvaluation(evaluation);
      if (evaluation.testPassagesDetails && evaluation.testPassagesDetails.length === reqCount) {
        const restored: Record<number, TestPassageGrade> = {};
        let firstUncompleted = reqCount;
        let foundUncompleted = false;
        evaluation.testPassagesDetails.forEach((detail, idx) => {
          const pNum = detail.passageNumber || idx + 1;
          restored[pNum] = {
            passageNumber: pNum,
            fath: detail.fath || 0,
            tashkeel: detail.tashkeel || 0,
            tajweed: detail.tajweed || 0,
            notMemorized: Boolean(detail.notMemorized),
            completed: Boolean(detail.completed),
            score: roundTestScore(
              computePassageRawScore(detail, perPassageMax, fathDeduction, tashkeelDeduction, tajweedDeduction)
            ),
            maxScore: roundTestScore(perPassageMax),
          };
          if (!detail.completed && !foundUncompleted) {
            firstUncompleted = pNum;
            foundUncompleted = true;
          }
        });
        setPassageGrades(restored);
        setActivePassageNumber(firstUncompleted);
      } else {
        // استعادة تقييم اختبار قديم (قبل تقسيم الدرجات بالمقاطع) مع توزيع الأخطاء على المقاطع
        const restored = createInitialPassageGrades(reqCount, perPassageMax);
        let remNotMem = Math.min(reqCount, evaluation.testPassageChanges || 0);
        for (let i = reqCount; i >= 1 && remNotMem > 0; i--) {
          restored[i].notMemorized = true;
          restored[i].completed = true;
          restored[i].score = 0;
          remNotMem--;
        }
        let remFath = evaluation.testFathErrors || 0;
        let remTashkeel = evaluation.testTashkeelErrors || 0;
        let remTajweed = evaluation.testTajweedErrors || 0;

        for (let i = 1; i <= reqCount; i++) {
          restored[i].completed = true;
          if (restored[i].notMemorized) continue;
          let budget = perPassageMax;
          while (remFath > 0 && budget > 1e-9) {
            restored[i].fath += 1;
            remFath -= 1;
            budget -= fathDeduction;
          }
          while (remTashkeel > 0 && budget > 1e-9) {
            restored[i].tashkeel += 1;
            remTashkeel -= 1;
            budget -= tashkeelDeduction;
          }
          while (remTajweed > 0 && budget > 1e-9) {
            restored[i].tajweed += 1;
            remTajweed -= 1;
            budget -= tajweedDeduction;
          }
          restored[i].score = roundTestScore(Math.max(0, budget));
        }
        setPassageGrades(restored);
        setActivePassageNumber(reqCount);
      }
      setNotes(evaluation.notes || '');
      setSelectedSurahs(evaluation.surahs || []);
      setIsSurahsModified(false);
    } else {
      setExistingEvaluation(null);
      setPassageGrades(createInitialPassageGrades(reqCount, perPassageMax));
      setActivePassageNumber(1);
      setNotes('');
      const autoSurahs = calculateAutoSurahs(student);
      setSelectedSurahs(autoSurahs);
      setIsSurahsModified(false);
    }
  };

  const handleSave = async () => {
    if (!selectedWeek || !activeStudent || !allPassagesCompleted) return;
    
    setIsSaving(true);
    const dateStr = new Date().toLocaleDateString('en-GB');

    const passagesDetailsList: TestPassageGrade[] = Array.from({ length: requiredPassages }, (_, i) => {
      const pNum = i + 1;
      const g = getPassageGrade(pNum);
      return {
        passageNumber: pNum,
        fath: g.fath || 0,
        tashkeel: g.tashkeel || 0,
        tajweed: g.tajweed || 0,
        notMemorized: Boolean(g.notMemorized),
        completed: Boolean(g.completed),
        score: roundTestScore(passageScoresMap[pNum] ?? passageMaxScore),
        maxScore: roundTestScore(passageMaxScore),
      };
    });

    const evalData: Evaluation = {
        id: existingEvaluation ? existingEvaluation.id : Date.now(),
        studentId: activeStudent.id,
        halaqaId: activeStudent.halaqaId,
        teacherId,
        weekNumber: selectedWeek,
        attendance: AttendanceStatus.PRESENT,
        evaluationDate: existingEvaluation?.evaluationDate || dateStr,
        isTest: true,
        testName: testName || `اختبار أسبوع ${selectedWeek}`,
        testFathErrors: totalFath,
        testTashkeelErrors: totalTashkeel,
        testTajweedErrors: totalTajweed,
        testPassageChanges: totalNotMemorizedCount,
        testMaxScore: totalTestMaxScore,
        testTotalScore: currentScore,
        testPassagesDetails: passagesDetailsList,
        surahs: selectedSurahs.length > 0 ? selectedSurahs : undefined,
        notes: notes || null,
        updatedAt: Date.now()
    };

    try {
        if (existingEvaluation) {
            await updateEvaluation(evalData);
            onFormSubmit('update');
        } else {
            await updateEvaluation(evalData);
            onFormSubmit('add');
            setExistingEvaluation(evalData);
        }
        
        setSaveSuccess(true);
        setTimeout(() => {
            setLastUsedWeek(selectedWeek);
            setCurrentStep('selectStudent');
            setActiveStudent(null);
            setSaveSuccess(false);
            setIsSaving(false);
        }, 1500);
    } catch (error) {
        setIsSaving(false);
        console.error("Save error:", error);
    }
  };

  // Wake Lock effect
  React.useEffect(() => {
    let wakeLock: any = null;
    let isMounted = true;
    
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && (navigator as any).wakeLock) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch (err: any) {
        console.log(`Wake Lock error: ${err?.name}, ${err?.message}`);
      }
    };

    if (currentStep === 'test') {
      requestWakeLock().catch(e => console.log(e));
    }

    const handleVisibilityChange = () => {
      if (wakeLock !== null && document.visibilityState === 'visible' && currentStep === 'test') {
        requestWakeLock().catch(e => console.log(e));
      }
    };
    
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeLock !== null) {
        try {
          const p = wakeLock.release();
          if (p && p.catch) p.catch((e: any) => console.log(e));
        } catch(e) {
          console.log(e);
        }
      }
    };
  }, [currentStep]);

  // الاحتفاظ بأحدث قيم نموذج الاختبار عبر ref لمنع إعادة تسجيل معالج الرجوع مع كل خطأ
  const testStateRef = React.useRef({
    totalFath,
    totalTashkeel,
    totalTajweed,
    totalNotMemorizedCount,
    completedCount: completedPassages.length,
    notes,
    isMushafOpen,
    isSurahOpen,
    handleCloseMushaf,
  });

  useEffect(() => {
    testStateRef.current = {
      totalFath,
      totalTashkeel,
      totalTajweed,
      totalNotMemorizedCount,
      completedCount: completedPassages.length,
      notes,
      isMushafOpen,
      isSurahOpen,
      handleCloseMushaf,
    };
  });

  // معالج الرجوع الآمن عند التواجد في خطوة تقييم الطالب لمنع الخروج المفاجئ
  useEffect(() => {
    if (currentStep === 'test') {
      return registerBackHandler(() => {
        const {
          totalFath: f,
          totalTashkeel: ts,
          totalTajweed: tj,
          totalNotMemorizedCount: nm,
          completedCount,
          notes: n,
          isMushafOpen: mOpen,
          isSurahOpen: sOpen,
          handleCloseMushaf: closeM,
        } = testStateRef.current;
        if (mOpen) {
          closeM();
          return true;
        }
        if (sOpen) {
          setIsSurahOpen(false);
          return true;
        }
        if (f > 0 || ts > 0 || tj > 0 || nm > 0 || completedCount > 0 || (n && n.trim() !== '')) {
          if (window.confirm('هل تريد الرجوع لاختيار طالب آخر؟ سيتم فقدان الدرجات غير المحفوظة.')) {
            setCurrentStep('selectStudent');
            setActiveStudent(null);
          }
        } else {
          setCurrentStep('selectStudent');
          setActiveStudent(null);
        }
        return true;
      });
    }
  }, [currentStep]);

  // Helper for student progress display (similar to OverviewTable)
  const SURAH_JUZ_MAPPING: Record<string, number[]> = {
    "الفاتحة": [1], "البقرة": [1, 2, 3], "آل عمران": [3, 4], "النساء": [4, 5, 6],
    "المائدة": [6, 7], "الأنعام": [7, 8], "الأعراف": [8, 9], "الأنفال": [9, 10], "التوبة": [10, 11],
    "يونس": [11], "هود": [11, 12], "يوسف": [12, 13], "الرعد": [13], "إبراهيم": [13],
    "الحجر": [14], "النحل": [14], "الإسراء": [15], "الكهف": [15, 16], "مريم": [16], "طه": [16],
    "الأنبياء": [17], "الحج": [17], "المؤمنون": [18], "النور": [18], "الفرقان": [18, 19],
    "الشعراء": [19], "النمل": [19, 20], "القصص": [20], "العنكبوت": [20, 21], "الروم": [21],
    "لقمان": [21], "السجدة": [21], "الأحزاب": [21, 22], "سبأ": [22], "فاطر": [22], "يس": [22, 23],
    "الصافات": [23], "ص": [23], "الزمر": [23, 24], "غافر": [24], "فصلت": [24, 25], "الشورى": [25],
    "الزخرف": [25], "الدخان": [25], "الجاثية": [25], "الأحقاف": [26], "محمد": [26], "الفتح": [26],
    "الحجرات": [26], "ق": [26], "الذاريات": [26, 27], "الطور": [27], "النجم": [27], "القمر": [27],
    "الرحمن": [27], "الواقعة": [27], "الحديد": [27], "المجادلة": [28], "الحشر": [28], "الممتحنة": [28],
    "الصف": [28], "الجمعة": [28], "المنافقون": [28], "التغابن": [28], "الطلاق": [28], "التحريم": [28],
    "الملك": [29], "القلم": [29], "الحاقة": [29], "المعارج": [29], "نوح": [29], "الجن": [29],
    "المزمل": [29], "المدثر": [29], "القيامة": [29], "الإنسان": [29], "المرسلات": [29], "النبأ": [30],
    "النازعات": [30], "عبس": [30], "التكوير": [30], "الإنفطار": [30], "المطففين": [30], "الإنشقاق": [30],
    "البروج": [30], "الطارق": [30], "الأعلى": [30], "الغاشية": [30], "الفجر": [30], "البلد": [30],
    "الشمس": [30], "الليل": [30], "الضحى": [30], "الشرح": [30], "التين": [30], "العلق": [30],
    "القدر": [30], "البينة": [30], "الزلزلة": [30], "العاديات": [30], "القارعة": [30], "التكاثر": [30],
    "العصر": [30], "الهمزة": [30], "الفيل": [30], "قريش": [30], "الماعون": [30], "الكوثر": [30],
    "الكافرون": [30], "النصر": [30], "المسد": [30], "الإخلاص": [30], "الفلق": [30], "الناس": [30]
  };

  const getStudentProgress = (studentId: number) => {
    const student = students.find(s => s.id === studentId);
    if (!student) {
      return { surahs: '—', juzs: '—', level: 'لم يحدد مستوى بعد' };
    }

    const pagesData = getMemorizedPagesData(student, evaluations);
    const manualLvl = normalizeStudentLevel(student.manualStudentLevel || student.manualLevel);
    const calculatedLevel = manualLvl || calculateStudentLevel(pagesData.totalCount);

    if (student.useManualData) {
      return {
        surahs: student.manualSurahs?.join('، ') || '—',
        juzs: student.manualParts?.join('، ') || '—',
        level: calculatedLevel
      };
    }

    const studentEvaluations = evaluations.filter(e => e.studentId === studentId && e.surahs && e.surahs.length > 0 && !e.isTest);
    const uniqueSurahs = new Set<string>();
    const uniqueJuzs = new Set<number>();
    
    studentEvaluations.forEach(e => {
      e.surahs?.forEach(s => {
        uniqueSurahs.add(s as string);
        const juzs = SURAH_JUZ_MAPPING[s as string] || [];
        juzs.forEach(j => uniqueJuzs.add(j));
      });
    });

    return {
      surahs: Array.from(uniqueSurahs).join('، '),
      juzs: Array.from(uniqueJuzs).sort((a, b) => a - b).join('، '),
      level: calculatedLevel
    };
  };

  const Nav = ({ back, next, nextState, preventNext }: any) => (
    <div className="flex flex-col-reverse sm:flex-row justify-between items-stretch sm:items-center gap-3 mt-8 pt-4 border-t border-gray-100 dark:border-gray-700">
      {back ? (
        <button onClick={back} className="px-6 py-3 text-sm font-bold text-gray-500 bg-gray-100 rounded-xl hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600 transition-colors text-center w-full sm:w-auto">
          رجوع
        </button>
      ) : <div className="hidden sm:block"></div>}
      {next && (
        <button onClick={next} disabled={preventNext} className={`px-8 py-3 text-sm font-bold text-white rounded-xl shadow-md transition-all active:scale-95 text-center w-full sm:w-auto ${preventNext ? 'bg-indigo-300 cursor-not-allowed dark:bg-indigo-900' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
          {nextState || "التالي"}
        </button>
      )}
    </div>
  );

  return (
    <>
    <div className="bg-white p-3 sm:p-6 rounded-3xl shadow-xl border border-gray-100 dark:bg-gray-800 dark:border-gray-700 max-w-2xl mx-auto min-h-[400px]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-8 pb-4 border-b border-gray-100 dark:border-gray-700">
             <div className="flex items-center gap-3">
               <div className="w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center dark:bg-indigo-900/40">
                   <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z"/></svg>
               </div>
               <div>
                  <h2 className="text-xl font-black text-gray-800 dark:text-white">{testName || 'تقييم الاختبارات'}</h2>
                  <div className="text-xs font-bold text-gray-400 mt-1 flex items-center gap-2">
                      <span className={currentStep === 'selectStudent' ? 'text-indigo-600 dark:text-indigo-400' : ''}>الطالب</span> / 
                      <span className={currentStep === 'test' ? 'text-indigo-600 dark:text-indigo-400' : ''}>التقييم</span>
                  </div>
               </div>
             </div>
             {onReturnToMenu && (
               <button
                 type="button"
                 onClick={onReturnToMenu}
                 className="px-3 py-1.5 text-xs font-black text-gray-600 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 rounded-xl transition-all flex items-center gap-1.5"
               >
                 <span>القائمة الرئيسية</span>
                 <span>←</span>
               </button>
             )}
        </div>

        {currentStep === 'selectStudent' && (
            <div className="space-y-4 animate-in fade-in slide-in-from-right-4 duration-300">
                <div className="flex justify-between items-center px-1">
                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider">
                        {isFloating ? 'البحث في جميع الحلقات' : (isGuest ? 'البحث في جميع الحلقات' : 'طلابي المخصصين للاختبار')}
                    </p>
                    {!isFloating && (
                        <button 
                            type="button" 
                            onClick={() => setIsGuest(!isGuest)} 
                            className="text-[10px] font-black text-indigo-600 underline hover:text-indigo-800 transition-colors"
                        >
                            {isGuest ? 'العودة لطلابي' : 'تقييم طالب من حلقة أخرى'}
                        </button>
                    )}
                </div>

                <div className="relative flex items-center">
                    <input type="text" placeholder="البحث عن طالب للإختبار..." value={studentSearch} onChange={e => setStudentSearch(e.target.value)} className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-bold focus:border-indigo-500 dark:bg-gray-700 dark:border-gray-600 dark:text-white" />
                    <svg className="absolute left-3 top-3.5 h-5 w-5 text-gray-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                    {studentSearch && (
                        <button
                            type="button"
                            onClick={() => setStudentSearch('')}
                            className="absolute left-9 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-600 dark:text-gray-200 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                            title="مسح البحث"
                        >
                            ✕
                        </button>
                    )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 p-1">
                    {filteredStudents.map(student => {
                        const isEvaluated = weekEvaluations.some(e => e.studentId === student.id);
                        const studentHalaqa = halaqas.find(h => h.id === student.halaqaId);
                        const isAmeer = canSeeAmeer && studentHalaqa?.ameerStudentId === student.id;
                        const stPassagesInfo = getStudentTestPassagesInfo(student, evaluations);
                        return (
                            <button 
                                key={student.id} 
                                onClick={() => { setActiveStudent(student); loadExistingEvaluation(student); setCurrentStep('test'); }}
                                className={`flex flex-col text-right p-4 rounded-2xl border-2 transition-all group hover:scale-[1.02] whitespace-nowrap overflow-hidden ${student.name.length > 35 ? 'text-[11px]' : 'text-sm'} sm:text-base ${isAmeer ? 'bg-amber-50/70 border-amber-300 dark:bg-amber-950/30 dark:border-amber-800' : isEvaluated ? 'bg-indigo-50/50 border-indigo-200 dark:bg-indigo-900/20 dark:border-indigo-800' : 'bg-white border-gray-100 hover:border-indigo-300 hover:shadow-md dark:bg-gray-800 dark:border-gray-700'}`}
                            >
                                <span className={`font-black mb-1 truncate w-full flex items-center gap-1.5 ${isAmeer ? 'text-amber-800 dark:text-amber-300' : isEvaluated ? 'text-indigo-800 dark:text-indigo-300' : 'text-gray-800 dark:text-gray-200'}`}>
                                    {student.studentNumber !== undefined && (
                                        <span className="px-1.5 py-0.2 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200 shrink-0">
                                            #{student.studentNumber}
                                        </span>
                                    )}
                                    <span className="truncate">{student.name}</span>
                                </span>
                                {isAmeer && (
                                    <span className="text-[10px] text-amber-700 dark:text-amber-400 font-bold leading-tight -mt-0.5 mb-1 text-right w-full">
                                        (أمير الحلقة)
                                    </span>
                                )}
                                {student.isAlAmeen && (
                                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold leading-tight -mt-0.5 mb-1 text-right w-full">
                                        (من طلاب الأمين)
                                    </span>
                                )}
                                <div className="flex items-center justify-between gap-1 w-full mt-0.5">
                                    <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 truncate">{studentHalaqa?.name || 'بدون حلقة'}</span>
                                    <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 rounded-md border border-amber-200 dark:border-amber-800/50 flex-shrink-0">
                                        🎯 {stPassagesInfo.passagesText}
                                    </span>
                                </div>
                                {isEvaluated && <span className="text-[9px] font-bold text-indigo-600 bg-indigo-100 px-2 py-0.5 rounded-full inline-block mt-2 self-start dark:bg-indigo-900 dark:text-indigo-300 tracking-wider">تم الاختبار ✓</span>}
                            </button>
                        );
                    })}
                </div>
            </div>
        )}

        {currentStep === 'test' && activeStudent && (() => {
            const ErrorCounter = ({ label, value, onChange, incrementText = "-1", color = "red", disabledClick = false, disabledInput = false }: any) => {
                const colorConfig = {
                    red: {
                        container: 'bg-gradient-to-r sm:bg-gradient-to-b from-rose-50/90 to-red-50/70 dark:from-rose-950/40 dark:to-red-950/30 border-2 border-rose-200 dark:border-rose-800/70 hover:border-rose-400 dark:hover:border-rose-600',
                        badge: 'bg-rose-600 text-white',
                        text: 'text-rose-950 dark:text-rose-100 group-hover:text-rose-700',
                        subtext: 'text-rose-700/80 dark:text-rose-400',
                        input: 'text-rose-600 dark:text-rose-400 placeholder:text-rose-200 dark:placeholder:text-rose-900/40',
                        circleBorder: 'border-rose-400 dark:border-rose-500',
                    },
                    amber: {
                        container: 'bg-gradient-to-r sm:bg-gradient-to-b from-amber-50/90 to-orange-50/70 dark:from-amber-950/40 dark:to-orange-950/30 border-2 border-amber-200 dark:border-amber-800/70 hover:border-amber-400 dark:hover:border-amber-600',
                        badge: 'bg-amber-600 text-white',
                        text: 'text-amber-950 dark:text-amber-100 group-hover:text-amber-700',
                        subtext: 'text-amber-700/80 dark:text-amber-400',
                        input: 'text-amber-600 dark:text-amber-400 placeholder:text-amber-200 dark:placeholder:text-amber-900/40',
                        circleBorder: 'border-amber-400 dark:border-amber-500',
                    },
                    yellow: {
                        container: 'bg-gradient-to-r sm:bg-gradient-to-b from-teal-50/90 to-emerald-50/70 dark:from-teal-950/40 dark:to-emerald-950/30 border-2 border-teal-200 dark:border-teal-800/70 hover:border-teal-400 dark:hover:border-teal-600',
                        badge: 'bg-teal-600 text-white',
                        text: 'text-teal-950 dark:text-teal-100 group-hover:text-teal-700',
                        subtext: 'text-teal-700/80 dark:text-teal-400',
                        input: 'text-teal-600 dark:text-teal-400 placeholder:text-teal-200 dark:placeholder:text-teal-900/40',
                        circleBorder: 'border-teal-400 dark:border-teal-500',
                    },
                    purple: {
                        container: 'bg-gradient-to-r sm:bg-gradient-to-b from-purple-50/95 to-indigo-50/80 dark:from-purple-950/40 dark:to-indigo-950/30 border-2 border-purple-200 dark:border-purple-800/70 hover:border-purple-400 dark:hover:border-purple-600',
                        badge: 'bg-purple-600 text-white',
                        text: 'text-purple-950 dark:text-purple-100 group-hover:text-purple-700',
                        subtext: 'text-purple-700/80 dark:text-purple-400',
                        input: 'text-purple-600 dark:text-purple-400 placeholder:text-purple-200 dark:placeholder:text-purple-900/40',
                        circleBorder: 'border-purple-400 dark:border-purple-500',
                    },
                };
                const currentConfig = colorConfig[color as keyof typeof colorConfig] || colorConfig.red;

                return (
                <div 
                    onClick={() => {
                      if (disabledClick) return;
                      onChange((prev: number) => (Number(prev) || 0) + 1);
                    }} 
                    className={`rounded-2xl shadow-xs overflow-hidden flex items-stretch group transition-all h-14 sm:h-18 ${currentConfig.container} ${
                      disabledClick ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer active:scale-[0.98]'
                    }`}
                >
                    <div className="flex-1 flex items-center justify-between px-3 sm:px-4 select-none">
                        <div className="flex items-center gap-1.5">
                            <span className={`text-xs sm:text-sm font-black px-2 py-0.5 rounded-lg shadow-xs ${currentConfig.badge}`}>
                                {incrementText}
                            </span>
                        </div>
                        <div className="flex items-center gap-1.5 sm:gap-2">
                            <span className={`text-sm sm:text-base font-black text-right ${currentConfig.text}`}>{label}</span>
                        </div>
                    </div>
                    <div className="px-2.5 sm:px-4 flex items-center justify-center">
                        <div className={`w-14 sm:w-16 h-11 sm:h-12 rounded-full bg-white dark:bg-gray-900 border-2 ${currentConfig.circleBorder} shadow-sm flex items-center justify-center overflow-hidden`}>
                            <input 
                                onClick={(e) => e.stopPropagation()} 
                                type="number" 
                                min="0" 
                                disabled={disabledInput}
                                value={safeInputNumber(value)} 
                                placeholder="0" 
                                onChange={(e) => onChange(Math.max(0, parseSafeNumber(e.target.value)))} 
                                onFocus={(e) => e.target.select()} 
                                className={`w-full h-full text-center text-xl sm:text-2xl font-black bg-transparent ${currentConfig.input} focus:opacity-90 border-0 border-none outline-none focus:outline-none focus:ring-0 focus:border-0 shadow-none ring-0 p-0 m-0 rounded-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none z-10 disabled:opacity-50`} 
                            />
                        </div>
                    </div>
                </div>
                );
            };

            const activeHalaqa = halaqas.find(h => h.id === activeStudent.halaqaId);
            const isActiveAmeer = canSeeAmeer && activeHalaqa?.ameerStudentId === activeStudent.id;

            return (
              <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
                <div className="bg-indigo-50 dark:bg-indigo-900/30 p-2.5 sm:p-4 rounded-2xl border border-indigo-100 dark:border-indigo-800">
                    <div className="flex items-center gap-2 px-0.5">
                        <span className="text-xl">{isActiveAmeer ? '👑' : '👤'}</span>
                        {activeStudent.studentNumber !== undefined && (
                            <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200">
                                #{activeStudent.studentNumber}
                            </span>
                        )}
                        <p className={`text-base sm:text-lg font-black mb-0.5 ${isActiveAmeer ? 'text-amber-800 dark:text-amber-300' : 'text-indigo-900 dark:text-indigo-100'}`}>{activeStudent.name}</p>
                    </div>
                    {isActiveAmeer && (
                        <p className="text-xs font-bold text-amber-700 dark:text-amber-400 -mt-0.5 mb-1 px-0.5">
                            (أمير الحلقة)
                        </p>
                    )}
                    {activeStudent.isAlAmeen && (
                        <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mb-1 px-0.5">
                            (من طلاب الأمين)
                        </p>
                    )}
                    
                    <div className="mt-2 mb-3">
                        <StudentProgressInfo student={activeStudent} />
                    </div>

                    {/* بطاقة ضابط وتفعيل المقاطع المقترحة للاختبار */}
                    {activeStudentPassagesInfo && (
                      <div className="my-2 sm:my-3 rounded-xl sm:rounded-2xl border sm:border-2 border-amber-300/90 dark:border-amber-700/80 bg-gradient-to-br from-amber-500/10 via-amber-50/40 to-amber-500/5 dark:from-amber-950/40 dark:via-gray-900/80 dark:to-gray-900/60 p-2.5 sm:p-4.5 shadow-xs space-y-2.5 sm:space-y-3.5">
                        {/* العنوان وزر تفعيل/إلغاء المقاطع المقترحة */}
                        <div className="space-y-2 sm:space-y-3 pb-2 sm:pb-3 border-b border-amber-200/80 dark:border-amber-800/70">
                          {/* سطر معلومات المقاطع المطلوبة ومستوى الطالب */}
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="p-1.5 sm:p-2 bg-amber-500/20 dark:bg-amber-900/60 rounded-lg sm:rounded-xl border border-amber-300/60 dark:border-amber-700 text-amber-900 dark:text-amber-200 flex items-center justify-center shrink-0">
                                <Target className="w-4 h-4 sm:w-5 sm:h-5" />
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                                  <span className="font-black text-amber-950 dark:text-amber-100 text-xs sm:text-base">
                                    مقاطع الاختبار المطلوبة: {activeStudentPassagesInfo.passagesText}
                                  </span>
                                  <span className="text-[10px] sm:text-xs font-black bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100 px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg border border-amber-300/70 dark:border-amber-700 shrink-0">
                                    {activeStudentPassagesInfo.tierLabel}
                                  </span>
                                  <span className="text-[10px] sm:text-xs font-black bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg border border-indigo-200 dark:border-indigo-700 shrink-0">
                                    لكل مقطع: {formatTestScoreAr(passageMaxScore)} درجات
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* مؤشر الإنجاز العددي */}
                            <div className="flex items-center gap-1.5 bg-white dark:bg-gray-800 px-2 sm:px-3 py-0.5 sm:py-1 rounded-lg sm:rounded-xl border border-amber-200 dark:border-gray-700 shadow-2xs">
                              <span className="text-[11px] sm:text-xs font-black text-amber-950 dark:text-amber-200">
                                المُقيّم: {toArabicDigits(completedPassages.length)} من {toArabicDigits(requiredPassages)}
                              </span>
                              {allPassagesCompleted ? (
                                <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/80 px-1.5 py-0.5 rounded-md">
                                  مكتمل ✓
                                </span>
                              ) : null}
                            </div>
                          </div>

                          {/* شريط التقدم المرئي للأجهزة الذكية */}
                          <div className="w-full bg-amber-200/60 dark:bg-gray-700 h-1.5 sm:h-2 rounded-full overflow-hidden">
                            <div
                              className="bg-gradient-to-r from-emerald-500 to-emerald-600 h-full rounded-full transition-all duration-300 ease-out"
                              style={{
                                width: `${Math.min(100, Math.round((completedPassages.length / Math.max(1, requiredPassages)) * 100))}%`
                              }}
                            />
                          </div>

                          {/* أزرار التحكم في تفعيل المقاطع المقترحة وإعادة التوليد */}
                          <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 pt-0.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setIsSuggestedPassagesEnabled(prev => !prev)}
                              className={`min-h-[36px] sm:min-h-[42px] px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer select-none active:scale-95 flex items-center justify-center gap-1.5 sm:gap-2 shadow-sm border-2 whitespace-nowrap ${
                                isSuggestedPassagesEnabled
                                  ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-800 dark:border-amber-400 ring-2 sm:ring-4 ring-amber-400/40 shadow-amber-500/25 shadow-md'
                                  : 'bg-white dark:bg-gray-800 text-amber-950 dark:text-amber-200 border-amber-500 dark:border-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 ring-2 ring-amber-300/30'
                              }`}
                              title={isSuggestedPassagesEnabled ? 'المقاطع المقترحة مفعلة - انقر للإلغاء' : 'انقر لتفعيل المقاطع المقترحة'}
                            >
                              <Sparkles className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${isSuggestedPassagesEnabled ? 'text-amber-200' : 'text-amber-600 dark:text-amber-400'}`} />
                              <span>تفعيل المقاطع المقترحة</span>
                              {isSuggestedPassagesEnabled && (
                                <span className="w-2 h-2 rounded-full bg-white animate-pulse inline-block mr-0.5" />
                              )}
                            </button>

                            {isSuggestedPassagesEnabled && (
                              <button
                                type="button"
                                onClick={handleRegeneratePassages}
                                className="px-2 py-1 sm:px-2.5 sm:py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold transition-all active:scale-95 flex items-center justify-center gap-1 shadow-2xs shrink-0"
                                title="إعادة توزيع المقاطع المقترحة"
                              >
                                <Shuffle className="w-3 h-3 shrink-0" />
                                <span>إعادة المقترحات</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* في حال تفعيل المقاطع المقترحة: زر فتح موحد وقائمة المقاطع المتدرجة */}
                        {isSuggestedPassagesEnabled && suggestedPassages.length > 0 ? (
                          <div className="space-y-2">
                            {/* زر موحد لفتح المقطع الحالي في المصحف */}
                            <button
                              type="button"
                              onClick={() => {
                                const targetPassage =
                                  suggestedPassages.find(p => p.passageNumber === activePassageNumber && isPassageUnlocked(p.passageNumber)) ||
                                  suggestedPassages.find(p => !completedPassages.includes(p.passageNumber) && isPassageUnlocked(p.passageNumber)) ||
                                  suggestedPassages[0];
                                if (targetPassage) handleOpenPassageInMushaf(targetPassage);
                              }}
                              className="w-full min-h-[44px] sm:min-h-[48px] px-3.5 sm:px-4 py-2 sm:py-2.5 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-white font-black rounded-xl sm:rounded-2xl shadow-sm hover:shadow transition-all active:scale-98 flex items-center justify-between gap-2.5 border-2 border-amber-600 dark:border-amber-500 cursor-pointer select-none"
                              title="انقر لفتح المقطع الحالي في المصحف"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="p-1.5 bg-white/20 rounded-lg shrink-0">
                                  <BookOpen className="w-5 h-5 text-white" />
                                </div>
                                <span className="text-xs sm:text-base font-black">
                                  فتح المقطع {toArabicDigits(activePassageNumber)} في المصحف
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 bg-black/25 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-white/20">
                                <span className="hidden sm:inline">عرض المصحف</span>
                                <ArrowLeft className="w-4 h-4" />
                              </div>
                            </button>

                            {/* قائمة المقاطع المقترحة مع القفل التسلسلي ودرجة كل مقطع وزر غير حافظ */}
                            <div className="bg-amber-50/70 dark:bg-gray-850/80 rounded-xl sm:rounded-2xl border border-amber-200/90 dark:border-gray-700/90 p-1.5 sm:p-2 space-y-1.5 shadow-2xs">
                              {suggestedPassages.map((passage) => {
                                const pNum = passage.passageNumber;
                                const pGrade = getPassageGrade(pNum);
                                const isDone = Boolean(pGrade.completed);
                                const isCurrent = activePassageNumber === pNum;
                                const unlocked = isPassageUnlocked(pNum);
                                const pScore = roundTestScore(passageScoresMap[pNum] ?? passageMaxScore);
                                const singlePassageText = passage.description && passage.description.startsWith('صفحة')
                                  ? passage.description
                                  : formatPassageDescription(
                                      passage.pages,
                                      passage.startSurahId,
                                      passage.startAyah,
                                      passage.endSurahId,
                                      passage.endAyah
                                    );

                                return (
                                  <div
                                    key={passage.id}
                                    className={`flex items-start justify-between gap-2 sm:gap-2.5 p-2 sm:py-2.5 sm:px-3 rounded-lg sm:rounded-xl transition-all border ${
                                      !unlocked
                                        ? 'bg-gray-100/80 dark:bg-gray-800/50 border-gray-200 dark:border-gray-700/70 opacity-60'
                                        : isCurrent
                                          ? 'bg-indigo-50/90 dark:bg-indigo-950/35 border-indigo-400 dark:border-indigo-500 ring-2 ring-indigo-300/60 dark:ring-indigo-600/40 text-gray-900 dark:text-white'
                                          : isDone
                                            ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800/80 text-emerald-950 dark:text-emerald-100'
                                            : 'bg-white/95 dark:bg-gray-800/90 border-amber-200/80 dark:border-gray-700 hover:border-amber-300 text-gray-800 dark:text-gray-200'
                                    }`}
                                  >
                                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                      {/* مربع تعيين ✅ لإنجاز المقطع */}
                                      <button
                                        type="button"
                                        disabled={!unlocked}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          togglePassage(pNum);
                                        }}
                                        className={`w-7 h-7 min-w-[28px] min-h-[28px] rounded-lg shrink-0 mt-0.5 flex items-center justify-center transition-all border-2 select-none ${
                                          !unlocked
                                            ? 'bg-gray-200 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-400 cursor-not-allowed'
                                            : isDone
                                              ? 'bg-emerald-600 border-emerald-700 text-white shadow-xs cursor-pointer active:scale-90'
                                              : 'bg-white dark:bg-gray-700 border-[#78350f] dark:border-amber-600 hover:bg-amber-50 dark:hover:bg-gray-650 cursor-pointer active:scale-90'
                                        }`}
                                        title={
                                          !unlocked
                                            ? 'مقفل حتى تقييم المقطع السابق وتعيين ✅'
                                            : isDone
                                              ? 'تم التقييم - انقر للإلغاء'
                                              : 'تعيين ✅ للمقطع والانتقال للتالي'
                                        }
                                      >
                                        {!unlocked ? (
                                          <Lock className="w-3.5 h-3.5" />
                                        ) : isDone ? (
                                          <Check className="w-4 h-4 text-white stroke-[3.5]" />
                                        ) : null}
                                      </button>

                                      {/* تفاصيل المقطع مع درجته الخاصة */}
                                      <div 
                                        className={`flex-1 min-w-0 select-none ${unlocked ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                                        onClick={() => {
                                          if (!unlocked) return;
                                          handleOpenPassageInMushaf(passage);
                                        }}
                                        title={
                                          unlocked
                                            ? 'انقر لفتح هذا المقطع في المصحف'
                                            : 'أكمل تقييم المقطع السابق أولاً لفتح هذا المقطع'
                                        }
                                      >
                                        <div className="text-xs sm:text-sm leading-relaxed">
                                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                                            <span className="font-black text-amber-900 dark:text-amber-300 shrink-0">
                                              المقطع {toArabicDigits(pNum)}.
                                            </span>
                                            <span className={`font-bold ${isDone ? 'text-emerald-950 dark:text-emerald-100' : 'text-gray-800 dark:text-gray-200'} break-words whitespace-normal`}>
                                              {singlePassageText}
                                            </span>
                                            <span className={`text-[10px] sm:text-[11px] font-black px-1.5 py-0.5 rounded-md border shrink-0 ${
                                              pGrade.notMemorized || pScore <= 0
                                                ? 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                                                : isDone
                                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                                  : 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-200 dark:border-indigo-800'
                                            }`}>
                                              {pGrade.notMemorized
                                                ? `غير حافظ (٠ / ${formatTestScoreAr(passageMaxScore)})`
                                                : `${formatTestScoreAr(pScore)} / ${formatTestScoreAr(passageMaxScore)}`}
                                            </span>
                                          </div>
                                        </div>
                                      </div>
                                    </div>

                                    {/* زر غير حافظ (بدلاً من إعادة المقطع) */}
                                    <button
                                      type="button"
                                      disabled={!unlocked}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleTogglePassageNotMemorized(pNum);
                                      }}
                                      className={`shrink-0 self-start mt-0.5 min-h-[28px] h-7 px-2 py-0.5 rounded-lg text-[11px] font-black shadow-xs transition-all flex items-center justify-center gap-1 border select-none ${
                                        !unlocked
                                          ? 'bg-gray-200 dark:bg-gray-700 text-gray-400 border-gray-300 dark:border-gray-600 cursor-not-allowed'
                                          : pGrade.notMemorized
                                            ? 'bg-rose-800 hover:bg-rose-900 text-white border-rose-950 ring-2 ring-rose-300 cursor-pointer active:scale-95'
                                            : 'bg-rose-600 hover:bg-rose-700 text-white border-rose-500 cursor-pointer active:scale-95'
                                      }`}
                                      title={
                                        !unlocked
                                          ? 'مقفل حتى تقييم المقطع السابق'
                                          : pGrade.notMemorized
                                            ? 'تم تحديد غير حافظ - انقر للإلغاء'
                                            : `غير حافظ - يخصم ${formatTestScoreAr(passageMaxScore)} درجات`
                                      }
                                    >
                                      <Ban className="w-3 h-3 shrink-0" />
                                      <span>{pGrade.notMemorized ? 'غير حافظ ✓' : 'غير حافظ'}</span>
                                      <span className="text-[10px] bg-rose-950/50 text-rose-100 px-1 py-0.5 rounded font-black leading-none">
                                        (-{formatTestScoreAr(passageMaxScore)})
                                      </span>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          /* الوضع اليدوي عند تعطيل المقاطع المقترحة مع القفل التسلسلي ودرجة كل مقطع */
                          <div className="flex flex-col gap-2.5 bg-white dark:bg-gray-800 p-3.5 rounded-2xl border-2 border-amber-200 dark:border-gray-700 w-full shadow-2xs">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-xs sm:text-sm font-black text-gray-700 dark:text-gray-200">
                                المقاطع ({toArabicDigits(completedPassages.length)}/{toArabicDigits(requiredPassages)}) — قيّم بالتسلسل:
                              </span>
                              <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                                المقطع النشط: {toArabicDigits(activePassageNumber)}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-full">
                              {Array.from({ length: requiredPassages }, (_, i) => {
                                const pNum = i + 1;
                                const pGrade = getPassageGrade(pNum);
                                const isDone = Boolean(pGrade.completed);
                                const isCurrent = activePassageNumber === pNum;
                                const unlocked = isPassageUnlocked(pNum);
                                const pScore = roundTestScore(passageScoresMap[pNum] ?? passageMaxScore);
                                return (
                                  <button
                                    key={pNum}
                                    type="button"
                                    disabled={!unlocked}
                                    onClick={() => handleSelectPassageNumber(pNum)}
                                    className={`w-full min-h-[48px] px-2.5 py-2 rounded-xl text-xs font-black transition-all select-none flex flex-col items-center justify-center gap-0.5 shadow-2xs border-2 ${
                                      !unlocked
                                        ? 'bg-gray-100 dark:bg-gray-700/50 text-gray-400 dark:text-gray-500 border-gray-200 dark:border-gray-700 opacity-60 cursor-not-allowed'
                                        : isCurrent
                                          ? 'bg-indigo-600 text-white border-indigo-700 ring-2 ring-indigo-300 dark:ring-indigo-500/40 cursor-pointer active:scale-95'
                                          : isDone
                                            ? pGrade.notMemorized || pScore <= 0
                                              ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700 cursor-pointer active:scale-95'
                                              : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 cursor-pointer active:scale-95'
                                            : 'bg-amber-100/90 hover:bg-amber-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-amber-950 dark:text-amber-100 border-amber-300 dark:border-gray-600 cursor-pointer active:scale-95'
                                    }`}
                                    title={
                                      !unlocked
                                        ? `المقطع ${toArabicDigits(pNum)} مقفل حتى اعتماد المقطع السابق ✅`
                                        : `المقطع ${toArabicDigits(pNum)} - الدرجة: ${formatTestScoreAr(pScore)} / ${formatTestScoreAr(passageMaxScore)}`
                                    }
                                  >
                                    <div className="flex items-center gap-1">
                                      {!unlocked ? (
                                        <Lock className="w-3.5 h-3.5 shrink-0" />
                                      ) : isDone ? (
                                        <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />
                                      ) : (
                                        <span className="text-[11px]">○</span>
                                      )}
                                      <span>المقطع {toArabicDigits(pNum)}</span>
                                    </div>
                                    <span className={`text-[10px] font-bold ${isCurrent || isDone ? 'opacity-90' : 'text-amber-800 dark:text-amber-300'}`}>
                                      {pGrade.notMemorized
                                        ? 'غير حافظ (٠)'
                                        : `${formatTestScoreAr(pScore)} / ${formatTestScoreAr(passageMaxScore)}`}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-2 border-t border-indigo-200/50">
                        <button
                            type="button"
                            onClick={handleOpenGeneralMushaf}
                            className="w-full min-h-[50px] px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-sm sm:text-base font-black rounded-2xl shadow-md transition-all active:scale-95 flex items-center justify-center gap-2.5 border border-emerald-700"
                            title="فتح صفحات المصحف"
                        >
                            <span className="text-xl">📖</span>
                            <span>فتح مصحف الاختبار (جميع الصفحات)</span>
                            <span className="bg-emerald-800/80 text-emerald-100 text-xs px-2.5 py-1 rounded-lg mr-1 font-bold border border-emerald-500/40">
                              {newPages.length + previousWeekPages.length} ص
                            </span>
                        </button>
                    </div>

                    <p className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 mt-3">{testName || 'تقييم الاختبار'}</p>
                </div>

                {isSurahOpen && (
                    <div className="fixed inset-0 z-[100] bg-white dark:bg-gray-900 p-4 sm:p-6 flex flex-col animate-in slide-in-from-bottom-5 duration-300">
                        <div className="mb-4 pb-4 border-b dark:border-gray-700 flex justify-between items-center shrink-0">
                            <h3 className="text-lg font-black text-indigo-800 dark:text-indigo-400">تعديل سور الاختبار</h3>
                            <button onClick={() => setIsSurahOpen(false)} className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl shadow-lg hover:bg-indigo-700 transition-all">موافق</button>
                        </div>
                        <div className="relative mb-4 shrink-0 flex items-center">
                            <input type="text" placeholder="بحث عن سورة..." value={surahSearchTerm} onChange={e => setSurahSearchTerm(e.target.value)} className="w-full p-4 pr-12 pl-10 text-base bg-gray-50 border-2 border-transparent focus:border-indigo-500 rounded-2xl dark:bg-gray-800 dark:border-gray-700 transition-all" />
                            <svg className="absolute right-4 top-4 h-6 w-6 text-gray-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                            {surahSearchTerm && (
                                <button
                                    type="button"
                                    onClick={() => setSurahSearchTerm('')}
                                    className="absolute left-4 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-600 dark:text-gray-200 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                                    title="مسح البحث"
                                >
                                    ✕
                                </button>
                            )}
                        </div>
                        <div className="flex-grow overflow-y-auto custom-scrollbar grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 content-start">
                            {Object.keys(SURAH_JUZ_MAPPING).filter(s => isSmartMatch(s, surahSearchTerm)).map(s => (
                                <label key={s} className={`flex items-center p-4 rounded-xl cursor-pointer transition-all border-2 ${selectedSurahs.includes(s) ? 'bg-indigo-50 border-indigo-500 dark:bg-indigo-900/20 dark:border-indigo-500/50' : 'border-gray-100 hover:border-indigo-200 dark:border-gray-700 dark:hover:border-gray-600'}`}>
                                    <input 
                                        type="checkbox" 
                                        checked={selectedSurahs.includes(s)} 
                                        onChange={() => {
                                            setSelectedSurahs(prev => prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]);
                                            setIsSurahsModified(true);
                                        }} 
                                        className="ml-3 h-5 w-5 text-indigo-700 rounded-md border-gray-300 focus:ring-indigo-500" 
                                    />
                                    <span className={`text-base font-bold ${selectedSurahs.includes(s) ? 'text-indigo-900 dark:text-indigo-300' : 'text-gray-700 dark:text-gray-300'}`}>{s}</span>
                                </label>
                            ))}
                        </div>
                    </div>
                )}

                {/* شريط المقطع النشط ودرجته الخاصة وزر اعتماده والانتقال للتالي */}
                <div className="rounded-2xl border-2 border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-1 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-black">
                        المقطع {toArabicDigits(activePassageNumber)} من {toArabicDigits(requiredPassages)}
                      </span>
                      <span className={`px-2.5 py-1 rounded-xl text-xs sm:text-sm font-black border ${
                        activePassageScore <= 0
                          ? 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                          : 'bg-white dark:bg-gray-800 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-700'
                      }`}>
                        درجة المقطع: {formatTestScoreAr(activePassageScore)} / {formatTestScoreAr(passageMaxScore)}
                      </span>
                      {activeGrade.notMemorized ? (
                        <span className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-black">
                          غير حافظ
                        </span>
                      ) : activePassageExhausted ? (
                        <span className="px-2 py-0.5 rounded-lg bg-amber-600 text-white text-[11px] font-black">
                          استُنفدت درجة المقطع
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => togglePassage(activePassageNumber)}
                        className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-black transition-all active:scale-95 flex items-center gap-1.5 shadow-xs border cursor-pointer ${
                          activeGrade.completed
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                            : 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700'
                        }`}
                      >
                        <Check className="w-4 h-4 stroke-[3]" />
                        <span>
                          {activeGrade.completed
                            ? 'تم تقييم المقطع ✅'
                            : activePassageNumber < requiredPassages
                              ? 'اعتماد المقطع ✅ والتالي'
                              : 'اعتماد المقطع الأخير ✅'}
                        </span>
                      </button>

                      {activePassageNumber < requiredPassages && (
                        <button
                          type="button"
                          disabled={!isPassageUnlocked(activePassageNumber + 1)}
                          onClick={() => handleSelectPassageNumber(activePassageNumber + 1)}
                          className="px-2.5 py-1.5 rounded-xl text-xs font-black bg-indigo-700 hover:bg-indigo-800 text-white disabled:bg-gray-300 dark:disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed transition-all flex items-center gap-1 cursor-pointer"
                          title={
                            isPassageUnlocked(activePassageNumber + 1)
                              ? `الانتقال للمقطع ${toArabicDigits(activePassageNumber + 1)}`
                              : 'يجب اعتماد المقطع الحالي ✅ قبل الانتقال للتالي'
                          }
                        >
                          {!isPassageUnlocked(activePassageNumber + 1) && <Lock className="w-3 h-3" />}
                          <span>المقطع {toArabicDigits(activePassageNumber + 1)} ◀</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {passageNotice && (
                    <div className="px-3 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 text-xs font-black text-center">
                      {passageNotice}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <ErrorCounter
                        label="أخطاء الفتح"
                        value={activeGrade.fath}
                        onChange={setActiveFath}
                        incrementText={`-${fathDeduction}`}
                        color="red"
                        disabledClick={activePassageExhausted}
                        disabledInput={activeGrade.notMemorized}
                      />
                      <ErrorCounter
                        label="أخطاء التشكيل"
                        value={activeGrade.tashkeel}
                        onChange={setActiveTashkeel}
                        incrementText={`-${tashkeelDeduction}`}
                        color="amber"
                        disabledClick={activePassageExhausted}
                        disabledInput={activeGrade.notMemorized}
                      />
                      <ErrorCounter
                        label="أخطاء التجويد"
                        value={activeGrade.tajweed}
                        onChange={setActiveTajweed}
                        incrementText={`-${tajweedDeduction}`}
                        color="yellow"
                        disabledClick={activePassageExhausted}
                        disabledInput={activeGrade.notMemorized}
                      />
                  </div>

                  {/* زر غير حافظ للمقطع النشط بدلاً من إعادة/تغيير المقطع */}
                  <button
                    type="button"
                    onClick={() => handleTogglePassageNotMemorized(activePassageNumber)}
                    className={`w-full min-h-[50px] px-4 py-2.5 rounded-2xl border-2 font-black text-sm sm:text-base transition-all active:scale-[0.98] flex items-center justify-between gap-2 shadow-xs cursor-pointer ${
                      activeGrade.notMemorized
                        ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700 ring-2 ring-rose-300 dark:ring-rose-500/40'
                        : 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-900 dark:text-rose-100 border-rose-300 dark:border-rose-700'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Ban className="w-5 h-5 shrink-0" />
                      <span>
                        {activeGrade.notMemorized
                          ? `المقطع ${toArabicDigits(activePassageNumber)}: غير حافظ ✓ (انقر للإلغاء)`
                          : `غير حافظ للمقطع ${toArabicDigits(activePassageNumber)}`}
                      </span>
                    </span>
                    <span className={`px-2.5 py-1 rounded-xl text-xs sm:text-sm font-black ${
                      activeGrade.notMemorized
                        ? 'bg-rose-800 text-rose-100'
                        : 'bg-rose-600 text-white'
                    }`}>
                      خصم {formatTestScoreAr(passageMaxScore)} درجات
                    </span>
                  </button>
                </div>

                {/* قسم الملاحظات والنتيجة وزر الحفظ - يتم التمرير إليه بسلاسة عند إغلاق مقاطع الاختبار */}
                <div ref={bottomSectionRef} className="space-y-6 mt-6">
                  <div className="space-y-3">
                      <label className="text-sm font-black text-gray-700 dark:text-gray-300 flex items-center gap-2">ملاحظات على الاختبار (اختياري)</label>
                      <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="أضف أي ملاحظات حول أداء الطالب في الاختبار..." className="w-full p-4 bg-gray-50 border border-gray-200 rounded-2xl min-h-[100px] text-sm focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 dark:bg-gray-700 dark:border-gray-600 dark:text-white" />
                  </div>

                  <div className={`p-5 rounded-2xl border-2 space-y-3 ${currentScore < (totalTestMaxScore * 0.5) ? 'bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800' : 'bg-green-50 border-green-200 dark:bg-green-900/20 dark:border-green-800'}`}>
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-black text-gray-700 dark:text-gray-300">الدرجة النهائية للاختبار:</span>
                        <div className="flex items-baseline gap-1">
                            <span className={`text-4xl font-black ${currentScore < (totalTestMaxScore * 0.5) ? 'text-red-700 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>{currentScore}</span>
                            <span className="text-sm font-bold text-gray-400">/ {totalTestMaxScore}</span>
                        </div>
                      </div>
                      {/* ملخص درجات المقاطع داخل النموذج فقط (وفي التقرير تظهر درجة الاختبار فقط) */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-black/10 dark:border-white/10">
                        {Array.from({ length: requiredPassages }, (_, i) => {
                          const pNum = i + 1;
                          const g = getPassageGrade(pNum);
                          const sc = roundTestScore(passageScoresMap[pNum] ?? passageMaxScore);
                          return (
                            <span
                              key={pNum}
                              className={`text-[11px] font-black px-2 py-0.5 rounded-lg border ${
                                !g.completed
                                  ? 'bg-white/80 dark:bg-gray-800/70 text-gray-500 dark:text-gray-400 border-gray-300 dark:border-gray-700'
                                  : g.notMemorized || sc <= 0
                                    ? 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                                    : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                              }`}
                            >
                              م{toArabicDigits(pNum)}: {g.notMemorized ? 'غير حافظ (٠)' : `${formatTestScoreAr(sc)}/${formatTestScoreAr(passageMaxScore)}`} {g.completed ? '✅' : ''}
                            </span>
                          );
                        })}
                      </div>
                  </div>

                  {!allPassagesCompleted && (
                    <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-black text-center">
                      يجب إكمال تقييم جميع المقاطع وتعيين ✅ لكل مقطع ({toArabicDigits(completedPassages.length)} من {toArabicDigits(requiredPassages)}) لتفعيل زر حفظ النتيجة
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between items-center pt-4 border-t border-gray-100 dark:border-gray-700 gap-3">
                      <div className="flex gap-2">
                          <button onClick={() => setCurrentStep('selectStudent')} disabled={isSaving} className="px-6 py-3 text-sm font-bold text-gray-500 bg-gray-100 rounded-xl hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600 transition-colors disabled:opacity-50">السابق</button>
                          
                          {existingEvaluation && (
                              <button 
                                  onClick={() => setShowDeleteConfirm(true)}
                                  disabled={isSaving}
                                  className="px-4 py-3 text-sm font-bold text-white bg-red-500 hover:bg-red-600 rounded-xl shadow-lg shadow-red-100 dark:shadow-none transition-all flex items-center gap-2 active:scale-95 disabled:opacity-50"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                                  حذف
                              </button>
                          )}
                      </div>

                      <button 
                          onClick={handleSave} 
                          disabled={isSaving || saveSuccess || !allPassagesCompleted}
                          className={`px-8 py-3 text-sm font-black text-white rounded-xl shadow-lg transition-all flex items-center gap-2 ${
                            saveSuccess
                              ? 'bg-green-600'
                              : !allPassagesCompleted
                                ? 'bg-gray-400 dark:bg-gray-600 cursor-not-allowed opacity-70 shadow-none'
                                : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200 dark:shadow-none active:scale-95'
                          }`}
                          title={
                            allPassagesCompleted
                              ? 'حفظ نتيجة الاختبار'
                              : `أكمل تقييم المقاطع (${toArabicDigits(completedPassages.length)}/${toArabicDigits(requiredPassages)}) أولاً`
                          }
                      >
                          {isSaving ? (
                              <>
                                  <svg className="animate-spin -ml-1 mr-3 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                  جاري الحفظ...
                              </>
                          ) : saveSuccess ? (
                              <>
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7"/></svg>
                                  تم الحفظ بنجاح
                              </>
                          ) : (
                              <>
                                  {!allPassagesCompleted && <Lock className="w-4 h-4 shrink-0" />}
                                  {existingEvaluation ? "حفظ التعديلات" : "حفظ النتيجة"}
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7"/></svg>
                              </>
                          )}
                      </button>
                  </div>
                </div>
              </div>
            );
        })()}
    </div>

    {showDeleteConfirm && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white dark:bg-gray-800 rounded-3xl p-6 w-full max-w-sm shadow-2xl border border-gray-100 dark:border-gray-700 animate-in zoom-in-95 duration-200 text-center">
                <div className="w-16 h-16 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-full flex items-center justify-center mx-auto mb-4">
                    <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                </div>
                <h3 className="text-lg font-black text-gray-900 dark:text-white mb-2">تأكيد الحذف</h3>
                <p className="text-sm font-bold text-gray-500 dark:text-gray-400 mb-6 font-sans">هل أنت متأكد من حذف هذا التقييم نهائياً؟ لا يمكن التراجع عن هذا الإجراء.</p>
                <div className="flex gap-3">
                    <button 
                        onClick={() => {
                            if (existingEvaluation) {
                                deleteEvaluation(existingEvaluation.id);
                                onFormSubmit('delete');
                                setActiveStudent(null);
                                setCurrentStep('selectStudent');
                                setShowDeleteConfirm(false);
                            }
                        }}
                        className="flex-1 py-3 bg-red-600 text-white font-black rounded-xl hover:bg-red-700 active:scale-95 transition-all shadow-lg shadow-red-200 dark:shadow-none"
                    >
                        تأكيد الحذف
                    </button>
                    <button 
                        onClick={() => setShowDeleteConfirm(false)}
                        className="flex-1 py-3 bg-gray-100 text-gray-500 font-black rounded-xl hover:bg-gray-200 active:scale-95 transition-all dark:bg-gray-700 dark:text-gray-300"
                    >
                        إلغاء
                    </button>
                </div>
            </div>
        </div>
    )}

    <MushafReaderModal
        isOpen={isMushafOpen}
        onClose={handleCloseMushaf}
        newPages={newPages}
        previousWeekPages={previousWeekPages}
        studentName={activeStudent?.name}
        evalFath={activeGrade.fath}
        setEvalFath={setActiveFath}
        evalTashkeel={activeGrade.tashkeel}
        setEvalTashkeel={setActiveTashkeel}
        evalTajweed={activeGrade.tajweed}
        setEvalTajweed={setActiveTajweed}
        isTestMode={true}
        testScore={totalTestMaxScore}
        testDeductions={testDeductions}
        testPassagesText={activeStudentPassagesInfo?.passagesText}
        testPassagesCount={requiredPassages}
        testTierLabel={activeStudentPassagesInfo?.tierLabel}
        completedPassages={completedPassages}
        onTogglePassage={togglePassage}
        activePassage={isSuggestedPassagesEnabled ? activePassageForMushaf : null}
        allPassages={isSuggestedPassagesEnabled ? suggestedPassages : []}
        onSelectPassage={(passage) => {
          if (!isPassageUnlocked(passage.passageNumber)) return;
          openedSuggestedPassageRef.current = true;
          setActivePassageNumber(passage.passageNumber);
          setActivePassageForMushaf(passage);
        }}
        onClearActivePassage={() => setActivePassageForMushaf(null)}
        activePassageNumber={activePassageNumber}
        onSelectPassageNumber={handleSelectPassageNumber}
        passageMaxScore={passageMaxScore}
        activePassageScore={activePassageScore}
        activePassageNotMemorized={activeGrade.notMemorized}
        activePassageExhausted={activePassageExhausted}
        onTogglePassageNotMemorized={handleTogglePassageNotMemorized}
        isPassageUnlocked={isPassageUnlocked}
        totalTestScoreOverride={currentScore}
        passageNotice={passageNotice}
    />
    </>
  );
};
