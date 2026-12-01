import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { surahNames, pageSurahsMap, juzPagesMap } from '../utils/quranData';
import { calculateSardTotalErrors, calculateSardGrade, getSardGradeBadgeClass } from '../utils/sardUtils';
import { isPagePreloaded, preloadMushafPages, preloadSurroundingPages } from '../utils/mushafPreload';
import { SuggestedTestPassage } from '../utils/testPassageGenerator';
import { toArabicDigits, parseSafeNumber, safeInputNumber } from '../utils/juzUtils';
import { preloadVerseLinesForPages } from '../utils/mushafVerseHighlightService';
import { MushafImagePage, MushafHighlightRange, ActiveRecitingAyah } from './MushafImagePage';
import {
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Volume2,
} from 'lucide-react';

export interface MushafAudioOverlayState {
  isPlaying: boolean;
  isLoading: boolean;
  surahName?: string;
  surahId?: number;
  ayahNumber?: number;
  page?: number;
  currentIndex: number;
  totalAyahs: number;
  playedSeconds: number;
  totalSeconds: number;
  progressPct: number;
  qariId: string;
  qariOptions: { id: string; label: string }[];
  speed: string;
  onTogglePlay: () => void;
  onPrevAyah: () => void;
  onNextAyah: () => void;
  onRestart: () => void;
  onStop: () => void;
  onChangeQari: (qariId: string) => void;
  onChangeSpeed: (speed: string) => void;
}

interface MushafReaderModalProps {
  isOpen: boolean;
  onClose: () => void;
  newPages: number[];
  previousWeekPages?: Set<number> | number[];
  previousWeekPartialPages?: Set<number> | number[];
  studentName?: string;
  evalFath?: number;
  setEvalFath?: (val: number | ((prev: number) => number)) => void;
  evalTashkeel?: number;
  setEvalTashkeel?: (val: number | ((prev: number) => number)) => void;
  evalTajweed?: number;
  setEvalTajweed?: (val: number | ((prev: number) => number)) => void;
  evalPassageChanges?: number;
  setEvalPassageChanges?: (val: number | ((prev: number) => number)) => void;
  onReplaceActivePassageWithDeduction?: (passageNumber: number) => void;
  isTestMode?: boolean;
  testScore?: number;
  testDeductions?: { fath: number; tashkeel: number; tajweed: number; passageChange?: number };
  testPassagesText?: string;
  testPassagesCount?: number;
  testTierLabel?: string;
  completedPassages?: number[];
  onTogglePassage?: (num: number) => void;
  activePassage?: SuggestedTestPassage | null;
  allPassages?: SuggestedTestPassage[];
  onSelectPassage?: (passage: SuggestedTestPassage) => void;
  onClearActivePassage?: () => void;
  activePassageNumber?: number;
  onSelectPassageNumber?: (passageNumber: number) => void;
  passageMaxScore?: number;
  activePassageScore?: number;
  activePassageNotMemorized?: boolean;
  activePassageExhausted?: boolean;
  onTogglePassageNotMemorized?: (passageNumber: number) => void;
  isPassageUnlocked?: (passageNumber: number) => boolean;
  totalTestScoreOverride?: number;
  passageNotice?: string | null;
  isSardMode?: boolean;
  sardGroupMode?: boolean;
  sardGroupStudents?: { id: number; name: string; isAlAmeen?: boolean }[];
  sardGroupErrors?: Record<number, { fath: number; tashkeel: number; tajweed: number }>;
  setSardGroupErrors?: React.Dispatch<React.SetStateAction<Record<number, { fath: number; tashkeel: number; tajweed: number }>>>;
  highlightRanges?: MushafHighlightRange[];
  taskBannerTitle?: string;
  audioOverlay?: MushafAudioOverlayState | null;
}

export const MushafReaderModal: React.FC<MushafReaderModalProps> = ({
  isOpen,
  onClose,
  newPages,
  previousWeekPages = [],
  previousWeekPartialPages = [],
  studentName,
  evalFath = 0,
  setEvalFath,
  evalTashkeel = 0,
  setEvalTashkeel,
  evalTajweed = 0,
  setEvalTajweed,
  evalPassageChanges = 0,
  setEvalPassageChanges,
  onReplaceActivePassageWithDeduction,
  isTestMode = false,
  testScore = 100,
  testDeductions = { fath: 1, tashkeel: 1, tajweed: 0.5, passageChange: 2 },
  testPassagesText,
  testPassagesCount,
  testTierLabel,
  completedPassages = [],
  onTogglePassage,
  activePassage = null,
  allPassages = [],
  onSelectPassage,
  onClearActivePassage,
  activePassageNumber,
  onSelectPassageNumber,
  passageMaxScore,
  activePassageScore,
  activePassageNotMemorized = false,
  activePassageExhausted = false,
  onTogglePassageNotMemorized,
  isPassageUnlocked,
  totalTestScoreOverride,
  passageNotice = null,
  isSardMode = false,
  sardGroupMode = false,
  sardGroupStudents = [],
  sardGroupErrors = {},
  setSardGroupErrors,
  highlightRanges,
  taskBannerTitle,
  audioOverlay = null,
}) => {
  // Stable key for pages to prevent unnecessary re-computations when array/Set references change
  const pagesKey = useMemo(() => {
    const n = (newPages || []).slice().sort((a, b) => a - b).join(',');
    const p = (previousWeekPages instanceof Set
      ? Array.from(previousWeekPages)
      : (previousWeekPages || [])
    ).slice().sort((a, b) => a - b).join(',');
    const part = (previousWeekPartialPages instanceof Set
      ? Array.from(previousWeekPartialPages)
      : (previousWeekPartialPages || [])
    ).slice().sort((a, b) => a - b).join(',');
    return `${n}|${p}|${part}`;
  }, [newPages, previousWeekPages, previousWeekPartialPages]);

  // Convert previousWeekPages to Set for fast lookup
  const prevWeekSet = useMemo(() => {
    if (previousWeekPages instanceof Set) return previousWeekPages;
    return new Set<number>(previousWeekPages || []);
  }, [pagesKey, previousWeekPages]);

  const prevWeekPartialSet = useMemo(() => {
    if (previousWeekPartialPages instanceof Set) return previousWeekPartialPages;
    return new Set<number>(previousWeekPartialPages || []);
  }, [pagesKey, previousWeekPartialPages]);

  const newPagesSet = useMemo(() => new Set<number>(newPages || []), [pagesKey, newPages]);

  // Combine and sort relevant pages only: new pages + previous week full pages + previous week partial pages (dotted)
  const targetPages = useMemo(() => {
    const combined = new Set<number>();
    (newPages || []).forEach(p => combined.add(p));
    if (previousWeekPages) {
      previousWeekPages.forEach(p => combined.add(p));
    }
    if (previousWeekPartialPages) {
      previousWeekPartialPages.forEach(p => combined.add(p));
    }
    return Array.from(combined).sort((a, b) => a - b);
  }, [pagesKey, newPages, previousWeekPages, previousWeekPartialPages]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPageDropdownOpen, setIsPageDropdownOpen] = useState(false);
  const [pageSearchTerm, setPageSearchTerm] = useState('');
  const [isPageSearchFocused, setIsPageSearchFocused] = useState(false);
  const [selectedGroupStudentId, setSelectedGroupStudentId] = useState<number | null>(() => {
    if (sardGroupMode && sardGroupStudents.length > 0) {
      return sardGroupStudents[0].id;
    }
    return null;
  });
  const [isStudentDropdownOpen, setIsStudentDropdownOpen] = useState(false);
  const [studentSearchTerm, setStudentSearchTerm] = useState('');
  const [isStudentSearchFocused, setIsStudentSearchFocused] = useState(false);

  useEffect(() => {
    if (sardGroupMode && sardGroupStudents.length > 0) {
      if (selectedGroupStudentId === null || !sardGroupStudents.some(s => s.id === selectedGroupStudentId)) {
        setSelectedGroupStudentId(sardGroupStudents[0].id);
      }
    }
  }, [sardGroupMode, sardGroupStudents, selectedGroupStudentId]);

  const filteredSardStudents = useMemo(() => {
    if (!studentSearchTerm.trim()) return sardGroupStudents;
    const term = studentSearchTerm.trim().toLowerCase();
    return sardGroupStudents.filter(s => s.name.toLowerCase().includes(term));
  }, [sardGroupStudents, studentSearchTerm]);

  const filteredDropdownPages = useMemo(() => {
    if (!pageSearchTerm.trim()) return targetPages;
    const term = pageSearchTerm.trim().toLowerCase();
    return targetPages.filter(p => {
      if (p.toString().includes(term)) return true;
      const surahs = pageSurahsMap[p] || [];
      return surahs.some(sId => surahNames[sId]?.toLowerCase().includes(term));
    });
  }, [targetPages, pageSearchTerm]);

  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Orientation, UI Overlay Visibility, and Page Fit Mode State
  const [isLandscape, setIsLandscape] = useState(false);
  const [isMobileLandscape, setIsMobileLandscape] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [fitMode, setFitMode] = useState<'width' | 'height'>('width');
  const lastTouchTapRef = useRef<number>(0);

  // Detect orientation changes and distinguish compact mobile landscape from desktop monitors
  useEffect(() => {
    const checkOrientation = () => {
      if (typeof window === 'undefined') return;
      const landscape = window.innerWidth > window.innerHeight;
      const mobileLandscape = landscape && window.innerHeight < 560;
      setIsLandscape(landscape);
      setIsMobileLandscape(mobileLandscape);
      if (mobileLandscape) {
        setFitMode('width');
      }
    };

    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);

    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  // Only auto-collapse bottom controls on short mobile landscape viewports; keep visible on portrait & desktop
  useEffect(() => {
    if (isMobileLandscape) {
      setShowControls(false);
      setFitMode('width');
    } else {
      setShowControls(true);
    }
  }, [isMobileLandscape]);

  const containerRef = useRef<HTMLDivElement>(null);
  const readerAreaRef = useRef<HTMLDivElement>(null);
  
  // Touch tracking references
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartTimeRef = useRef<number>(0);
  const isSwipingRef = useRef<boolean>(false);
  const initialDistanceRef = useRef<number | null>(null);
  const initialZoomRef = useRef<number>(1);
  const hasMovedSignificantlyRef = useRef<boolean>(false);
  
  const getDistance = (touches: React.TouchList) => {
    if (touches.length < 2) return 0;
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const currentPage = targetPages[currentIndex] || 0;

  // Track previous isOpen state, active passage, and currently active page number to prevent unwanted resets
  const prevIsOpenRef = useRef(false);
  const prevActivePassageRef = useRef<SuggestedTestPassage | null>(null);
  const currentPageRef = useRef<number>(0);

  // Keep currentPageRef in sync with currentPage whenever it changes
  useEffect(() => {
    if (currentPage > 0) {
      currentPageRef.current = currentPage;
    }
  }, [currentPage]);

  // Preload all target pages as soon as modal opens or pages change
  useEffect(() => {
    if (isOpen && targetPages.length > 0) {
      preloadMushafPages(targetPages);
      preloadVerseLinesForPages(targetPages);
    }
  }, [isOpen, targetPages]);

  const activeRecitingAyah: ActiveRecitingAyah | null = useMemo(() => {
    if (!audioOverlay || !audioOverlay.surahId || !audioOverlay.ayahNumber) return null;
    return {
      surahId: audioOverlay.surahId,
      ayah: audioOverlay.ayahNumber,
      page: audioOverlay.page,
    };
  }, [audioOverlay?.surahId, audioOverlay?.ayahNumber, audioOverlay?.page]);

  // تقليب صفحة المصحف تلقائياً عندما تنتقل التلاوة إلى آية في صفحة أخرى
  const prevAudioPageRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!isOpen) {
      prevAudioPageRef.current = undefined;
      return;
    }
    const audioPage = audioOverlay?.page;
    if (!audioPage) return;
    if (prevAudioPageRef.current !== audioPage) {
      prevAudioPageRef.current = audioPage;
      const idx = targetPages.indexOf(audioPage);
      if (idx !== -1) {
        setCurrentIndex(idx);
      }
    }
  }, [isOpen, audioOverlay?.page, targetPages]);

  // تمرير الصفحة بسلاسة لإبقاء الآية المتلوة ظاهرة في منتصف الشاشة
  const handleRecitingAyahPosition = useCallback(
    (yFraction: number) => {
      if (zoom !== 1) return;
      const scroller = readerAreaRef.current;
      const pageEl = document.getElementById(`mushaf-page-container-${currentPageRef.current}`);
      if (!scroller || !pageEl) return;
      const pageTop = pageEl.offsetTop;
      const pageHeight = pageEl.offsetHeight;
      if (pageHeight <= scroller.clientHeight) return;
      const targetCenterY = pageTop + yFraction * pageHeight;
      const desiredScrollTop = Math.max(0, targetCenterY - scroller.clientHeight * 0.42);
      scroller.scrollTo({ top: desiredScrollTop, behavior: 'smooth' });
    },
    [zoom]
  );

  // Manage page index when modal opens, active passage changes, or pages update
  useEffect(() => {
    if (!isOpen) {
      prevIsOpenRef.current = false;
      return;
    }

    const wasClosed = !prevIsOpenRef.current;
    prevIsOpenRef.current = true;

    // 1. If modal just opened (transitioned from closed to open)
    if (wasClosed) {
      setZoom(1);
      let targetIdx = 0;
      if (activePassage && activePassage.pages.length > 0) {
        const found = targetPages.indexOf(activePassage.pages[0]);
        if (found !== -1) targetIdx = found;
      }
      setCurrentIndex(targetIdx);
      const firstPage = targetPages[targetIdx] || 0;
      currentPageRef.current = firstPage;
      if (firstPage) {
        preloadSurroundingPages(firstPage, 3);
      }
      if (readerAreaRef.current) {
        readerAreaRef.current.scrollTop = 0;
      }
      prevActivePassageRef.current = activePassage;
      return;
    }

    // 2. If modal was already open, but activePassage changed (in test mode)
    if (activePassage !== prevActivePassageRef.current) {
      prevActivePassageRef.current = activePassage;
      if (activePassage && activePassage.pages.length > 0) {
        const found = targetPages.indexOf(activePassage.pages[0]);
        if (found !== -1) {
          setCurrentIndex(found);
          currentPageRef.current = targetPages[found] || 0;
          if (readerAreaRef.current) {
            readerAreaRef.current.scrollTop = 0;
          }
          return;
        }
      }
    }

    // 3. If modal was ALREADY open and targetPages updated (e.g. background data sync):
    // DO NOT reset to page 0! Preserve the user's currently viewed page!
    if (targetPages.length > 0) {
      const currentPg = currentPageRef.current || targetPages[currentIndex] || 0;
      const foundIdx = targetPages.indexOf(currentPg);
      if (foundIdx !== -1) {
        if (foundIdx !== currentIndex) {
          setCurrentIndex(foundIdx);
        }
      } else {
        // If current page is no longer in targetPages, safely clamp to valid range
        const clampedIdx = Math.min(currentIndex, targetPages.length - 1);
        if (clampedIdx !== currentIndex) {
          setCurrentIndex(Math.max(0, clampedIdx));
        }
      }
    }
  }, [isOpen, targetPages, activePassage]);

  useEffect(() => {
    if (currentPage) {
      preloadSurroundingPages(currentPage, 3);
    }
  }, [currentPage]);

  // Reset scroll to top whenever page changes so the page starts from top
  useEffect(() => {
    if (readerAreaRef.current) {
      readerAreaRef.current.scrollTop = 0;
    }
  }, [currentPage]);

  // Determine Juz for current page
  const currentJuz = useMemo(() => {
    if (!currentPage) return 1;
    for (let j = 1; j <= 30; j++) {
      const pList = juzPagesMap[j];
      if (pList && pList.includes(currentPage)) {
        return j;
      }
    }
    if (currentPage === 1) return 1;
    if (currentPage >= 582) return 30;
    return Math.floor((currentPage - 2) / 20) + 1;
  }, [currentPage]);

  // Surahs on current opened page only (السور التابعة للصفحة المفتوحة فقط)
  const currentSurahs = useMemo(() => {
    if (!currentPage) return [];
    const sIds = pageSurahsMap[currentPage] || [];
    return sIds.map(id => surahNames[id]).filter(Boolean);
  }, [currentPage]);

  // Page status: new memorization, previous week full, or previous week partial (منقطة)
  const isNew = newPagesSet.has(currentPage);
  const isPrevPartial = prevWeekPartialSet.has(currentPage) && !isNew;
  const isPrevWeek = (prevWeekSet.has(currentPage) || isPrevPartial) && !isNew;

  const handleNext = useCallback(() => {
    if (currentIndex < targetPages.length - 1) {
      const nextIdx = currentIndex + 1;
      const nextPage = targetPages[nextIdx];
      setCurrentIndex(nextIdx);
      if (nextPage) {
        preloadSurroundingPages(nextPage, 3);
      }
    }
  }, [currentIndex, targetPages]);

  const handlePrev = useCallback(() => {
    if (currentIndex > 0) {
      const prevIdx = currentIndex - 1;
      const prevPage = targetPages[prevIdx];
      setCurrentIndex(prevIdx);
      if (prevPage) {
        preloadSurroundingPages(prevPage, 3);
      }
    }
  }, [currentIndex, targetPages]);

  const handleZoomIn = () => setZoom(z => Math.min(2.5, +(z + 0.2).toFixed(2)));
  const handleZoomOut = () => setZoom(z => Math.max(0.75, +(z - 0.2).toFixed(2)));
  const handleZoomReset = () => setZoom(1);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        handleNext();
      } else if (e.key === 'ArrowRight') {
        handlePrev();
      } else if (e.key === 'Escape') {
        if (!document.fullscreenElement) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleNext, handlePrev, onClose]);

  // Enhanced Touch Swipe & Tap handlers (تفعيل التمرير السلس والضغط للتبديل بالأصبع)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      isSwipingRef.current = false;
      hasMovedSignificantlyRef.current = true;
    } else if (e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
      touchStartYRef.current = e.touches[0].clientY;
      touchStartTimeRef.current = Date.now();
      isSwipingRef.current = true;
      initialDistanceRef.current = null;
      hasMovedSignificantlyRef.current = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length > 1) {
      return;
    }

    if (!isSwipingRef.current || touchStartXRef.current === null || touchStartYRef.current === null) return;
    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const diffX = currentX - touchStartXRef.current;
    const diffY = currentY - touchStartYRef.current;

    if (Math.abs(diffX) > 8 || Math.abs(diffY) > 8) {
      hasMovedSignificantlyRef.current = true;
    }

    // إذا كان السحب أفقياً واضحاً، نمنع السحب الرأسي الافتراضي لمنح تجربة تقليب صفحات طبيعية بالأصبع
    if (Math.abs(diffX) > Math.abs(diffY) * 1.2 && Math.abs(diffX) > 15) {
      if (e.cancelable) {
        e.preventDefault();
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    initialDistanceRef.current = null;
    if (!isSwipingRef.current || touchStartXRef.current === null || touchStartYRef.current === null) {
      touchStartXRef.current = null;
      touchStartYRef.current = null;
      isSwipingRef.current = false;
      return;
    }

    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const diffX = touchEndX - touchStartXRef.current;
    const diffY = touchEndY - touchStartYRef.current;
    const timeTaken = Date.now() - touchStartTimeRef.current;

    // قياس السحب بالأصبع بمرونة عالية
    // سحب سريع أو سحب عادي واضح
    const isFastSwipe = timeTaken < 400 && Math.abs(diffX) > 20;
    const isNormalSwipe = Math.abs(diffX) > 30;

    // تقليب الصفحة بالأصبع حسب طلب المستخدم:
    // السحب لليمين (diffX > 0) -> الصفحة التالية (رقم أعلى)
    // السحب لليسار (diffX < 0) -> الصفحة السابقة (رقم أقل)
    if (zoom <= 1.3 && (isFastSwipe || isNormalSwipe) && Math.abs(diffX) > Math.abs(diffY) * 0.8) {
      if (diffX > 0) {
        handleNext(); // السحب لليمين -> الصفحة التالية
      } else {
        handlePrev(); // السحب لليسار -> الصفحة السابقة
      }
    } else if (!hasMovedSignificantlyRef.current && timeTaken < 350 && Math.abs(diffX) < 15 && Math.abs(diffY) < 15) {
      // نقرة خفيفة في الوسط للتبديل بين إظهار/إخفاء أشرطة التحكم
      lastTouchTapRef.current = Date.now();
      setShowControls(prev => !prev);
    }

    touchStartXRef.current = null;
    touchStartYRef.current = null;
    isSwipingRef.current = false;
  };

  const handleScreenClick = (e: React.MouseEvent) => {
    // Prevent synthetic click from firing right after touch tap
    if (Date.now() - lastTouchTapRef.current < 500) {
      return;
    }
    // If click is not on an interactive button or input, toggle controls
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input') || target.closest('select') || target.closest('.no-toggle')) {
      return;
    }
    setShowControls(prev => !prev);
  };

  // Live error calculation
  const currentEvalFath = Number(sardGroupMode && selectedGroupStudentId ? (sardGroupErrors[selectedGroupStudentId]?.fath ?? 0) : (evalFath ?? 0)) || 0;
  const currentEvalTashkeel = Number(sardGroupMode && selectedGroupStudentId ? (sardGroupErrors[selectedGroupStudentId]?.tashkeel ?? 0) : (evalTashkeel ?? 0)) || 0;
  const currentEvalTajweed = Number(sardGroupMode && selectedGroupStudentId ? (sardGroupErrors[selectedGroupStudentId]?.tajweed ?? 0) : (evalTajweed ?? 0)) || 0;

  const totalErrors = useMemo(() => {
    const fath = Number(currentEvalFath) || 0;
    const tashkeel = Number(currentEvalTashkeel) || 0;
    const tajweed = Number(currentEvalTajweed) || 0;
    if (isSardMode) {
      return calculateSardTotalErrors(fath, tashkeel, tajweed);
    }
    const rawSum = fath + tashkeel + (tajweed * 0.5);
    return Number(Number(rawSum).toFixed(1));
  }, [currentEvalFath, currentEvalTashkeel, currentEvalTajweed, isSardMode]);

  const liveRating = useMemo(() => {
    if (isSardMode) {
      const grade = calculateSardGrade(totalErrors);
      let color = 'bg-emerald-600 text-white';
      if (grade === 'ممتاز مع الشرف') {
        color = 'bg-amber-500 text-amber-950 font-black ring-1 ring-amber-300';
      } else if (grade === 'ممتاز') {
        color = 'bg-emerald-600 text-white font-black';
      } else if (grade === 'جيد جداً' || grade === 'جيد جدا') {
        color = 'bg-blue-600 text-white font-black';
      } else {
        color = 'bg-rose-600 text-white font-black';
      }
      return { label: grade, color };
    }
    // التغيير بين التقديرات يكون بالعدد الصحيح دون حساب الفواصل (مثلاً 0.5 تجويد يبقى ممتاز، و1.0 ينتقل إلى جيد جداً)
    const integerErrors = Math.floor(totalErrors);
    if (integerErrors === 0) return { label: 'ممتاز', color: 'bg-emerald-600 text-white' };
    if (integerErrors <= 2) return { label: 'جيد جداً', color: 'bg-blue-600 text-white' };
    if (integerErrors <= 5) return { label: 'جيد', color: 'bg-amber-600 text-white' };
    return { label: 'لم يحفظ', color: 'bg-red-600 text-white' };
  }, [totalErrors, isSardMode]);

  const hasErrorControls = Boolean(setEvalFath || setEvalTashkeel || setEvalTajweed);
  const isPerPassageTestMode = Boolean(
    isTestMode && testPassagesCount && testPassagesCount > 0 && passageMaxScore !== undefined
  );
  const currentPassageNum = activePassage?.passageNumber ?? activePassageNumber ?? 1;
  const formatScoreDisplay = (val: number) =>
    toArabicDigits(Math.round((val + Number.EPSILON) * 100) / 100);
  const checkPassageUnlocked = (pNum: number) =>
    isPassageUnlocked ? isPassageUnlocked(pNum) : true;
  const computedTotalTestScore =
    totalTestScoreOverride !== undefined
      ? totalTestScoreOverride
      : Math.max(
          0,
          testScore -
            (currentEvalFath * testDeductions.fath +
              currentEvalTashkeel * testDeductions.tashkeel +
              currentEvalTajweed * testDeductions.tajweed +
              (evalPassageChanges || 0) * (testDeductions.passageChange ?? 2))
        );

  if (!isOpen) return null;

  const modalContent = (
    <div
      className={`fixed inset-0 z-[50000] flex items-center justify-center bg-black/95 sm:bg-black/90 overflow-hidden animate-fade-in select-none w-full h-[100dvh] max-h-[100dvh] ${
        isFullscreen || isMobileLandscape ? 'p-0' : 'p-0 md:p-2'
      }`}
      dir="rtl"
    >
      <div 
        ref={containerRef}
        className={`bg-[#fbf9f4] dark:bg-gray-950 w-full h-full shadow-2xl flex flex-col overflow-hidden transition-all relative ${
          isFullscreen || isMobileLandscape
            ? 'rounded-none max-w-none h-full border-0'
            : 'rounded-none md:rounded-2xl max-w-5xl h-full md:max-h-[96dvh] border-0 md:border border-amber-900/20 dark:border-gray-800'
        }`}
      >
        {/* Header Bar - Either Test Passage Toolbar OR Standard Header Bar */}
        {isTestMode && activePassage ? (
          /* شريط المقطع المخصص للاختبار: متجاوب بالكامل لجميع الشاشات (هاتف عمودي، هاتف أفقي، جهاز لوحي، حاسوب) */
          <div className="z-30 flex-shrink-0 w-full bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 dark:from-amber-700 dark:via-amber-600 dark:to-amber-700 text-amber-950 dark:text-amber-50 shadow-md border-b-2 border-amber-600/80 dark:border-amber-500 select-none">
            <div className={`px-2 sm:px-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between w-full ${
              isMobileLandscape ? 'py-1 gap-1' : 'py-1.5 sm:py-2 gap-1.5 sm:gap-2'
            }`}>
              {/* الصف الأول (في الهاتف والأجهزة اللوحية) / القسم الأيمن (في الحاسوب): بيانات المقطع + زر الرجوع */}
              <div className="flex items-center justify-between gap-1.5 sm:gap-2 w-full lg:w-auto lg:flex-1 min-w-0">
                <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-1 flex-wrap sm:flex-nowrap">
                  <span className="bg-amber-950 text-amber-100 text-[10px] sm:text-xs px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-lg font-black inline-flex items-center gap-1 shadow-xs shrink-0 whitespace-nowrap">
                    <span>🎯</span>
                    <span>المقطع {toArabicDigits(activePassage.passageNumber)} من {toArabicDigits(allPassages?.length || testPassagesCount || 3)}</span>
                  </span>
                  <span className="bg-amber-950/20 text-amber-950 dark:text-amber-100 text-[10px] sm:text-xs px-1.5 sm:px-2 py-0.5 rounded-md font-black shrink-0 whitespace-nowrap border border-amber-700/30">
                    ص {currentPage}
                  </span>
                  {isPerPassageTestMode && passageMaxScore !== undefined && (
                    <span className={`text-[10px] sm:text-xs px-1.5 sm:px-2 py-0.5 rounded-md font-black shrink-0 whitespace-nowrap border ${
                      (activePassageScore ?? passageMaxScore) <= 0
                        ? 'bg-rose-700 text-white border-rose-800'
                        : 'bg-emerald-800 text-emerald-50 border-emerald-900'
                    }`}>
                      {formatScoreDisplay(activePassageScore ?? passageMaxScore)} / {formatScoreDisplay(passageMaxScore)}
                    </span>
                  )}
                  <span
                    className="hidden sm:block text-xs font-black text-amber-950 dark:text-amber-50 truncate min-w-0 flex-1"
                    title={activePassage.description}
                  >
                    {activePassage.description}
                  </span>
                </div>

                {/* زر الرجوع — ظاهر دائماً وكاملاً في الزاوية اليسرى على شاشات الهاتف والأجهزة اللوحية */}
                <button
                  type="button"
                  onClick={onClose}
                  className="lg:hidden px-2.5 py-1 min-h-[30px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] sm:text-xs font-black shadow-xs transition active:scale-95 flex items-center justify-center gap-1 border border-blue-500 shrink-0 whitespace-nowrap cursor-pointer"
                  title="رجوع"
                >
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  <span>رجوع</span>
                </button>
              </div>

              {/* وصف المقطع في الهاتف العمودي بسطر مستقل واضح بدون تكدّس */}
              <div className="sm:hidden text-[11px] font-black text-amber-950 dark:text-amber-50 leading-snug break-words px-0.5">
                {activePassage.description}
              </div>

              {/* الصف الثاني (في الهاتف والأجهزة اللوحية) / القسم الأيسر (في الحاسوب): أزرار الإنجاز، غير حافظ، التنقل بين المقاطع، والرجوع */}
              <div className="flex items-center justify-between lg:justify-end gap-1.5 sm:gap-2 flex-wrap w-full lg:w-auto shrink-0">
                <div className="flex items-center gap-1.5 shrink-0">
                  {/* زر إنجاز المقطع */}
                  {onTogglePassage && (
                    <button
                      type="button"
                      onClick={() => onTogglePassage(activePassage.passageNumber)}
                      className={`h-7 min-h-[28px] px-2 rounded-lg shrink-0 flex items-center justify-center gap-1 transition-all border-2 cursor-pointer select-none active:scale-90 text-[11px] font-black whitespace-nowrap ${
                        completedPassages.includes(activePassage.passageNumber)
                          ? 'bg-[#78350f] border-[#78350f] text-white shadow-xs'
                          : 'bg-white border-[#78350f] text-[#78350f] hover:bg-amber-50'
                      }`}
                      title={completedPassages.includes(activePassage.passageNumber) ? 'تم التسميع - انقر للإلغاء' : 'تحديد المقطع كمُنجز والانتقال للتالي'}
                    >
                      {completedPassages.includes(activePassage.passageNumber) ? (
                        <Check className="w-3.5 h-3.5 text-white stroke-[3.5] shrink-0" />
                      ) : (
                        <span className="w-3 h-3 rounded-xs border-2 border-[#78350f] inline-block shrink-0" />
                      )}
                      <span>{completedPassages.includes(activePassage.passageNumber) ? 'تم' : 'اعتماد'}</span>
                    </button>
                  )}

                  {/* زر غير حافظ (بدلاً من إعادة/تغيير المقطع) */}
                  {isPerPassageTestMode && onTogglePassageNotMemorized ? (
                    <button
                      type="button"
                      onClick={() => onTogglePassageNotMemorized(activePassage.passageNumber)}
                      className={`min-h-[28px] h-7 px-2 py-0.5 rounded-lg text-[10.5px] sm:text-[11px] font-black shadow-xs transition-all active:scale-95 flex items-center justify-center gap-1 border shrink-0 whitespace-nowrap cursor-pointer select-none ${
                        activePassageNotMemorized
                          ? 'bg-rose-800 hover:bg-rose-900 text-white border-rose-950 ring-2 ring-rose-300'
                          : 'bg-rose-600 hover:bg-rose-700 text-white border-rose-500'
                      }`}
                      title={
                        activePassageNotMemorized
                          ? 'تم تحديد المقطع كـ غير حافظ - انقر للإلغاء'
                          : `تحديد المقطع كـ غير حافظ وخصم ${formatScoreDisplay(passageMaxScore ?? 0)} درجات`
                      }
                    >
                      <Ban className="w-3 h-3 text-white shrink-0" />
                      <span>{activePassageNotMemorized ? 'غير حافظ ✓' : 'غير حافظ'}</span>
                      <span className="text-[9.5px] sm:text-[10px] bg-rose-950/60 text-rose-100 px-1 py-0.5 rounded font-black leading-none">
                        (-{formatScoreDisplay(passageMaxScore ?? 0)})
                      </span>
                    </button>
                  ) : onReplaceActivePassageWithDeduction ? (
                    <button
                      type="button"
                      onClick={() => onReplaceActivePassageWithDeduction(activePassage.passageNumber)}
                      className="min-h-[28px] h-7 px-2 py-0.5 rounded-lg bg-purple-700 hover:bg-purple-800 text-white text-xs font-black shadow-xs transition-all active:scale-95 flex items-center justify-center gap-1 border border-purple-500 shrink-0 whitespace-nowrap cursor-pointer select-none"
                      title={`تغيير المقطع المقترح وخصم ${toArabicDigits(testDeductions?.passageChange ?? 2)} درجات`}
                    >
                      <RotateCw className="w-3.5 h-3.5 text-white shrink-0" />
                      <span className="text-[10px] bg-purple-900/90 text-purple-100 px-1 py-0.5 rounded-md font-black leading-none">
                        (-{toArabicDigits(testDeductions?.passageChange ?? 2)})
                      </span>
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {/* أزرار الانتقال للمقطع الآخر (مقفلة حتى إكمال المقطع السابق ✅) */}
                  {allPassages && allPassages.length > 1 && onSelectPassage && (() => {
                    const nextNum = activePassage.passageNumber + 1;
                    const canGoNext =
                      activePassage.passageNumber < allPassages.length &&
                      checkPassageUnlocked(nextNum);
                    return (
                      <div className="flex items-center gap-1 bg-amber-950/20 p-0.5 rounded-xl border border-amber-600/40 shrink-0">
                        <button
                          type="button"
                          disabled={activePassage.passageNumber <= 1}
                          onClick={() => {
                            const prev = allPassages.find(p => p.passageNumber === activePassage.passageNumber - 1);
                            if (prev) onSelectPassage(prev);
                          }}
                          className="min-h-[28px] px-2 py-0.5 rounded-lg bg-amber-950 text-amber-100 text-[11px] sm:text-xs font-black disabled:opacity-30 disabled:pointer-events-none hover:bg-black transition active:scale-95 cursor-pointer whitespace-nowrap"
                          title="الانتقال للمقطع السابق"
                        >
                          ▶ السابق
                        </button>
                        <button
                          type="button"
                          disabled={!canGoNext}
                          onClick={() => {
                            if (!canGoNext) return;
                            const next = allPassages.find(p => p.passageNumber === nextNum);
                            if (next) onSelectPassage(next);
                          }}
                          className="min-h-[28px] px-2 py-0.5 rounded-lg bg-amber-950 text-amber-100 text-[11px] sm:text-xs font-black disabled:opacity-30 disabled:pointer-events-none hover:bg-black transition active:scale-95 cursor-pointer flex items-center gap-1 whitespace-nowrap"
                          title={
                            canGoNext
                              ? 'الانتقال للمقطع التالي'
                              : activePassage.passageNumber >= allPassages.length
                                ? 'هذا هو المقطع الأخير'
                                : 'يجب تعيين ✅ للمقطع الحالي قبل الانتقال للتالي'
                          }
                        >
                          {!canGoNext && activePassage.passageNumber < allPassages.length && (
                            <Lock className="w-3 h-3 shrink-0" />
                          )}
                          <span>التالي ◀</span>
                        </button>
                      </div>
                    );
                  })()}

                  {/* زر الرجوع لشاشات الحاسوب */}
                  <button
                    type="button"
                    onClick={onClose}
                    className="hidden lg:flex px-3 py-1 min-h-[30px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-xs transition active:scale-95 items-center justify-center gap-1 border border-blue-500 shrink-0 whitespace-nowrap cursor-pointer"
                    title="رجوع"
                  >
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                    <span>رجوع</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* الرأس القياسي: متجاوب بالكامل لجميع الشاشات مع بقاء زر الرجوع ظاهراً بالكامل دائماً */
          <div className="z-30 flex-shrink-0 w-full bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-950 text-white shadow-md border-b border-emerald-800/60 select-none min-h-[44px]">
            <div className="px-2 sm:px-4 py-1.5 sm:py-2 flex items-center justify-between gap-1.5 sm:gap-2 w-full">
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-1 flex-wrap">
                {targetPages.length > 0 ? (
                  <>
                    <span className="bg-emerald-800/90 text-white px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-bold border border-emerald-700/60 shadow-xs shrink-0 whitespace-nowrap">
                      جزء {currentJuz}
                    </span>
                    {currentSurahs.length > 0 && (
                      <span className="bg-emerald-950/80 text-emerald-200 px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-bold border border-emerald-800/80 text-right inline-flex flex-col items-start justify-center leading-tight whitespace-normal break-words max-w-full sm:max-w-xs shadow-xs">
                        {(() => {
                          if (currentSurahs.length <= 3) {
                            return <span className="whitespace-normal break-words leading-tight">{currentSurahs.join('، ')}</span>;
                          }
                          const chunkSize = currentSurahs.length <= 4 ? 3 : (currentSurahs.length <= 6 ? 3 : 4);
                          const lines: string[] = [];
                          for (let i = 0; i < currentSurahs.length; i += chunkSize) {
                            lines.push(currentSurahs.slice(i, i + chunkSize).join('، '));
                          }
                          return lines.map((line, idx) => (
                            <span key={idx} className="block whitespace-normal break-words leading-tight">
                              {line}
                            </span>
                          ));
                        })()}
                      </span>
                    )}
                    <span className="bg-amber-400 text-amber-950 px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-black border border-amber-300 shadow-xs shrink-0 whitespace-nowrap">
                      ص {currentPage}
                    </span>
                    {isSardMode ? (
                      <span className="px-1.5 sm:px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] sm:text-[11px] font-black shadow-xs shrink-0 whitespace-nowrap">
                        سرد
                      </span>
                    ) : !taskBannerTitle ? (
                      <>
                        {isNew && (
                          <span className="px-1.5 sm:px-2 py-0.5 rounded bg-green-500 text-white text-[10px] sm:text-[11px] font-black shadow-xs shrink-0 whitespace-nowrap">
                            جديد
                          </span>
                        )}
                        {!isNew && isPrevPartial && (
                          <span className="px-1.5 sm:px-2 py-0.5 rounded bg-amber-50 text-[#8B4513] border border-dashed border-[#8B4513] dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-500 text-[10px] sm:text-[11px] font-black shadow-xs shrink-0 whitespace-nowrap" title="صفحة غير مكتملة من الأسبوع السابق (منقطة الإطار)">
                            سابق (منقط)
                          </span>
                        )}
                        {!isNew && !isPrevPartial && isPrevWeek && (
                          <span className="px-1.5 sm:px-2 py-0.5 rounded bg-[#8B4513] text-amber-100 text-[10px] sm:text-[11px] font-black shadow-xs shrink-0 whitespace-nowrap" title="صفحة مكتملة من الأسبوع السابق (بنية)">
                            سابق
                          </span>
                        )}
                      </>
                    ) : null}
                  </>
                ) : (
                  <span className="text-xs font-bold text-amber-200">
                    صفحة المصحف
                  </span>
                )}
              </div>

              {/* Header Action Tools: Quick Zoom & Back Button */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {/* Quick Zoom Buttons */}
                <div className="hidden sm:flex items-center bg-emerald-950/80 rounded-lg p-0.5 border border-emerald-700/50">
                  <button 
                    type="button" 
                    onClick={handleZoomIn} 
                    className="w-6 h-6 flex items-center justify-center rounded text-xs font-bold text-white hover:bg-emerald-700 transition cursor-pointer"
                    title="تكبير"
                  >
                    +
                  </button>
                  <button 
                    type="button" 
                    onClick={handleZoomReset} 
                    className="px-1.5 h-6 flex items-center justify-center rounded text-[10px] font-bold text-emerald-200 hover:bg-emerald-700 transition cursor-pointer"
                    title="إعادة ضبط"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button 
                    type="button" 
                    onClick={handleZoomOut} 
                    className="w-6 h-6 flex items-center justify-center rounded text-xs font-bold text-white hover:bg-emerald-700 transition cursor-pointer"
                    title="تصغير"
                  >
                    -
                  </button>
                </div>

                {/* Back Button */}
                <button 
                  type="button" 
                  onClick={onClose} 
                  className="px-2.5 sm:px-3 py-1 min-h-[30px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] sm:text-xs font-black shadow-xs transition active:scale-95 flex items-center justify-center gap-1 border border-blue-500 shrink-0 whitespace-nowrap cursor-pointer"
                  title="رجوع"
                >
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  <span>رجوع</span>
                </button>
              </div>
            </div>
            {taskBannerTitle && (
              <div className="px-2.5 sm:px-4 py-1.5 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 dark:from-amber-700 dark:via-amber-600 dark:to-amber-700 text-amber-950 dark:text-amber-50 border-t border-amber-500/50 flex items-center gap-1.5 text-[11px] sm:text-xs font-black">
                <span className="shrink-0">🎯</span>
                <span className="leading-snug line-clamp-2 sm:truncate">{taskBannerTitle}</span>
              </div>
            )}
          </div>
        )}

        {/* Main Mushaf Page Display Area - Expands fully in landscape and allows natural vertical scroll without visible scrollbar */}
        <div 
          ref={readerAreaRef}
          onClick={handleScreenClick}
          className="flex-1 min-h-0 w-full relative flex flex-col items-center justify-start overflow-y-auto overflow-x-hidden p-0 sm:p-2 bg-[#f4ece1] dark:bg-gray-950 select-none touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden cursor-pointer overscroll-contain"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {targetPages.length === 0 ? (
            <div className="text-center p-6 max-w-md bg-white dark:bg-gray-800 rounded-2xl shadow-md border border-gray-200 dark:border-gray-700 my-auto cursor-default" onClick={e => e.stopPropagation()}>
              <span className="text-4xl mb-3 block">📖</span>
              <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 mb-2">
                لم يتم تحديد صفحات للحفظ أو المراجعة
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
                يرجى اختيار أرقام الصفحات أو السور لعرض المصحف.
              </p>
              <button 
                type="button" 
                onClick={onClose}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow transition"
              >
                العودة للاستمارة
              </button>
            </div>
          ) : (
            <div className="relative flex flex-col items-center justify-start min-h-full w-full max-w-full">
              {/* Prev Page Button (Right in Arabic RTL) - Hidden on mobile as touch swipe is supported */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePrev();
                }}
                disabled={currentIndex === 0}
                className={`hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 text-white shadow-xl border border-white/20 items-center justify-center font-black transition-all ${
                  currentIndex === 0 
                    ? 'opacity-0 pointer-events-none' 
                    : 'hover:scale-110 active:scale-95'
                }`}
                title="الصفحة السابقة"
              >
                <svg className="w-5 h-5 rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" />
                </svg>
              </button>

              {/* Next Page Button (Left in Arabic RTL) - Hidden on mobile as touch swipe is supported */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleNext();
                }}
                disabled={currentIndex === targetPages.length - 1}
                className={`hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 text-white shadow-xl border border-white/20 items-center justify-center font-black transition-all ${
                  currentIndex === targetPages.length - 1 
                    ? 'opacity-0 pointer-events-none' 
                    : 'hover:scale-110 active:scale-95'
                }`}
                title="الصفحة التالية"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" />
                </svg>
              </button>

              {/* Mushaf Page Wrapper - Expands to maximum width for full readability and vertical touch scrolling */}
              <div 
                className={`relative w-full flex flex-col items-center justify-start transition-transform duration-200 ease-out py-0 sm:py-2 px-1 sm:px-3 ${
                  fitMode === 'width' || isLandscape ? 'max-w-full sm:max-w-4xl' : 'max-w-full'
                }`}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center top'
                }}
              >
                {/* Slight Top Scroll Clearance */}
                <div className="w-full h-1.5 sm:h-4 shrink-0 select-none pointer-events-none" />

                {/* صفحة مصحف المدينة النبوية عالية الدقة مع طبقة تظليل المتجهات Responsive SVG Overlay */}
                <MushafImagePage
                  pageNumber={currentPage}
                  activePassage={isTestMode ? activePassage : null}
                  highlightRanges={highlightRanges}
                  activeRecitingAyah={activeRecitingAyah}
                  onRecitingAyahPosition={handleRecitingAyahPosition}
                  fitMode={fitMode}
                  isLandscape={isLandscape}
                />

                {/* Bottom Clearance Indicator */}
                <div className="w-full max-w-[620px] md:max-w-[700px] lg:max-w-[760px] mx-auto flex items-center justify-center gap-2 py-1.5 text-xs text-amber-950/70 dark:text-gray-400 font-bold select-none bg-amber-100/50 dark:bg-gray-900/50 rounded-xl mt-2 border border-amber-700/20">
                  <span>🏁 نهاية صفحة المصحف ({currentPage})</span>
                </div>

                {/* Generous Bottom Scroll Clearance so entire page can be scrolled above bottom controls */}
                <div className="w-full h-24 sm:h-16 shrink-0 select-none pointer-events-none" />
              </div>
            </div>
          )}

        </div>

        {/* Unified Horizontal Error Controls & Result Bar - Collapses when hidden on center tap */}
        <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out z-40 flex-shrink-0 relative ${
          showControls ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
        }`}>
          <div className={showControls ? 'overflow-visible' : 'overflow-hidden'}>
            <div className="bg-white/98 dark:bg-gray-950/98 text-gray-900 dark:text-white border-t border-gray-200 dark:border-amber-500/40 px-2 sm:px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3 flex flex-col gap-1.5 sm:gap-2 shadow-2xl backdrop-blur-md relative z-40 w-full max-w-full box-border">
              {/* Live Audio Recitation Bar inside Mushaf */}
              {audioOverlay && (
                <div
                  className="w-full max-w-4xl mx-auto rounded-2xl bg-emerald-50/95 dark:bg-emerald-950/50 border border-emerald-300/80 dark:border-emerald-700/60 p-2 sm:p-2.5 flex flex-col gap-2 shadow-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1 text-emerald-900 dark:text-emerald-200 text-[10px] sm:text-xs font-extrabold">
                      {audioOverlay.isLoading ? (
                        <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin text-emerald-600 shrink-0" />
                      ) : (
                        <Volume2 className={`w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 shrink-0 ${audioOverlay.isPlaying ? 'animate-pulse' : ''}`} />
                      )}
                      <span className="truncate">
                        {audioOverlay.isLoading
                          ? 'جاري تحميل التلاوة...'
                          : audioOverlay.surahName && audioOverlay.ayahNumber
                            ? `${audioOverlay.surahName} • الآية ${toArabicDigits(audioOverlay.ayahNumber)} (${toArabicDigits(audioOverlay.currentIndex + 1)}/${toArabicDigits(audioOverlay.totalAyahs)})`
                            : 'متابعة الاستماع للآيات'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="relative inline-flex items-center">
                        <select
                          aria-label="اختيار القارئ"
                          value={audioOverlay.qariId}
                          onChange={(e) => audioOverlay.onChangeQari(e.target.value)}
                          className="appearance-none bg-none h-7 py-0.5 pr-2 pl-5 text-[10px] sm:text-[11px] leading-tight font-bold bg-white dark:bg-gray-900 border border-emerald-300/80 dark:border-emerald-700 rounded-lg outline-none text-gray-900 dark:text-gray-100 cursor-pointer min-w-[88px] max-w-[140px] sm:max-w-[175px]"
                        >
                          {audioOverlay.qariOptions.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-3 h-3 text-emerald-700 dark:text-emerald-300 pointer-events-none absolute left-1.5" />
                      </div>
                      <div className="relative inline-flex items-center">
                        <select
                          aria-label="سرعة التلاوة"
                          value={audioOverlay.speed}
                          onChange={(e) => audioOverlay.onChangeSpeed(e.target.value)}
                          className="appearance-none bg-none h-7 py-0.5 pr-2 pl-5 min-w-[56px] text-[10px] sm:text-[11px] leading-tight font-bold bg-white dark:bg-gray-900 border border-emerald-300/80 dark:border-emerald-700 rounded-lg outline-none text-gray-900 dark:text-gray-100 cursor-pointer"
                        >
                          {['1.0', '1.2', '1.4', '1.5', '1.6', '1.8', '2.0'].map((s) => (
                            <option key={s} value={s}>
                              {s}x
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-3 h-3 text-emerald-700 dark:text-emerald-300 pointer-events-none absolute left-1.5" />
                      </div>
                    </div>
                  </div>

                  {audioOverlay.totalAyahs > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                        {Math.floor(audioOverlay.playedSeconds / 60)}:{String(Math.floor(audioOverlay.playedSeconds % 60)).padStart(2, '0')}
                      </span>
                      <div className="flex-1 h-1.5 bg-emerald-200/80 dark:bg-emerald-900/60 rounded-full overflow-hidden relative">
                        <div
                          className="absolute top-0 bottom-0 right-0 bg-emerald-600 dark:bg-emerald-400 rounded-full transition-all duration-150"
                          style={{ width: `${audioOverlay.progressPct}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono font-bold text-gray-500 dark:text-gray-400">
                        {Math.floor(audioOverlay.totalSeconds / 60)}:{String(Math.floor(audioOverlay.totalSeconds % 60)).padStart(2, '0')}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={audioOverlay.onPrevAyah}
                      disabled={audioOverlay.currentIndex <= 0}
                      className="min-w-[36px] min-h-[34px] px-2 rounded-xl bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 disabled:opacity-40 flex items-center justify-center active:scale-95 cursor-pointer"
                      title="الآية السابقة"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={audioOverlay.onTogglePlay}
                      className="min-w-[44px] min-h-[34px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1 shadow-xs active:scale-95 cursor-pointer text-xs"
                      title={audioOverlay.isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
                    >
                      {audioOverlay.isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current" />
                      )}
                      <span className="hidden xs:inline sm:inline">
                        {audioOverlay.isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={audioOverlay.onRestart}
                      className="min-h-[34px] px-2.5 rounded-xl bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 cursor-pointer"
                      title="إعادة من أول آية"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>إعادة</span>
                    </button>
                    <button
                      type="button"
                      onClick={audioOverlay.onNextAyah}
                      disabled={audioOverlay.currentIndex >= audioOverlay.totalAyahs - 1}
                      className="min-w-[36px] min-h-[34px] px-2 rounded-xl bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 disabled:opacity-40 flex items-center justify-center active:scale-95 cursor-pointer"
                      title="الآية التالية"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={audioOverlay.onStop}
                      className="min-w-[34px] min-h-[34px] px-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 flex items-center justify-center active:scale-95 cursor-pointer"
                      title="إيقاف الاستماع"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                    </button>
                  </div>
                </div>
              )}

              {/* إشعار انتقال تلقائي عند انتهاء درجة المقطع أو تحديد غير حافظ */}
              {isPerPassageTestMode && passageNotice && (
                <div className="w-full max-w-4xl mx-auto px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/80 border border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-100 text-[11px] sm:text-xs font-black text-center">
                  {passageNotice}
                </div>
              )}

              {/* Top Row: Horizontal Error Buttons for (الفتح، التشكيل، التجويد، وغير حافظ) */}
          {hasErrorControls && (
            <div className={`grid ${isPerPassageTestMode || (isTestMode && setEvalPassageChanges) ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} gap-1 sm:gap-3 w-full max-w-4xl mx-auto min-w-0`}>
              {/* الفتح */}
              <div 
                className={`flex items-center justify-between bg-rose-50/95 dark:bg-rose-950/60 rounded-xl border-2 border-rose-300 dark:border-rose-500/50 overflow-hidden shadow-xs group transition-all h-10 sm:h-11.5 px-1.5 sm:px-2.5 min-w-0 ${
                  isPerPassageTestMode && activePassageExhausted
                    ? 'opacity-55 cursor-not-allowed'
                    : 'hover:bg-rose-100/90 dark:hover:bg-rose-900/60 cursor-pointer active:scale-95'
                }`}
                onClick={() => {
                  if (isPerPassageTestMode && activePassageExhausted) return;
                  if (sardGroupMode && selectedGroupStudentId && setSardGroupErrors) {
                    setSardGroupErrors(prev => ({
                      ...prev,
                      [selectedGroupStudentId]: {
                        ...(prev[selectedGroupStudentId] || { fath: 0, tashkeel: 0, tajweed: 0 }),
                        fath: (prev[selectedGroupStudentId]?.fath || 0) + 1
                      }
                    }));
                  } else if (setEvalFath) {
                    setEvalFath(prev => (Number(prev) || 0) + 1);
                  }
                }}
              >
                <div className="flex-1 flex items-center justify-start select-none min-w-0">
                  <span className="text-[11px] sm:text-sm font-black text-rose-900 dark:text-rose-200 group-hover:text-rose-950 dark:group-hover:text-white transition-colors text-right flex items-center gap-0.5 sm:gap-1.5 leading-tight truncate">
                    <span>الفتح</span>
                    {isTestMode ? (
                      <span className="text-[9px] sm:text-[10px] text-rose-600 dark:text-rose-400 font-bold">({testDeductions.fath}-)</span>
                    ) : (
                      <span className="text-[9px] sm:text-[10px] text-rose-600/90 dark:text-rose-300/80 font-bold">(+1)</span>
                    )}
                  </span>
                </div>
                <div className="shrink-0 flex items-center justify-center mr-0.5">
                  <div className="w-6 h-6 sm:w-6.5 sm:h-6.5 aspect-square rounded-full bg-white dark:bg-gray-900 border-2 border-rose-500 dark:border-rose-400 shadow-2xs flex items-center justify-center overflow-hidden">
                    <input 
                      onClick={(e) => e.stopPropagation()} 
                      type="number" 
                      min="0" 
                      disabled={isPerPassageTestMode && activePassageNotMemorized}
                      value={safeInputNumber(sardGroupMode && selectedGroupStudentId ? sardGroupErrors[selectedGroupStudentId]?.fath : evalFath)} 
                      placeholder="0"
                      onChange={e => {
                        const val = Math.max(0, parseSafeNumber(e.target.value));
                        if (sardGroupMode && selectedGroupStudentId && setSardGroupErrors) {
                          setSardGroupErrors(prev => ({
                            ...prev,
                            [selectedGroupStudentId]: {
                              ...(prev[selectedGroupStudentId] || { fath: 0, tashkeel: 0, tajweed: 0 }),
                              fath: val
                            }
                          }));
                        } else if (setEvalFath) {
                          setEvalFath(val);
                        }
                      }} 
                      onFocus={e => e.target.select()} 
                      className="w-full h-full text-center text-xs sm:text-sm font-black bg-transparent text-rose-700 dark:text-rose-200 focus:text-rose-950 dark:focus:text-white border-0 border-none outline-none focus:outline-none focus:ring-0 focus:border-0 shadow-none ring-0 p-0 m-0 rounded-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none placeholder:text-rose-300 dark:placeholder:text-rose-700 z-10 disabled:opacity-50" 
                    />
                  </div>
                </div>
              </div>

              {/* التشكيل */}
              <div 
                className={`flex items-center justify-between bg-amber-50/95 dark:bg-amber-950/60 rounded-xl border-2 border-amber-300 dark:border-amber-500/50 overflow-hidden shadow-xs group transition-all h-10 sm:h-11.5 px-1.5 sm:px-2.5 min-w-0 ${
                  isPerPassageTestMode && activePassageExhausted
                    ? 'opacity-55 cursor-not-allowed'
                    : 'hover:bg-amber-100/90 dark:hover:bg-amber-900/60 cursor-pointer active:scale-95'
                }`}
                onClick={() => {
                  if (isPerPassageTestMode && activePassageExhausted) return;
                  if (sardGroupMode && selectedGroupStudentId && setSardGroupErrors) {
                    setSardGroupErrors(prev => ({
                      ...prev,
                      [selectedGroupStudentId]: {
                        ...(prev[selectedGroupStudentId] || { fath: 0, tashkeel: 0, tajweed: 0 }),
                        tashkeel: (prev[selectedGroupStudentId]?.tashkeel || 0) + 1
                      }
                    }));
                  } else if (setEvalTashkeel) {
                    setEvalTashkeel(prev => (Number(prev) || 0) + 1);
                  }
                }}
              >
                <div className="flex-1 flex items-center justify-start select-none min-w-0">
                  <span className="text-[11px] sm:text-sm font-black text-amber-900 dark:text-amber-200 group-hover:text-amber-950 dark:group-hover:text-white transition-colors text-right flex items-center gap-0.5 sm:gap-1.5 leading-tight truncate">
                    <span>التشكيل</span>
                    {isTestMode ? (
                      <span className="text-[9px] sm:text-[10px] text-amber-600 dark:text-amber-400 font-bold">({testDeductions.tashkeel}-)</span>
                    ) : (
                      <span className="text-[9px] sm:text-[10px] text-amber-600/90 dark:text-amber-300/80 font-bold">(+1)</span>
                    )}
                  </span>
                </div>
                <div className="shrink-0 flex items-center justify-center mr-0.5">
                  <div className="w-6 h-6 sm:w-6.5 sm:h-6.5 aspect-square rounded-full bg-white dark:bg-gray-900 border-2 border-amber-500 dark:border-amber-400 shadow-2xs flex items-center justify-center overflow-hidden">
                    <input 
                      onClick={(e) => e.stopPropagation()} 
                      type="number" 
                      min="0" 
                      disabled={isPerPassageTestMode && activePassageNotMemorized}
                      value={safeInputNumber(sardGroupMode && selectedGroupStudentId ? sardGroupErrors[selectedGroupStudentId]?.tashkeel : evalTashkeel)} 
                      placeholder="0"
                      onChange={e => {
                        const val = Math.max(0, parseSafeNumber(e.target.value));
                        if (sardGroupMode && selectedGroupStudentId && setSardGroupErrors) {
                          setSardGroupErrors(prev => ({
                            ...prev,
                            [selectedGroupStudentId]: {
                              ...(prev[selectedGroupStudentId] || { fath: 0, tashkeel: 0, tajweed: 0 }),
                              tashkeel: val
                            }
                          }));
                        } else if (setEvalTashkeel) {
                          setEvalTashkeel(val);
                        }
                      }} 
                      onFocus={e => e.target.select()} 
                      className="w-full h-full text-center text-xs sm:text-sm font-black bg-transparent text-amber-700 dark:text-amber-200 focus:text-amber-950 dark:focus:text-white border-0 border-none outline-none focus:outline-none focus:ring-0 focus:border-0 shadow-none ring-0 p-0 m-0 rounded-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none placeholder:text-amber-300 dark:placeholder:text-amber-700 z-10 disabled:opacity-50" 
                    />
                  </div>
                </div>
              </div>

              {/* التجويد */}
              <div 
                className={`flex items-center justify-between bg-teal-50/95 dark:bg-teal-950/60 rounded-xl border-2 border-teal-300 dark:border-teal-500/50 overflow-hidden shadow-xs group transition-all h-10 sm:h-11.5 px-1.5 sm:px-2.5 min-w-0 ${
                  isPerPassageTestMode && activePassageExhausted
                    ? 'opacity-55 cursor-not-allowed'
                    : 'hover:bg-teal-100/90 dark:hover:bg-teal-900/60 cursor-pointer active:scale-95'
                }`}
                onClick={() => {
                  if (isPerPassageTestMode && activePassageExhausted) return;
                  if (sardGroupMode && selectedGroupStudentId && setSardGroupErrors) {
                    setSardGroupErrors(prev => ({
                      ...prev,
                      [selectedGroupStudentId]: {
                        ...(prev[selectedGroupStudentId] || { fath: 0, tashkeel: 0, tajweed: 0 }),
                        tajweed: (prev[selectedGroupStudentId]?.tajweed || 0) + 1
                      }
                    }));
                  } else if (setEvalTajweed) {
                    setEvalTajweed(prev => (Number(prev) || 0) + 1);
                  }
                }}
              >
                <div className="flex-1 flex items-center justify-start select-none min-w-0">
                  <span className="text-[11px] sm:text-sm font-black text-teal-900 dark:text-teal-200 group-hover:text-teal-950 dark:group-hover:text-white transition-colors text-right flex items-center gap-0.5 sm:gap-1.5 leading-tight truncate">
                    <span>التجويد</span>
                    {isTestMode ? (
                      <span className="text-[9px] sm:text-[10px] text-teal-600 dark:text-teal-400 font-bold">({testDeductions.tajweed}-)</span>
                    ) : (
                      <span className="text-[9px] sm:text-[10px] text-teal-600/90 dark:text-teal-300/80 font-bold">(0.5)</span>
                    )}
                  </span>
                </div>
                <div className="shrink-0 flex items-center justify-center mr-0.5">
                  <div className="w-6 h-6 sm:w-6.5 sm:h-6.5 aspect-square rounded-full bg-white dark:bg-gray-900 border-2 border-teal-500 dark:border-teal-400 shadow-2xs flex items-center justify-center overflow-hidden">
                    <input 
                      onClick={(e) => e.stopPropagation()} 
                      type="number" 
                      min="0" 
                      disabled={isPerPassageTestMode && activePassageNotMemorized}
                      value={safeInputNumber(sardGroupMode && selectedGroupStudentId ? sardGroupErrors[selectedGroupStudentId]?.tajweed : evalTajweed)} 
                      placeholder="0"
                      onChange={e => {
                        const val = Math.max(0, parseSafeNumber(e.target.value));
                        if (sardGroupMode && selectedGroupStudentId && setSardGroupErrors) {
                          setSardGroupErrors(prev => ({
                            ...prev,
                            [selectedGroupStudentId]: {
                              ...(prev[selectedGroupStudentId] || { fath: 0, tashkeel: 0, tajweed: 0 }),
                              tajweed: val
                            }
                          }));
                        } else if (setEvalTajweed) {
                          setEvalTajweed(val);
                        }
                      }} 
                      onFocus={e => e.target.select()} 
                      className="w-full h-full text-center text-xs sm:text-sm font-black bg-transparent text-teal-700 dark:text-teal-200 focus:text-teal-950 dark:focus:text-white border-0 border-none outline-none focus:outline-none focus:ring-0 focus:border-0 shadow-none ring-0 p-0 m-0 rounded-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none placeholder:text-teal-300 dark:placeholder:text-teal-700 z-10 disabled:opacity-50" 
                    />
                  </div>
                </div>
              </div>

              {/* غير حافظ للمقطع الحالي (بدلاً من تغيير المقطع في الاختبار المقسم بالمقاطع) */}
              {isPerPassageTestMode && onTogglePassageNotMemorized ? (
                <button
                  type="button"
                  onClick={() => onTogglePassageNotMemorized(currentPassageNum)}
                  className={`flex items-center justify-between rounded-xl border-2 overflow-hidden shadow-xs cursor-pointer active:scale-95 transition-all h-10 sm:h-11.5 px-2 sm:px-2.5 min-w-0 ${
                    activePassageNotMemorized
                      ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700 ring-2 ring-rose-300 dark:ring-rose-500/40'
                      : 'bg-rose-100/90 hover:bg-rose-200/90 dark:bg-rose-950/70 dark:hover:bg-rose-900/70 text-rose-900 dark:text-rose-100 border-rose-400 dark:border-rose-600'
                  }`}
                  title={
                    activePassageNotMemorized
                      ? 'المقطع محدد كـ غير حافظ - انقر للإلغاء'
                      : `تحديد المقطع ${toArabicDigits(currentPassageNum)} كـ غير حافظ وخصم ${formatScoreDisplay(passageMaxScore ?? 0)} درجات`
                  }
                >
                  <span className="text-[11px] sm:text-sm font-black flex items-center gap-1 truncate">
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span>{activePassageNotMemorized ? 'غير حافظ ✓' : 'غير حافظ'}</span>
                  </span>
                  <span className={`text-[10px] sm:text-xs font-black px-1.5 py-0.5 rounded-md shrink-0 ${
                    activePassageNotMemorized
                      ? 'bg-rose-800 text-rose-100'
                      : 'bg-rose-600 text-white'
                  }`}>
                    -{formatScoreDisplay(passageMaxScore ?? 0)}
                  </span>
                </button>
              ) : isTestMode && setEvalPassageChanges ? (
                <div 
                  className="flex items-center justify-between bg-purple-50/95 hover:bg-purple-100/90 dark:bg-purple-950/60 dark:hover:bg-purple-900/60 rounded-xl border-2 border-purple-300 dark:border-purple-500/50 overflow-hidden shadow-xs group cursor-pointer active:scale-95 transition-all h-10 sm:h-11.5 px-1.5 sm:px-2.5 min-w-0"
                  onClick={() => {
                    if (setEvalPassageChanges) {
                      setEvalPassageChanges(prev => (Number(prev) || 0) + 1);
                    }
                  }}
                >
                  <div className="flex-1 flex items-center justify-start select-none min-w-0">
                    <span className="text-[11px] sm:text-sm font-black text-purple-900 dark:text-purple-200 group-hover:text-purple-950 dark:group-hover:text-white transition-colors text-right flex items-center gap-0.5 sm:gap-1.5 leading-tight truncate">
                      <span>تغيير المقطع</span>
                      <span className="text-[9px] sm:text-[10px] text-purple-600 dark:text-purple-400 font-bold">({testDeductions?.passageChange ?? 2}-)</span>
                    </span>
                  </div>
                  <div className="shrink-0 flex items-center justify-center mr-0.5">
                    <div className="w-6 h-6 sm:w-6.5 sm:h-6.5 aspect-square rounded-full bg-white dark:bg-gray-900 border-2 border-purple-500 dark:border-purple-400 shadow-2xs flex items-center justify-center overflow-hidden">
                      <input 
                        onClick={(e) => e.stopPropagation()} 
                        type="number" 
                        min="0" 
                        value={safeInputNumber(evalPassageChanges)} 
                        placeholder="0"
                        onChange={e => {
                          const val = Math.max(0, parseSafeNumber(e.target.value));
                          if (setEvalPassageChanges) {
                            setEvalPassageChanges(val);
                          }
                        }} 
                        onFocus={e => e.target.select()} 
                        className="w-full h-full text-center text-xs sm:text-sm font-black bg-transparent text-purple-700 dark:text-purple-200 focus:text-purple-950 dark:focus:text-white border-0 border-none outline-none focus:outline-none focus:ring-0 focus:border-0 shadow-none ring-0 p-0 m-0 rounded-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none placeholder:text-purple-300 dark:placeholder:text-purple-700 z-10" 
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Middle Row: Student Selector & Page Selector placed prominently below error buttons */}
          {sardGroupMode && sardGroupStudents.length > 0 ? (
            <div className="flex items-center justify-between gap-1.5 sm:gap-2 w-full max-w-4xl mx-auto py-0.5 min-w-0">
              {/* زر اختيار الطالب والتنقل في السرد الجماعي */}
              <div className="flex items-center gap-1 min-w-0 flex-1 sm:max-w-md">
                {sardGroupStudents.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const curIdx = sardGroupStudents.findIndex(s => s.id === selectedGroupStudentId);
                      if (curIdx > 0) {
                        setSelectedGroupStudentId(sardGroupStudents[curIdx - 1].id);
                      } else {
                        setSelectedGroupStudentId(sardGroupStudents[sardGroupStudents.length - 1].id);
                      }
                    }}
                    className="h-7 sm:h-8 w-6 sm:w-7 px-1 flex items-center justify-center bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold shadow-xs transition active:scale-95 cursor-pointer border border-emerald-500/50 shrink-0"
                    title="الطالب السابق"
                  >
                    ▶
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsStudentDropdownOpen(true);
                    setStudentSearchTerm('');
                    setIsStudentSearchFocused(false);
                  }}
                  className="flex items-center gap-1 sm:gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-emerald-700 dark:hover:bg-emerald-600 px-1.5 sm:px-2.5 py-1 rounded-lg text-xs sm:text-sm font-bold shadow-2xs border border-emerald-400/40 transition-all cursor-pointer active:scale-95 min-h-[28px] sm:min-h-[32px] min-w-0 flex-1 overflow-hidden"
                  title="اضغط لفتح قائمة طلاب السرد واختيار طالب"
                >
                  <span className="text-xs sm:text-sm shrink-0">👤</span>
                  <span className="font-black leading-tight truncate min-w-0 flex-1 text-right text-[11px] sm:text-sm">
                    {sardGroupStudents.find(s => s.id === selectedGroupStudentId)?.name || 'اختر الطالب'}
                  </span>
                  <div className="flex items-center gap-0.5 shrink-0 bg-emerald-800/80 px-1 py-0.5 rounded text-[9px] mr-0.5">
                    <span className="hidden sm:inline">تبديل</span>
                    <svg className="w-2.5 h-2.5 transition-transform duration-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                </button>

                {sardGroupStudents.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const curIdx = sardGroupStudents.findIndex(s => s.id === selectedGroupStudentId);
                      if (curIdx >= 0 && curIdx < sardGroupStudents.length - 1) {
                        setSelectedGroupStudentId(sardGroupStudents[curIdx + 1].id);
                      } else {
                        setSelectedGroupStudentId(sardGroupStudents[0].id);
                      }
                    }}
                    className="h-7 sm:h-8 w-6 sm:w-7 px-1 flex items-center justify-center bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold shadow-xs transition active:scale-95 cursor-pointer border border-emerald-500/50 shrink-0"
                    title="الطالب التالي"
                  >
                    ◀
                  </button>
                )}
              </div>

              {/* زر اختيار الصفحة */}
              {targetPages.length > 0 && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPageDropdownOpen(true);
                      setPageSearchTerm('');
                      setIsPageSearchFocused(false);
                    }}
                    className="flex items-center gap-0.5 sm:gap-1 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 dark:bg-gray-900 dark:hover:bg-gray-800 dark:text-amber-200 dark:border-amber-500/50 px-1.5 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[10.5px] sm:text-xs font-black shadow-2xs transition-all cursor-pointer active:scale-95 min-h-[28px] sm:min-h-[32px] shrink-0 whitespace-nowrap"
                    title="اضغط لاختيار صفحة أخرى من القائمة"
                  >
                    <span className="text-[10px] text-amber-800 dark:text-amber-400 font-bold">ص</span>
                    <span className="font-mono font-black">{currentPage}</span>
                    <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-700 dark:text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-1.5 sm:gap-2 w-full max-w-4xl mx-auto py-0.5 min-w-0">
              {studentName && (
                <div className="flex items-center gap-1.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700/50 px-2 sm:px-2.5 py-1 rounded-lg text-xs sm:text-sm font-bold shadow-2xs min-w-0 flex-1 sm:max-w-md min-h-[28px] sm:min-h-[32px]">
                  <span className="text-xs sm:text-sm shrink-0">👤</span>
                  <span className="font-bold leading-tight truncate text-[11px] sm:text-sm">{studentName}</span>
                </div>
              )}

              {targetPages.length > 0 && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPageDropdownOpen(true);
                      setPageSearchTerm('');
                      setIsPageSearchFocused(false);
                    }}
                    className="flex items-center gap-0.5 sm:gap-1 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 dark:bg-gray-900 dark:hover:bg-gray-800 dark:text-amber-200 dark:border-amber-500/50 px-1.5 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[10.5px] sm:text-xs font-black shadow-2xs transition-all cursor-pointer active:scale-95 min-h-[28px] sm:min-h-[32px] shrink-0"
                    title="اضغط لاختيار صفحة أخرى من القائمة"
                  >
                    <span className="text-[10px] text-amber-800 dark:text-amber-400 font-bold">ص</span>
                    <span className="font-mono font-black">{currentPage}</span>
                    <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-700 dark:text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* نافذة اختيار طالب السرد الجماعي عبر Portal لمنع انحصار القائمة ولدعم التمرير باللمس ورفع النافذة للأعلى عند البحث */}
          {isStudentDropdownOpen && createPortal(
            <div 
              className={`fixed inset-0 z-[999999] flex justify-center p-2.5 sm:p-4 bg-black/70 backdrop-blur-xs animate-fadeIn transition-all duration-200 ${
                isStudentSearchFocused ? 'items-start pt-2' : 'items-start pt-4 sm:items-center sm:pt-4'
              }`}
              onClick={() => setIsStudentDropdownOpen(false)}
              onTouchStart={e => e.stopPropagation()}
              onTouchMove={e => e.stopPropagation()}
              dir="rtl"
            >
              <div 
                className="w-full max-w-sm sm:max-w-md max-h-[88vh] sm:max-h-[85vh] flex flex-col bg-white dark:bg-gray-900 border-2 border-emerald-500 rounded-2xl shadow-2xl overflow-hidden backdrop-blur-md text-right dir-rtl select-text"
                onClick={(e) => e.stopPropagation()}
                onTouchStart={e => e.stopPropagation()}
                onTouchMove={e => e.stopPropagation()}
              >
                {/* رأس النافذة */}
                <div className="p-3.5 bg-emerald-700 text-white flex items-center justify-between shadow-xs shrink-0 select-none">
                  <div className="flex items-center gap-2">
                    <span className="text-base">👥</span>
                    <span className="text-xs sm:text-sm font-black">
                      طلاب السرد الجماعي ({filteredSardStudents.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsStudentDropdownOpen(false)}
                    className="text-white/80 hover:text-white bg-white/10 hover:bg-white/20 p-1.5 rounded-lg text-xs font-black cursor-pointer transition active:scale-95"
                    title="إغلاق"
                  >
                    ✕
                  </button>
                </div>

                {/* حقل البحث بالاسم - يرفع النافذة للأعلى فور النقر عليه لتظهر نتائج البحث مع لوحة المفاتيح */}
                <div className="p-2.5 bg-emerald-50/70 dark:bg-gray-950 border-b border-gray-200 dark:border-gray-800 relative flex items-center shrink-0">
                  <input
                    type="text"
                    value={studentSearchTerm}
                    onChange={(e) => setStudentSearchTerm(e.target.value)}
                    onFocus={() => setIsStudentSearchFocused(true)}
                    onBlur={() => setIsStudentSearchFocused(false)}
                    placeholder="بحث عن اسم الطالب في السرد..."
                    className="w-full bg-white dark:bg-gray-900 border border-emerald-300 dark:border-gray-700 rounded-xl pr-3 pl-8 py-2 text-xs sm:text-sm text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-right font-bold"
                  />
                  {studentSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setStudentSearchTerm('')}
                      className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-200 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                      title="مسح البحث"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* قائمة الطلاب القابلة للتمرير باللمس بالكامل وبكل سلاسة */}
                <div 
                  className="flex-1 overflow-y-auto max-h-[55vh] sm:max-h-[60vh] divide-y divide-gray-100 dark:divide-gray-800 overscroll-contain touch-pan-y scrollbar-thin scrollbar-thumb-emerald-500/50"
                  style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}
                >
                  {filteredSardStudents.length === 0 ? (
                    <div className="p-8 text-center text-xs text-gray-500 dark:text-gray-400 font-bold select-none">
                      لا توجد نتائج مطابقة لاسم الطالب
                    </div>
                  ) : (
                    filteredSardStudents.map((student, idx) => {
                      const isSelected = selectedGroupStudentId === student.id;
                      const sErrors = sardGroupErrors[student.id];
                      const hasErrorsRecorded = sErrors && (sErrors.fath > 0 || sErrors.tashkeel > 0 || sErrors.tajweed > 0);

                      return (
                        <button
                          key={student.id}
                          type="button"
                          onClick={() => {
                            setSelectedGroupStudentId(student.id);
                            setIsStudentDropdownOpen(false);
                          }}
                          className={`w-full text-right px-4 py-3 text-xs sm:text-sm font-bold border-b border-gray-100 dark:border-gray-800 last:border-b-0 transition-colors flex justify-between items-center cursor-pointer min-h-[48px] select-none active:bg-emerald-200/60 ${
                            isSelected 
                              ? 'bg-emerald-100/90 text-emerald-950 dark:bg-emerald-900/50 dark:text-emerald-200 border-r-4 border-r-emerald-600' 
                              : 'text-gray-800 dark:text-gray-200 hover:bg-emerald-50/80 dark:hover:bg-gray-800/80'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="text-xs font-bold text-gray-400 dark:text-gray-500 shrink-0">
                              {idx + 1}.
                            </span>
                            <div className="flex flex-col text-right truncate">
                              <span className="truncate font-black">{student.name}</span>
                              {student.isAlAmeen && (
                                <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold">
                                  ⭐ من طلاب برنامج الأمين
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 mr-2">
                            {hasErrorsRecorded && (
                              <div className="flex items-center gap-1 text-[10px] font-black">
                                {sErrors.fath > 0 && (
                                  <span className="bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200 px-1.5 py-0.5 rounded">
                                    ف:{sErrors.fath}
                                  </span>
                                )}
                                {sErrors.tashkeel > 0 && (
                                  <span className="bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 px-1.5 py-0.5 rounded">
                                    ش:{sErrors.tashkeel}
                                  </span>
                                )}
                                {sErrors.tajweed > 0 && (
                                  <span className="bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-200 px-1.5 py-0.5 rounded">
                                    ج:{sErrors.tajweed}
                                  </span>
                                )}
                              </div>
                            )}

                            {isSelected && (
                              <span className="w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center text-xs font-black shadow-xs shrink-0">
                                ✓
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>,
            document.body
          )}

          {/* نافذة اختيار الصفحة عبر Portal */}
          {isPageDropdownOpen && createPortal(
            <div 
              className={`fixed inset-0 z-[999999] flex justify-center p-2.5 sm:p-4 bg-black/70 backdrop-blur-xs animate-fadeIn transition-all duration-200 ${
                isPageSearchFocused ? 'items-start pt-2' : 'items-start pt-4 sm:items-center sm:pt-4'
              }`}
              onClick={() => setIsPageDropdownOpen(false)}
              onTouchStart={e => e.stopPropagation()}
              onTouchMove={e => e.stopPropagation()}
              dir="rtl"
            >
              <div 
                className="w-full max-w-xs sm:max-w-md max-h-[88vh] sm:max-h-[85vh] flex flex-col bg-white dark:bg-gray-900 border-2 border-amber-500 rounded-2xl shadow-2xl overflow-hidden backdrop-blur-md text-right dir-rtl select-text"
                onClick={(e) => e.stopPropagation()}
                onTouchStart={e => e.stopPropagation()}
                onTouchMove={e => e.stopPropagation()}
              >
                <div className="p-3.5 bg-amber-700 text-white flex items-center justify-between shadow-xs shrink-0 select-none">
                  <div className="flex items-center gap-2">
                    <span className="text-base">📖</span>
                    <span className="text-xs sm:text-sm font-black">
                      {taskBannerTitle ? 'قائمة صفحات المقرر' : 'قائمة صفحات التقييم'} ({targetPages.length} صفحة)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-amber-100 bg-amber-900/60 px-2 py-0.5 rounded-md font-black">
                      الحالية: {currentPage}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsPageDropdownOpen(false)}
                      className="text-white/80 hover:text-white bg-white/10 hover:bg-white/20 p-1.5 rounded-lg text-xs font-black cursor-pointer transition active:scale-95"
                      title="إغلاق"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {targetPages.length > 5 && (
                  <div className="p-2.5 bg-amber-50/70 dark:bg-gray-950 border-b border-gray-200 dark:border-gray-800 relative flex items-center shrink-0">
                    <input
                      type="text"
                      value={pageSearchTerm}
                      onChange={(e) => setPageSearchTerm(e.target.value)}
                      onFocus={() => setIsPageSearchFocused(true)}
                      onBlur={() => setIsPageSearchFocused(false)}
                      placeholder="بحث برقم الصفحة أو اسم السورة..."
                      className="w-full bg-white dark:bg-gray-900 border border-amber-300 dark:border-gray-700 rounded-xl pr-3 pl-8 py-2 text-xs sm:text-sm text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 text-right font-bold"
                    />
                    {pageSearchTerm && (
                      <button
                        type="button"
                        onClick={() => setPageSearchTerm('')}
                        className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-200 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
                        title="مسح البحث"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                )}

                <div 
                  className="flex-1 overflow-y-auto max-h-[55vh] sm:max-h-[60vh] py-1 scrollbar-thin scrollbar-thumb-amber-500/50 scrollbar-track-transparent divide-y divide-gray-100 dark:divide-gray-800 overscroll-contain touch-pan-y"
                  style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}
                >
                  {filteredDropdownPages.length === 0 ? (
                    <div className="p-8 text-center text-xs text-gray-500 dark:text-gray-400 font-bold select-none">
                      لا توجد نتائج مطابقة
                    </div>
                  ) : (
                    filteredDropdownPages.map(page => {
                      const isPNew = newPagesSet.has(page);
                      const isPPartial = prevWeekPartialSet.has(page) && !isPNew;
                      const isPPrev = (prevWeekSet.has(page) || isPPartial) && !isPNew;
                      const isSelected = page === currentPage;
                      const pSurahs = (pageSurahsMap[page] || []).map(id => surahNames[id]).filter(Boolean);

                      return (
                        <button
                          key={page}
                          type="button"
                          onClick={() => {
                            const newIdx = targetPages.indexOf(page);
                            if (newIdx !== -1) {
                              setCurrentIndex(newIdx);
                              setIsPageDropdownOpen(false);
                            }
                          }}
                          className={`w-full flex items-center justify-between px-4 py-2.5 text-xs sm:text-sm font-bold transition-colors cursor-pointer text-right min-h-[44px] select-none active:bg-amber-200/60 ${
                            isSelected 
                            ? 'bg-amber-100 text-amber-950 border-r-4 border-amber-500 dark:bg-amber-500/25 dark:text-amber-300 dark:border-amber-400 font-black' 
                            : 'text-gray-700 hover:bg-amber-50 hover:text-amber-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-sm font-black">صفحة {page}</span>
                            {pSurahs.length > 0 && (
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 truncate max-w-[140px]">
                                ({pSurahs.join('، ')})
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            {isSardMode ? (
                              <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40 px-1.5 py-0.5 rounded-md font-bold">
                                صفحة سرد
                              </span>
                            ) : !taskBannerTitle ? (
                              <>
                                {isPNew && (
                                  <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-emerald-500/30 px-1.5 py-0.5 rounded-md font-bold">
                                    حفظ جديد
                                  </span>
                                )}
                                {isPPartial && (
                                  <span className="text-[9px] bg-amber-50 text-[#8B4513] border border-dashed border-[#8B4513] dark:bg-amber-950/40 dark:text-amber-300 px-1.5 py-0.5 rounded-md font-bold">
                                    سابق (منقط)
                                  </span>
                                )}
                                {!isPPartial && isPPrev && (
                                  <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/50 dark:text-amber-300 dark:border-amber-500/30 px-1.5 py-0.5 rounded-md font-bold">
                                    حفظ سابق
                                  </span>
                                )}
                              </>
                            ) : null}
                            {isSelected && (
                              <span className="text-amber-600 dark:text-amber-400 font-black mr-1 text-sm">✓</span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>,
            document.body
          )}

          {/* Bottom Row: Result Box (خانة النتيجة والمجموع - تظهر فقط في وضع التقييم/الاختبار/السرد) */}
          {(hasErrorControls || isTestMode || isSardMode || Boolean(setSardGroupErrors)) && (
          <div className="flex items-center justify-between flex-wrap gap-1.5 w-full max-w-4xl mx-auto pt-1 border-t border-gray-200 dark:border-gray-800">
            {/* Live Result / Score Box */}
            {isTestMode ? (
              <div className="flex items-center gap-1.5 flex-wrap w-full justify-between">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {isPerPassageTestMode && passageMaxScore !== undefined && (
                    <div className={`flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg border ${
                      (activePassageScore ?? passageMaxScore) <= 0
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
                        : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700'
                    }`}>
                      <span className="text-[10px] sm:text-xs text-gray-700 dark:text-gray-300 font-bold">
                        م{toArabicDigits(currentPassageNum)}:
                      </span>
                      <span className={`text-xs sm:text-sm font-black ${
                        (activePassageScore ?? passageMaxScore) <= 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-indigo-700 dark:text-indigo-300'
                      }`}>
                        {formatScoreDisplay(activePassageScore ?? passageMaxScore)}
                      </span>
                      <span className="text-[9px] sm:text-[10px] text-gray-500">
                        / {formatScoreDisplay(passageMaxScore)}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 bg-emerald-50 dark:bg-gray-900 px-2 py-0.5 sm:px-3 sm:py-1 rounded-lg border border-emerald-300 dark:border-emerald-500/30">
                    <span className="text-[10.5px] sm:text-xs text-gray-700 dark:text-gray-300 font-bold">درجة الاختبار:</span>
                    <span className={`text-xs sm:text-base font-black ${computedTotalTestScore < testScore * 0.5 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {formatScoreDisplay(computedTotalTestScore)}
                    </span>
                    <span className="text-[9px] sm:text-[10px] text-gray-500">/ {toArabicDigits(testScore)}</span>
                  </div>
                </div>

                {testPassagesCount && testPassagesCount > 0 && onTogglePassage && (
                  <div className="flex items-center gap-1 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-lg border border-amber-300/80 dark:border-amber-800 flex-wrap">
                    <span className="text-[9.5px] sm:text-[10px] font-bold text-amber-900 dark:text-amber-200 ml-0.5">
                      المقاطع ({toArabicDigits(completedPassages.length)}/{toArabicDigits(testPassagesCount)}):
                    </span>
                    {!activePassage && (
                      <button
                        type="button"
                        onClick={() => onTogglePassage(currentPassageNum)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-black transition-all cursor-pointer select-none active:scale-95 flex items-center gap-0.5 border ${
                          completedPassages.includes(currentPassageNum)
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700'
                        }`}
                        title={
                          completedPassages.includes(currentPassageNum)
                            ? 'تم تقييم المقطع الحالي - انقر للإلغاء'
                            : 'اعتماد المقطع الحالي ✅ والانتقال للتالي'
                        }
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                        <span>{completedPassages.includes(currentPassageNum) ? 'تم' : 'اعتماد'}</span>
                      </button>
                    )}
                    <div className="flex items-center gap-1 flex-wrap">
                      {Array.from({ length: testPassagesCount }, (_, i) => {
                        const pNum = i + 1;
                        const isDone = completedPassages.includes(pNum);
                        const isSelected = currentPassageNum === pNum;
                        const unlocked = checkPassageUnlocked(pNum);
                        const passageObj = allPassages?.find(p => p.passageNumber === pNum);
                        return (
                          <button
                            key={pNum}
                            type="button"
                            disabled={!unlocked}
                            onClick={() => {
                              if (!unlocked) return;
                              if (passageObj && onSelectPassage && !isSelected) {
                                onSelectPassage(passageObj);
                              } else if (onSelectPassageNumber && !isSelected) {
                                onSelectPassageNumber(pNum);
                              } else {
                                onTogglePassage(pNum);
                              }
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-black transition-all select-none flex items-center gap-0.5 ${
                              !unlocked
                                ? 'bg-gray-200/80 dark:bg-gray-800/80 text-gray-400 dark:text-gray-500 border border-gray-300 dark:border-gray-700 opacity-55 cursor-not-allowed'
                                : isSelected
                                  ? 'bg-amber-500 text-amber-950 ring-2 ring-amber-400 font-black shadow-xs cursor-pointer active:scale-95'
                                  : isDone
                                    ? 'bg-emerald-600 text-white shadow-xs cursor-pointer active:scale-95'
                                    : 'bg-white dark:bg-gray-800 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-gray-700 hover:bg-amber-100 cursor-pointer active:scale-95'
                            }`}
                            title={
                              !unlocked
                                ? `المقطع ${toArabicDigits(pNum)} مقفل حتى تعيين ✅ للمقطع السابق`
                                : passageObj
                                  ? `${passageObj.description} - انقر للعرض والتظليل`
                                  : `المقطع ${toArabicDigits(pNum)}`
                            }
                          >
                            {!unlocked && <Lock className="w-2.5 h-2.5 shrink-0" />}
                            <span>{isDone ? `✓ م${toArabicDigits(pNum)}` : `م${toArabicDigits(pNum)}`}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : isSardMode ? (
              <div className="flex items-center justify-between bg-emerald-50/80 dark:bg-gray-900/80 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-500/30 w-full">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10.5px] sm:text-xs text-emerald-900 dark:text-emerald-300 font-bold">تقدير السرد:</span>
                  <span className={`px-2 py-0.2 rounded-md text-[11px] sm:text-xs font-black shadow-2xs ${liveRating.color}`}>
                    {liveRating.label}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10.5px] sm:text-xs font-bold text-amber-900 dark:text-amber-300">مجموع الأخطاء:</span>
                  <span className="font-mono font-black text-xs sm:text-sm bg-white dark:bg-gray-800 px-1.5 py-0.2 rounded-md border border-amber-300 dark:border-gray-700 text-amber-700 dark:text-amber-300">
                    {totalErrors}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between bg-emerald-50/80 dark:bg-gray-900/80 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-500/30 w-full">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10.5px] sm:text-xs text-gray-700 dark:text-gray-300 font-bold">النتيجة:</span>
                  <span className={`px-2 py-0.2 rounded-md text-[11px] sm:text-xs font-black shadow-2xs ${liveRating.color}`}>
                    {liveRating.label}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10.5px] sm:text-xs font-bold text-amber-900 dark:text-amber-300">مجموع الأخطاء:</span>
                  <span className="font-mono font-black text-xs sm:text-sm bg-white dark:bg-gray-800 px-1.5 py-0.2 rounded-md border border-amber-300 dark:border-gray-700 text-amber-700 dark:text-amber-300">
                    {totalErrors} {totalErrors === 1 ? 'خطأ' : totalErrors === 2 ? 'خطآن' : 'أخطاء'}
                  </span>
                </div>
              </div>
            )}
          </div>
          )}
          </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};

export default MushafReaderModal;
