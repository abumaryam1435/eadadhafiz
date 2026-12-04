import React, { useState, useContext, useEffect, useRef, useMemo } from 'react';
import { AppContext } from '../App';
import { FilterItem } from './FilterItem';
import { UserRole } from '../types';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { HexColorPicker } from 'react-colorful';
import { parseSafeNumber, safeNumberVal, formatJuzsFromNumbers } from '../utils/juzUtils';
import { getMemorizedPagesData, getCompletedJuzs } from '../utils/pageUtils';
import { shareCardsListHtml, shareInteractiveCardsHtml, InteractiveCardItem } from '../utils/exportHtml';
import { RotateCcw, CreditCard, Users, Sparkles, Palette, Check, Printer, Download, Plus, Trash2, Layers, Hash, Eye, EyeOff, Globe } from 'lucide-react';
import { compareStudentsByNumber } from '../utils/reportSortUtils';
import { safeLocalStorage, CARD_CONFIG_KEY } from '../utils/storage';

const hexToRgb = (hex: string): { r: number; g: number; b: number } | null => {
    let cleanHex = hex.replace('#', '');
    if (cleanHex.length === 3) {
        cleanHex = cleanHex.split('').map(c => c + c).join('');
    }
    if (cleanHex.length !== 6) return null;
    const num = parseInt(cleanHex, 16);
    return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255
    };
};

/**
 * Derives a deep, rich, dark tone of the exact same color family (hue) as the base card background.
 * Always guarantees high contrast (dark text) even if the background color is bright, pastel, or light.
 */
const getDarkToneFromBaseColor = (color: string): string => {
    if (!color) return '#003b29';
    let r = 5, g = 150, b = 105;
    if (color.startsWith('#')) {
        const rgb = hexToRgb(color);
        if (rgb) {
            r = rgb.r;
            g = rgb.g;
            b = rgb.b;
        }
    } else if (color.startsWith('rgb')) {
        const match = color.match(/\d+/g);
        if (match && match.length >= 3) {
            r = parseInt(match[0], 10);
            g = parseInt(match[1], 10);
            b = parseInt(match[2], 10);
        }
    }

    const rNorm = r / 255;
    const gNorm = g / 255;
    const bNorm = b / 255;

    const max = Math.max(rNorm, gNorm, bNorm);
    const min = Math.min(rNorm, gNorm, bNorm);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;

    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case rNorm: h = (gNorm - bNorm) / d + (gNorm < bNorm ? 6 : 0); break;
            case gNorm: h = (bNorm - rNorm) / d + 2; break;
            case bNorm: h = (rNorm - gNorm) / d + 4; break;
        }
        h /= 6;
    }

    // Force lightness into a strictly dark range (0.11 - 0.18) so it is always bold & readable against white/cream badges
    const targetL = Math.min(0.18, Math.max(0.11, l * 0.32));
    // Maintain or boost saturation so the hue remains vibrant and clearly reflects the card background color
    const targetS = s < 0.15 ? s : Math.max(s, 0.72);

    const hue2rgb = (p: number, q: number, t: number) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };

    let dr: number, dg: number, db: number;
    if (targetS === 0) {
        dr = dg = db = targetL;
    } else {
        const q = targetL < 0.5 ? targetL * (1 + targetS) : targetL + targetS - targetL * targetS;
        const p = 2 * targetL - q;
        dr = hue2rgb(p, q, h + 1 / 3);
        dg = hue2rgb(p, q, h);
        db = hue2rgb(p, q, h - 1 / 3);
    }

    const toHex = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0');
    return `#${toHex(dr)}${toHex(dg)}${toHex(db)}`;
};

const AMEER_STAGE_KEY = 'الأمير ونائب الأمير';
const DEFAULT_AMEER_CARD_COLOR = '#881337'; // لون عنابي ملكي مميز وموحد لبطاقات الأمير ونائب الأمير لجميع الحلقات

export interface UnifiedHalaqaCardItem {
    id: string;
    originalId: number | string;
    name: string;
    type: 'memorization' | 'sard' | string;
    typeName: string;
    numberStr: string;
    teacherName?: string;
    color: string;
    students?: {
        id: number;
        name: string;
        isAmeer?: boolean;
        isDeputyAmeer?: boolean;
        isAlAmeen?: boolean;
        oldPagesText?: string;
        oldJuzsText?: string;
        oldJuzsCount?: number;
        oldPagesCount?: number;
        newPagesText?: string;
        newJuzsText?: string;
        newJuzsCount?: number;
        newPagesCount?: number;
    }[];
}

export interface CardTargetItem {
    id: number | string;
    studentNumber?: number | string;
    name: string;
    stage: string | null;
    stageIndex: number | string;
}

export interface CustomHalaqaType {
    id: string;
    name: string;
    count: number;
    color: string;
}

interface CardConfig {
    templateImage: string | null;
    nameX: number;
    nameY: number;
    nameFontSize: number;
    nameFontFamily: string;
    nameColor: string;
    nameBold: boolean;
    nameItalic: boolean;
    nameUnderline: boolean;
    nameAlign: 'right' | 'center' | 'left';
    width: number;
    height: number;
    unit: 'mm' | 'in' | 'cm';
    pdfGaps?: boolean;
    pdfGapsExplicit?: boolean;
    showAwqafLogo?: boolean;
    awqafLogoCorner?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
    awqafLogoBadge?: 'white' | 'cream' | 'transparent';
    awqafLogoSize?: number;
    studentNumberingMode?: 'halaqa_number' | 'halaqa_sequence' | 'stage_sequence';
}

const DEFAULT_CONFIG: CardConfig = {
    templateImage: null,
    nameX: 42.5,
    nameY: 39,
    nameFontSize: 16,
    nameFontFamily: "'Tajawal', 'Cairo', sans-serif",
    nameColor: '#FDF7E3',
    nameBold: true,
    nameItalic: false,
    nameUnderline: false,
    nameAlign: 'center',
    width: 85,
    height: 54,
    unit: 'mm',
    pdfGaps: false,
    showAwqafLogo: true,
    awqafLogoCorner: 'top-right',
    awqafLogoBadge: 'transparent',
    awqafLogoSize: 22,
    studentNumberingMode: 'halaqa_number'
};

export const drawAwqafLogoOnCanvas = (
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    logoImg: HTMLImageElement,
    corner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' = 'top-right',
    _badge: 'white' | 'cream' | 'transparent' = 'transparent',
    sizePercent: number = 22
) => {
    const naturalW = logoImg.naturalWidth || 800;
    const naturalH = logoImg.naturalHeight || 427;
    const aspect = naturalW / naturalH;

    const clampedSize = Math.max(14, Math.min(36, sizePercent || 22));
    const targetW = canvasWidth * (clampedSize / 100);
    const targetH = targetW / aspect;

    const marginX = canvasWidth * 0.035;
    const marginY = canvasHeight * 0.05;

    let posX = 0;
    let posY = 0;

    if (corner === 'top-right') {
        posX = canvasWidth - targetW - marginX;
        posY = marginY;
    } else if (corner === 'top-left') {
        posX = marginX;
        posY = marginY;
    } else if (corner === 'bottom-right') {
        posX = canvasWidth - targetW - marginX;
        posY = canvasHeight - targetH - marginY;
    } else { // bottom-left
        posX = marginX;
        posY = canvasHeight - targetH - marginY;
    }

    // Direct draw with pure transparency: no background, no border/frame
    ctx.drawImage(logoImg, posX, posY, targetW, targetH);
};

export interface OtherPaperPreset {
    id: string;
    name: string;
    category: 'press' | 'standard' | 'custom';
    widthMM: number;
    heightMM: number;
    notes?: string;
}

export const OTHER_PAPER_PRESETS: OtherPaperPreset[] = [
    // مقاسات المطابع الكبيرة والفرخ التجاري
    { id: 'b1_press', name: 'B1 / فرخ مطابع كامل (70 × 100 سم)', category: 'press', widthMM: 700, heightMM: 1000, notes: 'المقاس التجاري القياسي الأشهر في المطابع التجارية' },
    { id: 'sheet_66_88', name: 'فرخ كوشيه تجاري (66 × 88 سم)', category: 'press', widthMM: 660, heightMM: 880, notes: 'مقاس مطابع شائع لأوراق الكوشيه والبانرات' },
    { id: 'b2_press', name: 'B2 / نصف فرخ مطابع (50 × 70 سم)', category: 'press', widthMM: 500, heightMM: 700, notes: 'نصف فرخ تجاري' },
    { id: 'a0_press', name: 'A0 / بوستر ومطابع كبير جداً (84.1 × 118.9 سم)', category: 'press', widthMM: 841, heightMM: 1189, notes: 'مقاس البوسترات والمخططات الهندسية والمطابع' },
    { id: 'a1_press', name: 'A1 / بوستر ومطابع كبير (59.4 × 84.1 سم)', category: 'press', widthMM: 594, heightMM: 841, notes: 'مقاس لوحات وبوسترات المطابع' },
    { id: 'a2_press', name: 'A2 / ربع فرخ مطابع (42 × 59.4 سم)', category: 'press', widthMM: 420, heightMM: 594, notes: 'مقاس مطابع متوسط' },
    { id: 'b0_press', name: 'B0 / فرخ عملاق للمطابع (100 × 141.4 سم)', category: 'press', widthMM: 1000, heightMM: 1414, notes: 'أكبر مقاس قياسي للمطابع واللافتات' },
    { id: 'plotter_90_120', name: 'رول بلوتر / بنر مطابع (90 × 120 سم)', category: 'press', widthMM: 900, heightMM: 1200, notes: 'مقاس رول المطابع الرقمية' },

    // مقاسات معيارية إضافية
    { id: 'a5', name: 'A5 (14.8 × 21 سم)', category: 'standard', widthMM: 148, heightMM: 210, notes: 'نصف صفحة A4' },
    { id: 'b3', name: 'B3 (35.3 × 50 سم)', category: 'standard', widthMM: 353, heightMM: 500, notes: 'ربع فرخ' },
    { id: 'b4', name: 'B4 (25 × 35.3 سم)', category: 'standard', widthMM: 250, heightMM: 353, notes: 'حجم مكتبي كبير' },
    { id: 'b5', name: 'B5 (17.6 × 25 سم)', category: 'standard', widthMM: 176, heightMM: 250, notes: 'حجم كتب ودفاتر' },
    { id: 'letter', name: 'Letter (21.6 × 27.9 سم)', category: 'standard', widthMM: 215.9, heightMM: 279.4, notes: 'المقاس الأمريكي القياسي' },
    { id: 'legal', name: 'Legal (21.6 × 35.6 سم)', category: 'standard', widthMM: 215.9, heightMM: 355.6, notes: 'مقاس المستندات الطويلة' },
    { id: 'tabloid', name: 'Tabloid / Ledger (27.9 × 43.2 سم)', category: 'standard', widthMM: 279.4, heightMM: 431.8, notes: 'مقاس 11 × 17 إنش' },

    // نهاية القائمة المنسدلة: خيار تحديد الحجم يدوياً
    { id: 'custom', name: 'أخرى: حجم الورق يدوياً (الطول والعرض)', category: 'custom', widthMM: 0, heightMM: 0, notes: 'تحديد الطول والعرض والوحدة يدوياً' }
];

export const HALAQA_SIZE_PRESETS = [
    { id: 'a5', name: 'A5', width: 148, height: 210, unit: 'mm' as const, label: '14.8 × 21 سم (افتراضي)' },
    { id: 'a4', name: 'A4', width: 210, height: 297, unit: 'mm' as const, label: '21 × 29.7 سم' },
    { id: 'a3', name: 'A3', width: 297, height: 420, unit: 'mm' as const, label: '29.7 × 42 سم' },
    { id: 'a2', name: 'A2', width: 420, height: 594, unit: 'mm' as const, label: '42 × 59.4 سم' },
    { id: 'a6', name: 'A6', width: 105, height: 148, unit: 'mm' as const, label: '10.5 × 14.8 سم' },
    { id: 'b5', name: 'B5', width: 176, height: 250, unit: 'mm' as const, label: '17.6 × 25 سم' },
];

export const CARD_SIZE_PRESETS = [
    { id: 'cr80', name: 'بطاقة قياسية (CR80)', width: 85, height: 54, unit: 'mm' as const, label: '8.5 × 5.4 سم (معيار بطاقة الهوية والبنك)' },
    { id: 'business', name: 'بطاقة وسط', width: 90, height: 60, unit: 'mm' as const, label: '9 × 6 سم' },
    { id: 'large', name: 'بطاقة تعليق كبيرة', width: 100, height: 70, unit: 'mm' as const, label: '10 × 7 سم' },
    { id: 'a6', name: 'A6 ربع صفحة', width: 105, height: 148, unit: 'mm' as const, label: '10.5 × 14.8 سم' },
];

export const DEFAULT_STAGE_COLORS = [
    '#059669', // 1. الأخضر (المرحلة ذات أكبر عدد من الطلاب)
    '#2563eb', // 2. الأزرق (المرحلة التالية - عدد أقل من الأولى)
    '#be185d', // 3. الأرجواني / الوردي الغامق
    '#78350f', // 4. البني
    '#7c3aed', // 5. البنفسجي
    '#0891b2', // 6. السماوي
    '#db2777', // 7. الوردي
    '#4f46e5', // 8. النيلي
    '#0d9488', // 9. الفيروزي
    '#1e3a8a', // 10. الكحلي
    '#475569', // 11. الرمادي الداكن
    '#dc2626', // 12. الأحمر (الخيار الأخير)
];

const STAGE_ORDER_WEIGHTS: Record<string, number> = {
    'تمهيدي': 1,
    'التمهيدي': 1,
    'روضة': 1,
    'الروضة': 1,
    'ابتدائي': 2,
    'ابتدائية': 2,
    'الابتدائي': 2,
    'الابتدائية': 2,
    'المرحلة الابتدائية': 2,
    'متوسط': 3,
    'متوسطة': 3,
    'المتوسط': 3,
    'المتوسطة': 3,
    'المرحلة المتوسطة': 3,
    'ثانوي': 4,
    'ثانوية': 4,
    'الثانوي': 4,
    'الثانوية': 4,
    'المرحلة الثانوية': 4,
    'جامعي': 5,
    'جامعية': 5,
    'الجامعي': 5,
    'الجامعية': 5,
    'المرحلة الجامعية': 5,
    'كبار': 6,
    'الكبار': 6,
    'موظفين': 7,
};

const getStageWeight = (stageName: string): number => {
    const trimmed = stageName.trim();
    if (STAGE_ORDER_WEIGHTS[trimmed]) return STAGE_ORDER_WEIGHTS[trimmed];
    if (trimmed.includes('تمهيد') || trimmed.includes('روض')) return 1;
    if (trimmed.includes('ابتدائ')) return 2;
    if (trimmed.includes('متوسط')) return 3;
    if (trimmed.includes('ثانو')) return 4;
    if (trimmed.includes('جامع')) return 5;
    if (trimmed.includes('كبار')) return 6;
    return 99;
};

const getDefaultColorForStage = (index: number): string => {
    return DEFAULT_STAGE_COLORS[index % DEFAULT_STAGE_COLORS.length];
};

export const CardsManager: React.FC = () => {
    const context = useContext(AppContext);

    // الحلقات الخاصة بجامع عبري فقط
    const halaqas = useMemo(() => {
        return (context?.halaqas || []).filter(h => (h.category || 'ibri') === 'ibri');
    }, [context?.halaqas]);

    const sardHalaqas = useMemo(() => {
        return (context?.sardHalaqas || []).filter(sh => ((sh as any).category || 'ibri') === 'ibri');
    }, [context?.sardHalaqas]);

    // طلاب جامع عبري فقط (الطلاب المنتمون لجامع عبري أو لحلقات جامع عبري)
    const students = useMemo(() => {
        const ibriHalaqaIds = new Set(halaqas.map(h => h.id));
        return (context?.students || []).filter(s => {
            if (s.isFromIbri === false) return false;
            if (s.halaqaId && !ibriHalaqaIds.has(s.halaqaId)) {
                const rawH = (context?.halaqas || []).find(h => h.id === s.halaqaId);
                if (rawH && rawH.category === 'outside') return false;
            }
            return true;
        });
    }, [context?.students, halaqas, context?.halaqas]);

    // معلمو جامع عبري فقط
    const users = useMemo(() => {
        return (context?.users || []).filter(u => {
            if (u.role === UserRole.TEACHER) {
                const teacherHalaqas = (context?.halaqas || []).filter(h => h.teacherId === u.id || h.testTeacherId === u.id);
                const hasIbriHalaqa = teacherHalaqas.some(h => (h.category || 'ibri') === 'ibri');
                const hasOutsideHalaqa = teacherHalaqas.some(h => h.category === 'outside');
                if (hasIbriHalaqa) return true;
                if (hasOutsideHalaqa) return false;
                return u.category !== 'outside';
            }
            return true;
        });
    }, [context?.users, context?.halaqas]);

    const evaluations = context?.evaluations || [];
    const showToast = context?.showToast || (() => {});
    const cardConfig = context?.cardConfig;
    const setCardConfig = context?.setCardConfig;
    const syncSettingsToCloud = context?.syncSettingsToCloud;

    // Main top-level tab: 'id_cards' (البطاقات التعريفية) or 'halaqa_cards' (بطاقات الحلقات)
    const [mainTab, setMainTab] = useState<'id_cards' | 'halaqa_cards'>('id_cards');

    // State for Halaqa Cards
    const [halaqaFilter, setHalaqaFilter] = useState<string>('memorization');
    const [selectedHalaqaIds, setSelectedHalaqaIds] = useState<string[]>([]);
    const [halaqaSearch, setHalaqaSearch] = useState('');
    const [halaqaExportMode, setHalaqaExportMode] = useState<'a5' | 'single' | 'a4' | 'a3' | 'other'>('a5');

    const [hideHalaqaType, setHideHalaqaType] = useState<boolean>(() => {
        return localStorage.getItem('halaqa_card_hide_type') === 'true';
    });

    const handleToggleHideHalaqaType = (val: boolean) => {
        setHideHalaqaType(val);
        try {
            localStorage.setItem('halaqa_card_hide_type', String(val));
        } catch (e) {}
    };

    // خيار تمييز اسم أمير الحلقة ونائبه في بطاقات قائمة أسماء الطلاب (عند الطباعة بدون عمودي الحفظ)
    const [highlightAmeer, setHighlightAmeer] = useState<boolean>(() => {
        const saved = localStorage.getItem('halaqa_card_highlight_ameer');
        return saved !== null ? saved === 'true' : true;
    });

    const handleToggleHighlightAmeer = (val: boolean) => {
        setHighlightAmeer(val);
        try {
            localStorage.setItem('halaqa_card_highlight_ameer', String(val));
        } catch (e) {}
        showToast(val ? '👑 تم تفعيل تمييز اسم أمير الحلقة ونائبه' : '⚪ تم إزالة تمييز اسم أمير الحلقة ونائبه');
    };

    // خيار إضافة عمودي الحفظ القديم والحفظ الجديد بجانب أسماء الطلاب (فارغين أو معبأين بالبيانات)
    const [showMemColumns, setShowMemColumns] = useState<boolean>(() => {
        return localStorage.getItem('halaqa_card_show_mem_columns') === 'true';
    });

    const [memColumnsMode, setMemColumnsMode] = useState<'empty' | 'filled'>(() => {
        return (localStorage.getItem('halaqa_card_mem_columns_mode') as 'empty' | 'filled') || 'empty';
    });

    const handleToggleShowMemColumns = (val: boolean) => {
        setShowMemColumns(val);
        try {
            localStorage.setItem('halaqa_card_show_mem_columns', String(val));
        } catch (e) {}
        showToast(
            val
                ? '📊 تم تفعيل عمودي الحفظ القديم والحفظ الجديد بجانب أسماء الطلاب'
                : '📋 تم العودة لقائمة أسماء الطلاب بدون عمودي الحفظ'
        );
    };

    const handleMemColumnsModeChange = (mode: 'empty' | 'filled') => {
        setMemColumnsMode(mode);
        try {
            localStorage.setItem('halaqa_card_mem_columns_mode', mode);
        } catch (e) {}
        showToast(
            mode === 'empty'
                ? '✍️ تم ضبط العمودين كحقول فارغة للتسجيل اليدوي'
                : '📖 تم ضبط العمودين لعرض بيانات الحفظ القديم والجديد (الصفحات والأجزاء المكتملة)'
        );
    };

    const [genericCardsCount, setGenericCardsCount] = useState<number>(() => {
        const saved = localStorage.getItem('generic_halaqa_cards_count');
        return saved !== null ? Number(saved) : 0;
    });
    const [genericCardsColor, setGenericCardsColor] = useState<string>(() => {
        return localStorage.getItem('generic_halaqa_cards_color') || '#059669';
    });
    const [showGenericColorPicker, setShowGenericColorPicker] = useState(false);

    const handleUpdateGenericCardsCount = (count: number) => {
        setGenericCardsCount(count);
        try {
            localStorage.setItem('generic_halaqa_cards_count', String(count));
        } catch (e) {}
    };

    const handleUpdateGenericCardsColor = (color: string) => {
        setGenericCardsColor(color);
        try {
            localStorage.setItem('generic_halaqa_cards_color', color);
        } catch (e) {}
    };

    const [memorizationColor, setMemorizationColor] = useState<string>(() => {
        return localStorage.getItem('halaqa_card_mem_color') || '#059669';
    });
    const [sardColor, setSardColor] = useState<string>(() => {
        return localStorage.getItem('halaqa_card_sard_color') || '#2563eb';
    });
    const [showMemColorPicker, setShowMemColorPicker] = useState(false);
    const [showSardColorPicker, setShowSardColorPicker] = useState(false);
    const [activeCustomColorPickerId, setActiveCustomColorPickerId] = useState<string | null>(null);

    const [customHalaqaTypes, setCustomHalaqaTypes] = useState<CustomHalaqaType[]>(() => {
        const saved = localStorage.getItem('custom_halaqa_card_types');
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    // إذا كانت القيمة القديمة هي النموذج الافتراضي "حلقات تعليم"، نجعلها فارغة وفق طلب المستخدم
                    const isOldDefault = parsed.length === 1 && parsed[0].name === 'حلقات تعليم';
                    if (!isOldDefault) return parsed;
                }
            } catch (e) {}
        }
        return [
            { id: 'custom_1', name: '', count: 1, color: '#8B4513' }
        ];
    });

    const saveCustomHalaqaTypes = (types: CustomHalaqaType[]) => {
        setCustomHalaqaTypes(types);
        try {
            localStorage.setItem('custom_halaqa_card_types', JSON.stringify(types));
        } catch (e) {}
    };

    const handleAddCustomType = () => {
        const newId = `custom_${Date.now()}`;
        const updated = [
            ...customHalaqaTypes,
            { id: newId, name: '', count: 1, color: '#8B4513' }
        ];
        saveCustomHalaqaTypes(updated);
    };

    const handleUpdateCustomType = (id: string, updates: Partial<CustomHalaqaType>) => {
        const updated = customHalaqaTypes.map(t => t.id === id ? { ...t, ...updates } : t);
        saveCustomHalaqaTypes(updated);
    };

    const handleRemoveCustomType = (id: string) => {
        const remaining = customHalaqaTypes.filter(t => t.id !== id);
        if (remaining.length === 0) {
            saveCustomHalaqaTypes([{ id: `custom_${Date.now()}`, name: '', count: 1, color: '#8B4513' }]);
        } else {
            saveCustomHalaqaTypes(remaining);
        }
    };

    const [halaqaConfig, setHalaqaConfig] = useState<{
        width: number;
        height: number;
        unit: 'mm' | 'cm' | 'in';
    }>({
        width: 148,
        height: 210,
        unit: 'mm'
    });
    const [halaqaPreviewIndex, setHalaqaPreviewIndex] = useState(0);
    const [halaqaPreviewUrl, setHalaqaPreviewUrl] = useState<string>('');

    // Option for Halaqa Cards: 'number_only' (رقم الحلقة فقط كلاسيكي) or 'with_students' (رقم الحلقة كعنوان في الأعلى مع قائمة الطلاب)
    const [halaqaCardMode, setHalaqaCardMode] = useState<'number_only' | 'with_students'>(() => {
        return (localStorage.getItem('halaqaCardMode') as 'number_only' | 'with_students') || 'number_only';
    });

    const handleHalaqaCardModeChange = (mode: 'number_only' | 'with_students') => {
        setHalaqaCardMode(mode);
        try {
            localStorage.setItem('halaqaCardMode', mode);
        } catch (_) {}
        showToast(mode === 'with_students' ? '📋 تم تفعيل وضع بطاقة الحلقة مع أسماء الطلاب' : '🔢 تم تفعيل وضع بطاقة رقم الحلقة فقط');
    };

    const [activeTab, setActiveTab] = useState<'students' | 'teachers' | 'excel'>('students');
    const [studentRoleFilter, setStudentRoleFilter] = useState<'all' | 'ameer_only' | 'regular_only'>('all');
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [selectedStage, setSelectedStage] = useState<string[]>([]);
    const [targetSearch, setTargetSearch] = useState('');
    const [stageSearch, setStageSearch] = useState('');
    const [openDropdown, setOpenDropdown] = useState<string | null>(null);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [excelData, setExcelData] = useState<{id: string, name: string}[]>([]);
    const [customSingleCardNumber, setCustomSingleCardNumber] = useState<string>('');
    
    const [stageColors, setStageColors] = useState<Record<string, string>>({});
    const [hasSavedColors, setHasSavedColors] = useState(false);
    const [showAmeerColorPicker, setShowAmeerColorPicker] = useState(false);
    const [copiedAmeerColorSuccess, setCopiedAmeerColorSuccess] = useState(false);
    const [appLogo, setAppLogo] = useState<HTMLImageElement | null>(null);
    const [awqafLogo, setAwqafLogo] = useState<HTMLImageElement | null>(null);
    const [dynamicPreviewUrl, setDynamicPreviewUrl] = useState<string>('');

    // List of Halaqa items for Halaqa Cards
    const allHalaqaItems = useMemo<UnifiedHalaqaCardItem[]>(() => {
        const items: UnifiedHalaqaCardItem[] = [];

        const getTeacherName = (tId?: number) => {
            if (!tId) return '';
            const u = users.find(user => Number(user.id) === Number(tId));
            return u ? u.name : '';
        };

        const extractNumber = (name: string, fallbackId: number) => {
            const match = name.match(/\d+/);
            if (match) return match[0];
            return String(fallbackId);
        };

        const mapStudentWithMem = (s: typeof students[number], ameerId?: number, deputyId?: number) => {
            const memData = getMemorizedPagesData(s, evaluations);
            const oldCompletedJuzs = getCompletedJuzs(memData.oldSet);
            const totalCompletedJuzs = getCompletedJuzs(memData.totalSet);
            const newCompletedJuzs = totalCompletedJuzs.filter(j => !oldCompletedJuzs.includes(j));

            return {
                id: s.id,
                name: s.name,
                isAmeer: ameerId === s.id,
                isDeputyAmeer: deputyId === s.id,
                isAlAmeen: !!s.isAlAmeen,
                oldPagesText: memData.oldCount > 0 ? memData.oldStr : '',
                oldJuzsText: oldCompletedJuzs.length > 0 ? formatJuzsFromNumbers(oldCompletedJuzs) : '',
                oldJuzsCount: oldCompletedJuzs.length,
                oldPagesCount: memData.oldCount,
                newPagesText: memData.newCount > 0 ? memData.newStr : '',
                newJuzsText: newCompletedJuzs.length > 0 ? formatJuzsFromNumbers(newCompletedJuzs) : '',
                newJuzsCount: newCompletedJuzs.length,
                newPagesCount: memData.newCount,
            };
        };

        halaqas.forEach(h => {
            const numStr = extractNumber(h.name, h.id);
            const hStudents = (students || [])
                .filter(s => s.halaqaId !== undefined && s.halaqaId !== null && (String(s.halaqaId) === String(h.id) || Number(s.halaqaId) === Number(h.id)))
                .sort(compareStudentsByNumber)
                .map(s => mapStudentWithMem(s, h.ameerStudentId, h.deputyAmeerStudentId));
            items.push({
                id: `mem_${h.id}`,
                originalId: h.id,
                name: h.name,
                type: 'memorization',
                typeName: 'حلقة حفظ',
                numberStr: numStr,
                teacherName: getTeacherName(h.teacherId),
                color: memorizationColor,
                students: hStudents
            });
        });

        sardHalaqas.forEach(sh => {
            const numStr = extractNumber(sh.name, sh.id);
            const shStudents = (students || [])
                .filter(s => s.sardHalaqaId !== undefined && s.sardHalaqaId !== null && (String(s.sardHalaqaId) === String(sh.id) || Number(s.sardHalaqaId) === Number(sh.id)))
                .sort(compareStudentsByNumber)
                .map(s => mapStudentWithMem(s, sh.ameerStudentId, sh.deputyAmeerStudentId));
            items.push({
                id: `sard_${sh.id}`,
                originalId: sh.id,
                name: sh.name,
                type: 'sard',
                typeName: 'حلقة سرد',
                numberStr: numStr,
                teacherName: getTeacherName(sh.teacherId),
                color: sardColor,
                students: shStudents
            });
        });

        // Add generic numbered cards (without type) if count > 0
        if (genericCardsCount > 0) {
            for (let n = 1; n <= genericCardsCount; n++) {
                items.push({
                    id: `generic_${n}`,
                    originalId: n,
                    name: `بطاقة عامة - رقم ${n}`,
                    type: 'generic',
                    typeName: '',
                    numberStr: String(n),
                    teacherName: '',
                    color: genericCardsColor,
                    students: []
                });
            }
        }

        // Add custom additional halaqa types (generated from 1 to count)
        customHalaqaTypes.forEach(ct => {
            const title = ct.name.trim();
            if (!title) return;
            const count = Math.max(1, Number(ct.count) || 1);
            const color = ct.color || '#8B4513';
            for (let n = 1; n <= count; n++) {
                items.push({
                    id: `custom_${ct.id}_${n}`,
                    originalId: n,
                    name: `${title} - رقم ${n}`,
                    type: `custom_${ct.id}`,
                    typeName: title,
                    numberStr: String(n),
                    teacherName: '',
                    color: color,
                    students: []
                });
            }
        });

        return items;
    }, [halaqas, sardHalaqas, users, students, evaluations, memorizationColor, sardColor, customHalaqaTypes, genericCardsCount, genericCardsColor]);

    const filteredHalaqaItems = useMemo(() => {
        let result = allHalaqaItems;
        if (halaqaFilter === 'memorization') {
            result = result.filter(item => item.type === 'memorization');
        } else if (halaqaFilter === 'sard') {
            result = result.filter(item => item.type === 'sard');
        } else if (halaqaFilter === 'generic') {
            result = result.filter(item => item.type === 'generic');
        } else if (halaqaFilter !== 'all') {
            result = result.filter(item => item.type === halaqaFilter);
        }
        return result;
    }, [allHalaqaItems, halaqaFilter]);

    const activeHalaqaTargets = useMemo(() => {
        const hasSpecificSelection = selectedHalaqaIds && selectedHalaqaIds.length > 0 && !selectedHalaqaIds.includes('ALL') && !selectedHalaqaIds.includes('all');
        if (hasSpecificSelection) {
            return filteredHalaqaItems.filter(item => selectedHalaqaIds.includes(item.id));
        }
        return filteredHalaqaItems;
    }, [filteredHalaqaItems, selectedHalaqaIds]);

    const safeHalaqaPreviewIndex = useMemo(() => {
        if (activeHalaqaTargets.length === 0) return 0;
        return Math.min(halaqaPreviewIndex, activeHalaqaTargets.length - 1);
    }, [halaqaPreviewIndex, activeHalaqaTargets.length]);

    const [hasSavedCardConfig, setHasSavedCardConfig] = useState(() => !!localStorage.getItem('simpleCardConfig'));
    const [showNameColorPicker, setShowNameColorPicker] = useState(false);
    const [config, setConfig] = useState<CardConfig>(() => {
        let initialConfig = DEFAULT_CONFIG;
        if (cardConfig) {
            initialConfig = { ...DEFAULT_CONFIG, ...cardConfig };
        } else {
            const saved = localStorage.getItem('simpleCardConfig');
            if (saved) {
                try { initialConfig = { ...DEFAULT_CONFIG, ...JSON.parse(saved) }; } catch (e) { }
            }
        }
        // Auto-migrate old default Y position for landscape cards
        if (initialConfig.width === 85 && initialConfig.height === 54 && initialConfig.nameY === 35) {
            initialConfig.nameY = 39;
        }
        if (initialConfig.nameFontFamily === "'Amiri', serif" || initialConfig.nameFontFamily === "'Cairo', sans-serif" || !initialConfig.nameFontFamily) {
            initialConfig.nameFontFamily = "'Tajawal', 'Cairo', sans-serif";
        }
        initialConfig.awqafLogoCorner = 'top-right';
        initialConfig.studentNumberingMode = initialConfig.studentNumberingMode || 'halaqa_number';
        return initialConfig;
    });

    useEffect(() => {
        if (!config.templateImage) {
            void safeLocalStorage.getLargeJson<CardConfig>(CARD_CONFIG_KEY).then((full) => {
                if (full && full.templateImage) {
                    setConfig(prev => (prev.templateImage ? prev : { ...prev, ...full, templateImage: full.templateImage }));
                    setHasSavedCardConfig(true);
                }
            });
        }
    }, []);

    const [studentNumberingMode, setStudentNumberingMode] = useState<'halaqa_number' | 'halaqa_sequence' | 'stage_sequence'>(() => {
        if (cardConfig?.studentNumberingMode) {
            return cardConfig.studentNumberingMode;
        }
        const saved = localStorage.getItem('cards_student_numbering_mode');
        if (saved === 'halaqa_number' || saved === 'halaqa_sequence' || saved === 'stage_sequence') {
            return saved;
        }
        const savedConfig = localStorage.getItem('simpleCardConfig');
        if (savedConfig) {
            try {
                const parsed = JSON.parse(savedConfig);
                if (parsed.studentNumberingMode) return parsed.studentNumberingMode;
            } catch (e) { }
        }
        return 'halaqa_number';
    });

    const handleNumberingModeChange = (mode: 'halaqa_number' | 'halaqa_sequence' | 'stage_sequence') => {
        setStudentNumberingMode(mode);
        try {
            localStorage.setItem('cards_student_numbering_mode', mode);
        } catch (e) { }
        setConfig(prev => ({ ...prev, studentNumberingMode: mode }));
    };

    const [exportMode, setExportMode] = useState<'single' | 'a4' | 'a3' | 'other'>('a4');
    const [selectedOtherPaper, setSelectedOtherPaper] = useState<string>('b1_press');
    const [isOtherPaperDropdownOpen, setIsOtherPaperDropdownOpen] = useState(false);
    const [customPaperWidth, setCustomPaperWidth] = useState<number>(70);
    const [customPaperHeight, setCustomPaperHeight] = useState<number>(100);
    const [customPaperUnit, setCustomPaperUnit] = useState<'cm' | 'mm' | 'in'>('cm');
    const [customPaperOrientation, setCustomPaperOrientation] = useState<'portrait' | 'landscape'>('portrait');
    const otherPaperDropdownRef = useRef<HTMLDivElement>(null);
    const halaqaOtherPaperDropdownRef = useRef<HTMLDivElement>(null);

    const [pdfGaps, setPdfGaps] = useState<boolean>(() => {
        const isUserModified = localStorage.getItem('cards_pdf_gaps_user_set');
        if (isUserModified === 'true') {
            const saved = localStorage.getItem('cards_pdf_gaps');
            if (saved !== null) {
                try { return JSON.parse(saved); } catch (e) { }
            }
        }
        if (cardConfig && typeof cardConfig.pdfGaps === 'boolean' && cardConfig.pdfGapsExplicit) {
            return cardConfig.pdfGaps;
        }
        const savedConfig = localStorage.getItem('simpleCardConfig');
        if (savedConfig) {
            try {
                const parsed = JSON.parse(savedConfig);
                if (typeof parsed.pdfGaps === 'boolean' && parsed.pdfGapsExplicit) return parsed.pdfGaps;
            } catch (e) { }
        }
        return false; // الافتراضي: عدم ترك مسافة بين البطاقات
    });
    const [isGenerating, setIsGenerating] = useState(false);
    const [isGeneratingList, setIsGeneratingList] = useState(false);
    const [isGeneratingHtml, setIsGeneratingHtml] = useState(false);

    const exportPdfList = async () => {
        setIsGeneratingList(true);
        try {
            const { sharePdfDirectly, gregorianToHijriFormatted } = await import('../utils/exportPdf');
            
            // Group active targets by Color (stages sharing the same color are considered one group with one unified sequence)
            const colorGroupsMap = new Map<string, { stageNames: Set<string>; color: string; targets: CardTargetItem[] }>();
            
            for (const target of activeTargets) {
                const stageColor = ((target.stage && effectiveStageColors[target.stage]) || '#059669').toUpperCase();
                const colorKey = stageColor;
                if (!colorGroupsMap.has(colorKey)) {
                    colorGroupsMap.set(colorKey, {
                        stageNames: new Set<string>(),
                        color: stageColor,
                        targets: []
                    });
                }
                const group = colorGroupsMap.get(colorKey)!;
                if (target.stage) group.stageNames.add(target.stage);
                group.targets.push(target);
            }

            const colorGroups = Array.from(colorGroupsMap.values());
            const today = new Date();
            const dateLine = gregorianToHijriFormatted(today, {});

            const toArabic = (num: number) => String(num).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[parseInt(d)]);

            // Generate structured, strictly paginated pages
            const allPagesHtml: string[] = [];

            colorGroups.forEach((group) => {
                const stageNamesArray = Array.from(group.stageNames);
                let titleDisplay = '';
                if (stageNamesArray.length === 0) {
                    titleDisplay = activeTab === 'teachers' ? 'المعلمون' : 'بطاقات عامة';
                } else if (stageNamesArray.length === 1) {
                    titleDisplay = `مستوى / مرحلة: ${stageNamesArray[0]}`;
                } else {
                    titleDisplay = `المستويات المشتركة بنفس اللون (${stageNamesArray.join(' + ')})`;
                }

                // Chunk targets for this color group:
                // Page 1 has main header + banner: holds up to 21 rows
                // Subsequent pages have repeat banner: holds up to 25 rows
                const PAGE_1_ROWS = 21;
                const PAGE_N_ROWS = 25;

                const groupChunks: CardTargetItem[][] = [];
                let remainingTargets = [...group.targets];

                if (remainingTargets.length > 0) {
                    groupChunks.push(remainingTargets.slice(0, PAGE_1_ROWS));
                    remainingTargets = remainingTargets.slice(PAGE_1_ROWS);
                }

                while (remainingTargets.length > 0) {
                    groupChunks.push(remainingTargets.slice(0, PAGE_N_ROWS));
                    remainingTargets = remainingTargets.slice(PAGE_N_ROWS);
                }

                const totalGroupPages = groupChunks.length;

                groupChunks.forEach((chunk, pageInGroupIdx) => {
                    const isFirstPageOfGroup = pageInGroupIdx === 0;

                    const rowsHtml = chunk.map((target, idx) => {
                        const seq = target.stageIndex !== undefined ? target.stageIndex : (idx + 1);
                        const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
                        const targetStage = target.stage || '-';
                        return `
                            <tr style="background-color: ${bg}; height: 8.5mm; page-break-inside: avoid !important; break-inside: avoid !important;">
                                <td style="border: 1px solid #cbd5e1; padding: 4px 6px; text-align: center; font-weight: 800; font-family: monospace; font-size: 11px; width: 10%; color: #334155;">${seq}</td>
                                <td style="border: 1px solid #cbd5e1; padding: 4px 6px; text-align: center; font-weight: 800; font-family: monospace; font-size: 11px; width: 12%; color: #059669;">${target.studentNumber ?? '—'}</td>
                                <td style="border: 1px solid #cbd5e1; padding: 4px 10px; text-align: right; font-weight: 800; font-size: 11.5px; color: #0f172a; width: 50%;">${target.name}</td>
                                <td style="border: 1px solid #cbd5e1; padding: 4px 6px; text-align: center; font-size: 11px; width: 28%;">
                                    <span style="display: inline-flex; align-items: center; gap: 4px; color: ${group.color}; font-weight: 800; background: ${group.color}15; padding: 2px 8px; border-radius: 6px; border: 1px solid ${group.color}30;">
                                        ● ${targetStage}
                                    </span>
                                </td>
                            </tr>
                        `;
                    }).join('');

                    const headerBlock = isFirstPageOfGroup
                        ? `
                            <div class="header" style="text-align: center; margin-bottom: 6px; padding-bottom: 5px; border-bottom: 2px double #D4AF37;">
                                <h1 style="color: #006A4E; font-size: 16px; font-weight: 800; margin: 0 0 2px 0;">قائمة الأسماء لإصدار البطاقات التعريفية</h1>
                                <div class="date-line" style="font-size: 9.5px; color: #4b5563; font-weight: 700;">${dateLine}</div>
                            </div>
                            <!-- Color / Stage Summary Banner -->
                            <div style="display: flex; justify-content: space-between; align-items: center; background: #ffffff; border: 2px solid ${group.color}; border-radius: 8px; padding: 6px 12px; margin-bottom: 8px; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                                <div style="display: flex; align-items: center; gap: 8px;">
                                    <span style="display: inline-block; width: 13px; height: 13px; border-radius: 50%; background-color: ${group.color}; box-shadow: 0 0 0 2px rgba(0,0,0,0.1);"></span>
                                    <span style="font-size: 12.5px; font-weight: 900; color: #0f172a;"><strong style="color: ${group.color};">${titleDisplay}</strong></span>
                                </div>
                                <div style="display: flex; align-items: center; gap: 8px;">
                                    <span style="background: ${group.color}; color: #ffffff; padding: 2px 8px; border-radius: 5px; font-size: 10.5px; font-weight: 800;">
                                        عدد البطاقات: ${group.targets.length}
                                    </span>
                                    ${totalGroupPages > 1 ? `<span style="font-size: 10px; color: #64748b; font-weight: bold;">(صفحة ${toArabic(pageInGroupIdx + 1)} من ${toArabic(totalGroupPages)})</span>` : ''}
                                </div>
                            </div>
                        `
                        : `
                            <!-- Repeating Header on Subsequent Pages -->
                            <div style="display: flex; justify-content: space-between; align-items: center; background: #ffffff; border: 1.5px solid ${group.color}; border-radius: 8px; padding: 5px 12px; margin-bottom: 8px; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                                <div style="display: flex; align-items: center; gap: 6px;">
                                    <span style="display: inline-block; width: 11px; height: 11px; border-radius: 50%; background-color: ${group.color};"></span>
                                    <span style="font-size: 11.5px; font-weight: 800; color: #0f172a;">تابع: <strong style="color: ${group.color};">${titleDisplay}</strong></span>
                                </div>
                                <div style="font-size: 10.5px; color: ${group.color}; font-weight: 800; background: ${group.color}15; padding: 2px 8px; border-radius: 5px;">
                                    صفحة ${toArabic(pageInGroupIdx + 1)} من ${toArabic(totalGroupPages)}
                                </div>
                            </div>
                        `;

                    const pageHtml = `
                        <div class="pdf-page-block" style="width: 210mm; height: 295mm; max-height: 295mm; box-sizing: border-box !important; page-break-after: always; break-after: page; page-break-inside: avoid !important; overflow: hidden !important; position: relative; padding: 10mm 18mm 8mm 18mm; background: #ffffff; direction: rtl; text-align: right; margin: 0 auto;">
                            ${headerBlock}
                            
                            <!-- Table with explicit THEAD header repeated on every single page -->
                            <table style="width: 100% !important; border-collapse: collapse; margin: 0 auto; table-layout: fixed; box-sizing: border-box;">
                                <thead>
                                    <tr style="height: 8.5mm;">
                                        <th style="background-color: #006A4E; color: #ffffff; font-weight: 800; text-align: center; border: 1px solid #004D40; padding: 4px 4px; font-size: 11px; width: 10%;">م</th>
                                        <th style="background-color: #006A4E; color: #ffffff; font-weight: 800; text-align: center; border: 1px solid #004D40; padding: 4px 4px; font-size: 11px; width: 12%;">رقم الطالب</th>
                                        <th style="background-color: #006A4E; color: #ffffff; font-weight: 800; text-align: right; border: 1px solid #004D40; padding: 4px 10px; font-size: 11px; width: 50%;">الاسم</th>
                                        <th style="background-color: #006A4E; color: #ffffff; font-weight: 800; text-align: center; border: 1px solid #004D40; padding: 4px 4px; font-size: 11px; width: 28%;">المرحلة / المستوى</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${rowsHtml}
                                </tbody>
                            </table>
                        </div>
                    `;

                    allPagesHtml.push(pageHtml);
                });
            });

            const fullCustomHtml = allPagesHtml.join('');

            await sharePdfDirectly(
                [],
                [],
                "قائمة_الأسماء_للبطاقات",
                "قائمة الأسماء لإصدار البطاقات",
                undefined,
                {},
                {},
                undefined,
                "portrait",
                fullCustomHtml
            );
        } catch (error) {
            console.error("Error generating list PDF:", error);
            showToast('❌ حدث خطأ أثناء تصدير القائمة');
        } finally {
            setIsGeneratingList(false);
        }
    };

    const exportHtmlList = () => {
        if (activeTargets.length === 0) {
            showToast('⚠️ لا توجد أسماء محددة للتصدير');
            return;
        }
        
        let subtitleText = '';
        if (activeTab === 'students') {
            subtitleText = `بطاقات الطلاب (${activeTargets.length} طالب)`;
        } else if (activeTab === 'teachers') {
            subtitleText = `بطاقات المعلمين (${activeTargets.length} معلم)`;
        } else {
            subtitleText = `بطاقات مخصصة (${activeTargets.length} بطاقة)`;
        }

        shareCardsListHtml(
            activeTargets,
            "قائمة_الأسماء_للبطاقات",
            "قائمة الأسماء لإصدار البطاقات التعريفية",
            subtitleText,
            effectiveStageColors,
            context?.hijriAdjustments || {}
        );
    };

    const imageRef = useRef<HTMLImageElement>(null);
    const printContainerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleOutsideClick = (e: MouseEvent) => {
            const target = e.target as Node;
            const isInsideTab1 = otherPaperDropdownRef.current && otherPaperDropdownRef.current.contains(target);
            const isInsideTab2 = halaqaOtherPaperDropdownRef.current && halaqaOtherPaperDropdownRef.current.contains(target);
            if (!isInsideTab1 && !isInsideTab2) {
                setIsOtherPaperDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutsideClick);
        return () => document.removeEventListener('mousedown', handleOutsideClick);
    }, []);

    const getOtherPaperDimensionsMM = () => {
        let wMM = 700;
        let hMM = 1000;
        if (selectedOtherPaper === 'custom') {
            const wVal = Number(customPaperWidth) || 10;
            const hVal = Number(customPaperHeight) || 10;
            if (customPaperUnit === 'cm') {
                wMM = wVal * 10;
                hMM = hVal * 10;
            } else if (customPaperUnit === 'in') {
                wMM = wVal * 25.4;
                hMM = hVal * 25.4;
            } else {
                wMM = wVal;
                hMM = hVal;
            }
        } else {
            const preset = OTHER_PAPER_PRESETS.find(p => p.id === selectedOtherPaper);
            if (preset) {
                wMM = preset.widthMM;
                hMM = preset.heightMM;
            }
        }

        if (customPaperOrientation === 'landscape') {
            return {
                width: Math.max(wMM, hMM),
                height: Math.min(wMM, hMM)
            };
        } else {
            return {
                width: Math.min(wMM, hMM),
                height: Math.max(wMM, hMM)
            };
        }
    };

    const currentOtherPaper = OTHER_PAPER_PRESETS.find(p => p.id === selectedOtherPaper) || OTHER_PAPER_PRESETS[0];

    const estimatedCardsPerPage = useMemo(() => {
        let docW = 210;
        let docH = 297;
        if (exportMode === 'a4') {
            docW = 210; docH = 297;
        } else if (exportMode === 'a3') {
            docW = 297; docH = 420;
        } else if (exportMode === 'single') {
            return 1;
        } else if (exportMode === 'other') {
            const dims = getOtherPaperDimensionsMM();
            docW = dims.width;
            docH = dims.height;
        }

        let cardW = config.width;
        let cardH = config.height;
        if (config.unit === 'cm') { cardW *= 10; cardH *= 10; }
        else if (config.unit === 'in') { cardW *= 25.4; cardH *= 25.4; }

        const gap = pdfGaps ? 6 : 2;
        const availW = Math.max(0, docW - 16);
        const availH = Math.max(0, docH - 10);
        const cols = Math.max(1, Math.floor((availW + gap) / (cardW + gap)));
        const rows = Math.max(1, Math.floor((availH + gap) / (cardH + gap)));
        return cols * rows;
    }, [exportMode, selectedOtherPaper, customPaperWidth, customPaperHeight, customPaperUnit, customPaperOrientation, config.width, config.height, config.unit, pdfGaps]);

    const estimatedHalaqaCardsPerPage = useMemo(() => {
        let cardW = halaqaConfig.width;
        let cardH = halaqaConfig.height;
        if (halaqaConfig.unit === 'cm') { cardW *= 10; cardH *= 10; }
        else if (halaqaConfig.unit === 'in') { cardW *= 25.4; cardH *= 25.4; }

        const isA5Card = (Math.abs(cardW - 148) < 3 && Math.abs(cardH - 210) < 3) ||
                         (Math.abs(cardW - 210) < 3 && Math.abs(cardH - 148) < 3);

        if (halaqaExportMode === 'a5' || halaqaExportMode === 'single' || isA5Card) {
            return 1;
        }

        let docW = 210;
        let docH = 297;
        if (halaqaExportMode === 'a4') {
            docW = 210; docH = 297;
        } else if (halaqaExportMode === 'a3') {
            docW = 297; docH = 420;
        } else if (halaqaExportMode === 'other') {
            const dims = getOtherPaperDimensionsMM();
            docW = dims.width;
            docH = dims.height;
        }

        const gap = pdfGaps ? 6 : 2;
        const availW = Math.max(0, docW - 16);
        const availH = Math.max(0, docH - 10);
        const cols = Math.max(1, Math.floor((availW + gap) / (cardW + gap)));
        const rows = Math.max(1, Math.floor((availH + gap) / (cardH + gap)));
        return cols * rows;
    }, [halaqaExportMode, selectedOtherPaper, customPaperWidth, customPaperHeight, customPaperUnit, customPaperOrientation, halaqaConfig.width, halaqaConfig.height, halaqaConfig.unit, pdfGaps]);

    const estimatedHalaqaTotalSheets = useMemo(() => {
        if (activeHalaqaTargets.length === 0) return 0;
        if (halaqaExportMode === 'a5' || halaqaExportMode === 'single') return activeHalaqaTargets.length;
        return Math.ceil(activeHalaqaTargets.length / Math.max(1, estimatedHalaqaCardsPerPage));
    }, [activeHalaqaTargets.length, halaqaExportMode, estimatedHalaqaCardsPerPage]);

    const isHalaqaPresetActive = (preset: typeof HALAQA_SIZE_PRESETS[0]) => {
        let currentW_MM = halaqaConfig.width;
        let currentH_MM = halaqaConfig.height;
        if (halaqaConfig.unit === 'cm') { currentW_MM *= 10; currentH_MM *= 10; }
        else if (halaqaConfig.unit === 'in') { currentW_MM *= 25.4; currentH_MM *= 25.4; }

        return Math.abs(currentW_MM - preset.width) < 0.8 && Math.abs(currentH_MM - preset.height) < 0.8;
    };

    const isCardPresetActive = (preset: typeof CARD_SIZE_PRESETS[0]) => {
        let currentW_MM = config.width;
        let currentH_MM = config.height;
        if (config.unit === 'cm') { currentW_MM *= 10; currentH_MM *= 10; }
        else if (config.unit === 'in') { currentW_MM *= 25.4; currentH_MM *= 25.4; }
        return Math.abs(currentW_MM - preset.width) < 0.8 && Math.abs(currentH_MM - preset.height) < 0.8;
    };

    const handleCardUnitChange = (newUnit: 'cm' | 'mm' | 'in') => {
        setConfig(prev => {
            const oldUnit = prev.unit || 'mm';
            if (oldUnit === newUnit) return prev;
            let wMM = prev.width;
            let hMM = prev.height;
            if (oldUnit === 'cm') { wMM *= 10; hMM *= 10; }
            else if (oldUnit === 'in') { wMM *= 25.4; hMM *= 25.4; }
            
            let newW = wMM;
            let newH = hMM;
            if (newUnit === 'cm') { newW = Number((wMM / 10).toFixed(2)); newH = Number((hMM / 10).toFixed(2)); }
            else if (newUnit === 'in') { newW = Number((wMM / 25.4).toFixed(2)); newH = Number((hMM / 25.4).toFixed(2)); }
            else { newW = Math.round(wMM); newH = Math.round(hMM); }
            
            return { ...prev, unit: newUnit, width: newW, height: newH };
        });
    };

    const handleHalaqaUnitChange = (newUnit: 'cm' | 'mm' | 'in') => {
        setHalaqaConfig(prev => {
            const oldUnit = prev.unit || 'mm';
            if (oldUnit === newUnit) return prev;
            let wMM = prev.width;
            let hMM = prev.height;
            if (oldUnit === 'cm') { wMM *= 10; hMM *= 10; }
            else if (oldUnit === 'in') { wMM *= 25.4; hMM *= 25.4; }
            
            let newW = wMM;
            let newH = hMM;
            if (newUnit === 'cm') { newW = Number((wMM / 10).toFixed(2)); newH = Number((hMM / 10).toFixed(2)); }
            else if (newUnit === 'in') { newW = Number((wMM / 25.4).toFixed(2)); newH = Number((hMM / 25.4).toFixed(2)); }
            else { newW = Math.round(wMM); newH = Math.round(hMM); }
            
            return { ...prev, unit: newUnit, width: newW, height: newH };
        });
    };

    useEffect(() => {
        const saved = localStorage.getItem('stageColors');
        if (saved) {
            try { 
                const parsed = JSON.parse(saved);
                setStageColors(parsed); 
                if (Object.keys(parsed).length > 0) setHasSavedColors(true);
            } catch(e) {}
        }
        const i = new Image();
        i.src = '/logo.png';
        i.onload = () => setAppLogo(i);

        const awqaf = new Image();
        awqaf.src = '/awqaf_logo.png';
        awqaf.onload = () => setAwqafLogo(awqaf);
    }, []);

    const drawHalaqaCardOnCanvas = async (
        target: UnifiedHalaqaCardItem,
        canvas: HTMLCanvasElement,
        logoImg: HTMLImageElement | null,
        cardWMM: number = 148,
        cardHMM: number = 210,
        isTypeHidden: boolean = hideHalaqaType,
        cardMode: 'number_only' | 'with_students' = halaqaCardMode,
        isAmeerHighlighted: boolean = highlightAmeer,
        includeMemColumns: boolean = showMemColumns,
        memColumnsFillMode: 'empty' | 'filled' = memColumnsMode
    ) => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const width = 1000;
        const height = Math.round((cardHMM / cardWMM) * width);
        canvas.width = width;
        canvas.height = height;

        // MODE 2: WITH STUDENTS LIST (رقم الحلقة كعنوان في الأعلى مع قائمة أسماء الطلاب باللون الأخضر الافتراضي)
        if (cardMode === 'with_students') {
            const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
                ctx.beginPath();
                ctx.moveTo(x + r, y);
                ctx.lineTo(x + w - r, y);
                ctx.quadraticCurveTo(x + w, y, x + w, y + r);
                ctx.lineTo(x + w, y + h - r);
                ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
                ctx.lineTo(x + r, y + h);
                ctx.quadraticCurveTo(x, y + h, x, y + h - r);
                ctx.lineTo(x, y + r);
                ctx.quadraticCurveTo(x, y, x + r, y);
                ctx.closePath();
            };

            // 1. Background Gradient - Emerald Quranic Theme (اللون الأخضر الافتراضي)
            const greenThemeHex = target.color || (target.type === 'memorization' ? memorizationColor : (target.type === 'sard' ? sardColor : '#059669'));
            const rgbTheme = hexToRgb(greenThemeHex) || { r: 5, g: 150, b: 105 };

            const darkR = Math.max(0, Math.round(rgbTheme.r * 0.32));
            const darkG = Math.max(0, Math.round(rgbTheme.g * 0.32));
            const darkB = Math.max(0, Math.round(rgbTheme.b * 0.32));

            const gradient = ctx.createLinearGradient(0, 0, width, height);
            gradient.addColorStop(0, `rgb(${rgbTheme.r}, ${rgbTheme.g}, ${rgbTheme.b})`);
            gradient.addColorStop(0.5, `rgb(${Math.round(rgbTheme.r * 0.68)}, ${Math.round(rgbTheme.g * 0.68)}, ${Math.round(rgbTheme.b * 0.68)})`);
            gradient.addColorStop(1, `rgb(${darkR}, ${darkG}, ${darkB})`);

            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, width, height);

            // 2. Pattern Overlay
            ctx.save();
            ctx.globalAlpha = 0.06;
            ctx.fillStyle = '#FFFFFF';
            const patternSize = 48;
            for (let x = 0; x < width; x += patternSize) {
                for (let y = 0; y < height; y += patternSize) {
                    ctx.beginPath();
                    ctx.arc(x + patternSize / 2, y + patternSize / 2, 2.5, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            ctx.restore();

            // 3. Radial Top Light
            ctx.save();
            const radialGlow = ctx.createRadialGradient(width / 2, height * 0.12, 10, width / 2, height * 0.12, width * 0.6);
            radialGlow.addColorStop(0, 'rgba(255, 255, 255, 0.25)');
            radialGlow.addColorStop(1, 'rgba(255, 255, 255, 0)');
            ctx.fillStyle = radialGlow;
            ctx.fillRect(0, 0, width, height);
            ctx.restore();

            // 4. Golden Frame Border
            ctx.save();
            const margin = Math.round(width * 0.035);
            const frameW = width - margin * 2;
            const frameH = height - margin * 2;

            ctx.strokeStyle = '#D4AF37';
            ctx.lineWidth = Math.round(width * 0.01);
            ctx.strokeRect(margin, margin, frameW, frameH);

            const innerMargin = margin + 11;
            ctx.strokeStyle = '#F3E5AB';
            ctx.lineWidth = 2.5;
            ctx.strokeRect(innerMargin, innerMargin, width - innerMargin * 2, height - innerMargin * 2);

            ctx.fillStyle = '#D4AF37';
            const corners = [
                [margin, margin],
                [margin + frameW, margin],
                [margin, margin + frameH],
                [margin + frameW, margin + frameH]
            ];
            corners.forEach(([cx, cy]) => {
                ctx.beginPath();
                ctx.arc(cx, cy, 7, 0, Math.PI * 2);
                ctx.fill();
            });
            ctx.restore();

            // 5. Program Logo (Top center)
            const logoRadius = Math.round(width * 0.065);
            const logoCenterX = width / 2;
            const logoCenterY = margin + logoRadius + 14;

            if (logoImg) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(logoCenterX, logoCenterY, logoRadius + 5, 0, Math.PI * 2);
                ctx.fillStyle = '#D4AF37';
                ctx.fill();

                ctx.beginPath();
                ctx.arc(logoCenterX, logoCenterY, logoRadius + 2.5, 0, Math.PI * 2);
                ctx.fillStyle = '#FFFFFF';
                ctx.fill();

                ctx.beginPath();
                ctx.arc(logoCenterX, logoCenterY, logoRadius, 0, Math.PI * 2);
                ctx.clip();

                const imgAspect = logoImg.width / logoImg.height;
                let drawW = logoRadius * 2;
                let drawH = drawW / imgAspect;
                if (drawH < logoRadius * 2) {
                    drawH = logoRadius * 2;
                    drawW = drawH * imgAspect;
                }
                ctx.drawImage(logoImg, logoCenterX - drawW / 2, logoCenterY - drawH / 2, drawW, drawH);
                ctx.restore();
            }

            // Project Title text below logo
            ctx.save();
            ctx.font = 'bold 20px Tajawal, Cairo, sans-serif';
            ctx.fillStyle = '#FDF7E3';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
            ctx.shadowBlur = 5;
            const projectTitleY = logoCenterY + logoRadius + 8;
            ctx.fillText('✦ مشروع إعداد حافظ ✦', logoCenterX, projectTitleY);
            ctx.restore();

            // 6. Header Banner (رقم الحلقة كعنوان في الأعلى)
            const bannerX = margin + 14;
            const bannerW = width - (margin + 14) * 2;
            const bannerY = projectTitleY + 32;
            const bannerH = 136;

            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
            ctx.shadowBlur = 14;
            ctx.shadowOffsetY = 4;
            drawRoundRect(bannerX, bannerY, bannerW, bannerH, 16);
            ctx.fillStyle = '#FFFFFF';
            ctx.fill();
            ctx.shadowColor = 'transparent';

            ctx.lineWidth = 3;
            ctx.strokeStyle = '#D4AF37';
            ctx.stroke();

            // Inner subtle border
            drawRoundRect(bannerX + 4, bannerY + 4, bannerW - 8, bannerH - 8, 13);
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgba(212, 175, 55, 0.4)';
            ctx.stroke();

            // Banner Title: Halaqa Number & Type
            const titleY = bannerY + 42;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            let bannerTitleText = '';
            if (isTypeHidden || !target.typeName) {
                bannerTitleText = `حلقة رقم ( ${target.numberStr} )`;
            } else {
                bannerTitleText = `${target.typeName}  •  رقم ( ${target.numberStr} )`;
            }

            ctx.font = '900 36px Tajawal, Cairo, sans-serif';
            ctx.fillStyle = '#065F46'; // Emerald
            ctx.fillText(bannerTitleText, width / 2, titleY);

            // Gold divider in banner
            const divY = bannerY + 76;
            ctx.beginPath();
            ctx.strokeStyle = '#E5E7EB';
            ctx.lineWidth = 1.5;
            ctx.moveTo(bannerX + 24, divY);
            ctx.lineTo(bannerX + bannerW - 24, divY);
            ctx.stroke();

            // Sub info inside banner: Teacher & Students Count
            const infoY = bannerY + 106;
            const teacherTxt = target.teacherName ? `معلم الحلقة: ${target.teacherName}` : 'معلم الحلقة: غير محدد';
            const studentsCountTxt = `عدد الطلاب: ${(target.students || []).length} طالب`;

            // Right side: Teacher
            ctx.textAlign = 'right';
            ctx.font = 'bold 20px Tajawal, Cairo, sans-serif';
            ctx.fillStyle = '#374151';
            ctx.fillText(`👤  ${teacherTxt}`, bannerX + bannerW - 24, infoY);

            // Left side: Student count
            ctx.textAlign = 'left';
            ctx.font = 'bold 20px Tajawal, Cairo, sans-serif';
            ctx.fillStyle = '#059669';
            ctx.fillText(`👥  ${studentsCountTxt}`, bannerX + 24, infoY);
            ctx.restore();

            // 7. Students List Container (وقائمة الطلاب في تلك الحلقة)
            const listY = bannerY + bannerH + 14;
            const bottomFooterY = height - margin - 24;
            const listH = bottomFooterY - listY - 14;

            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
            ctx.shadowBlur = 14;
            ctx.shadowOffsetY = 4;
            drawRoundRect(bannerX, listY, bannerW, listH, 16);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
            ctx.fill();
            ctx.shadowColor = 'transparent';

            ctx.lineWidth = 2.5;
            ctx.strokeStyle = '#D4AF37';
            ctx.stroke();

            // List Header Ribbon
            const ribbonH = 42;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(bannerX + 16, listY);
            ctx.lineTo(bannerX + bannerW - 16, listY);
            ctx.quadraticCurveTo(bannerX + bannerW, listY, bannerX + bannerW, listY + 16);
            ctx.lineTo(bannerX + bannerW, listY + ribbonH);
            ctx.lineTo(bannerX, listY + ribbonH);
            ctx.lineTo(bannerX, listY + 16);
            ctx.quadraticCurveTo(bannerX, listY, bannerX + 16, listY);
            ctx.closePath();
            ctx.fillStyle = '#E6F4EA'; // Soft mint/emerald
            ctx.fill();
            ctx.strokeStyle = '#A7F3D0';
            ctx.lineWidth = 1.5;
            ctx.stroke();

            ctx.font = 'bold 20px Tajawal, Cairo, sans-serif';
            ctx.fillStyle = '#065F46';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const ribbonTitle = includeMemColumns
                ? memColumnsFillMode === 'filled'
                    ? `📋  كشف طلاب الحلقة — الحفظ القديم والجديد (${(target.students || []).length} طالب)`
                    : `📋  كشف طلاب الحلقة — تسجيل الحفظ القديم والجديد (${(target.students || []).length} طالب)`
                : `📋  أسماء طلاب الحلقة (${(target.students || []).length} طالب)`;
            ctx.fillText(ribbonTitle, width / 2, listY + ribbonH / 2);
            ctx.restore();

            // Students Content
            const studentsList = target.students || [];
            const contentTop = listY + ribbonH + 10;
            const contentH = listH - ribbonH - 20;

            if (includeMemColumns) {
                // TABLE LAYOUT WITH 2 EXTRA COLUMNS: الحفظ القديم + الحفظ الجديد (فارغين أو معبأين بالبيانات)
                const tablePad = 10;
                const tableX = bannerX + tablePad;
                const tableW = bannerW - tablePad * 2;

                // RTL columns (Right -> Left): م | اسم الطالب | الحفظ القديم | الحفظ الجديد
                const colNumW = 50;
                const colMemW = Math.round((tableW - colNumW) * 0.285);
                const colNameW = tableW - colNumW - colMemW * 2;

                const colNumX = tableX + tableW - colNumW;
                const colNameX = colNumX - colNameW;
                const colOldX = colNameX - colMemW;
                const colNewX = tableX;

                const isFilledMode = memColumnsFillMode === 'filled';
                const headerH = isFilledMode ? 48 : 42;
                const headerY = contentTop;

                // Draw Table Header
                ctx.save();
                ctx.fillStyle = '#ECFDF5';
                ctx.fillRect(tableX, headerY, tableW, headerH);
                ctx.strokeStyle = '#94A3B8';
                ctx.lineWidth = 1.5;
                ctx.strokeRect(tableX, headerY, tableW, headerH);

                // Header vertical dividers
                [colNumX, colNameX, colOldX].forEach((divX) => {
                    ctx.beginPath();
                    ctx.moveTo(divX, headerY);
                    ctx.lineTo(divX, headerY + headerH);
                    ctx.stroke();
                });

                ctx.fillStyle = '#065F46';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.font = '900 18px Tajawal, Cairo, sans-serif';
                ctx.fillText('م', colNumX + colNumW / 2, headerY + headerH / 2);
                ctx.fillText('اسم الطالب', colNameX + colNameW / 2, headerY + headerH / 2);

                if (isFilledMode) {
                    ctx.font = '900 17px Tajawal, Cairo, sans-serif';
                    ctx.fillText('الحفظ القديم', colOldX + colMemW / 2, headerY + 17);
                    ctx.fillText('الحفظ الجديد', colNewX + colMemW / 2, headerY + 17);
                    ctx.font = 'bold 11.5px Tajawal, Cairo, sans-serif';
                    ctx.fillStyle = '#047857';
                    ctx.fillText('(الصفحات / الأجزاء المكتملة)', colOldX + colMemW / 2, headerY + 36);
                    ctx.fillText('(الصفحات / الأجزاء المكتملة)', colNewX + colMemW / 2, headerY + 36);
                } else {
                    ctx.font = '900 18px Tajawal, Cairo, sans-serif';
                    ctx.fillText('الحفظ القديم', colOldX + colMemW / 2, headerY + headerH / 2);
                    ctx.fillText('الحفظ الجديد', colNewX + colMemW / 2, headerY + headerH / 2);
                }
                ctx.restore();

                // Helper to wrap & draw fitted memorization cell text strictly within cell bounds
                const drawMemCellData = (
                    pagesText: string | undefined,
                    juzsText: string | undefined,
                    juzsCount: number | undefined,
                    pagesCount: number | undefined,
                    cellX: number,
                    cellY: number,
                    cellW: number,
                    cellH: number,
                    juzColor: string
                ) => {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(cellX + 3, cellY + 2, cellW - 6, cellH - 4);
                    ctx.clip();

                    const hasPages = !!(pagesText && pagesText !== '—');
                    const hasJuzs = !!(juzsText && juzsText.trim().length > 0);

                    if (!hasPages && !hasJuzs) {
                        ctx.font = 'bold 16px Tajawal, Cairo, sans-serif';
                        ctx.fillStyle = '#94A3B8';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText('—', cellX + cellW / 2, cellY + cellH / 2);
                        ctx.restore();
                        return;
                    }

                    const innerW = cellW - 14;
                    const primaryRaw = hasPages ? `ص: ${pagesText}` : '';
                    const secondaryRaw = hasJuzs
                        ? `${(juzsCount || 0) === 1 ? 'جزء مكتمل' : 'أجزاء مكتملة'}: ${juzsText}`
                        : (pagesCount && pagesCount > 0 && cellH >= 36 ? `(${pagesCount} صفحة)` : '');

                    // Wrap or scale text helper
                    const wrapTextToLines = (text: string, maxW: number, maxLines: number, fontSize: number): string[] => {
                        ctx.font = `bold ${fontSize}px Tajawal, Cairo, sans-serif`;
                        if (ctx.measureText(text).width <= maxW) return [text];
                        if (maxLines <= 1) return [text];

                        const tokens = text.split(/(?<=،)\s*|\s+/);
                        const lines: string[] = [];
                        let current = '';
                        for (const tok of tokens) {
                            const next = current ? `${current} ${tok}` : tok;
                            if (ctx.measureText(next).width <= maxW) {
                                current = next;
                            } else {
                                if (current) lines.push(current);
                                current = tok;
                                if (lines.length === maxLines - 1) break;
                            }
                        }
                        if (current) lines.push(current);
                        return lines.slice(0, maxLines);
                    };

                    const fitSingleLine = (text: string, startSize: number, minSize: number): { text: string; size: number } => {
                        let size = startSize;
                        while (size > minSize) {
                            ctx.font = `bold ${size}px Tajawal, Cairo, sans-serif`;
                            if (ctx.measureText(text).width <= innerW) break;
                            size -= 0.5;
                        }
                        ctx.font = `bold ${size}px Tajawal, Cairo, sans-serif`;
                        let out = text;
                        if (ctx.measureText(out).width > innerW) {
                            while (out.length > 4 && ctx.measureText(out + '…').width > innerW) {
                                out = out.slice(0, -1);
                            }
                            out += '…';
                        }
                        return { text: out, size };
                    };

                    const maxPrimaryFont = Math.min(15.5, Math.max(10.5, cellH * 0.28));
                    const maxSecondaryFont = Math.min(13.5, Math.max(9.5, cellH * 0.24));

                    // Build final render lines
                    const renderLines: { text: string; size: number; color: string }[] = [];

                    if (primaryRaw) {
                        let pSize = maxPrimaryFont;
                        const allowTwoPrimary = !secondaryRaw || cellH >= 48;
                        let pLines = wrapTextToLines(primaryRaw, innerW, allowTwoPrimary ? 2 : 1, pSize);
                        while (pSize > 10 && pLines.some(l => {
                            ctx.font = `bold ${pSize}px Tajawal, Cairo, sans-serif`;
                            return ctx.measureText(l).width > innerW;
                        })) {
                            pSize -= 0.5;
                            pLines = wrapTextToLines(primaryRaw, innerW, allowTwoPrimary ? 2 : 1, pSize);
                        }
                        pLines.forEach((l) => {
                            const fitted = fitSingleLine(l, pSize, 9.5);
                            renderLines.push({ text: fitted.text, size: fitted.size, color: '#0F172A' });
                        });
                    }

                    if (secondaryRaw) {
                        const fittedSec = fitSingleLine(secondaryRaw, maxSecondaryFont, 9.5);
                        renderLines.push({
                            text: fittedSec.text,
                            size: fittedSec.size,
                            color: hasJuzs ? juzColor : '#64748B',
                        });
                    }

                    const lineSpacing = Math.max(1.5, Math.min(4, cellH * 0.06));
                    const totalTextH = renderLines.reduce((acc, l) => acc + l.size, 0) + Math.max(0, renderLines.length - 1) * lineSpacing;
                    let curY = cellY + (cellH - totalTextH) / 2;

                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    renderLines.forEach((line) => {
                        ctx.font = `bold ${line.size}px Tajawal, Cairo, sans-serif`;
                        ctx.fillStyle = line.color;
                        ctx.fillText(line.text, cellX + cellW / 2, curY + line.size / 2);
                        curY += line.size + lineSpacing;
                    });

                    ctx.restore();
                };

                const bodyTop = headerY + headerH;
                const bodyAvailH = listY + listH - 12 - bodyTop;
                const displayRowsCount = studentsList.length > 0 ? studentsList.length : 12;
                const maxRowH = 66;
                const calcRowH = Math.floor(bodyAvailH / Math.max(1, displayRowsCount));
                const rowH = Math.min(maxRowH, Math.max(24, calcRowH));

                const baseNameFontSize = Math.min(24, Math.max(13, Math.round(rowH * 0.40)));

                for (let idx = 0; idx < displayRowsCount; idx++) {
                    const st = studentsList[idx];
                    const rowY = bodyTop + idx * rowH;

                    // Alternating row background for index & name cells; clean white for empty writable cells
                    const rowBg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
                    ctx.fillStyle = rowBg;
                    ctx.fillRect(colNameX, rowY, colNameW + colNumW, rowH);

                    ctx.fillStyle = isFilledMode ? rowBg : '#FFFFFF';
                    ctx.fillRect(colNewX, rowY, colMemW * 2, rowH);

                    // Crisp table grid borders
                    ctx.strokeStyle = '#CBD5E1';
                    ctx.lineWidth = 1.25;
                    ctx.strokeRect(tableX, rowY, tableW, rowH);

                    [colNumX, colNameX, colOldX].forEach((divX) => {
                        ctx.beginPath();
                        ctx.moveTo(divX, rowY);
                        ctx.lineTo(divX, rowY + rowH);
                        ctx.stroke();
                    });

                    // Number badge / index
                    const numCenterX = colNumX + colNumW / 2;
                    const numCenterY = rowY + rowH / 2;
                    if (rowH >= 30) {
                        const r = Math.min(15, Math.max(10, Math.round(rowH * 0.27)));
                        ctx.beginPath();
                        ctx.arc(numCenterX, numCenterY, r, 0, Math.PI * 2);
                        ctx.fillStyle = st ? '#059669' : '#E2E8F0';
                        ctx.fill();
                        ctx.font = `bold ${Math.round(r * 1.05)}px Tajawal, Cairo, sans-serif`;
                        ctx.fillStyle = st ? '#FFFFFF' : '#475569';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(String(idx + 1), numCenterX, numCenterY);
                    } else {
                        ctx.font = 'bold 13px Tajawal, Cairo, sans-serif';
                        ctx.fillStyle = st ? '#065F46' : '#64748B';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(String(idx + 1), numCenterX, numCenterY);
                    }

                    // Student Name (auto-fitted cleanly within name column)
                    if (st) {
                        const maxNameW = colNameW - 22;
                        let nameSize = baseNameFontSize;
                        while (nameSize > 13.5) {
                            ctx.font = `bold ${nameSize}px Tajawal, Cairo, sans-serif`;
                            if (ctx.measureText(st.name).width <= maxNameW) break;
                            nameSize -= 1;
                        }
                        ctx.font = `bold ${nameSize}px Tajawal, Cairo, sans-serif`;
                        ctx.fillStyle = '#0F172A';
                        ctx.textAlign = 'right';
                        ctx.textBaseline = 'middle';

                        let displayName = st.name;
                        if (ctx.measureText(displayName).width > maxNameW) {
                            while (displayName.length > 5 && ctx.measureText(displayName + '...').width > maxNameW) {
                                displayName = displayName.slice(0, -1);
                            }
                            displayName += '...';
                        }
                        ctx.fillText(displayName, colNumX - 11, rowY + rowH / 2);

                        // Fill Old & New Memorization cells if in 'filled' mode
                        if (isFilledMode) {
                            drawMemCellData(
                                st.oldPagesText,
                                st.oldJuzsText,
                                st.oldJuzsCount,
                                st.oldPagesCount,
                                colOldX,
                                rowY,
                                colMemW,
                                rowH,
                                '#065F46'
                            );
                            drawMemCellData(
                                st.newPagesText,
                                st.newJuzsText,
                                st.newJuzsCount,
                                st.newPagesCount,
                                colNewX,
                                rowY,
                                colMemW,
                                rowH,
                                '#0369A1'
                            );
                        }
                    }
                }
            } else if (studentsList.length > 0) {
                // ALWAYS Vertical single column: كل صف فيه اسم واحد فقط وبحجم أكبر وواضح
                const colPadding = 14;
                const colW = bannerW - colPadding * 2;
                const colX = bannerX + colPadding;
                const rowCount = studentsList.length;

                // Dynamic row height & gaps optimized for single column
                const rowGap = rowCount > 14 ? 3 : (rowCount > 10 ? 5 : 8);
                const maxRowH = 70;
                const minRowH = 34;
                const calcRowH = Math.floor((contentH - (rowCount - 1) * rowGap) / rowCount);
                const rowH = Math.min(maxRowH, Math.max(minRowH, calcRowH));

                // Vertically center or add slight top padding if list is short
                const totalBlockH = rowCount * rowH + (rowCount - 1) * rowGap;
                const startY = contentTop + Math.max(0, Math.min(20, Math.floor((contentH - totalBlockH) / 3)));

                // Font size significantly increased for maximum readability
                const fontSize = Math.min(32, Math.max(19, Math.round(rowH * 0.44)));

                studentsList.forEach((st, idx) => {
                    const itemY = startY + idx * (rowH + rowGap);
                    const shouldHighlightAmeer = isAmeerHighlighted && (!!st.isAmeer || !!st.isDeputyAmeer);
                    
                    // Item container (full width, single student per row)
                    drawRoundRect(colX, itemY, colW, rowH, 10);
                    ctx.fillStyle = shouldHighlightAmeer ? '#FFFBEB' : (idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC');
                    ctx.fill();
                    ctx.lineWidth = shouldHighlightAmeer ? 1.8 : 1.2;
                    ctx.strokeStyle = shouldHighlightAmeer ? '#F59E0B' : '#E2E8F0';
                    ctx.stroke();

                    // Circular number badge on the right
                    const numBadgeRadius = Math.min(19, Math.max(13, Math.round(rowH * 0.30)));
                    const numCenterX = colX + colW - 24;
                    const numCenterY = itemY + rowH / 2;

                    ctx.beginPath();
                    ctx.arc(numCenterX, numCenterY, numBadgeRadius, 0, Math.PI * 2);
                    ctx.fillStyle = shouldHighlightAmeer ? '#D97706' : '#059669';
                    ctx.fill();

                    ctx.font = `bold ${Math.round(numBadgeRadius * 1.05)}px Tajawal, Cairo, sans-serif`;
                    ctx.fillStyle = '#FFFFFF';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(String(idx + 1), numCenterX, numCenterY);

                    // Student Name (large, bold, crystal clear)
                    const nameX = numCenterX - numBadgeRadius - 16;
                    ctx.textAlign = 'right';
                    ctx.textBaseline = 'middle';
                    ctx.font = `bold ${fontSize}px Tajawal, Cairo, sans-serif`;
                    ctx.fillStyle = shouldHighlightAmeer ? '#92400E' : '#0F172A';

                    // Available width for the student name
                    const badgeAllowance = shouldHighlightAmeer ? 120 : (st.isAlAmeen ? 90 : 20);
                    const maxNameW = colW - (numBadgeRadius * 2 + 56) - badgeAllowance;
                    let displayName = st.name;
                    if (ctx.measureText(displayName).width > maxNameW) {
                        while (displayName.length > 5 && ctx.measureText(displayName + '...').width > maxNameW) {
                            displayName = displayName.slice(0, -1);
                        }
                        displayName += '...';
                    }
                    ctx.fillText(displayName, nameX, itemY + rowH / 2);

                    // Badges on left side
                    if (shouldHighlightAmeer) {
                        const badgeW = Math.max(96, Math.min(115, Math.round(colW * 0.14)));
                        const badgeH = Math.min(30, Math.max(22, rowH - 10));
                        const badgeX = colX + 16;
                        const badgeY = itemY + (rowH - badgeH) / 2;

                        drawRoundRect(badgeX, badgeY, badgeW, badgeH, 6);
                        ctx.fillStyle = '#FEF3C7';
                        ctx.fill();
                        ctx.lineWidth = 1.2;
                        ctx.strokeStyle = '#F59E0B';
                        ctx.stroke();

                        ctx.font = `bold ${Math.min(14, Math.round(badgeH * 0.52))}px Tajawal, Cairo, sans-serif`;
                        ctx.fillStyle = '#92400E';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(st.isAmeer ? 'أمير الحلقة' : 'نائب الأمير', badgeX + badgeW / 2, badgeY + badgeH / 2);
                    } else if (st.isAlAmeen) {
                        const badgeW = 82;
                        const badgeH = Math.min(28, Math.max(20, rowH - 12));
                        const badgeX = colX + 16;
                        const badgeY = itemY + (rowH - badgeH) / 2;

                        drawRoundRect(badgeX, badgeY, badgeW, badgeH, 6);
                        ctx.fillStyle = '#ECFDF5';
                        ctx.fill();
                        ctx.lineWidth = 1;
                        ctx.strokeStyle = '#10B981';
                        ctx.stroke();

                        ctx.font = `bold ${Math.min(13, Math.round(badgeH * 0.52))}px Tajawal, Cairo, sans-serif`;
                        ctx.fillStyle = '#065F46';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText('الأمين', badgeX + badgeW / 2, badgeY + badgeH / 2);
                    }
                });
            } else {
                // Empty lines for handwritten registration (single column vertical)
                const lineCount = 12;
                const rowH = Math.min(48, Math.floor(contentH / lineCount));
                
                ctx.textAlign = 'center';
                ctx.font = 'bold 16px Tajawal, Cairo, sans-serif';
                ctx.fillStyle = '#6B7280';
                ctx.fillText('كشف تسجيل أسماء طلاب الحلقة (مساحة للكتابة اليدوية)', width / 2, contentTop + 14);

                for (let i = 0; i < lineCount; i++) {
                    const rowY = contentTop + 40 + i * (rowH + 4);
                    // Number badge
                    const numBadgeRadius = 12;
                    const numCenterX = bannerX + bannerW - 35;
                    const numCenterY = rowY;

                    ctx.beginPath();
                    ctx.arc(numCenterX, numCenterY, numBadgeRadius, 0, Math.PI * 2);
                    ctx.fillStyle = '#E5E7EB';
                    ctx.fill();

                    ctx.font = 'bold 12px Tajawal, sans-serif';
                    ctx.fillStyle = '#4B5563';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(String(i + 1), numCenterX, numCenterY);

                    // Writing line
                    ctx.beginPath();
                    ctx.strokeStyle = '#D1D5DB';
                    ctx.lineWidth = 1.2;
                    ctx.setLineDash([4, 4]);
                    ctx.moveTo(bannerX + 35, rowY + 6);
                    ctx.lineTo(numCenterX - numBadgeRadius - 15, rowY + 6);
                    ctx.stroke();
                    ctx.setLineDash([]);
                }
            }
            ctx.restore();

            // 8. Footer Ornamentation
            ctx.save();
            ctx.fillStyle = 'rgba(212, 175, 55, 0.9)';
            ctx.font = 'bold 18px Tajawal, Cairo, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('❖   مشروع إعداد حافظ لتلاوة وحفظ القرآن الكريم   ❖', width / 2, bottomFooterY);
            ctx.restore();

            return;
        }

        const baseColor = target.color || (target.type === 'memorization' ? memorizationColor : (target.type === 'sard' ? sardColor : (target.type === 'generic' ? genericCardsColor : '#8B4513')));

        // 1. Background Gradient
        const rgb = hexToRgb(baseColor) || { r: 5, g: 150, b: 105 };
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        
        const darkR = Math.max(0, Math.round(rgb.r * 0.4));
        const darkG = Math.max(0, Math.round(rgb.g * 0.4));
        const darkB = Math.max(0, Math.round(rgb.b * 0.4));

        gradient.addColorStop(0, `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`);
        gradient.addColorStop(0.55, `rgb(${Math.round(rgb.r * 0.75)}, ${Math.round(rgb.g * 0.75)}, ${Math.round(rgb.b * 0.75)})`);
        gradient.addColorStop(1, `rgb(${darkR}, ${darkG}, ${darkB})`);

        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);

        // 2. Pattern Overlay
        ctx.save();
        ctx.globalAlpha = 0.07;
        ctx.fillStyle = '#FFFFFF';
        const patternSize = 50;
        for (let x = 0; x < width; x += patternSize) {
            for (let y = 0; y < height; y += patternSize) {
                ctx.beginPath();
                ctx.arc(x + patternSize / 2, y + patternSize / 2, 3, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();

        // 3. Radial Top Light
        ctx.save();
        const radialGlow = ctx.createRadialGradient(width / 2, height * 0.15, 10, width / 2, height * 0.15, width * 0.55);
        radialGlow.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
        radialGlow.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = radialGlow;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();

        // 4. Golden Frame Border
        ctx.save();
        const margin = Math.round(width * 0.04);
        const frameW = width - margin * 2;
        const frameH = height - margin * 2;

        ctx.strokeStyle = '#D4AF37';
        ctx.lineWidth = Math.round(width * 0.012);
        ctx.strokeRect(margin, margin, frameW, frameH);

        const innerMargin = margin + Math.round(width * 0.015);
        ctx.strokeStyle = '#F3E5AB';
        ctx.lineWidth = Math.round(width * 0.003);
        ctx.strokeRect(innerMargin, innerMargin, width - innerMargin * 2, height - innerMargin * 2);

        ctx.fillStyle = '#D4AF37';
        const corners = [
            [margin, margin],
            [margin + frameW, margin],
            [margin, margin + frameH],
            [margin + frameW, margin + frameH]
        ];
        corners.forEach(([cx, cy]) => {
            ctx.beginPath();
            ctx.arc(cx, cy, Math.round(width * 0.01), 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.restore();

        // 5. Program Logo ("مشروع إعداد حافظ") in Top Center Frame
        const logoRadius = Math.round(width * 0.13);
        const logoCenterX = width / 2;
        const logoCenterY = margin + Math.round(height * 0.12);

        if (logoImg) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(logoCenterX, logoCenterY, logoRadius + 6, 0, Math.PI * 2);
            ctx.fillStyle = '#D4AF37';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(logoCenterX, logoCenterY, logoRadius + 3, 0, Math.PI * 2);
            ctx.fillStyle = '#FFFFFF';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(logoCenterX, logoCenterY, logoRadius, 0, Math.PI * 2);
            ctx.clip();

            const imgAspect = logoImg.width / logoImg.height;
            let drawW = logoRadius * 2;
            let drawH = drawW / imgAspect;
            if (drawH < logoRadius * 2) {
                drawH = logoRadius * 2;
                drawW = drawH * imgAspect;
            }
            ctx.drawImage(logoImg, logoCenterX - drawW / 2, logoCenterY - drawH / 2, drawW, drawH);
            ctx.restore();
        }

        // Program Title Under Logo
        ctx.save();
        ctx.font = 'bold 22px Cairo, Tajawal, sans-serif';
        ctx.fillStyle = '#FDF7E3';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
        ctx.shadowBlur = 6;
        const programTitleY = logoCenterY + logoRadius + 14;
        ctx.fillText('✦ مشروع إعداد حافظ ✦', logoCenterX, programTitleY);
        ctx.restore();

        // Bottom Ornamentation Y coordinate
        const bottomOrnamentY = height - margin - 20;

        // 6. Center Section - Halaqa Type Name (if shown)
        const shouldShowType = !isTypeHidden && target.typeName && target.typeName.trim().length > 0;
        let lineY = 0;

        if (shouldShowType) {
            const typeY = Math.round(height * 0.29);

            ctx.save();
            let typeFontSize = 50;
            ctx.font = `bold ${typeFontSize}px Tajawal, Cairo, sans-serif`;
            let textMetrics = ctx.measureText(target.typeName);
            while (textMetrics.width > width * 0.82 && typeFontSize > 22) {
                typeFontSize -= 2;
                ctx.font = `bold ${typeFontSize}px Tajawal, Cairo, sans-serif`;
                textMetrics = ctx.measureText(target.typeName);
            }
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
            ctx.shadowBlur = 10;
            ctx.fillText(target.typeName, width / 2, typeY);
            ctx.restore();

            // Divider Line (neatly spaced under type name)
            lineY = typeY + 44;
            ctx.save();
            ctx.strokeStyle = '#D4AF37';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(width / 2 - 160, lineY);
            ctx.lineTo(width / 2 + 160, lineY);
            ctx.stroke();

            ctx.fillStyle = '#D4AF37';
            ctx.beginPath();
            ctx.arc(width / 2, lineY, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        // 7. Number Badge - Extra Large Central Circle
        ctx.save();
        let numY: number;
        let circleRadius = 405;

        if (shouldShowType) {
            const availableVertical = bottomOrnamentY - lineY;
            numY = Math.round(lineY + availableVertical / 2);
            circleRadius = 405;
        } else {
            // When type name is hidden: perfectly center the circle between the top program title and bottom ornament
            const topBoundY = programTitleY + 36;
            const availableVertical = bottomOrnamentY - topBoundY;
            numY = Math.round(topBoundY + availableVertical / 2);
            circleRadius = Math.min(420, Math.round(availableVertical * 0.46));
        }

        // Shadow for depth
        ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = 28;
        ctx.shadowOffsetY = 10;

        // Circle Background
        ctx.beginPath();
        ctx.arc(width / 2, numY, circleRadius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
        ctx.fill();

        // Remove shadow for clean crisp borders & text
        ctx.shadowColor = 'transparent';

        // Outer Golden Border
        ctx.lineWidth = 14;
        ctx.strokeStyle = '#D4AF37';
        ctx.stroke();

        // Inner Subtle Golden Ring
        ctx.beginPath();
        ctx.arc(width / 2, numY, circleRadius - 15, 0, Math.PI * 2);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(212, 175, 55, 0.8)';
        ctx.stroke();

        // Number Text Inside Circle - Maximized to the largest possible size taking up the full circle interior
        const numStr = target.numberStr.trim();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';

        let fontSize = 720;
        if (numStr.length === 1) {
            fontSize = 780;
        } else if (numStr.length === 2) {
            fontSize = 640;
        } else if (numStr.length === 3) {
            fontSize = 440;
        } else {
            fontSize = 320;
        }

        // Inner safe radius from the gold ring
        const safeInnerRadius = circleRadius - 15 - 10; // ~380px radius
        while (fontSize > 100) {
            ctx.font = `900 ${fontSize}px Tajawal, Cairo, Arial, sans-serif`;
            const metrics = ctx.measureText(numStr);
            const textWidth = metrics.width;
            
            // In center alignment, text extends halfWidth to the left and right
            const halfW = textWidth / 2;
            let halfH = fontSize * 0.36;
            if (metrics.actualBoundingBoxAscent !== undefined && metrics.actualBoundingBoxDescent !== undefined) {
                halfH = (metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) / 2;
            }

            // Since digits inside circles have curved/slanted silhouettes, check horizontal, vertical, and corner bounds
            const cornerDist = Math.sqrt((halfW * 0.70) ** 2 + (halfH * 0.70) ** 2);
            if (halfW <= safeInnerRadius * 0.95 && halfH <= safeInnerRadius * 0.95 && cornerDist <= safeInnerRadius) {
                break;
            }
            fontSize -= 4;
        }

        ctx.font = `900 ${fontSize}px Tajawal, Cairo, Arial, sans-serif`;
        ctx.fillStyle = getDarkToneFromBaseColor(baseColor);
        ctx.textAlign = 'center';

        // Optical centering: place the number in the EXACT center of the circle vertically and horizontally
        const finalMetrics = ctx.measureText(numStr);
        if (finalMetrics.actualBoundingBoxAscent !== undefined && finalMetrics.actualBoundingBoxDescent !== undefined) {
            ctx.textBaseline = 'alphabetic';
            const opticalY = numY + (finalMetrics.actualBoundingBoxAscent - finalMetrics.actualBoundingBoxDescent) / 2;
            ctx.fillText(numStr, width / 2, opticalY);
        } else {
            ctx.textBaseline = 'middle';
            ctx.fillText(numStr, width / 2, numY);
        }
        ctx.restore();

        // 8. Bottom Ornamentation
        ctx.save();
        ctx.fillStyle = 'rgba(212, 175, 55, 0.85)';
        ctx.font = '18px Cairo, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('❖  ❖  ❖', width / 2, bottomOrnamentY);
        ctx.restore();
    };

    useEffect(() => {
        if (mainTab !== 'halaqa_cards') return;
        if (activeHalaqaTargets.length === 0) {
            setHalaqaPreviewUrl('');
            return;
        }
        const currentItem = activeHalaqaTargets[safeHalaqaPreviewIndex];
        if (!currentItem) return;

        const canvas = document.createElement('canvas');
        drawHalaqaCardOnCanvas(currentItem, canvas, appLogo, halaqaConfig.width, halaqaConfig.height, hideHalaqaType, halaqaCardMode, highlightAmeer, showMemColumns, memColumnsMode)
            .then(() => {
                setHalaqaPreviewUrl(canvas.toDataURL('image/png'));
            })
            .catch(err => {
                console.error('Error drawing halaqa card preview:', err);
            });
    }, [mainTab, activeHalaqaTargets, safeHalaqaPreviewIndex, appLogo, halaqaConfig, memorizationColor, sardColor, customHalaqaTypes, hideHalaqaType, genericCardsCount, genericCardsColor, halaqaCardMode, highlightAmeer, showMemColumns, memColumnsMode]);

    const generateHalaqaPDF = async () => {
        if (activeHalaqaTargets.length === 0) {
            showToast('⚠️ لا توجد حلقات محددة لإصدار البطاقات');
            return;
        }

        setIsGenerating(true);
        try {
            const { jsPDF } = await import('jspdf');

            let cardWMM = halaqaConfig.width;
            let cardHMM = halaqaConfig.height;
            if (halaqaConfig.unit === 'cm') { cardWMM *= 10; cardHMM *= 10; }
            else if (halaqaConfig.unit === 'in') { cardWMM *= 25.4; cardHMM *= 25.4; }

            const docW = cardWMM;
            const docH = cardHMM;
            const pdfOrientation: 'portrait' | 'landscape' = docW > docH ? 'landscape' : 'portrait';

            const pdf = new jsPDF({
                orientation: pdfOrientation,
                unit: 'mm',
                format: [docW, docH]
            });

            // Enforce Actual Size (100% scale) when printed directly from PDF readers
            pdf.viewerPreferences({ PrintScaling: 'None' }, true);

            const canvas = document.createElement('canvas');
            for (let i = 0; i < activeHalaqaTargets.length; i++) {
                if (i > 0) pdf.addPage([docW, docH], pdfOrientation);
                await drawHalaqaCardOnCanvas(activeHalaqaTargets[i], canvas, appLogo, halaqaConfig.width, halaqaConfig.height, hideHalaqaType, halaqaCardMode, highlightAmeer, showMemColumns, memColumnsMode);
                const imgData = canvas.toDataURL('image/jpeg', 0.95);
                // رسم البطاقة على كامل حجم الصفحة بدون أي هوامش فارغة (بطاقة لكل صفحة)
                pdf.addImage(imgData, 'JPEG', 0, 0, docW, docH);
            }

            // تسمية الملف بدقة وإدراج a5 عند التصدير بحجم a5
            let baseName = 'بطاقات_الحلقات';
            if (halaqaFilter === 'memorization') {
                baseName = 'بطاقات_حلقات_الحفظ';
            } else if (halaqaFilter === 'sard') {
                baseName = 'بطاقات_حلقات_السرد';
            }

            const isA5Card = (Math.abs(cardWMM - 148) < 3 && Math.abs(cardHMM - 210) < 3) ||
                             (Math.abs(cardWMM - 210) < 3 && Math.abs(cardHMM - 148) < 3);

            const fileName = isA5Card ? `${baseName}_A5.pdf` : `${baseName}_${Math.round(cardWMM)}x${Math.round(cardHMM)}mm.pdf`;

            pdf.save(fileName);
            showToast(`✅ تم إنشاء وتنزيل ملف PDF (${fileName}) بنجاح`);
        } catch (err) {
            console.error('Error generating Halaqa PDF:', err);
            showToast('❌ حدث خطأ أثناء إصدار ملف PDF');
        } finally {
            setIsGenerating(false);
        }
    };

    const generateHalaqaHTML = async () => {
        if (activeHalaqaTargets.length === 0) {
            showToast('⚠️ لا توجد حلقات محددة لإصدار البطاقات');
            return;
        }

        setIsGeneratingHtml(true);
        showToast('⏳ جاري إنشاء بطاقات الحلقات بصيغة HTML التفاعلية...');

        setTimeout(async () => {
            try {
                await document.fonts.ready;
                const items = activeHalaqaTargets;
                const interactiveCards: InteractiveCardItem[] = [];

                let cardWMM = halaqaConfig.width;
                let cardHMM = halaqaConfig.height;
                if (halaqaConfig.unit === 'cm') { cardWMM *= 10; cardHMM *= 10; }
                else if (halaqaConfig.unit === 'in') { cardWMM *= 25.4; cardHMM *= 25.4; }

                const isA5Card = (Math.abs(cardWMM - 148) < 3 && Math.abs(cardHMM - 210) < 3) ||
                                 (Math.abs(cardWMM - 210) < 3 && Math.abs(cardHMM - 148) < 3);
                const isA5 = isA5Card;

                for (let i = 0; i < items.length; i++) {
                    const target = items[i];
                    const canvas = document.createElement('canvas');
                    await drawHalaqaCardOnCanvas(
                        target,
                        canvas,
                        appLogo,
                        cardWMM,
                        cardHMM,
                        hideHalaqaType,
                        halaqaCardMode,
                        highlightAmeer,
                        showMemColumns,
                        memColumnsMode
                    );
                    const imgData = canvas.toDataURL('image/jpeg', 0.88);

                    const studentNames = (target.students || []).map(s => s.name);

                    interactiveCards.push({
                        id: target.id,
                        title: target.name,
                        name: target.name,
                        role: target.typeName || (target.type === 'memorization' ? 'حلقة حفظ' : target.type === 'sard' ? 'حلقة سرد' : 'حلقة'),
                        studentNames: studentNames,
                        teacherName: target.teacherName || '',
                        halaqaName: target.name,
                        number: target.numberStr,
                        imageDataUrl: imgData,
                        aspectRatio: cardWMM / cardHMM
                    });
                }

                let baseName = 'بطاقات_الحلقات';
                if (halaqaFilter === 'memorization') {
                    baseName = 'بطاقات_حلقات_الحفظ';
                } else if (halaqaFilter === 'sard') {
                    baseName = 'بطاقات_حلقات_السرد';
                }

                const fileName = isA5 ? `${baseName}_A5_HTML` : `${baseName}_HTML`;
                const reportTitle = halaqaCardMode === 'with_students' 
                    ? `${baseName.replace(/_/g, ' ')} مع قوائم الطلاب` 
                    : `${baseName.replace(/_/g, ' ')}`;
                const subtitle = `بطاقات الحلقات التفاعلية مع خاصية البحث بالطلاب والمعلمين والحلقات (${interactiveCards.length} بطاقة)`;

                await shareInteractiveCardsHtml(
                    interactiveCards,
                    fileName,
                    reportTitle,
                    subtitle,
                    context?.hijriAdjustments || {}
                );
                showToast(`✅ تم إنشاء وتجهيز ملف HTML التفاعلي للبطاقات بنجاح`);
            } catch (error) {
                console.error('Error generating Halaqa HTML:', error);
                showToast('❌ حدث خطأ أثناء إنشاء ملف HTML للبطاقات');
            } finally {
                setIsGeneratingHtml(false);
            }
        }, 80);
    };

    const handleStageColorChange = (stage: string, color: string | null) => {
        setStageColors(prev => {
            const newColors = { ...prev };
            if (color) newColors[stage] = color;
            else delete newColors[stage];
            return newColors;
        });
    };

    const ameerStudentIdsSet = useMemo(() => {
        const set = new Set<number>();
        halaqas.forEach(h => { if (h.ameerStudentId) set.add(Number(h.ameerStudentId)); });
        sardHalaqas.forEach(sh => { if (sh.ameerStudentId) set.add(Number(sh.ameerStudentId)); });
        return set;
    }, [halaqas, sardHalaqas]);

    const deputyAmeerStudentIdsSet = useMemo(() => {
        const set = new Set<number>();
        halaqas.forEach(h => { if (h.deputyAmeerStudentId) set.add(Number(h.deputyAmeerStudentId)); });
        sardHalaqas.forEach(sh => { if (sh.deputyAmeerStudentId) set.add(Number(sh.deputyAmeerStudentId)); });
        return set;
    }, [halaqas, sardHalaqas]);

    const isStudentAmeerOrDeputy = (studentId: number | string) => {
        const idNum = Number(studentId);
        return ameerStudentIdsSet.has(idNum) || deputyAmeerStudentIdsSet.has(idNum);
    };

    const ameerAndDeputyStudentsCount = useMemo(() => {
        return students.filter(s => isStudentAmeerOrDeputy(s.id)).length;
    }, [students, ameerStudentIdsSet, deputyAmeerStudentIdsSet]);

    const getStudentDisplayStage = (st: any): string => {
        if (st && st.id !== undefined && isStudentAmeerOrDeputy(st.id)) {
            return AMEER_STAGE_KEY;
        }
        if (st.isAlAmeen) return 'طلاب الأمين';
        return st.schoolStage ? st.schoolStage.trim() : '';
    };

    const stages = useMemo(() => {
        const s = new Set<string>();
        students.forEach(st => {
            const stage = getStudentDisplayStage(st);
            if (stage) s.add(stage);
        });
        return Array.from(s).filter(Boolean).sort((a, b) => {
            if (a === AMEER_STAGE_KEY) return -1;
            if (b === AMEER_STAGE_KEY) return 1;
            if (a === 'طلاب الأمين') return -1;
            if (b === 'طلاب الأمين') return 1;
            const weightA = getStageWeight(a);
            const weightB = getStageWeight(b);
            if (weightA !== weightB) return weightA - weightB;
            return a.localeCompare(b, 'ar', { numeric: true });
        });
    }, [students, ameerStudentIdsSet, deputyAmeerStudentIdsSet]);

    // 1. حساب عدد الطلاب في كل مرحلة دراسية
    const stageStudentCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        students.forEach(st => {
            const stage = getStudentDisplayStage(st);
            if (stage) {
                counts[stage] = (counts[stage] || 0) + 1;
            }
        });
        return counts;
    }, [students, ameerStudentIdsSet, deputyAmeerStudentIdsSet]);

    // 2. ترتيب المراحل تنازلياً حسب عدد الطلاب (المرحلة الأكثر طلاباً أولاً)
    const stagesRankedByCount = useMemo(() => {
        return [...stages].sort((a, b) => {
            if (a === AMEER_STAGE_KEY) return -1;
            if (b === AMEER_STAGE_KEY) return 1;
            if (a === 'طلاب الأمين') return -1;
            if (b === 'طلاب الأمين') return 1;
            const countA = stageStudentCounts[a] || 0;
            const countB = stageStudentCounts[b] || 0;
            if (countB !== countA) {
                return countB - countA; // المرحلة الأكثر طلاباً أولاً
            }
            // في حال التساوي، الترتيب المعتمد للمراحل
            const weightA = getStageWeight(a);
            const weightB = getStageWeight(b);
            if (weightA !== weightB) return weightA - weightB;
            return a.localeCompare(b, 'ar', { numeric: true });
        });
    }, [stages, stageStudentCounts]);

    // 3. خريطة الألوان الافتراضية للمراحل حسب الترتيب المطلوب:
    // الأمير ونائب الأمير لهما لون موحد خاص ومميز عن بقية المراحل
    const defaultStageColorMap = useMemo(() => {
        const map: Record<string, string> = {
            [AMEER_STAGE_KEY]: DEFAULT_AMEER_CARD_COLOR
        };
        let regularRank = 0;
        stagesRankedByCount.forEach((st) => {
            if (st === AMEER_STAGE_KEY) {
                map[st] = DEFAULT_AMEER_CARD_COLOR;
            } else {
                map[st] = DEFAULT_STAGE_COLORS[regularRank % DEFAULT_STAGE_COLORS.length];
                regularRank++;
            }
        });
        return map;
    }, [stagesRankedByCount]);

    const effectiveStageColors = useMemo(() => {
        const map: Record<string, string> = {
            [AMEER_STAGE_KEY]: stageColors[AMEER_STAGE_KEY] || DEFAULT_AMEER_CARD_COLOR
        };
        stages.forEach((st, idx) => {
            if (stageColors[st]) {
                map[st] = stageColors[st];
            } else {
                map[st] = defaultStageColorMap[st] || getDefaultColorForStage(idx);
            }
        });
        // Preserve any custom stage color definitions that might not be in the current stages list
        Object.keys(stageColors).forEach(k => {
            if (!map[k]) map[k] = stageColors[k];
        });
        return map;
    }, [stages, stageColors, defaultStageColorMap]);

    const handleSaveColors = () => {
        localStorage.setItem('stageColors', JSON.stringify(effectiveStageColors));
        setStageColors(effectiveStageColors);
        setHasSavedColors(true);
        showToast('✅ تم حفظ تنسيق الألوان بنجاح');
    };

    const handleResetColors = () => {
        localStorage.removeItem('stageColors');
        setStageColors({});
        setHasSavedColors(false);
        showToast('✅ تم استعادة الألوان الافتراضية');
    };

    useEffect(() => {
        if (setCardConfig) setCardConfig(config);
    }, [config, setCardConfig]);

    // 1. خريطة ترقيم الحلقات حسب الترتيب باسم الحلقة (1، 2، 3 ...)
    const halaqaNumberMap = useMemo(() => {
        const map = new Map<number, number>();
        const sorted = [...halaqas].sort((a, b) => 
            (a.name || '').trim().localeCompare((b.name || '').trim(), 'ar', { numeric: true })
        );
        sorted.forEach((h, idx) => {
            map.set(h.id, idx + 1);
        });
        return map;
    }, [halaqas]);

    // 2. خريطة ترقيم حلقات السرد (إن وجدت)
    const sardHalaqaNumberMap = useMemo(() => {
        const map = new Map<number, number>();
        const sorted = [...sardHalaqas].sort((a, b) => 
            (a.name || '').trim().localeCompare((b.name || '').trim(), 'ar', { numeric: true })
        );
        sorted.forEach((sh, idx) => {
            map.set(sh.id, idx + 1);
        });
        return map;
    }, [sardHalaqas]);

    // 3. خريطة تسلسل الطلاب داخل كل حلقة (1، 2، 3 ...)
    const halaqaStudentSeqMap = useMemo(() => {
        const map = new Map<number, number>();
        const byHalaqa: Record<string, typeof students> = {};
        students.forEach(s => {
            const key = s.halaqaId ? `h_${s.halaqaId}` : (s.sardHalaqaId ? `s_${s.sardHalaqaId}` : 'none');
            if (!byHalaqa[key]) byHalaqa[key] = [];
            byHalaqa[key].push(s);
        });
        Object.values(byHalaqa).forEach(list => {
            list.sort((a, b) => (a.name || '').trim().localeCompare((b.name || '').trim(), 'ar', { numeric: true }));
            list.forEach((s, idx) => {
                map.set(s.id, idx + 1);
            });
        });
        return map;
    }, [students]);

    // مقارنة لترتيب البطاقات حسب الرقم المكتوب، ثم الترتيب الهجائي للاسم
    const compareCardItems = (a: CardTargetItem, b: CardTargetItem) => {
        // 1. الترتيب أولاً حسب الرقم المكتوب على البطاقة
        const numA = typeof a.stageIndex === 'number' ? a.stageIndex : parseInt(String(a.stageIndex), 10);
        const numB = typeof b.stageIndex === 'number' ? b.stageIndex : parseInt(String(b.stageIndex), 10);
        const isNumANaN = isNaN(numA);
        const isNumBNaN = isNaN(numB);

        if (!isNumANaN && !isNumBNaN) {
            if (numA !== numB) return numA - numB;
        } else if (!isNumANaN && isNumBNaN) {
            return -1;
        } else if (isNumANaN && !isNumBNaN) {
            return 1;
        } else {
            const cmpStr = String(a.stageIndex || '').localeCompare(String(b.stageIndex || ''), 'ar', { numeric: true });
            if (cmpStr !== 0) return cmpStr;
        }

        // 2. الترتيب ثانياً حسب الترتيب الهجائي للاسم
        return (a.name || '').trim().localeCompare((b.name || '').trim(), 'ar', { numeric: true });
    };

    const mapStudentsToCardTargets = (studentList: typeof students): CardTargetItem[] => {
        const result = [...studentList];
        // ترتيب الطلاب أولاً حسب اللون (المراحل المشتركة بنفس اللون معاً)، ثم حسب المرحلة الدراسية، ثم حسب الاسم الهجائي
        result.sort((a, b) => {
            const stageA = getStudentDisplayStage(a);
            const stageB = getStudentDisplayStage(b);

            const colorA = ((stageA && effectiveStageColors[stageA]) || '#059669').toUpperCase();
            const colorB = ((stageB && effectiveStageColors[stageB]) || '#059669').toUpperCase();

            if (colorA !== colorB) {
                return colorA.localeCompare(colorB);
            }

            if (stageA && stageB) {
                const weightA = getStageWeight(stageA);
                const weightB = getStageWeight(stageB);
                if (weightA !== weightB) return weightA - weightB;
                const stageCmp = stageA.localeCompare(stageB, 'ar', { numeric: true });
                if (stageCmp !== 0) return stageCmp;
            } else if (stageA && !stageB) {
                return -1;
            } else if (!stageA && stageB) {
                return 1;
            }

            return (a.name || '').trim().localeCompare((b.name || '').trim(), 'ar', { numeric: true });
        });

        let currentColor = '';
        let currentColorIndex = 1;
        
        const mappedStudents = result.map(s => {
            const stage = getStudentDisplayStage(s);
            const color = ((stage && effectiveStageColors[stage]) || '#059669').toUpperCase();
            
            let targetStageIndex: number | string = 1;

            if (studentNumberingMode === 'halaqa_number') {
                // الخيار 1: رقم الحلقة ، حسب الترتيب باسم الحلقة (الافتراضي)
                if (s.halaqaId && halaqaNumberMap.has(s.halaqaId)) {
                    targetStageIndex = halaqaNumberMap.get(s.halaqaId)!;
                } else if (s.sardHalaqaId && sardHalaqaNumberMap.has(s.sardHalaqaId)) {
                    targetStageIndex = sardHalaqaNumberMap.get(s.sardHalaqaId)!;
                } else {
                    targetStageIndex = '-';
                }
            } else if (studentNumberingMode === 'halaqa_sequence') {
                // الخيار 2: التسلسل لكل حلقة
                targetStageIndex = halaqaStudentSeqMap.get(s.id) || 1;
            } else {
                // الخيار 3: التسلسلي الرقمي لكل مرحلة دراسية
                if (color !== currentColor) {
                    currentColor = color;
                    currentColorIndex = 1;
                }
                targetStageIndex = currentColorIndex;
                currentColorIndex++;
            }

            return {
                id: s.id,
                studentNumber: s.studentNumber ?? '—',
                name: s.name,
                stage,
                stageIndex: targetStageIndex
            };
        });

        // ترتيب البطاقات حسب الرقم المكتوب، ثم الترتيب الهجائي
        mappedStudents.sort(compareCardItems);

        return mappedStudents;
    };

    const options = useMemo<CardTargetItem[]>(() => {
        if (activeTab === 'students') {
            let result = [...students];
            if (studentRoleFilter === 'ameer_only') {
                result = result.filter(s => isStudentAmeerOrDeputy(s.id));
            } else {
                if (studentRoleFilter === 'regular_only') {
                    result = result.filter(s => !isStudentAmeerOrDeputy(s.id));
                }
                const isAllStages = !selectedStage || selectedStage.length === 0 || selectedStage.includes('all') || selectedStage.includes('ALL') || (stages.length > 0 && selectedStage.length === stages.length);
                if (!isAllStages) {
                    result = result.filter(s => {
                        const stage = getStudentDisplayStage(s);
                        return stage && selectedStage.includes(stage);
                    });
                }
            }

            return mapStudentsToCardTargets(result);
        } else if (activeTab === 'teachers') {
            const mappedTeachers = users
                .filter(u => u.role === UserRole.TEACHER)
                .sort((a, b) => (a.name || '').trim().localeCompare((b.name || '').trim(), 'ar', { numeric: true }))
                .map((t, idx): CardTargetItem => ({ id: t.id, name: t.name, stage: null, stageIndex: idx + 1 }));
            mappedTeachers.sort(compareCardItems);
            return mappedTeachers;
        } else {
            const mappedExcel = excelData.map((e, idx): CardTargetItem => ({...e, stage: null, stageIndex: idx + 1}));
            mappedExcel.sort(compareCardItems);
            return mappedExcel;
        }
    }, [activeTab, students, users, excelData, selectedStage, stages.length, effectiveStageColors, studentNumberingMode, halaqaNumberMap, sardHalaqaNumberMap, halaqaStudentSeqMap, studentRoleFilter, ameerStudentIdsSet, deputyAmeerStudentIdsSet]);

    const activeTargets = useMemo<CardTargetItem[]>(() => {
        const hasSpecificSelection = selectedIds && selectedIds.length > 0 && !selectedIds.includes('ALL') && !selectedIds.includes('all');
        let list: CardTargetItem[] = options;
        if (hasSpecificSelection) {
            list = options.filter(o => selectedIds.includes(String(o.id)));
        }
        if (list.length === 1 && customSingleCardNumber.trim() !== '') {
            return [{
                ...list[0],
                stageIndex: customSingleCardNumber.trim()
            }];
        }
        return [...list].sort(compareCardItems);
    }, [options, selectedIds, customSingleCardNumber]);

    const totalCardsCount = useMemo(() => {
        return activeTargets.length;
    }, [activeTargets]);

    const safePreviewIndex = useMemo(() => {
        if (activeTargets.length === 0) return 0;
        return Math.min(previewIndex, activeTargets.length - 1);
    }, [previewIndex, activeTargets.length]);

    const estimatedTotalSheets = useMemo(() => {
        if (totalCardsCount === 0) return 0;
        if (exportMode === 'single') return totalCardsCount;
        return Math.ceil(totalCardsCount / Math.max(1, estimatedCardsPerPage));
    }, [totalCardsCount, exportMode, estimatedCardsPerPage]);

    const formatSheetsCount = (sheets: number, cards: number) => {
        if (cards === 0) return '0 ورقة';
        let sheetsLabel = '';
        if (sheets === 1) sheetsLabel = 'ورقة واحدة';
        else if (sheets === 2) sheetsLabel = 'ورقتان';
        else if (sheets >= 3 && sheets <= 10) sheetsLabel = `${sheets} أوراق`;
        else sheetsLabel = `${sheets} ورقة`;

        let cardsLabel = '';
        if (cards === 1) cardsLabel = 'بطاقة واحدة';
        else if (cards === 2) cardsLabel = 'بطاقتان';
        else if (cards >= 3 && cards <= 10) cardsLabel = `${cards} بطاقات`;
        else cardsLabel = `${cards} بطاقة`;

        return `${sheetsLabel} (${cardsLabel})`;
    };

    useEffect(() => {
        setSelectedIds([]);
        setTargetSearch('');
        setStageSearch('');
        setPreviewIndex(0);
        setCustomSingleCardNumber('');
    }, [activeTab, selectedStage]);

    useEffect(() => {
        setPreviewIndex(0);
        setCustomSingleCardNumber('');
    }, [selectedIds]);

    useEffect(() => {
        if (config.templateImage) return;
        
        const canvas = document.createElement('canvas');
        canvas.width = 1000;
        canvas.height = (config.height / config.width) * 1000;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        
        const currentTarget = activeTargets[safePreviewIndex];
        const stage = currentTarget?.stage;
        const baseColor = (stage && effectiveStageColors[stage]) || '#059669';
        
        let r = parseInt(baseColor.slice(1,3), 16) || 5;
        let g = parseInt(baseColor.slice(3,5), 16) || 150;
        let b = parseInt(baseColor.slice(5,7), 16) || 105;
        const darkerColor = "#" + Math.floor(r * 0.5).toString(16).padStart(2,'0') + Math.floor(g * 0.5).toString(16).padStart(2,'0') + Math.floor(b * 0.5).toString(16).padStart(2,'0');
        
        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        grad.addColorStop(0, baseColor);
        grad.addColorStop(1, darkerColor);
        
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // 1. Subtle Islamic geometric background (Rub el Hizb overlay)
        ctx.save();
        ctx.lineWidth = canvas.width * 0.003;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
        const starSize = canvas.width * 0.15;
        const drawStar = (x, y, size) => {
            ctx.save();
            ctx.translate(x, y);
            ctx.beginPath();
            ctx.rect(-size/2, -size/2, size, size);
            ctx.stroke();
            ctx.rotate(Math.PI / 4);
            ctx.beginPath();
            ctx.rect(-size/2, -size/2, size, size);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(0, 0, size * 0.35, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        };

        for(let i = -starSize; i < canvas.width + starSize; i += starSize * 1.4) {
            for(let j = -starSize; j < canvas.height + starSize; j += starSize * 1.4) {
                drawStar(i, j, starSize);
                drawStar(i + starSize*0.7, j + starSize*0.7, starSize * 0.5);
            }
        }
        ctx.restore();

        // 2. Elegant Arabesque Waves / Arches (Diagonal)
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(canvas.width, 0);
        ctx.lineTo(canvas.width, canvas.height * 0.4);
        ctx.bezierCurveTo(canvas.width * 0.7, canvas.height * 0.6, 
                          canvas.width * 0.4, canvas.height * 0.4, 
                          0, canvas.height * 0.8);
        ctx.lineTo(0, canvas.height);
        ctx.lineTo(canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(canvas.width, canvas.height * 0.2);
        ctx.bezierCurveTo(canvas.width * 0.8, canvas.height * 0.2, 
                          canvas.width * 0.5, canvas.height * 0.6, 
                          0, canvas.height * 0.4);
        ctx.lineTo(0, canvas.height);
        ctx.lineTo(canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(canvas.width * 0.8, 0);
        ctx.bezierCurveTo(canvas.width * 0.6, canvas.height * 0.3, 
                          canvas.width * 0.2, canvas.height * 0.1, 
                          0, canvas.height * 0.5);
        ctx.lineTo(0, 0);
        ctx.lineTo(canvas.width, 0);
        ctx.fillStyle = 'rgba(212, 175, 55, 0.06)';
        ctx.fill();
        ctx.restore();

        // 3. إضاءة إشعاعية قوية وناعمة في الزاوية العلوية اليمنى تتلاشى تدريجياً نحو وسط البطاقة
        ctx.save();
        const glowRadius1 = Math.hypot(canvas.width * 0.5, canvas.height * 0.5) * 1.25;
        const radialGlow1 = ctx.createRadialGradient(canvas.width, 0, 0, canvas.width, 0, glowRadius1);
        radialGlow1.addColorStop(0, 'rgba(255, 255, 255, 0.78)');     // إضاءة إشعاعية ساطعة في الزاوية العلوية اليمنى
        radialGlow1.addColorStop(0.12, 'rgba(255, 255, 255, 0.60)');
        radialGlow1.addColorStop(0.25, 'rgba(255, 255, 255, 0.42)');
        radialGlow1.addColorStop(0.42, 'rgba(255, 255, 255, 0.25)');
        radialGlow1.addColorStop(0.60, 'rgba(255, 255, 255, 0.13)');
        radialGlow1.addColorStop(0.78, 'rgba(255, 255, 255, 0.04)');  // حدود ناعمة جداً أثناء التلاشي باتجاه وسط البطاقة
        radialGlow1.addColorStop(0.92, 'rgba(255, 255, 255, 0.01)');
        radialGlow1.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');    // تلاشٍ كامل بانسيابية تامة
        ctx.fillStyle = radialGlow1;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // لمعان زجاجي خفيف متناسق
        const subtleShine1 = ctx.createLinearGradient(0, canvas.height, canvas.width, 0);
        subtleShine1.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
        subtleShine1.addColorStop(0.35, 'rgba(255, 255, 255, 0.0)');
        subtleShine1.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        ctx.fillStyle = subtleShine1;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        
        const borderWidth = canvas.width * 0.015;
        ctx.strokeStyle = '#D4AF37';
        ctx.lineWidth = borderWidth;
        ctx.strokeRect(borderWidth, borderWidth, canvas.width - borderWidth * 2, canvas.height - borderWidth * 2);
        
        ctx.lineWidth = borderWidth * 0.2;
        ctx.strokeRect(borderWidth * 1.5, borderWidth * 1.5, canvas.width - borderWidth * 3, canvas.height - borderWidth * 3);
        
        if (appLogo) {
            const logoSize = Math.min(canvas.width, canvas.height) * 0.35;
            const logoX = (canvas.width - logoSize) / 2;
            const logoY = canvas.height * 0.08;
            
            ctx.save();
            ctx.beginPath();
            ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(appLogo, logoX, logoY, logoSize, logoSize);
            ctx.restore();
            
            ctx.beginPath();
            ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
            ctx.strokeStyle = '#D4AF37';
            ctx.lineWidth = Math.max(2, logoSize * 0.03);
            ctx.stroke();
            
            ctx.font = `800 ${logoSize * 0.17}px Cairo, Alexandria, Tajawal, "IBM Plex Sans Arabic", sans-serif`;
            ctx.fillStyle = '#D4AF37';
            ctx.textAlign = 'center';
            ctx.fillText('✦ مشروع إعداد حافظ ✦', canvas.width / 2, logoY + logoSize + logoSize * 0.2);
        }

        if (config.showAwqafLogo !== false && awqafLogo) {
            drawAwqafLogoOnCanvas(
                ctx,
                canvas.width,
                canvas.height,
                awqafLogo,
                config.awqafLogoCorner || 'top-right',
                config.awqafLogoBadge || 'white',
                config.awqafLogoSize || 22
            );
        }

        // 6. Serial number in the top left corner
        if (currentTarget?.stageIndex !== undefined) {
            ctx.save();
            const radius = canvas.width * 0.055;
            const padding = canvas.width * 0.03;
            // Since direction is RTL, top-left is x = radius + padding. 
            // If awqafLogo is top-left, we might want to move this or it might overlap. The request explicitly said "الزاوية العلوي اليسرى".
            const x = radius + padding;
            const y = radius + padding;

            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
            ctx.fill();
            ctx.lineWidth = radius * 0.15;
            ctx.strokeStyle = '#D4AF37'; // Golden border
            ctx.stroke();

            const numStr = currentTarget.stageIndex.toString();
            const fontScale = numStr.length > 3 ? 0.55 : numStr.length > 2 ? 0.72 : 0.9;
            ctx.font = `bold ${radius * fontScale}px Arial, sans-serif`;
            const idCardBaseColor = (stage && effectiveStageColors[stage]) || config.nameColor || '#059669';
            ctx.fillStyle = getDarkToneFromBaseColor(idCardBaseColor);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(numStr, x, y + radius * 0.08);
            ctx.restore();
        }
        
        setDynamicPreviewUrl(canvas.toDataURL('image/jpeg', 0.9));
    }, [config.templateImage, config.width, config.height, activeTargets, safePreviewIndex, stageColors, effectiveStageColors, appLogo, awqafLogo, config.showAwqafLogo, config.awqafLogoCorner, config.awqafLogoBadge, config.awqafLogoSize, customSingleCardNumber]);

    const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                setConfig(p => ({...p, templateImage: event.target?.result as string}));
            };
            reader.readAsDataURL(file);
        }
    };

    const handleExcelUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = async (event) => {
                try {
                    const data = new Uint8Array(event.target?.result as ArrayBuffer);
                    const workbook = XLSX.read(data, { type: 'array' });
                    const firstSheetName = workbook.SheetNames[0];
                    const worksheet = workbook.Sheets[firstSheetName];
                    const json = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });
                    
                    const names: {id: string, name: string}[] = [];
                    for (let i = 0; i < json.length; i++) {
                        const row = json[i];
                        if (row && row.length > 0 && typeof row[0] === 'string') {
                            const name = row[0].trim();
                            if (name && name !== 'الاسم' && name !== 'Name') {
                                names.push({ id: `excel_${i}`, name });
                            }
                        }
                    }
                    
                    if (names.length > 0) {
                        setExcelData(names);
                        showToast(`✅ تم استيراد ${names.length} اسم بنجاح`);
                    } else {
                        showToast('⚠️ لم يتم العثور على أسماء في العمود الأول');
                    }
                } catch (error) {
                    console.error('Error parsing Excel:', error);
                    showToast('❌ حدث خطأ أثناء قراءة ملف الإكسل');
                }
            };
            reader.readAsArrayBuffer(file);
        }
    };

    const handlePdfGapsChange = (checked: boolean) => {
        setPdfGaps(checked);
        localStorage.setItem('cards_pdf_gaps', JSON.stringify(checked));
        localStorage.setItem('cards_pdf_gaps_user_set', 'true');
        setConfig(prev => ({ ...prev, pdfGaps: checked, pdfGapsExplicit: true }));
    };

    const saveAsDefault = () => {
        const configToSave = { ...config, pdfGaps, pdfGapsExplicit: true, studentNumberingMode };
        safeLocalStorage.setLargeJson(CARD_CONFIG_KEY, configToSave);
        safeLocalStorage.setItem('cards_pdf_gaps', JSON.stringify(pdfGaps));
        safeLocalStorage.setItem('cards_pdf_gaps_user_set', 'true');
        safeLocalStorage.setItem('cards_student_numbering_mode', studentNumberingMode);
        setHasSavedCardConfig(true);
        if (setCardConfig) {
            setCardConfig(configToSave);
            setTimeout(() => {
                if (syncSettingsToCloud) syncSettingsToCloud();
            }, 500);
        }
        showToast('✅ تم حفظ الإعدادات كافتراضية');
    };
    
    const resetCardConfigToDefault = () => {
        safeLocalStorage.removeLargeJson(CARD_CONFIG_KEY);
        safeLocalStorage.removeItem('cards_pdf_gaps');
        safeLocalStorage.removeItem('cards_pdf_gaps_user_set');
        safeLocalStorage.removeItem('cards_student_numbering_mode');
        setConfig(DEFAULT_CONFIG);
        setPdfGaps(false);
        setStudentNumberingMode('halaqa_number');
        setHasSavedCardConfig(false);
        if (setCardConfig) {
            setCardConfig(null);
            setTimeout(() => {
                if (syncSettingsToCloud) syncSettingsToCloud();
            }, 500);
        }
        showToast('✅ تم استعادة الإعدادات الافتراضية');
    };

    const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!imageRef.current) return;
        const rect = imageRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        const percentX = x / rect.width;
        const percentY = y / rect.height;
        
        setConfig(p => ({
            ...p,
            nameX: percentX * p.width,
            nameY: percentY * p.height
        }));
    };

    const generatePDF = async (customTargetsOverride?: CardTargetItem[] | React.MouseEvent) => {
        const targets = Array.isArray(customTargetsOverride) ? customTargetsOverride : activeTargets;

        if (targets.length === 0) {
            showToast('⚠️ لا يوجد أشخاص محددين لإصدار البطاقات لهم');
            return;
        }

        setIsGenerating(true);
        showToast('⏳ جاري إنشاء البطاقات، يرجى الانتظار...');

        setTimeout(async () => {
            try {
                await document.fonts.ready;
                
                const img = new Image();
                img.crossOrigin = "anonymous";
                if (config.templateImage) {
                    img.src = config.templateImage;
                    await new Promise((resolve) => {
                        img.onload = resolve;
                        img.onerror = resolve; 
                    });
                }

                let activeAwqafLogo = awqafLogo;
                if (!activeAwqafLogo && config.showAwqafLogo !== false) {
                    activeAwqafLogo = await new Promise<HTMLImageElement | null>((resolve) => {
                        const temp = new Image();
                        temp.crossOrigin = 'anonymous';
                        temp.src = '/awqaf_logo.png';
                        temp.onload = () => resolve(temp);
                        temp.onerror = () => resolve(null);
                    });
                }

                let cardWidthMM = config.width;
                let cardHeightMM = config.height;
                if (config.unit === 'cm') {
                    cardWidthMM = config.width * 10;
                    cardHeightMM = config.height * 10;
                } else if (config.unit === 'in') {
                    cardWidthMM = config.width * 25.4;
                    cardHeightMM = config.height * 25.4;
                }
                
                const canvas = document.createElement('canvas');
                canvas.width = cardWidthMM * 10;
                canvas.height = cardHeightMM * 10;
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Could not create canvas context');

                let docFormat: any = 'a4';
                let docWidth = 210;
                let docHeight = 297;
                if (exportMode === 'a3') {
                    docFormat = 'a3';
                    docWidth = 297;
                    docHeight = 420;
                } else if (exportMode === 'single') {
                    docFormat = [cardWidthMM, cardHeightMM] as any;
                    docWidth = cardWidthMM;
                    docHeight = cardHeightMM;
                } else if (exportMode === 'other') {
                    const dims = getOtherPaperDimensionsMM();
                    docWidth = dims.width;
                    docHeight = dims.height;
                    docFormat = [Math.min(dims.width, dims.height), Math.max(dims.width, dims.height)] as any;
                }

                const isLandscape = docWidth > docHeight;
                const pdf = new jsPDF({
                    orientation: isLandscape ? 'landscape' : 'portrait',
                    unit: 'mm',
                    format: docFormat
                });

                // Enforce Actual Size (100% scale) when printed directly from PDF readers
                pdf.viewerPreferences({ PrintScaling: 'None' }, true);

                docWidth = pdf.internal.pageSize.getWidth();
                docHeight = pdf.internal.pageSize.getHeight();

                const gap = pdfGaps ? 6 : 2;
                const marginX = 8; 
                const marginY = 5;
                const cols = Math.max(1, Math.floor((docWidth - marginX * 2 + gap) / (cardWidthMM + gap)));
                const rows = Math.max(1, Math.floor((docHeight - marginY * 2 + gap) / (cardHeightMM + gap)));
                const cardsPerPage = exportMode === 'single' ? 1 : cols * rows;

                const startX = (docWidth - (cols * cardWidthMM + (cols - 1) * gap)) / 2;
                const startY = (docHeight - (rows * cardHeightMM + (rows - 1) * gap)) / 2;

                for (let i = 0; i < targets.length; i++) {
                    const target = targets[i];
                    
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    
                    if (config.templateImage) {
                        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    } else {
                        const stage = target.stage;
                        const baseColor = (stage && effectiveStageColors[stage]) || '#059669';
                        
                        let r = parseInt(baseColor.slice(1,3), 16) || 5;
                        let g = parseInt(baseColor.slice(3,5), 16) || 150;
                        let b = parseInt(baseColor.slice(5,7), 16) || 105;
                        const darkerColor = "#" + Math.floor(r * 0.5).toString(16).padStart(2,'0') + Math.floor(g * 0.5).toString(16).padStart(2,'0') + Math.floor(b * 0.5).toString(16).padStart(2,'0');
                        
                        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
                        grad.addColorStop(0, baseColor);
                        grad.addColorStop(1, darkerColor);
                        
                        ctx.fillStyle = grad;
                        ctx.fillRect(0, 0, canvas.width, canvas.height);

// 1. Subtle Islamic geometric background (Rub el Hizb overlay)
                                        ctx.save();
                                        ctx.lineWidth = canvas.width * 0.003;
                                        ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
                                        const starSize = canvas.width * 0.15;
                                        const drawStar = (x, y, size) => {
                                            ctx.save();
                                            ctx.translate(x, y);
                                            ctx.beginPath();
                                            ctx.rect(-size/2, -size/2, size, size);
                                            ctx.stroke();
                                            ctx.rotate(Math.PI / 4);
                                            ctx.beginPath();
                                            ctx.rect(-size/2, -size/2, size, size);
                                            ctx.stroke();
                                            ctx.beginPath();
                                            ctx.arc(0, 0, size * 0.35, 0, Math.PI * 2);
                                            ctx.stroke();
                                            ctx.restore();
                                        };
                                
                                        for(let i = -starSize; i < canvas.width + starSize; i += starSize * 1.4) {
                                            for(let j = -starSize; j < canvas.height + starSize; j += starSize * 1.4) {
                                                drawStar(i, j, starSize);
                                                drawStar(i + starSize*0.7, j + starSize*0.7, starSize * 0.5);
                                            }
                                        }
                                        ctx.restore();
                                
                                        // 2. Elegant Arabesque Waves / Arches (Diagonal)
                                        ctx.save();
                                        ctx.beginPath();
                                        ctx.moveTo(canvas.width, 0);
                                        ctx.lineTo(canvas.width, canvas.height * 0.4);
                                        ctx.bezierCurveTo(canvas.width * 0.7, canvas.height * 0.6, 
                                                          canvas.width * 0.4, canvas.height * 0.4, 
                                                          0, canvas.height * 0.8);
                                        ctx.lineTo(0, canvas.height);
                                        ctx.lineTo(canvas.width, canvas.height);
                                        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
                                        ctx.fill();
                                
                                        ctx.beginPath();
                                        ctx.moveTo(canvas.width, canvas.height * 0.2);
                                        ctx.bezierCurveTo(canvas.width * 0.8, canvas.height * 0.2, 
                                                          canvas.width * 0.5, canvas.height * 0.6, 
                                                          0, canvas.height * 0.4);
                                        ctx.lineTo(0, canvas.height);
                                        ctx.lineTo(canvas.width, canvas.height);
                                        ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
                                        ctx.fill();
                                
                                        ctx.beginPath();
                                        ctx.moveTo(canvas.width * 0.8, 0);
                                        ctx.bezierCurveTo(canvas.width * 0.6, canvas.height * 0.3, 
                                                          canvas.width * 0.2, canvas.height * 0.1, 
                                                          0, canvas.height * 0.5);
                                        ctx.lineTo(0, 0);
                                        ctx.lineTo(canvas.width, 0);
                                        ctx.fillStyle = 'rgba(212, 175, 55, 0.06)';
                                        ctx.fill();
                                        ctx.restore();
                                
                                        // 3. إضاءة إشعاعية قوية وناعمة في الزاوية العلوية اليمنى تتلاشى تدريجياً نحو وسط البطاقة
                                        ctx.save();
                                        const glowRadius2 = Math.hypot(canvas.width * 0.5, canvas.height * 0.5) * 1.25;
                                        const radialGlow2 = ctx.createRadialGradient(canvas.width, 0, 0, canvas.width, 0, glowRadius2);
                                        radialGlow2.addColorStop(0, 'rgba(255, 255, 255, 0.78)');     // إضاءة إشعاعية ساطعة في الزاوية العلوية اليمنى
                                        radialGlow2.addColorStop(0.12, 'rgba(255, 255, 255, 0.60)');
                                        radialGlow2.addColorStop(0.25, 'rgba(255, 255, 255, 0.42)');
                                        radialGlow2.addColorStop(0.42, 'rgba(255, 255, 255, 0.25)');
                                        radialGlow2.addColorStop(0.60, 'rgba(255, 255, 255, 0.13)');
                                        radialGlow2.addColorStop(0.78, 'rgba(255, 255, 255, 0.04)');  // حدود ناعمة جداً أثناء التلاشي باتجاه وسط البطاقة
                                        radialGlow2.addColorStop(0.92, 'rgba(255, 255, 255, 0.01)');
                                        radialGlow2.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');    // تلاشٍ كامل بانسيابية تامة
                                        ctx.fillStyle = radialGlow2;
                                        ctx.fillRect(0, 0, canvas.width, canvas.height);

                                        // لمعان زجاجي خفيف متناسق
                                        const subtleShine2 = ctx.createLinearGradient(0, canvas.height, canvas.width, 0);
                                        subtleShine2.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
                                        subtleShine2.addColorStop(0.35, 'rgba(255, 255, 255, 0.0)');
                                        subtleShine2.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
                                        ctx.fillStyle = subtleShine2;
                                        ctx.fillRect(0, 0, canvas.width, canvas.height);
                                        ctx.restore();
                        
                        
                        const borderWidth = canvas.width * 0.015;
                        ctx.strokeStyle = '#D4AF37';
                        ctx.lineWidth = borderWidth;
                        ctx.strokeRect(borderWidth, borderWidth, canvas.width - borderWidth * 2, canvas.height - borderWidth * 2);
                        
                        ctx.lineWidth = borderWidth * 0.2;
                        ctx.strokeRect(borderWidth * 1.5, borderWidth * 1.5, canvas.width - borderWidth * 3, canvas.height - borderWidth * 3);
                        
                        if (appLogo) {
                            const logoSize = Math.min(canvas.width, canvas.height) * 0.35;
                            const logoX = (canvas.width - logoSize) / 2;
                            const logoY = canvas.height * 0.08;
                            
                            ctx.save();
                            ctx.beginPath();
                            ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
                            ctx.closePath();
                            ctx.clip();
                            ctx.drawImage(appLogo, logoX, logoY, logoSize, logoSize);
                            ctx.restore();
                            
                            ctx.beginPath();
                            ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
                            ctx.strokeStyle = '#D4AF37';
                            ctx.lineWidth = Math.max(2, logoSize * 0.03);
                            ctx.stroke();
                            
                            ctx.font = `800 ${logoSize * 0.17}px Cairo, Alexandria, Tajawal, "IBM Plex Sans Arabic", sans-serif`;
                            ctx.fillStyle = '#D4AF37';
                            ctx.textAlign = 'center';
                            ctx.fillText('✦ مشروع إعداد حافظ ✦', canvas.width / 2, logoY + logoSize + logoSize * 0.2);
                        }
                    }

                    if (config.showAwqafLogo !== false && activeAwqafLogo) {
                        drawAwqafLogoOnCanvas(
                            ctx,
                            canvas.width,
                            canvas.height,
                            activeAwqafLogo,
                            config.awqafLogoCorner || 'top-right',
                            config.awqafLogoBadge || 'white',
                            config.awqafLogoSize || 22
                        );
                    }

                    // 6. Serial number in the top left corner (for PDF export)
                    if (target?.stageIndex !== undefined) {
                        ctx.save();
                        const radius = canvas.width * 0.055;
                        const padding = canvas.width * 0.03;
                        const x = radius + padding;
                        const y = radius + padding;

                        ctx.beginPath();
                        ctx.arc(x, y, radius, 0, Math.PI * 2);
                        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
                        ctx.fill();
                        ctx.lineWidth = radius * 0.15;
                        ctx.strokeStyle = '#D4AF37'; // Golden border
                        ctx.stroke();

                        const numStr = target.stageIndex.toString();
                        const fontScale = numStr.length > 3 ? 0.55 : numStr.length > 2 ? 0.72 : 0.9;
                        ctx.font = `bold ${radius * fontScale}px Arial, sans-serif`;
                        const idCardBaseColor = (target.stage && effectiveStageColors[target.stage]) || config.nameColor || '#059669';
                        ctx.fillStyle = getDarkToneFromBaseColor(idCardBaseColor);
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(numStr, x, y + radius * 0.08);
                        ctx.restore();
                    }

                    let fontSizePx = config.nameFontSize * 3.5277;
                    
                    ctx.font = `${config.nameItalic ? 'italic ' : ''}${config.nameBold ? 'bold ' : ''}${fontSizePx}px ${config.nameFontFamily}`;
                    ctx.fillStyle = config.nameColor;
                    ctx.textAlign = config.nameAlign;
                    ctx.textBaseline = 'middle';
                    ctx.direction = 'rtl';

                    const x = (config.nameX / config.width) * canvas.width;
                    const y = (config.nameY / config.height) * canvas.height;
                    
                    const maxTextWidth = canvas.width * 0.85;

                    const measuredName = ctx.measureText(target.name);
                    if (measuredName.width > maxTextWidth && measuredName.width > 0) {
                        const scale = maxTextWidth / measuredName.width;
                        fontSizePx = Math.max(8, fontSizePx * scale);
                        ctx.font = `${config.nameItalic ? 'italic ' : ''}${config.nameBold ? 'bold ' : ''}${fontSizePx}px ${config.nameFontFamily}`;
                    }

                    ctx.fillText(target.name, x, y);

                    if (config.nameUnderline) {
                        const metrics = ctx.measureText(target.name);
                        const textWidth = Math.min(metrics.width, maxTextWidth);
                        const lineY = y + (fontSizePx * 0.4);
                        
                        ctx.beginPath();
                        ctx.strokeStyle = config.nameColor;
                        ctx.lineWidth = Math.max(1, fontSizePx * 0.05);
                        
                        let lineStartX = x;
                        if (config.nameAlign === 'center') {
                            lineStartX = x - (textWidth / 2);
                        } else if (config.nameAlign === 'left') {
                            lineStartX = x;
                        } else if (config.nameAlign === 'right') {
                            lineStartX = x - textWidth;
                        }
                        
                        ctx.moveTo(lineStartX, lineY);
                        ctx.lineTo(lineStartX + textWidth, lineY);
                        ctx.stroke();
                    }

                    const imgData = canvas.toDataURL('image/jpeg', 0.95);

                    if (exportMode === 'single') {
                        if (i > 0) pdf.addPage([cardWidthMM, cardHeightMM], cardWidthMM > cardHeightMM ? 'landscape' : 'portrait');
                        pdf.addImage(imgData, 'JPEG', 0, 0, cardWidthMM, cardHeightMM);
                    } else {
                        if (i > 0 && i % cardsPerPage === 0) {
                            pdf.addPage(docFormat, isLandscape ? 'landscape' : 'portrait');
                        }

                        const pageIndex = i % cardsPerPage;
                        const col = pageIndex % cols;
                        const row = Math.floor(pageIndex / cols);

                        // Start from right (RTL): 1st card in row is on right, 2nd is on left
                        const colRTL = cols - 1 - col;
                        const x = startX + colRTL * (cardWidthMM + gap);
                        const y = startY + row * (cardHeightMM + gap);

                        pdf.addImage(imgData, 'JPEG', x, y, cardWidthMM, cardHeightMM);
                        
                        // faint border for cutting
                        pdf.setDrawColor(210, 210, 210);
                        pdf.setLineWidth(0.1);
                        pdf.rect(x, y, cardWidthMM, cardHeightMM);
                    }
                }

                let exportModeLabel = 'مفردة';
                if (exportMode === 'a4') exportModeLabel = 'A4';
                else if (exportMode === 'a3') exportModeLabel = 'A3';
                else if (exportMode === 'other') {
                    exportModeLabel = selectedOtherPaper === 'custom' 
                        ? `custom_${Math.round(docWidth)}x${Math.round(docHeight)}mm` 
                        : selectedOtherPaper;
                }
                const dimLabel = `h${config.height}${config.unit}_w${config.width}${config.unit}`;
                pdf.save(`cards_${exportModeLabel}_${dimLabel}.pdf`);
                showToast('✅ تم إنشاء البطاقات بنجاح');
            } catch (error) {
                console.error('Error generating PDF:', error);
                showToast('❌ حدث خطأ أثناء إنشاء البطاقات');
            } finally {
                setIsGenerating(false);
            }
        }, 100);
    };

    const generateIdCardsHTML = async () => {
        const targets = activeTargets;
        if (targets.length === 0) {
            showToast('⚠️ لا يوجد أشخاص محددين لإصدار البطاقات لهم');
            return;
        }

        setIsGeneratingHtml(true);
        showToast('⏳ جاري تجهيز البطاقات بصيغة HTML التفاعلية...');

        setTimeout(async () => {
            try {
                await document.fonts.ready;

                const img = new Image();
                img.crossOrigin = "anonymous";
                if (config.templateImage) {
                    img.src = config.templateImage;
                    await new Promise((resolve) => {
                        img.onload = resolve;
                        img.onerror = resolve;
                    });
                }

                let activeAwqafLogo = awqafLogo;
                if (!activeAwqafLogo && config.showAwqafLogo !== false) {
                    activeAwqafLogo = await new Promise<HTMLImageElement | null>((resolve) => {
                        const temp = new Image();
                        temp.crossOrigin = 'anonymous';
                        temp.src = '/awqaf_logo.png';
                        temp.onload = () => resolve(temp);
                        temp.onerror = () => resolve(null);
                    });
                }

                let cardWidthMM = config.width;
                let cardHeightMM = config.height;
                if (config.unit === 'cm') {
                    cardWidthMM = config.width * 10;
                    cardHeightMM = config.height * 10;
                } else if (config.unit === 'in') {
                    cardWidthMM = config.width * 25.4;
                    cardHeightMM = config.height * 25.4;
                }

                const canvas = document.createElement('canvas');
                canvas.width = cardWidthMM * 10;
                canvas.height = cardHeightMM * 10;
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Could not create canvas context');

                const interactiveCards: InteractiveCardItem[] = [];

                for (let i = 0; i < targets.length; i++) {
                    const target = targets[i];
                    ctx.clearRect(0, 0, canvas.width, canvas.height);

                    if (config.templateImage) {
                        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    } else {
                        const stage = target.stage;
                        const baseColor = (stage && effectiveStageColors[stage]) || '#059669';

                        let r = parseInt(baseColor.slice(1,3), 16) || 5;
                        let g = parseInt(baseColor.slice(3,5), 16) || 150;
                        let b = parseInt(baseColor.slice(5,7), 16) || 105;
                        const darkerColor = "#" + Math.floor(r * 0.5).toString(16).padStart(2,'0') + Math.floor(g * 0.5).toString(16).padStart(2,'0') + Math.floor(b * 0.5).toString(16).padStart(2,'0');

                        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
                        grad.addColorStop(0, baseColor);
                        grad.addColorStop(1, darkerColor);
                        ctx.fillStyle = grad;
                        ctx.fillRect(0, 0, canvas.width, canvas.height);

                        ctx.save();
                        const radialGlow2 = ctx.createRadialGradient(canvas.width * 0.5, canvas.height * 0.45, 0, canvas.width * 0.5, canvas.height * 0.45, canvas.width * 0.7);
                        radialGlow2.addColorStop(0.0, 'rgba(255, 255, 255, 0.16)');
                        radialGlow2.addColorStop(0.6, 'rgba(255, 255, 255, 0.05)');
                        radialGlow2.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
                        ctx.fillStyle = radialGlow2;
                        ctx.fillRect(0, 0, canvas.width, canvas.height);
                        ctx.restore();

                        const borderWidth = canvas.width * 0.015;
                        ctx.strokeStyle = '#D4AF37';
                        ctx.lineWidth = borderWidth;
                        ctx.strokeRect(borderWidth, borderWidth, canvas.width - borderWidth * 2, canvas.height - borderWidth * 2);

                        ctx.lineWidth = borderWidth * 0.2;
                        ctx.strokeRect(borderWidth * 1.5, borderWidth * 1.5, canvas.width - borderWidth * 3, canvas.height - borderWidth * 3);

                        if (appLogo) {
                            const logoSize = Math.min(canvas.width, canvas.height) * 0.35;
                            const logoX = (canvas.width - logoSize) / 2;
                            const logoY = canvas.height * 0.08;

                            ctx.save();
                            ctx.beginPath();
                            ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
                            ctx.closePath();
                            ctx.clip();
                            ctx.drawImage(appLogo, logoX, logoY, logoSize, logoSize);
                            ctx.restore();

                            ctx.beginPath();
                            ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
                            ctx.strokeStyle = '#D4AF37';
                            ctx.lineWidth = Math.max(2, logoSize * 0.03);
                            ctx.stroke();

                            ctx.font = `800 ${logoSize * 0.17}px Cairo, Alexandria, Tajawal, "IBM Plex Sans Arabic", sans-serif`;
                            ctx.fillStyle = '#D4AF37';
                            ctx.textAlign = 'center';
                            ctx.fillText('✦ مشروع إعداد حافظ ✦', canvas.width / 2, logoY + logoSize + logoSize * 0.2);
                        }
                    }

                    if (config.showAwqafLogo !== false && activeAwqafLogo) {
                        drawAwqafLogoOnCanvas(
                            ctx,
                            canvas.width,
                            canvas.height,
                            activeAwqafLogo,
                            config.awqafLogoCorner || 'top-right',
                            config.awqafLogoBadge || 'white',
                            config.awqafLogoSize || 22
                        );
                    }

                    if (target?.stageIndex !== undefined) {
                        ctx.save();
                        const radius = canvas.width * 0.055;
                        const padding = canvas.width * 0.03;
                        const x = radius + padding;
                        const y = radius + padding;

                        ctx.beginPath();
                        ctx.arc(x, y, radius, 0, Math.PI * 2);
                        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
                        ctx.fill();
                        ctx.lineWidth = radius * 0.15;
                        ctx.strokeStyle = '#D4AF37';
                        ctx.stroke();

                        const numStr = target.stageIndex.toString();
                        const fontScale = numStr.length > 3 ? 0.55 : numStr.length > 2 ? 0.72 : 0.9;
                        ctx.font = `bold ${radius * fontScale}px Arial, sans-serif`;
                        const idCardBaseColor = (target.stage && effectiveStageColors[target.stage]) || config.nameColor || '#059669';
                        ctx.fillStyle = getDarkToneFromBaseColor(idCardBaseColor);
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(numStr, x, y + radius * 0.08);
                        ctx.restore();
                    }

                    let fontSizePx = config.nameFontSize * 3.5277;
                    ctx.font = `${config.nameItalic ? 'italic ' : ''}${config.nameBold ? 'bold ' : ''}${fontSizePx}px ${config.nameFontFamily}`;
                    ctx.fillStyle = config.nameColor;
                    ctx.textAlign = config.nameAlign;
                    ctx.textBaseline = 'middle';
                    ctx.direction = 'rtl';

                    const x = (config.nameX / config.width) * canvas.width;
                    const y = (config.nameY / config.height) * canvas.height;
                    const maxTextWidth = canvas.width * 0.85;

                    const measuredName = ctx.measureText(target.name);
                    if (measuredName.width > maxTextWidth && measuredName.width > 0) {
                        const scale = maxTextWidth / measuredName.width;
                        fontSizePx = Math.max(8, fontSizePx * scale);
                        ctx.font = `${config.nameItalic ? 'italic ' : ''}${config.nameBold ? 'bold ' : ''}${fontSizePx}px ${config.nameFontFamily}`;
                    }

                    ctx.fillText(target.name, x, y);

                    const imgData = canvas.toDataURL('image/jpeg', 0.88);

                    let studentHalaqa = '';
                    let studentTeacher = '';
                    let studentNames: string[] = [];
                    const roleStr = activeTab === 'students' ? 'طالب' : activeTab === 'teachers' ? 'معلم' : 'مخصص';

                    if (activeTab === 'students') {
                        studentNames = [target.name];
                        const sObj = students.find(s => s.id === target.id);
                        if (sObj) {
                            if (sObj.halaqaId) {
                                const h = halaqas.find(item => item.id === sObj.halaqaId);
                                if (h) {
                                    studentHalaqa = h.name;
                                    const t = users.find(u => Number(u.id) === Number(h.teacherId));
                                    if (t) studentTeacher = t.name;
                                }
                            } else if (sObj.sardHalaqaId) {
                                const sh = sardHalaqas.find(item => item.id === sObj.sardHalaqaId);
                                if (sh) {
                                    studentHalaqa = sh.name;
                                    const t = users.find(u => Number(u.id) === Number(sh.teacherId));
                                    if (t) studentTeacher = t.name;
                                }
                            }
                        }
                    } else if (activeTab === 'teachers') {
                        studentTeacher = target.name;
                        const teacherHalaqasList = halaqas.filter(h => Number(h.teacherId) === Number(target.id));
                        studentHalaqa = teacherHalaqasList.map(h => h.name).join('، ');
                        studentNames = students.filter(s => teacherHalaqasList.some(h => h.id === s.halaqaId)).map(s => s.name);
                    }

                    interactiveCards.push({
                        id: target.id,
                        title: `بطاقة ${roleStr}: ${target.name}`,
                        name: target.name,
                        role: roleStr,
                        studentNames: studentNames,
                        teacherName: studentTeacher,
                        halaqaName: studentHalaqa,
                        stage: target.stage || undefined,
                        number: target.stageIndex,
                        imageDataUrl: imgData,
                        aspectRatio: cardWidthMM / cardHeightMM
                    });
                }

                const prefix = activeTab === 'students' ? 'بطاقات_الطلاب' : activeTab === 'teachers' ? 'بطاقات_المعلمين' : 'البطاقات_التعريفية';
                const fileName = `${prefix}_HTML`;
                const reportTitle = `${prefix.replace(/_/g, ' ')} التفاعلية`;
                const subtitle = `بطاقات تفاعلية مع ميزة البحث بالطالب أو المعلم أو الحلقة (${interactiveCards.length} بطاقة)`;

                await shareInteractiveCardsHtml(
                    interactiveCards,
                    fileName,
                    reportTitle,
                    subtitle,
                    context?.hijriAdjustments || {}
                );
                showToast('✅ تم إنشاء وتجهيز ملف HTML التفاعلي للبطاقات بنجاح');
            } catch (error) {
                console.error('Error generating ID Cards HTML:', error);
                showToast('❌ حدث خطأ أثناء إنشاء ملف HTML للبطاقات');
            } finally {
                setIsGeneratingHtml(false);
            }
        }, 80);
    };


    const movePosition = (dx: number, dy: number) => {
        setConfig(prev => ({
            ...prev,
            nameX: Math.max(0, Math.min(prev.width, prev.nameX + dx)),
            nameY: Math.max(0, Math.min(prev.height, prev.nameY + dy))
        }));
    };

    const resetNamePosition = () => {
        setConfig(prev => ({
            ...prev,
            nameX: (DEFAULT_CONFIG.nameX / DEFAULT_CONFIG.width) * prev.width,
            nameY: (DEFAULT_CONFIG.nameY / DEFAULT_CONFIG.height) * prev.height,
            nameAlign: 'center'
        }));
        showToast('📍 تم استعادة موضع الاسم الافتراضي');
    };

    return (

        <div className="space-y-6">
            {/* Header & Main Sub-tabs (البطاقات التعريفية | بطاقات الحلقات) */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-emerald-50/50 dark:bg-gray-800/80 p-4 rounded-2xl border border-emerald-100 dark:border-gray-700">
                <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-emerald-600 text-white rounded-xl shadow-md">
                        <CreditCard className="w-6 h-6" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h3 className="text-xl font-bold text-gray-900 dark:text-gray-100">إصدار البطاقات</h3>
                            <span className="px-2.5 py-0.5 text-xs font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300 rounded-full border border-emerald-300 dark:border-emerald-700">خاصة بجامع عبري</span>
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">إصدار وتصميم البطاقات التعريفية للطلاب والمعلمين وبطاقات الحلقات الخاصة بمركز جامع عبري</p>
                    </div>
                </div>

                <div className="flex bg-white dark:bg-gray-700 p-1 rounded-xl shadow-xs border border-gray-200 dark:border-gray-600 w-full md:w-auto">
                    <button 
                        onClick={() => setMainTab('id_cards')}
                        className={`flex-1 md:flex-none px-5 py-2 rounded-lg font-bold text-xs transition-all flex items-center justify-center gap-2 ${mainTab === 'id_cards' ? 'bg-emerald-600 text-white shadow-sm' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-600'}`}
                    >
                        <CreditCard className="w-4 h-4" />
                        <span>البطاقات التعريفية (جامع عبري)</span>
                    </button>
                    <button 
                        onClick={() => setMainTab('halaqa_cards')}
                        className={`flex-1 md:flex-none px-5 py-2 rounded-lg font-bold text-xs transition-all flex items-center justify-center gap-2 ${mainTab === 'halaqa_cards' ? 'bg-emerald-600 text-white shadow-sm' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-600'}`}
                    >
                        <Users className="w-4 h-4" />
                        <span>بطاقات الحلقات (جامع عبري)</span>
                    </button>
                </div>
            </div>

            {/* TAB 1: ID CARDS (البطاقات التعريفية) */}
            {mainTab === 'id_cards' && (
                <div className="space-y-6">
                    <div className="flex justify-end">
                        <div className="flex bg-gray-100 dark:bg-gray-700 p-1 rounded-lg">
                            <button 
                                onClick={() => setActiveTab('students')}
                                className={`px-6 py-2 rounded-md font-bold text-xs transition-colors ${activeTab === 'students' ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600'}`}
                            >
                                الطلاب
                            </button>
                            <button 
                                onClick={() => setActiveTab('teachers')}
                                className={`px-6 py-2 rounded-md font-bold text-xs transition-colors ${activeTab === 'teachers' ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600'}`}
                            >
                                المعلمين
                            </button>
                            <button 
                                onClick={() => setActiveTab('excel')}
                                className={`px-6 py-2 rounded-md font-bold text-xs transition-colors ${activeTab === 'excel' ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600'}`}
                            >
                                من ملف إكسل
                            </button>
                        </div>
                    </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-1 space-y-6 bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700">
                    <div>
                        {activeTab === 'students' && (
                            <div className="mb-4 p-3.5 bg-gradient-to-br from-rose-50/90 via-amber-50/60 to-white dark:from-rose-950/30 dark:via-amber-950/20 dark:to-gray-800 border-2 border-amber-300/90 dark:border-amber-700/80 rounded-xl space-y-3 shadow-xs">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-base">👑</span>
                                        <div>
                                            <h5 className="text-xs font-black text-amber-950 dark:text-amber-200">
                                                بطاقات الأمير ونائب الأمير (لجميع الحلقات)
                                            </h5>
                                            <p className="text-[10px] text-amber-800/80 dark:text-amber-300/80 font-bold">
                                                لون مميز وموحد لجميع الحلقات مع إمكانية الفرز والطباعة المباشرة
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 bg-white dark:bg-gray-800 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-700 shadow-2xs">
                                        <button
                                            type="button"
                                            onClick={() => setShowAmeerColorPicker(true)}
                                            className="flex items-center gap-1.5 cursor-pointer group"
                                            title="تغيير اللون الموحد لبطاقات الأمير ونائب الأمير"
                                        >
                                            <span className="text-[10px] font-bold text-gray-700 dark:text-gray-300 group-hover:text-amber-800 dark:group-hover:text-amber-300 transition-colors">اللون الموحد:</span>
                                            <span
                                                className="w-5 h-5 rounded-full border border-gray-200 dark:border-gray-600 shadow-xs transition-transform group-hover:scale-110 active:scale-95 inline-block shrink-0"
                                                style={{ backgroundColor: effectiveStageColors[AMEER_STAGE_KEY] || DEFAULT_AMEER_CARD_COLOR }}
                                            />
                                        </button>
                                        {stageColors[AMEER_STAGE_KEY] && stageColors[AMEER_STAGE_KEY].toLowerCase() !== DEFAULT_AMEER_CARD_COLOR.toLowerCase() && (
                                            <button
                                                type="button"
                                                onClick={() => handleStageColorChange(AMEER_STAGE_KEY, null)}
                                                className="text-[9px] text-gray-400 hover:text-red-500 px-0.5 cursor-pointer"
                                                title="استعادة اللون الافتراضي"
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* أزرار الفرز والعرض */}
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setStudentRoleFilter('all');
                                            setSelectedIds([]);
                                            setPreviewIndex(0);
                                        }}
                                        className={`px-2.5 py-2 rounded-lg text-[11px] font-black border transition-all cursor-pointer flex items-center justify-center gap-1 ${
                                            studentRoleFilter === 'all'
                                                ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                                                : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-50'
                                        }`}
                                    >
                                        <span>جميع الطلاب ({students.length})</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setStudentRoleFilter('ameer_only');
                                            setSelectedStage([]);
                                            setSelectedIds([]);
                                            setPreviewIndex(0);
                                            showToast(`👑 تم فرز وعرض بطاقات الأمير ونائب الأمير فقط (${ameerAndDeputyStudentsCount} طالب)`);
                                        }}
                                        className={`px-2.5 py-2 rounded-lg text-[11px] font-black border transition-all cursor-pointer flex items-center justify-center gap-1 ${
                                            studentRoleFilter === 'ameer_only'
                                                ? 'bg-amber-600 text-white border-amber-700 shadow-xs ring-2 ring-amber-300'
                                                : 'bg-white dark:bg-gray-800 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700 hover:bg-amber-50'
                                        }`}
                                    >
                                        <span>👑 الأمير ونائبه ({ameerAndDeputyStudentsCount})</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setStudentRoleFilter('regular_only');
                                            setSelectedIds([]);
                                            setPreviewIndex(0);
                                            showToast('👥 تم فرز بقية الطلاب (بدون الأمير ونائب الأمير)');
                                        }}
                                        className={`px-2.5 py-2 rounded-lg text-[11px] font-black border transition-all cursor-pointer flex items-center justify-center gap-1 ${
                                            studentRoleFilter === 'regular_only'
                                                ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                                                : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-50'
                                        }`}
                                    >
                                        <span>بقية الطلاب ({Math.max(0, students.length - ameerAndDeputyStudentsCount)})</span>
                                    </button>
                                </div>

                                {/* زر الطباعة المباشرة لبطاقات الأمير ونائب الأمير */}
                                <button
                                    type="button"
                                    disabled={isGenerating || ameerAndDeputyStudentsCount === 0}
                                    onClick={() => {
                                        const ameerStudentsList = students.filter(s => isStudentAmeerOrDeputy(s.id));
                                        if (ameerStudentsList.length === 0) {
                                            showToast('⚠️ لم يتم تعيين أمير أو نائب أمير لأي حلقة حتى الآن');
                                            return;
                                        }
                                        setStudentRoleFilter('ameer_only');
                                        setSelectedStage([]);
                                        setSelectedIds([]);
                                        setPreviewIndex(0);
                                        const ameerTargets = mapStudentsToCardTargets(ameerStudentsList);
                                        generatePDF(ameerTargets);
                                    }}
                                    className="w-full py-2.5 px-3 rounded-xl font-black text-xs text-white shadow-sm transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                    style={{ backgroundColor: effectiveStageColors[AMEER_STAGE_KEY] || DEFAULT_AMEER_CARD_COLOR }}
                                    title="فرز وطباعة البطاقات التعريفية للأمير ونائب الأمير لجميع الحلقات مباشرة بصيغة PDF"
                                >
                                    <Printer className="w-4 h-4 shrink-0" />
                                    <span>طباعة بطاقات الأمير ونائب الأمير مباشرة ({ameerAndDeputyStudentsCount})</span>
                                </button>
                            </div>
                        )}
                        {activeTab === 'students' && stages.length > 0 && (
                            <div className="mb-4">
                                <FilterItem 
                                    id="stages" 
                                    title="تصفية وتمييز بالألوان حسب المرحلة الدراسية"
                                    options={stages.map(s => ({ id: s, name: stageStudentCounts[s] ? `${s} (${stageStudentCounts[s]} طالب)` : s }))}
                                    selectedValues={selectedStage}
                                    onSelect={setSelectedStage}
                                    search={stageSearch}
                                    setSearch={setStageSearch}
                                    openDropdown={openDropdown}
                                    setOpenDropdown={setOpenDropdown}
                                    showColorPicker={true}
                                    colorMap={effectiveStageColors}
                                    onColorChange={handleStageColorChange}
                                    onSaveColorsClick={handleSaveColors}
                                    hasSavedColors={hasSavedColors}
                                    onResetColorsClick={handleResetColors}
                                    defaultColorPickerValue="#059669"
                                />
                            </div>
                        )}
                        <FilterItem 
                            id="targets" 
                            title={activeTab === 'students' ? 'اختر الطلاب' : activeTab === 'teachers' ? 'اختر المعلمين' : 'اختر الأسماء من الإكسل'}
                            options={options}
                            selectedValues={selectedIds}
                            onSelect={setSelectedIds}
                            search={targetSearch}
                            setSearch={setTargetSearch}
                            openDropdown={openDropdown}
                            setOpenDropdown={setOpenDropdown}
                        />

                        {/* مؤشر حالة التصفية النشطة */}
                        {(studentRoleFilter !== 'all' || (selectedStage.length > 0 && selectedStage.length !== stages.length && !selectedStage.includes('all') && !selectedStage.includes('ALL')) || (selectedIds.length > 0 && !selectedIds.includes('ALL') && !selectedIds.includes('all') && selectedIds.length !== options.length)) && (
                            <div className="mt-3 p-2 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg flex items-center justify-between text-xs animate-fade-in">
                                <div className="flex items-center gap-1.5 text-green-800 dark:text-green-300 font-bold truncate">
                                    <span>🎯</span>
                                    <span>
                                        {studentRoleFilter === 'ameer_only'
                                            ? `فرز الأمير ونائب الأمير (${activeTargets.length} طالب)`
                                            : studentRoleFilter === 'regular_only'
                                            ? `فرز بقية الطلاب بدون الأمير ونائبه (${activeTargets.length} طالب)`
                                            : `تم تصفية ${activeTargets.length} ${activeTab === 'students' ? 'طالب' : activeTab === 'teachers' ? 'معلم' : 'سجل'}`}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setStudentRoleFilter('all');
                                        setSelectedIds([]);
                                        setSelectedStage([]);
                                        setPreviewIndex(0);
                                    }}
                                    className="text-[11px] text-red-600 dark:text-red-400 hover:underline font-bold shrink-0"
                                >
                                    إلغاء التصفية
                                </button>
                            </div>
                        )}

                        {/* خيار نظام ترقيم البطاقات التعريفية للطلاب */}
                        {activeTab === 'students' && (
                            <div className="mt-3.5 p-3.5 bg-gray-50/90 dark:bg-gray-750/70 border-2 border-emerald-300/60 dark:border-emerald-700/50 rounded-xl space-y-2.5 shadow-xs">
                                <div className="flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1.5 text-xs font-black text-gray-900 dark:text-gray-100">
                                        <Hash className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        <span>نظام ترقيم البطاقة:</span>
                                    </div>
                                    <span className="text-[10px] text-emerald-800 dark:text-emerald-200 font-black bg-emerald-100/90 dark:bg-emerald-900/60 px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700">
                                        {studentNumberingMode === 'halaqa_number' 
                                            ? 'رقم الحلقة' 
                                            : studentNumberingMode === 'halaqa_sequence' 
                                                ? 'التسلسل لكل حلقة' 
                                                : 'تسلسلي لكل مرحلة'}
                                    </span>
                                </div>
                                
                                <div className="grid grid-cols-1 gap-1.5">
                                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                                        studentNumberingMode === 'halaqa_number'
                                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 dark:border-emerald-500 shadow-xs ring-1 ring-emerald-500'
                                            : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/50'
                                    }`}>
                                        <input
                                            type="radio"
                                            name="studentNumberingMode"
                                            value="halaqa_number"
                                            checked={studentNumberingMode === 'halaqa_number'}
                                            onChange={() => handleNumberingModeChange('halaqa_number')}
                                            className="mt-0.5 text-emerald-600 focus:ring-emerald-500 shrink-0 cursor-pointer"
                                        />
                                        <div className="flex-1 min-w-0">
                                            <div className="text-xs font-black text-gray-900 dark:text-gray-100 flex items-center justify-between gap-1">
                                                <span>رقم الحلقة</span>
                                                <span className="text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-1.5 py-0.2 rounded shrink-0">الافتراضي</span>
                                            </div>
                                            <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug">
                                                حسب الترتيب باسم الحلقة (يكتب رقم الحلقة لكل طالب)
                                            </div>
                                        </div>
                                    </label>

                                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                                        studentNumberingMode === 'halaqa_sequence'
                                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 dark:border-emerald-500 shadow-xs ring-1 ring-emerald-500'
                                            : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/50'
                                    }`}>
                                        <input
                                            type="radio"
                                            name="studentNumberingMode"
                                            value="halaqa_sequence"
                                            checked={studentNumberingMode === 'halaqa_sequence'}
                                            onChange={() => handleNumberingModeChange('halaqa_sequence')}
                                            className="mt-0.5 text-emerald-600 focus:ring-emerald-500 shrink-0 cursor-pointer"
                                        />
                                        <div className="flex-1 min-w-0">
                                            <div className="text-xs font-black text-gray-900 dark:text-gray-100">
                                                التسلسل لكل حلقة
                                            </div>
                                            <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug">
                                                ترقيم تسلسلي يبدأ من 1 لطلاب كل حلقة
                                            </div>
                                        </div>
                                    </label>

                                    <label className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                                        studentNumberingMode === 'stage_sequence'
                                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 dark:border-emerald-500 shadow-xs ring-1 ring-emerald-500'
                                            : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/50'
                                    }`}>
                                        <input
                                            type="radio"
                                            name="studentNumberingMode"
                                            value="stage_sequence"
                                            checked={studentNumberingMode === 'stage_sequence'}
                                            onChange={() => handleNumberingModeChange('stage_sequence')}
                                            className="mt-0.5 text-emerald-600 focus:ring-emerald-500 shrink-0 cursor-pointer"
                                        />
                                        <div className="flex-1 min-w-0">
                                            <div className="text-xs font-black text-gray-900 dark:text-gray-100">
                                                التسلسلي الرقمي لكل مرحلة دراسية
                                            </div>
                                            <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug">
                                                ترقيم تسلسلي يبدأ من 1 لكل مرحلة دراسية / لون
                                            </div>
                                        </div>
                                    </label>
                                </div>
                            </div>
                        )}

                        {/* خيار كتابة رقم البطاقة يدوياً عند التصفية لطالب واحد فقط */}
                        {activeTargets.length === 1 && (
                            <div className="mt-3 p-3.5 bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-700/60 rounded-xl space-y-2.5 animate-fade-in shadow-xs">
                                <div className="flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1.5 text-xs font-black text-amber-950 dark:text-amber-200">
                                        <Hash className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                                        <span>رقم البطاقة (تخصيص يدوي):</span>
                                    </div>
                                    {customSingleCardNumber.trim() !== '' && (
                                        <button
                                            type="button"
                                            onClick={() => setCustomSingleCardNumber('')}
                                            className="text-[11px] text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-100 hover:underline font-bold shrink-0 flex items-center gap-0.5 cursor-pointer"
                                            title="الرجوع للرقم التلقائي"
                                        >
                                            <RotateCcw className="w-3 h-3 inline" />
                                            <span>تلقائي ({options.find(o => String(o.id) === String(activeTargets[0]?.id))?.stageIndex || 1})</span>
                                        </button>
                                    )}
                                </div>
                                <div className="relative flex items-center">
                                    <input
                                        type="text"
                                        value={customSingleCardNumber}
                                        onChange={(e) => setCustomSingleCardNumber(e.target.value)}
                                        placeholder={`الرقم التلقائي: ${options.find(o => String(o.id) === String(activeTargets[0]?.id))?.stageIndex || 1}`}
                                        className="w-full px-3 py-2 text-sm font-black text-gray-900 dark:text-gray-100 bg-white dark:bg-gray-800 border-2 border-amber-400 dark:border-amber-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 text-center placeholder:text-gray-400"
                                    />
                                    {customSingleCardNumber && (
                                        <button
                                            type="button"
                                            onClick={() => setCustomSingleCardNumber('')}
                                            className="absolute left-2.5 text-gray-400 hover:text-red-500 p-0.5 rounded-full cursor-pointer"
                                            title="مسح التخصيص"
                                        >
                                            ✕
                                        </button>
                                    )}
                                </div>
                                <p className="text-[10.5px] font-bold text-amber-800 dark:text-amber-300/90 leading-relaxed">
                                    💡 سيظهر هذا الرقم المخصص في زاوية البطاقة المطبوعة، وهو مناسب جداً عند طباعة بطاقة لطالب جديد بديل لطالب محذوف.
                                </p>
                            </div>
                        )}

                        {activeTab === 'excel' && (
                            <div className="mt-4">
                                <label className="cursor-pointer block w-full text-center bg-gray-50 dark:bg-gray-700 hover:bg-gray-100 dark:hover:bg-gray-600 border border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-300 px-4 py-2 rounded-lg font-bold transition-colors text-sm">
                                    رفع ملف إكسل (الأسماء في العمود الأول)
                                    <input type="file" accept=".xlsx,.xls" className="hidden" onChange={handleExcelUpload} />
                                </label>
                            </div>
                        )}
                    </div>
                    
                    <div className="pt-4 border-t border-gray-100 dark:border-gray-700 space-y-4">
                        <div className="flex gap-2">
                            {hasSavedCardConfig ? (
                                <button 
                                    onClick={resetCardConfigToDefault}
                                    className="flex-1 bg-red-50 dark:bg-red-900/20 hover:bg-red-100 dark:hover:bg-red-900/40 text-red-600 dark:text-red-400 px-4 py-2 rounded-lg font-bold text-sm transition-colors border border-red-100 dark:border-red-800"
                                >
                                    إلغاء حفظ التنسيق
                                </button>
                            ) : (
                                <button 
                                    onClick={saveAsDefault}
                                    className="flex-1 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 px-4 py-2 rounded-lg font-bold text-sm transition-colors"
                                >
                                    حفظ التنسيق
                                </button>
                            )}
                            <label className="flex-1 text-center cursor-pointer bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 text-blue-600 dark:text-blue-400 px-4 py-2 rounded-lg font-bold text-sm transition-colors border border-blue-100 dark:border-blue-800">
                                رفع قالب (اختياري)
                                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
                            </label>
                            {config.templateImage && (
                                <button
                                    onClick={() => setConfig(p => ({...p, templateImage: null}))}
                                    className="bg-red-50 text-red-600 hover:bg-red-100 px-3 rounded-lg font-bold transition-colors"
                                    title="إزالة القالب والعودة للافتراضي"
                                >
                                    ✕
                                </button>
                            )}
                        </div>
                        
                        <div className="bg-gray-50 dark:bg-gray-700/50 p-3 rounded-lg border border-gray-200 dark:border-gray-600 space-y-3">
                            <h4 className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-2">إعدادات الطباعة</h4>
                            <div className="flex items-center justify-between mb-3 bg-white dark:bg-gray-800 p-2 rounded-lg border border-gray-200 dark:border-gray-700">
                                <label className="flex items-center gap-2 cursor-pointer w-full">
                                    <div className="relative shrink-0">
                                        <input type="checkbox" className="sr-only" checked={pdfGaps} onChange={(e) => handlePdfGapsChange(e.target.checked)} />
                                        <div className={`block w-10 h-6 rounded-full transition-colors ${pdfGaps ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-600'}`}></div>
                                        <div className={`absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${pdfGaps ? 'transform translate-x-4' : ''}`}></div>
                                    </div>
                                    <div className="flex flex-col">
                                        <span className="text-xs font-bold text-gray-700 dark:text-gray-300">
                                            {pdfGaps ? 'مسافة تباعد واسعة بين البطاقات (6 مم)' : 'مسافة دقيقة لخط القص (2 مم)'}
                                        </span>
                                        <span className="text-[10px] text-gray-500 dark:text-gray-400">
                                            {pdfGaps ? 'فواصل 6 مم لقص البطاقات بالمقص بسهولة وراحة' : 'فواصل 2 مم لتقارب البطاقات واستيعاب أقصى عدد مع خط قص واضح'}
                                        </span>
                                    </div>
                                </label>
                            </div>
                            <div className="flex gap-2">
                                <label className="flex-1 cursor-pointer">
                                    <input type="radio" name="exportMode" className="peer hidden" checked={exportMode === 'a4'} onChange={() => setExportMode('a4')} />
                                    <div className="text-center p-2 rounded-lg border-2 border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-400 peer-checked:border-green-500 peer-checked:bg-green-50 dark:peer-checked:bg-green-900/20 peer-checked:text-green-700 dark:peer-checked:text-green-300 font-bold text-xs transition-all">
                                        تجميع في A4
                                    </div>
                                </label>
                                <label className="flex-1 cursor-pointer">
                                    <input type="radio" name="exportMode" className="peer hidden" checked={exportMode === 'a3'} onChange={() => setExportMode('a3')} />
                                    <div className="text-center p-2 rounded-lg border-2 border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-400 peer-checked:border-green-500 peer-checked:bg-green-50 dark:peer-checked:bg-green-900/20 peer-checked:text-green-700 dark:peer-checked:text-green-300 font-bold text-xs transition-all">
                                        تجميع في A3
                                    </div>
                                </label>
                                <label className="flex-1 cursor-pointer">
                                    <input type="radio" name="exportMode" className="peer hidden" checked={exportMode === 'single'} onChange={() => setExportMode('single')} />
                                    <div className="text-center p-2 rounded-lg border-2 border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-400 peer-checked:border-green-500 peer-checked:bg-green-50 dark:peer-checked:bg-green-900/20 peer-checked:text-green-700 dark:peer-checked:text-green-300 font-bold text-xs transition-all">
                                        كل بطاقة في صفحة
                                    </div>
                                </label>
                            </div>

                            {/* زر وقائمة أحجام الورق الأخرى والمطابع */}
                            <div className="relative" ref={otherPaperDropdownRef}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (exportMode !== 'other') {
                                            setExportMode('other');
                                            setIsOtherPaperDropdownOpen(true);
                                        } else {
                                            setIsOtherPaperDropdownOpen(prev => !prev);
                                        }
                                    }}
                                    className={`w-full p-2.5 rounded-lg border-2 flex items-center justify-between text-xs font-bold transition-all shadow-sm ${
                                        exportMode === 'other'
                                            ? 'border-green-500 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300'
                                            : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-300'
                                    }`}
                                >
                                    <div className="flex items-center gap-2 truncate text-right">
                                        <span className="p-1 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 shrink-0">
                                            🖨️
                                        </span>
                                        <div className="truncate">
                                            <div className="truncate">
                                                {exportMode === 'other' ? (
                                                    <span>حجم مخصص: <strong className="text-green-800 dark:text-green-200">{currentOtherPaper.name}</strong></span>
                                                ) : (
                                                    'أحجام ورق أخرى ومقاسات المطابع...'
                                                )}
                                            </div>
                                            {exportMode === 'other' && currentOtherPaper.id !== 'custom' && (
                                                <div className="text-[10px] font-normal text-gray-500 dark:text-gray-400 truncate">
                                                    {currentOtherPaper.widthMM / 10} × {currentOtherPaper.heightMM / 10} سم • {currentOtherPaper.notes}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        {exportMode === 'other' && (
                                            <span className="text-[10px] bg-green-200 dark:bg-green-800 text-green-800 dark:text-green-200 px-1.5 py-0.5 rounded font-bold">
                                                مفعّل
                                            </span>
                                        )}
                                        <svg className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${isOtherPaperDropdownOpen ? 'transform rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                        </svg>
                                    </div>
                                </button>

                                {/* القائمة المنسدلة للأحجام */}
                                {isOtherPaperDropdownOpen && (
                                    <div className="absolute z-50 left-0 right-0 mt-1 bg-white dark:bg-gray-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 max-h-80 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700 text-xs">
                                        {/* مقاسات المطابع الكبيرة */}
                                        <div className="p-2">
                                            <div className="px-2 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                                                <span>🏭</span>
                                                <span>مقاسات المطابع الكبيرة والفرخ التجاري</span>
                                            </div>
                                            <div className="space-y-1 mt-1">
                                                {OTHER_PAPER_PRESETS.filter(p => p.category === 'press').map(preset => (
                                                    <button
                                                        key={preset.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedOtherPaper(preset.id);
                                                            setExportMode('other');
                                                            setIsOtherPaperDropdownOpen(false);
                                                        }}
                                                        className={`w-full text-right p-2 rounded-lg transition-colors flex items-center justify-between ${
                                                            exportMode === 'other' && selectedOtherPaper === preset.id
                                                                ? 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 font-bold border border-green-300 dark:border-green-700'
                                                                : 'hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300'
                                                        }`}
                                                    >
                                                        <div>
                                                            <div className="font-bold">{preset.name}</div>
                                                            <div className="text-[10px] text-gray-500 dark:text-gray-400">{preset.notes}</div>
                                                        </div>
                                                        {exportMode === 'other' && selectedOtherPaper === preset.id && (
                                                            <span className="text-green-600 dark:text-green-400 font-bold text-sm">✓</span>
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* مقاسات معيارية إضافية */}
                                        <div className="p-2">
                                            <div className="px-2 py-1 text-[11px] font-bold text-blue-700 dark:text-blue-400 flex items-center gap-1.5">
                                                <span>📄</span>
                                                <span>مقاسات معيارية إضافية</span>
                                            </div>
                                            <div className="space-y-1 mt-1">
                                                {OTHER_PAPER_PRESETS.filter(p => p.category === 'standard').map(preset => (
                                                    <button
                                                        key={preset.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedOtherPaper(preset.id);
                                                            setExportMode('other');
                                                            setIsOtherPaperDropdownOpen(false);
                                                        }}
                                                        className={`w-full text-right p-2 rounded-lg transition-colors flex items-center justify-between ${
                                                            exportMode === 'other' && selectedOtherPaper === preset.id
                                                                ? 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 font-bold border border-green-300 dark:border-green-700'
                                                                : 'hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300'
                                                        }`}
                                                    >
                                                        <div>
                                                            <div className="font-bold">{preset.name}</div>
                                                            <div className="text-[10px] text-gray-500 dark:text-gray-400">{preset.notes}</div>
                                                        </div>
                                                        {exportMode === 'other' && selectedOtherPaper === preset.id && (
                                                            <span className="text-green-600 dark:text-green-400 font-bold text-sm">✓</span>
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* نهاية القائمة المنسدلة: خيار مخصص يدوي */}
                                        <div className="p-2 bg-gray-50/70 dark:bg-gray-700/30">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedOtherPaper('custom');
                                                    setExportMode('other');
                                                    setIsOtherPaperDropdownOpen(false);
                                                }}
                                                className={`w-full text-right p-2.5 rounded-lg transition-colors flex items-center justify-between ${
                                                    exportMode === 'other' && selectedOtherPaper === 'custom'
                                                        ? 'bg-green-100 dark:bg-green-900/50 text-green-900 dark:text-green-100 font-bold border border-green-400 dark:border-green-600'
                                                        : 'bg-white dark:bg-gray-700 hover:bg-gray-100 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 border border-dashed border-gray-300 dark:border-gray-500'
                                                }`}
                                            >
                                                <div className="flex items-center gap-2">
                                                    <span className="text-base">✍️</span>
                                                    <div>
                                                        <div className="font-bold text-green-800 dark:text-green-300">أخرى: حجم الورق يدوياً (الطول والعرض)</div>
                                                        <div className="text-[10px] text-gray-500 dark:text-gray-400">إدخال مقاس الورقة المخصص وتحديد الوحدة</div>
                                                    </div>
                                                </div>
                                                {exportMode === 'other' && selectedOtherPaper === 'custom' && (
                                                    <span className="text-green-600 dark:text-green-400 font-bold text-sm">✓</span>
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* لوحة إدخال الحجم يدوياً عند اختيار أخرى */}
                            {exportMode === 'other' && selectedOtherPaper === 'custom' && (
                                <div className="p-3 bg-white dark:bg-gray-800 rounded-lg border border-green-300 dark:border-green-700 space-y-2.5 shadow-sm">
                                    <div className="flex items-center justify-between text-xs font-bold text-green-800 dark:text-green-300 border-b border-gray-100 dark:border-gray-700 pb-1.5">
                                        <span className="flex items-center gap-1.5">
                                            <span>📐</span>
                                            <span>تحديد حجم الورقة يدوياً</span>
                                        </span>
                                        <span className="text-[10px] bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300 px-2 py-0.5 rounded font-bold">
                                            مخصص
                                        </span>
                                    </div>
                                    
                                    <div className="grid grid-cols-3 gap-2">
                                        <div>
                                            <label className="block text-[10px] font-bold text-gray-600 dark:text-gray-400 mb-1">
                                                العرض:
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                step="0.1"
                                                value={safeNumberVal(customPaperWidth, '')}
                                                onChange={e => setCustomPaperWidth(Math.max(1, parseSafeNumber(e.target.value, 1)))}
                                                onFocus={e => e.target.select()}
                                                className="w-full p-1.5 text-xs border rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white font-bold"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold text-gray-600 dark:text-gray-400 mb-1">
                                                الطول (الارتفاع):
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                step="0.1"
                                                value={safeNumberVal(customPaperHeight, '')}
                                                onChange={e => setCustomPaperHeight(Math.max(1, parseSafeNumber(e.target.value, 1)))}
                                                onFocus={e => e.target.select()}
                                                className="w-full p-1.5 text-xs border rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white font-bold"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold text-gray-600 dark:text-gray-400 mb-1">
                                                الوحدة:
                                            </label>
                                            <select
                                                value={customPaperUnit}
                                                onChange={e => setCustomPaperUnit(e.target.value as 'cm' | 'mm' | 'in')}
                                                className="w-full p-1.5 text-xs border rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white font-bold cursor-pointer"
                                            >
                                                <option value="cm">سم (cm)</option>
                                                <option value="mm">مم (mm)</option>
                                                <option value="in">بوصة (in)</option>
                                            </select>
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between pt-1 text-[11px]">
                                        <span className="font-bold text-gray-600 dark:text-gray-400">اتجاه الورقة:</span>
                                        <div className="flex bg-gray-100 dark:bg-gray-700 p-0.5 rounded-md">
                                            <button
                                                type="button"
                                                onClick={() => setCustomPaperOrientation('portrait')}
                                                className={`px-2.5 py-1 rounded text-[10px] font-bold transition-all ${
                                                    customPaperOrientation === 'portrait'
                                                        ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm'
                                                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
                                                }`}
                                            >
                                                طولي (عمودي)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setCustomPaperOrientation('landscape')}
                                                className={`px-2.5 py-1 rounded text-[10px] font-bold transition-all ${
                                                    customPaperOrientation === 'landscape'
                                                        ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm'
                                                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
                                                }`}
                                            >
                                                عرضي (أفقي)
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* اتجاه الورقة لأحجام المطابع الجاهزة */}
                            {exportMode === 'other' && selectedOtherPaper !== 'custom' && (
                                <div className="p-2.5 bg-white dark:bg-gray-800 rounded-lg border border-green-200 dark:border-green-800 flex items-center justify-between text-[11px] shadow-sm">
                                    <div className="text-gray-600 dark:text-gray-300">
                                        <span className="font-bold text-green-800 dark:text-green-300 ml-1">الاتجاه:</span>
                                        {customPaperOrientation === 'portrait' ? 'طولي (عمودي)' : 'عرضي (أفقي)'}
                                    </div>
                                    <div className="flex bg-gray-100 dark:bg-gray-700 p-0.5 rounded-md">
                                        <button
                                            type="button"
                                            onClick={() => setCustomPaperOrientation('portrait')}
                                            className={`px-2.5 py-1 rounded text-[10px] font-bold transition-all ${
                                                customPaperOrientation === 'portrait'
                                                    ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm'
                                                    : 'text-gray-600 dark:text-gray-400'
                                            }`}
                                        >
                                            عمودي
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setCustomPaperOrientation('landscape')}
                                            className={`px-2.5 py-1 rounded text-[10px] font-bold transition-all ${
                                                customPaperOrientation === 'landscape'
                                                    ? 'bg-white dark:bg-gray-600 text-green-700 dark:text-green-300 shadow-sm'
                                                    : 'text-gray-600 dark:text-gray-400'
                                            }`}
                                        >
                                            أفقي
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* سعة الورقة التقديرية */}
                            <div className="text-[11px] text-gray-600 dark:text-gray-400 bg-white dark:bg-gray-800 p-2 rounded-md border border-gray-200 dark:border-gray-700 flex items-center justify-between">
                                <span>السعة التقديرية للورقة:</span>
                                <span className="font-bold text-green-700 dark:text-green-300">
                                    {exportMode === 'single' ? 'بطاقة واحدة لكل صفحة' : `~ ${estimatedCardsPerPage} بطاقة / ورقة`}
                                </span>
                            </div>

                            {/* عدد الأوراق */}
                            <div className="text-[11px] text-gray-600 dark:text-gray-400 bg-white dark:bg-gray-800 p-2 rounded-md border border-gray-200 dark:border-gray-700 flex items-center justify-between">
                                <span>عدد الأوراق:</span>
                                <span className="font-bold text-blue-700 dark:text-blue-300">
                                    {formatSheetsCount(estimatedTotalSheets, totalCardsCount)}
                                </span>
                            </div>

                            {/* تنبيه دقة المقاس الفعلي 100% */}
                            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 rounded-xl p-2.5 text-emerald-900 dark:text-emerald-200 shadow-2xs">
                                <div className="flex items-center gap-1.5 font-bold text-xs mb-1">
                                    <span className="text-sm">📐</span>
                                    <span>المقاس الفعلي 100% في الواقع:</span>
                                    <span className="bg-emerald-600 text-white text-[9px] px-1.5 py-0.5 rounded-full font-bold">مضبوط برمجياً</span>
                                </div>
                                <p className="text-[10px] leading-relaxed text-emerald-800 dark:text-emerald-300">
                                    ملف الـ PDF مبرمج لمنع التصغير (<code className="font-mono text-[9px] bg-emerald-100 dark:bg-emerald-900/60 px-1 py-0.5 rounded">PrintScaling: None</code>).
                                    عند الطباعة من الملف مباشرة، تأكد من اختيار <strong>«الحجم الفعلي / Actual Size» أو 100%</strong> وتجنب «ملاءمة / Fit» لضمان خروج البطاقة بنفس المقاس المحدد بالمليمتر تماماً.
                                </p>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button 
                                type="button"
                                onClick={generatePDF}
                                disabled={isGenerating || isGeneratingHtml || activeTargets.length === 0}
                                className="w-full bg-green-600 text-white px-4 py-3 rounded-xl font-bold hover:bg-green-700 active:scale-[0.98] transition-all shadow-sm flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer"
                            >
                                {isGenerating ? (
                                    <>
                                        <svg className="animate-spin h-5 w-5 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                        <span>جاري الإصدار...</span>
                                    </>
                                ) : (
                                    <>
                                        <Printer className="w-5 h-5 shrink-0" />
                                        <span>إصدار البطاقات (PDF)</span>
                                    </>
                                )}
                            </button>

                            <button 
                                type="button"
                                onClick={generateIdCardsHTML}
                                disabled={isGenerating || isGeneratingHtml || activeTargets.length === 0}
                                className="w-full bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 text-white px-4 py-3 rounded-xl font-bold active:scale-[0.98] transition-all shadow-sm flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer"
                                title="تصدير البطاقات بصيغة HTML تفاعلية مع ميزة البحث بالطالب أو المعلم أو الحلقة"
                            >
                                {isGeneratingHtml ? (
                                    <>
                                        <svg className="animate-spin h-5 w-5 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                        <span>جاري التصدير...</span>
                                    </>
                                ) : (
                                    <>
                                        <Globe className="w-5 h-5 shrink-0" />
                                        <span>تصدير البطاقات (HTML)</span>
                                    </>
                                )}
                            </button>
                        </div>
                        
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
                            <button 
                                type="button"
                                onClick={exportPdfList}
                                disabled={isGeneratingList || activeTargets.length === 0}
                                className="w-full bg-white dark:bg-gray-700 text-green-700 dark:text-green-300 border border-green-600 dark:border-green-500 px-3 py-2.5 rounded-xl font-bold hover:bg-green-50 dark:hover:bg-gray-600 active:scale-[0.98] transition-all shadow-sm flex items-center justify-center gap-1.5 disabled:opacity-70 text-xs sm:text-sm cursor-pointer"
                                title="تصدير قائمة الأسماء بصيغة PDF للطباعة"
                            >
                                {isGeneratingList ? (
                                    <>
                                        <svg className="animate-spin h-4 w-4 text-green-700 dark:text-green-300" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                        <span>جاري التصدير...</span>
                                    </>
                                ) : (
                                    <>
                                        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                        <span>قائمة الأسماء (PDF)</span>
                                    </>
                                )}
                            </button>

                            <button 
                                type="button"
                                onClick={exportHtmlList}
                                disabled={activeTargets.length === 0}
                                className="w-full bg-teal-600 hover:bg-teal-700 text-white px-3 py-2.5 rounded-xl font-bold active:scale-[0.98] transition-all shadow-sm flex items-center justify-center gap-1.5 disabled:opacity-70 text-xs sm:text-sm cursor-pointer"
                                title="تصدير ومشاركة قائمة الأسماء كملف HTML تفاعلي مع إمكانية البحث الفوري والتصفية"
                            >
                                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <circle cx="12" cy="12" r="10"></circle>
                                    <line x1="2" y1="12" x2="22" y2="12"></line>
                                    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
                                </svg>
                                <span>قائمة الأسماء (HTML)</span>
                            </button>
                        </div>
                    </div>
                </div>

                <div className="lg:col-span-2 space-y-6">
                    <div className="bg-white dark:bg-gray-800 p-3.5 sm:p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700">
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 sm:gap-4 mb-3">
                            <h4 className="font-bold text-sm sm:text-base text-gray-700 dark:text-gray-300">أبعاد الطباعة</h4>
                            <div className="flex items-center gap-1.5 sm:gap-4">
                                <div className="flex items-center gap-1 sm:gap-2">
                                    <label className="text-[10px] sm:text-xs font-bold text-gray-600 dark:text-gray-400">العرض:</label>
                                    <input type="number" value={safeNumberVal(config.width, config.unit === 'cm' ? 8.5 : 85)} onChange={e => setConfig(p => ({...p, width: parseSafeNumber(e.target.value, config.unit === 'cm' ? 8.5 : 85)}))} onFocus={e => e.target.select()} className="w-12 sm:w-16 p-1 text-[10px] sm:text-xs border rounded dark:bg-gray-700 dark:border-gray-600 dark:text-white" />
                                </div>
                                <div className="flex items-center gap-1 sm:gap-2">
                                    <label className="text-[10px] sm:text-xs font-bold text-gray-600 dark:text-gray-400">الطول:</label>
                                    <input type="number" value={safeNumberVal(config.height, config.unit === 'cm' ? 5.4 : 54)} onChange={e => setConfig(p => ({...p, height: parseSafeNumber(e.target.value, config.unit === 'cm' ? 5.4 : 54)}))} onFocus={e => e.target.select()} className="w-12 sm:w-16 p-1 text-[10px] sm:text-xs border rounded dark:bg-gray-700 dark:border-gray-600 dark:text-white" />
                                </div>
                                <div className="flex items-center gap-1 sm:gap-2">
                                    <label className="text-[10px] sm:text-xs font-bold text-gray-600 dark:text-gray-400">الوحدة:</label>
                                    <select value={config.unit} onChange={e => handleCardUnitChange(e.target.value as any)} className="p-1 text-[10px] sm:text-xs border rounded dark:bg-gray-700 dark:border-gray-600 dark:text-white font-bold">
                                        <option value="mm">مم</option>
                                        <option value="cm">سم</option>
                                        <option value="in">بوصة</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                        {/* مقاسات جاهزة لبطاقة الهوية والطلاب */}
                        <div className="mb-4 bg-gray-50 dark:bg-gray-700/40 p-2.5 rounded-lg border border-gray-200 dark:border-gray-600">
                            <label className="text-[11px] font-bold text-gray-700 dark:text-gray-300 block mb-1.5">
                                📐 مقاسات شائعة جاهزة للتعيين المباشر:
                            </label>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                {CARD_SIZE_PRESETS.map(preset => {
                                    const active = isCardPresetActive(preset);
                                    return (
                                        <button
                                            key={preset.id}
                                            type="button"
                                            onClick={() => {
                                                setConfig(p => ({
                                                    ...p,
                                                    width: preset.width,
                                                    height: preset.height,
                                                    unit: preset.unit
                                                }));
                                                showToast(`📐 تم ضبط مقاس البطاقة على ${preset.name} (${preset.width} × ${preset.height} مم)`);
                                            }}
                                            className={`p-1.5 rounded-lg text-center border transition-all text-xs font-bold ${
                                                active 
                                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs' 
                                                    : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700'
                                            }`}
                                        >
                                            <span className="block text-[11px] font-bold">{preset.name}</span>
                                            <span className={`block text-[9px] ${active ? 'text-emerald-100' : 'text-gray-500 dark:text-gray-400'}`}>{preset.label}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="mb-4 flex flex-wrap gap-4 items-center bg-gray-50 dark:bg-gray-700/50 p-3 rounded-lg border border-gray-200 dark:border-gray-600">
                            <span className="text-sm font-bold text-gray-600 dark:text-gray-400 ml-2">تنسيق الاسم:</span>
                            
                            <div className="flex items-center gap-2 border-r pr-4 dark:border-gray-600">
                                <label className="text-xs font-bold text-gray-500 dark:text-gray-400">الخط:</label>
                                <select value={config.nameFontFamily} onChange={e => setConfig(p => ({...p, nameFontFamily: e.target.value}))} className="p-1 text-xs border rounded dark:bg-gray-700 dark:border-gray-600 dark:text-white font-bold">
                                    <option value="'Cairo', sans-serif">كايرو (حديث)</option>
                                    <option value="'Alexandria', sans-serif">الإسكندرية (هندسي)</option>
                                    <option value="'Tajawal', sans-serif">تجوال (أنيق)</option>
                                    <option value="'IBM Plex Sans Arabic', sans-serif">IBM Plex العربي</option>
                                    <option value="'Amiri', serif">أميري (تقليدي)</option>
                                    <option value="Arial, sans-serif">Arial</option>
                                </select>
                            </div>

                            <div className="flex items-center gap-2 border-r pr-4 dark:border-gray-600">
                                <label className="text-xs font-bold text-gray-500 dark:text-gray-400">الحجم:</label>
                                <input type="number" value={safeNumberVal(config.nameFontSize, 18)} onChange={e => setConfig(p => ({...p, nameFontSize: parseSafeNumber(e.target.value, 18)}))} onFocus={e => e.target.select()} className="w-14 p-1 text-xs border rounded dark:bg-gray-700 dark:border-gray-600 dark:text-white" />
                            </div>

                            <div className="flex items-center gap-2 border-r pr-4 dark:border-gray-600">
                                <label className="text-xs font-bold text-gray-500 dark:text-gray-400">اللون:</label>
                                <button onClick={() => setShowNameColorPicker(true)} className="w-6 h-6 rounded-full border border-gray-300 shadow-sm cursor-pointer focus:outline-none" style={{ backgroundColor: config.nameColor }} title="تغيير لون الخط" />
                            </div>

                            <div className="flex items-center gap-1 border-r pr-4 dark:border-gray-600">
                                <button onClick={() => setConfig(p => ({...p, nameBold: !p.nameBold}))} className={`p-1.5 rounded ${config.nameBold ? 'bg-gray-300 dark:bg-gray-600' : 'hover:bg-gray-200 dark:hover:bg-gray-700'}`} title="عريض"><span className="font-bold text-gray-700 dark:text-gray-300">B</span></button>
                                <button onClick={() => setConfig(p => ({...p, nameItalic: !p.nameItalic}))} className={`p-1.5 rounded ${config.nameItalic ? 'bg-gray-300 dark:bg-gray-600' : 'hover:bg-gray-200 dark:hover:bg-gray-700'}`} title="مائل"><span className="italic text-gray-700 dark:text-gray-300">I</span></button>
                                <button onClick={() => setConfig(p => ({...p, nameUnderline: !p.nameUnderline}))} className={`p-1.5 rounded ${config.nameUnderline ? 'bg-gray-300 dark:bg-gray-600' : 'hover:bg-gray-200 dark:hover:bg-gray-700'}`} title="تسطير"><span className="underline text-gray-700 dark:text-gray-300">U</span></button>
                            </div>
                            
                            <div className="flex items-center gap-1 border-r pr-4 dark:border-gray-600">
                                <button onClick={() => setConfig(p => ({...p, nameAlign: 'right'}))} className={`p-1.5 rounded ${config.nameAlign === 'right' ? 'bg-gray-300 dark:bg-gray-600' : 'hover:bg-gray-200 dark:hover:bg-gray-700'}`}><svg className="w-4 h-4 text-gray-700 dark:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg></button>
                                <button onClick={() => setConfig(p => ({...p, nameAlign: 'center'}))} className={`p-1.5 rounded ${config.nameAlign === 'center' ? 'bg-gray-300 dark:bg-gray-600' : 'hover:bg-gray-200 dark:hover:bg-gray-700'}`}><svg className="w-4 h-4 text-gray-700 dark:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h8m-8 6h16" /></svg></button>
                                <button onClick={() => setConfig(p => ({...p, nameAlign: 'left'}))} className={`p-1.5 rounded ${config.nameAlign === 'left' ? 'bg-gray-300 dark:bg-gray-600' : 'hover:bg-gray-200 dark:hover:bg-gray-700'}`}><svg className="w-4 h-4 text-gray-700 dark:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M12 12h8m-8 6h16" /></svg></button>
                            </div>
                            <div className="flex items-center gap-2 border-r pr-4 dark:border-gray-600">
                                <label className="text-xs font-bold text-gray-500 dark:text-gray-400 ml-1">الموضع:</label>
                                <div className="grid grid-cols-3 gap-0.5">
                                    <div />
                                    <button onClick={() => movePosition(0, -0.5)} className="w-6 h-6 bg-gray-200 dark:bg-gray-600 rounded flex items-center justify-center hover:bg-gray-300 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 text-xs font-bold transition-colors" title="أعلى">↑</button>
                                    <div />
                                    <button onClick={() => movePosition(0.5, 0)} className="w-6 h-6 bg-gray-200 dark:bg-gray-600 rounded flex items-center justify-center hover:bg-gray-300 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 text-xs font-bold transition-colors" title="يمين">→</button>
                                    <button onClick={() => movePosition(0, 0.5)} className="w-6 h-6 bg-gray-200 dark:bg-gray-600 rounded flex items-center justify-center hover:bg-gray-300 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 text-xs font-bold transition-colors" title="أسفل">↓</button>
                                    <button onClick={() => movePosition(-0.5, 0)} className="w-6 h-6 bg-gray-200 dark:bg-gray-600 rounded flex items-center justify-center hover:bg-gray-300 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 text-xs font-bold transition-colors" title="يسار">←</button>
                                </div>
                                <button
                                    type="button"
                                    onClick={resetNamePosition}
                                    className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 dark:bg-gray-700 hover:bg-amber-100 dark:hover:bg-gray-600 text-amber-900 dark:text-amber-300 rounded border border-amber-200 dark:border-gray-600 text-[11px] font-bold transition-all shadow-2xs hover:shadow-xs active:scale-95 shrink-0"
                                    title="استعادة موضع الاسم الافتراضي في المنتصف"
                                >
                                    <RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                    <span>استعادة الافتراضي</span>
                                </button>
                            </div>
                        </div>

                        {/* قسم شعار إدارة الأوقاف */}
                        <div className="mb-4 bg-gradient-to-l from-amber-50/70 to-emerald-50/60 dark:from-gray-700/60 dark:to-gray-700/40 p-3 rounded-lg border border-amber-200/80 dark:border-gray-600">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5">
                                    <div className="w-8 h-8 rounded-lg bg-white dark:bg-gray-800 p-1 border border-amber-300 dark:border-gray-500 flex items-center justify-center shadow-xs shrink-0">
                                        <img src="/awqaf_logo.png" alt="شعار الأوقاف" className="w-full h-auto object-contain" />
                                    </div>
                                    <div>
                                        <span className="text-xs font-bold text-gray-800 dark:text-gray-200">شعار إدارة الأوقاف على زاوية البطاقة</span>
                                        <span className="block text-[10px] text-gray-500 dark:text-gray-400">الشعار الرسمي معتمد في زاوية البطاقة التعريفية</span>
                                    </div>
                                </div>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input 
                                        type="checkbox" 
                                        checked={config.showAwqafLogo !== false} 
                                        onChange={(e) => setConfig(p => ({ ...p, showAwqafLogo: e.target.checked }))} 
                                        className="w-4 h-4 text-emerald-600 rounded cursor-pointer accent-emerald-600"
                                    />
                                    <span className="text-xs font-bold text-gray-700 dark:text-gray-300">إظهار الشعار</span>
                                </label>
                            </div>

                            {config.showAwqafLogo !== false && (
                                <div className="mt-2.5 pt-2 border-t border-amber-200/60 dark:border-gray-600/70 flex items-center gap-3">
                                    <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300 shrink-0">حجم الشعار:</label>
                                    <div className="flex items-center gap-1.5 flex-1">
                                        <button 
                                            type="button" 
                                            onClick={() => setConfig(p => ({ ...p, awqafLogoSize: 18 }))}
                                            className={`flex-1 py-1 px-1 rounded text-[11px] font-bold transition-colors ${(config.awqafLogoSize || 22) === 18 ? 'bg-emerald-600 text-white shadow-xs' : 'bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50'}`}
                                        >
                                            صغير
                                        </button>
                                        <button 
                                            type="button" 
                                            onClick={() => setConfig(p => ({ ...p, awqafLogoSize: 22 }))}
                                            className={`flex-1 py-1 px-1 rounded text-[11px] font-bold transition-colors ${(config.awqafLogoSize || 22) === 22 ? 'bg-emerald-600 text-white shadow-xs' : 'bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50'}`}
                                        >
                                            متوسط
                                        </button>
                                        <button 
                                            type="button" 
                                            onClick={() => setConfig(p => ({ ...p, awqafLogoSize: 28 }))}
                                            className={`flex-1 py-1 px-1 rounded text-[11px] font-bold transition-colors ${(config.awqafLogoSize || 22) === 28 ? 'bg-emerald-600 text-white shadow-xs' : 'bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50'}`}
                                        >
                                            كبير
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="relative w-full bg-gray-100 border-2 border-dashed border-gray-300 rounded-lg overflow-hidden cursor-crosshair" style={{ aspectRatio: `${config.width}/${config.height}`, containerType: 'inline-size' }} onClick={handleImageClick}>
                            <img ref={imageRef} src={config.templateImage || dynamicPreviewUrl || undefined} alt="Template" className="w-full h-full object-fill pointer-events-none" />
                            
                            {/* شعار إدارة الأوقاف على زاوية المعاينة عند وجود قالب مخصص (بدون إطار وبخلفية شفافة تماماً) */}
                            {config.templateImage && config.showAwqafLogo !== false && (
                                <div 
                                    className="absolute pointer-events-none z-10 flex items-center justify-center"
                                    style={{
                                        width: `${config.awqafLogoSize || 22}%`,
                                        ...(config.awqafLogoCorner === 'top-left' ? { top: '5%', left: '3.5%' } :
                                            config.awqafLogoCorner === 'bottom-right' ? { bottom: '5%', right: '3.5%' } :
                                            config.awqafLogoCorner === 'bottom-left' ? { bottom: '5%', left: '3.5%' } :
                                            { top: '5%', right: '3.5%' })
                                    }}
                                >
                                    <img src="/awqaf_logo.png" alt="شعار إدارة الأوقاف" className="w-full h-auto object-contain pointer-events-none" />
                                </div>
                            )}
                            
                            <div 
                                className="absolute pointer-events-none z-10 ring-1 ring-red-500/50"
                                style={{
                                    top: `${(config.nameY / config.height) * 100}%`,
                                    ...(config.nameAlign === 'right' ? { right: `${((config.width - config.nameX) / config.width) * 100}%`, transform: 'translateY(-50%)' } : 
                                         config.nameAlign === 'left' ? { left: `${(config.nameX / config.width) * 100}%`, transform: 'translateY(-50%)' } : 
                                         { left: `${(config.nameX / config.width) * 100}%`, transform: 'translate(-50%, -50%)' }),
                                    color: config.nameColor,
                                    fontSize: (() => {
                                        const nameText = activeTargets.length > 0 ? activeTargets[safePreviewIndex]?.name || '' : 'الاسم للتجربة';
                                        const scale = nameText.length > 22 ? Math.max(0.65, 22 / nameText.length) : 1;
                                        const baseSize = config.nameFontSize * scale * 0.35277;
                                        const totalWidthMm = config.unit === 'cm' ? config.width * 10 : config.unit === 'in' ? config.width * 25.4 : config.width;
                                        return `${(baseSize / totalWidthMm) * 100}cqw`;
                                    })(),
                                    lineHeight: 1,
                                    whiteSpace: 'nowrap',
                                    maxWidth: '85%',
                                    fontFamily: config.nameFontFamily,
                                    fontWeight: config.nameBold ? 'bold' : 'normal',
                                    fontStyle: config.nameItalic ? 'italic' : 'normal',
                                    direction: 'rtl'
                                }}
                            >
                                {activeTargets.length > 0 ? activeTargets[safePreviewIndex]?.name : 'الاسم للتجربة'}
                                
                                {config.nameUnderline && (
                                    <div 
                                        className="absolute bottom-[-20%] h-[10%] bg-current" 
                                        style={{ 
                                            width: '100%',
                                            ...(config.nameAlign === 'right' ? { right: 0 } : 
                                                 config.nameAlign === 'left' ? { left: 0 } : 
                                                 { left: '50%', transform: 'translateX(-50%)' })
                                        }} 
                                    />
                                )}
                            </div>
                            <div className="absolute w-2 h-2 bg-red-500 rounded-full" style={{
                                    top: `${(config.nameY / config.height) * 100}%`,
                                    ...(config.nameAlign === 'right' ? { right: `${((config.width - config.nameX) / config.width) * 100}%`, transform: 'translate(50%, -50%)' } : 
                                         config.nameAlign === 'left' ? { left: `${(config.nameX / config.width) * 100}%`, transform: 'translate(-50%, -50%)' } : 
                                         { left: `${(config.nameX / config.width) * 100}%`, transform: 'translate(-50%, -50%)' })
                            }}></div>
                        </div>
                        
                        <div className="mt-4 flex justify-between items-center bg-gray-50 dark:bg-gray-700 p-2 rounded-lg border border-gray-100 dark:border-gray-600">
                            <button 
                                onClick={() => setPreviewIndex(p => Math.max(0, p - 1))}
                                disabled={safePreviewIndex === 0 || activeTargets.length === 0}
                                className="p-2 text-gray-500 hover:text-green-600 disabled:opacity-50"
                            >
                                السابق
                            </button>
                            <span className="text-sm font-bold text-gray-700 dark:text-gray-300">
                                معاينة: {activeTargets.length > 0 ? safePreviewIndex + 1 : 0} / {activeTargets.length}
                                {activeTargets.length === 1 && activeTargets[0]?.stageIndex !== undefined && (
                                    <span className="text-xs text-amber-700 dark:text-amber-300 font-black mr-2 bg-amber-100 dark:bg-amber-900/40 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-700">
                                        (رقم البطاقة: {activeTargets[0].stageIndex})
                                    </span>
                                )}
                            </span>
                            <button 
                                onClick={() => setPreviewIndex(p => Math.min(activeTargets.length - 1, p + 1))}
                                disabled={safePreviewIndex >= activeTargets.length - 1 || activeTargets.length === 0}
                                className="p-2 text-gray-500 hover:text-green-600 disabled:opacity-50"
                            >
                                التالي
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
        )}

            {/* TAB 2: HALAQA CARDS (بطاقات الحلقات) */}
            {mainTab === 'halaqa_cards' && (
                <div className="space-y-6">
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        {/* Left Column: Filters & Export Controls */}
                        <div className="lg:col-span-1 space-y-6 bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700">
                            {/* خيارات نوع محتوى بطاقة الحلقة (رقم فقط أو رقم مع أسماء الطلاب) */}
                            <div className="p-3.5 bg-gradient-to-br from-emerald-50/90 via-teal-50/40 to-emerald-50/80 dark:from-gray-700/80 dark:via-gray-800 dark:to-gray-700/80 rounded-2xl border-2 border-emerald-300 dark:border-gray-600 shadow-sm space-y-3">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                                        <h4 className="text-xs font-black text-emerald-950 dark:text-emerald-200">
                                            محتوى وتنسيق بطاقة الحلقة:
                                        </h4>
                                    </div>
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-200/80 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 border border-emerald-400/60">
                                        {halaqaCardMode === 'with_students' ? 'الرقم + أسماء الطلاب' : 'رقم الحلقة فقط'}
                                    </span>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                    {/* الخيار 1: رقم الحلقة فقط */}
                                    <button
                                        type="button"
                                        onClick={() => handleHalaqaCardModeChange('number_only')}
                                        className={`p-2.5 rounded-xl border-2 text-right transition-all flex flex-col gap-1 cursor-pointer relative ${
                                            halaqaCardMode === 'number_only'
                                                ? 'border-emerald-600 bg-white dark:bg-gray-800 text-emerald-950 dark:text-emerald-200 ring-2 ring-emerald-300 shadow-sm'
                                                : 'border-gray-200 dark:border-gray-600 bg-white/60 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 hover:bg-white hover:border-gray-300'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between w-full">
                                            <span className="text-xs font-black">رقم الحلقة فقط</span>
                                            <span className="text-sm">🔢</span>
                                        </div>
                                        <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight">
                                            رقم الحلقة بحجم كبير في منتصف دائرة البطاقة (النمط الكلاسيكي)
                                        </p>
                                        {halaqaCardMode === 'number_only' && (
                                            <div className="absolute top-1 left-1 w-2 h-2 rounded-full bg-emerald-500"></div>
                                        )}
                                    </button>

                                    {/* الخيار 2: رقم الحلقة وأسماء الطلاب */}
                                    <button
                                        type="button"
                                        onClick={() => handleHalaqaCardModeChange('with_students')}
                                        className={`p-2.5 rounded-xl border-2 text-right transition-all flex flex-col gap-1 cursor-pointer relative ${
                                            halaqaCardMode === 'with_students'
                                                ? 'border-emerald-600 bg-white dark:bg-gray-800 text-emerald-950 dark:text-emerald-200 ring-2 ring-emerald-300 shadow-sm'
                                                : 'border-gray-200 dark:border-gray-600 bg-white/60 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 hover:bg-white hover:border-gray-300'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between w-full">
                                            <span className="text-xs font-black text-emerald-800 dark:text-emerald-300">الرقم + أسماء الطلاب</span>
                                            <span className="text-sm">📋</span>
                                        </div>
                                        <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight">
                                            رقم الحلقة كعنوان في الأعلى مع قائمة الطلاب عمودياً (اسم واحد لكل صف بحجم كبير وواضح)
                                        </p>
                                        {halaqaCardMode === 'with_students' && (
                                            <div className="absolute top-1 left-1 w-2 h-2 rounded-full bg-emerald-500"></div>
                                        )}
                                    </button>
                                </div>

                                {/* خيارات فرعية لقائمة أسماء الطلاب: إضافة عمودي الحفظ القديم والجديد، وإبقاء تمييز الأمير ونائبه عند عدم تفعيل العمودين */}
                                {halaqaCardMode === 'with_students' && (
                                    <div className="mt-2.5 space-y-2.5 animate-fade-in">
                                        {/* 1. خيار إضافة عمودي الحفظ القديم والحفظ الجديد */}
                                        <div className="p-3 bg-emerald-50/90 dark:bg-gray-700/70 border border-emerald-200 dark:border-gray-600 rounded-xl transition-all shadow-2xs space-y-2.5">
                                            <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                                                <div className="flex items-start gap-2 min-w-0">
                                                    <span className="text-base mt-0.5 shrink-0">📊</span>
                                                    <div className="flex flex-col min-w-0">
                                                        <span className="text-xs font-bold text-gray-800 dark:text-gray-100 leading-snug">
                                                            إضافة عمودي الحفظ القديم والحفظ الجديد
                                                        </span>
                                                        <span className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight mt-0.5">
                                                            {showMemColumns
                                                                ? 'مفعّل: إضافة عمود للحفظ القديم وعمود للحفظ الجديد بجانب أسماء الطلاب'
                                                                : 'معطّل: عرض أسماء الطلاب فقط بدون أعمدة إضافية'}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div className="relative shrink-0">
                                                    <input
                                                        type="checkbox"
                                                        className="sr-only"
                                                        checked={showMemColumns}
                                                        onChange={(e) => handleToggleShowMemColumns(e.target.checked)}
                                                    />
                                                    <div className={`block w-10 h-5 rounded-full transition-colors ${showMemColumns ? 'bg-emerald-600' : 'bg-gray-300 dark:bg-gray-600'}`}></div>
                                                    <div className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform duration-200 shadow-xs ${showMemColumns ? 'transform translate-x-5' : ''}`}></div>
                                                </div>
                                            </label>

                                            {/* محتوى العمودين عند التفعيل: فارغين للتسجيل اليدوي أو معبأين بالبيانات */}
                                            {showMemColumns && (
                                                <div className="pt-2 border-t border-emerald-200/80 dark:border-gray-600 space-y-1.5">
                                                    <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200 block">
                                                        محتوى عمودي الحفظ القديم والحفظ الجديد:
                                                    </span>
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleMemColumnsModeChange('empty')}
                                                            className={`p-2.5 rounded-xl border-2 text-right transition-all flex flex-col gap-0.5 cursor-pointer ${
                                                                memColumnsMode === 'empty'
                                                                    ? 'border-emerald-600 bg-white dark:bg-gray-800 text-emerald-950 dark:text-emerald-200 shadow-xs'
                                                                    : 'border-gray-200 dark:border-gray-600 bg-white/60 dark:bg-gray-800/40 text-gray-600 dark:text-gray-300 hover:bg-white'
                                                            }`}
                                                        >
                                                            <div className="flex items-center justify-between gap-1">
                                                                <span className="text-[11px] font-black">حقول فارغة</span>
                                                                <span className="text-xs">✍️</span>
                                                            </div>
                                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight">
                                                                لتسجيل البيانات يدوياً بعد الطباعة
                                                            </span>
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => handleMemColumnsModeChange('filled')}
                                                            className={`p-2.5 rounded-xl border-2 text-right transition-all flex flex-col gap-0.5 cursor-pointer ${
                                                                memColumnsMode === 'filled'
                                                                    ? 'border-emerald-600 bg-white dark:bg-gray-800 text-emerald-950 dark:text-emerald-200 shadow-xs'
                                                                    : 'border-gray-200 dark:border-gray-600 bg-white/60 dark:bg-gray-800/40 text-gray-600 dark:text-gray-300 hover:bg-white'
                                                            }`}
                                                        >
                                                            <div className="flex items-center justify-between gap-1">
                                                                <span className="text-[11px] font-black">معبأة بالبيانات</span>
                                                                <span className="text-xs">📖</span>
                                                            </div>
                                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight">
                                                                بالصفحات والأجزاء المكتملة تلقائياً
                                                            </span>
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* 2. خيار تمييز الأمير ونائبه (يظهر عند طباعة القوائم بدون عمودي الحفظ القديم والحفظ الجديد) */}
                                        {!showMemColumns && (
                                            <div className="p-3 bg-amber-50/80 dark:bg-gray-700/60 border border-amber-200 dark:border-gray-600 rounded-xl transition-all shadow-2xs">
                                                <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                                                    <div className="flex items-start gap-2 min-w-0">
                                                        <span className="text-base mt-0.5 shrink-0">👑</span>
                                                        <div className="flex flex-col min-w-0">
                                                            <span className="text-xs font-bold text-gray-800 dark:text-gray-100 flex flex-wrap items-center gap-1.5">
                                                                <span>تمييز اسم أمير الحلقة ونائبه</span>
                                                                <span className="text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 px-1.5 py-0.2 rounded font-normal">
                                                                    الافتراضي
                                                                </span>
                                                            </span>
                                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 leading-tight mt-0.5">
                                                                {highlightAmeer
                                                                    ? 'مفعّل: يظهر أمير الحلقة ونائبه بلون مُميّز وشارة خاصة'
                                                                    : 'معطّل: يظهر اسم أمير الحلقة ونائبه كبقية الطلاب بدون أي تمييز'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="relative shrink-0">
                                                        <input
                                                            type="checkbox"
                                                            className="sr-only"
                                                            checked={highlightAmeer}
                                                            onChange={(e) => handleToggleHighlightAmeer(e.target.checked)}
                                                        />
                                                        <div className={`block w-10 h-5 rounded-full transition-colors ${highlightAmeer ? 'bg-amber-600' : 'bg-gray-300 dark:bg-gray-600'}`}></div>
                                                        <div className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform duration-200 shadow-xs ${highlightAmeer ? 'transform translate-x-5' : ''}`}></div>
                                                    </div>
                                                </label>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* 1. Filter by Halaqa Type */}
                            <div>
                                <h4 className="text-sm font-bold text-gray-700 dark:text-gray-200 mb-3 flex items-center gap-2">
                                    <Palette className="w-4 h-4 text-emerald-600" />
                                    تصفية وتحديد الحلقات:
                                </h4>
                                <div className="flex flex-wrap gap-1.5 mb-4">
                                    <button
                                        type="button"
                                        onClick={() => { setHalaqaFilter('memorization'); setSelectedHalaqaIds([]); setHalaqaPreviewIndex(0); }}
                                        className={`py-2 px-2.5 rounded-lg text-xs font-bold transition-all border text-center ${halaqaFilter === 'memorization' ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm' : 'bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100'}`}
                                    >
                                        حلقات الحفظ ({allHalaqaItems.filter(i => i.type === 'memorization').length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setHalaqaFilter('all'); setSelectedHalaqaIds([]); setHalaqaPreviewIndex(0); }}
                                        className={`py-2 px-2.5 rounded-lg text-xs font-bold transition-all border text-center ${halaqaFilter === 'all' ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm' : 'bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100'}`}
                                    >
                                        الكل ({allHalaqaItems.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { setHalaqaFilter('sard'); setSelectedHalaqaIds([]); setHalaqaPreviewIndex(0); }}
                                        className={`py-2 px-2.5 rounded-lg text-xs font-bold transition-all border text-center ${halaqaFilter === 'sard' ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm' : 'bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100'}`}
                                    >
                                        السرد ({allHalaqaItems.filter(i => i.type === 'sard').length})
                                    </button>
                                    {genericCardsCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => { setHalaqaFilter('generic'); setSelectedHalaqaIds([]); setHalaqaPreviewIndex(0); }}
                                            className={`py-2 px-2.5 rounded-lg text-xs font-bold transition-all border text-center flex items-center gap-1.5 ${halaqaFilter === 'generic' ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100'}`}
                                        >
                                            <span className="w-2.5 h-2.5 rounded-full inline-block border border-white/40 shadow-xs" style={{ backgroundColor: genericCardsColor }} />
                                            <span>بدون نوع (عامة)</span>
                                            <span>({genericCardsCount})</span>
                                        </button>
                                    )}
                                    {customHalaqaTypes.filter(ct => ct.name.trim()).map(ct => {
                                        const count = allHalaqaItems.filter(i => i.type === `custom_${ct.id}`).length;
                                        const isSelected = halaqaFilter === `custom_${ct.id}`;
                                        return (
                                            <button
                                                key={ct.id}
                                                type="button"
                                                onClick={() => { setHalaqaFilter(`custom_${ct.id}`); setSelectedHalaqaIds([]); setHalaqaPreviewIndex(0); }}
                                                className={`py-2 px-2.5 rounded-lg text-xs font-bold transition-all border text-center flex items-center gap-1.5 ${isSelected ? 'bg-amber-700 text-white border-amber-700 shadow-sm' : 'bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100'}`}
                                            >
                                                <span className="w-2.5 h-2.5 rounded-full inline-block border border-white/40 shadow-xs" style={{ backgroundColor: ct.color || '#8B4513' }} />
                                                <span>{ct.name}</span>
                                                <span>({count})</span>
                                            </button>
                                        );
                                    })}
                                </div>

                                {/* Option: Hide Halaqa Type from Cards */}
                                <div className="p-3 bg-gradient-to-r from-emerald-50/90 to-teal-50/70 dark:from-gray-700/80 dark:to-gray-700/50 rounded-xl border border-emerald-200/90 dark:border-gray-600 shadow-xs mb-3 space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <label className="flex items-center gap-2.5 cursor-pointer select-none">
                                            <div className="relative">
                                                <input
                                                    type="checkbox"
                                                    className="sr-only"
                                                    checked={hideHalaqaType}
                                                    onChange={(e) => handleToggleHideHalaqaType(e.target.checked)}
                                                />
                                                <div className={`block w-10 h-5 rounded-full transition-colors ${hideHalaqaType ? 'bg-emerald-600' : 'bg-gray-300 dark:bg-gray-600'}`}></div>
                                                <div className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform duration-200 shadow-xs ${hideHalaqaType ? 'transform translate-x-5' : ''}`}></div>
                                            </div>
                                            <div className="flex flex-col">
                                                <span className="text-xs font-bold text-gray-800 dark:text-gray-100 flex items-center gap-1">
                                                    {hideHalaqaType ? <EyeOff className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Eye className="w-3.5 h-3.5 text-gray-500" />}
                                                    <span>إخفاء نوع الحلقة من البطاقة</span>
                                                </span>
                                                <span className="text-[10px] text-gray-500 dark:text-gray-400">
                                                    {hideHalaqaType ? 'مفعّل: طباعة الرقم فقط وتكبيره بدون كتابة نوع الحلقة' : 'معطل: كتابة اسم نوع الحلقة فوق رقم البطاقة'}
                                                </span>
                                            </div>
                                        </label>
                                        {hideHalaqaType && (
                                            <span className="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700 shrink-0">
                                                أرقام فقط
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {/* Generic Numbered Cards Section (without type) */}
                                <div className="p-3 bg-blue-50/70 dark:bg-gray-700/50 rounded-xl border border-blue-200/80 dark:border-gray-600 space-y-2.5 mb-3">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-1.5">
                                            <Hash className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                                            <span className="text-xs font-bold text-gray-800 dark:text-gray-200">
                                                بطاقات عامة بدون نوع (تحديد العدد):
                                            </span>
                                        </div>
                                        {genericCardsCount > 0 && (
                                            <span className="text-[10px] bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-blue-200 px-2 py-0.5 rounded font-bold">
                                                {genericCardsCount} بطاقة جاهزة
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-[10px] text-gray-500 dark:text-gray-400">
                                        تتيح كتابة عدد البطاقات المطلوبة لتوليدها وطباعتها بأرقام متسلسلة (1، 2، 3...) مباشرة
                                    </p>
                                    <div className="flex items-center gap-2">
                                        <div className="flex-1">
                                            <label className="text-[10px] font-bold text-gray-500 dark:text-gray-400 block mb-0.5">عدد البطاقات المطلوبة:</label>
                                            <input
                                                type="number"
                                                min={0}
                                                max={500}
                                                value={genericCardsCount === 0 ? '' : genericCardsCount}
                                                onChange={(e) => {
                                                    const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                                                    handleUpdateGenericCardsCount(isNaN(val) ? 0 : Math.max(0, val));
                                                }}
                                                placeholder="مثال: 20 أو 50 بطاقة"
                                                className="w-full px-2.5 py-1.5 text-xs font-bold border border-gray-300 dark:border-gray-600 rounded-md dark:bg-gray-700 dark:text-white focus:ring-1 focus:ring-blue-500"
                                            />
                                        </div>
                                        <div className="flex flex-col items-center">
                                            <label className="text-[10px] font-bold text-gray-500 dark:text-gray-400 block mb-0.5">اللون:</label>
                                            <button
                                                type="button"
                                                onClick={() => setShowGenericColorPicker(true)}
                                                className="w-7 h-7 rounded-lg border border-gray-300 shadow-xs cursor-pointer focus:outline-none transition-transform hover:scale-105"
                                                style={{ backgroundColor: genericCardsColor }}
                                                title="تغيير لون البطاقات العامة"
                                            />
                                        </div>
                                        {genericCardsCount > 0 && (
                                            <div className="flex flex-col justify-end pt-3.5">
                                                <button
                                                    type="button"
                                                    onClick={() => handleUpdateGenericCardsCount(0)}
                                                    className="p-1.5 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded-md hover:bg-red-50 dark:hover:bg-red-950/30"
                                                    title="إلغاء البطاقات العامة"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Color Settings per Type */}
                                <div className="p-3 bg-emerald-50/60 dark:bg-gray-700/50 rounded-xl border border-emerald-100 dark:border-gray-600 space-y-2.5 mb-3">
                                    <span className="text-xs font-bold text-gray-700 dark:text-gray-300 block">الألوان الافتراضية للبطاقات:</span>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-gray-600 dark:text-gray-400 font-medium">لون حلقات الحفظ:</span>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setShowMemColorPicker(true)}
                                                className="w-7 h-7 rounded-lg border border-gray-300 shadow-xs cursor-pointer focus:outline-none transition-transform hover:scale-105"
                                                style={{ backgroundColor: memorizationColor }}
                                                title="تغيير لون حلقات الحفظ"
                                            />
                                            <span className="text-[11px] font-mono text-gray-500 uppercase">{memorizationColor}</span>
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-gray-600 dark:text-gray-400 font-medium">لون حلقات السرد:</span>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setShowSardColorPicker(true)}
                                                className="w-7 h-7 rounded-lg border border-gray-300 shadow-xs cursor-pointer focus:outline-none transition-transform hover:scale-105"
                                                style={{ backgroundColor: sardColor }}
                                                title="تغيير لون حلقات السرد"
                                            />
                                            <span className="text-[11px] font-mono text-gray-500 uppercase">{sardColor}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Custom Additional Halaqa Types */}
                                <div className="p-3 bg-amber-50/60 dark:bg-gray-700/50 rounded-xl border border-amber-200/80 dark:border-gray-600 space-y-3 mb-4">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-1.5">
                                            <Layers className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                                            <span className="text-xs font-bold text-gray-800 dark:text-gray-200">
                                                أنواع حلقات إضافية (مخصصة):
                                            </span>
                                        </div>
                                        <span className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">
                                            تتولد بطاقاتها متسلسلة من 1 إلى العدد
                                        </span>
                                    </div>

                                    {/* List of custom halaqa types */}
                                    <div className="space-y-2">
                                        {customHalaqaTypes.map((customType) => (
                                            <div key={customType.id} className="p-2.5 bg-white dark:bg-gray-800 rounded-lg border border-amber-100 dark:border-gray-600 shadow-xs space-y-1.5">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 min-w-[110px]">
                                                        <label className="text-[10px] font-bold text-gray-500 dark:text-gray-400 block mb-0.5">نوع الحلقة:</label>
                                                        <input
                                                            type="text"
                                                            value={customType.name}
                                                            onChange={(e) => handleUpdateCustomType(customType.id, { name: e.target.value })}
                                                            placeholder="مثال: حلقات تعليم"
                                                            className="w-full px-2 py-1.5 text-xs font-bold border border-gray-300 dark:border-gray-600 rounded-md dark:bg-gray-700 dark:text-white focus:ring-1 focus:ring-amber-500"
                                                        />
                                                    </div>
                                                    <div className="w-20">
                                                        <label className="text-[10px] font-bold text-gray-500 dark:text-gray-400 block mb-0.5">عدد الحلقات:</label>
                                                        <input
                                                            type="number"
                                                            min={1}
                                                            max={300}
                                                            value={customType.count === 0 ? '' : customType.count}
                                                            onChange={(e) => {
                                                                const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                                                                handleUpdateCustomType(customType.id, { count: isNaN(val) ? 1 : val });
                                                            }}
                                                            onBlur={() => {
                                                                if (!customType.count || customType.count < 1) {
                                                                    handleUpdateCustomType(customType.id, { count: 1 });
                                                                }
                                                            }}
                                                            placeholder="1"
                                                            className="w-full px-2 py-1.5 text-xs font-bold text-center border border-gray-300 dark:border-gray-600 rounded-md dark:bg-gray-700 dark:text-white focus:ring-1 focus:ring-amber-500"
                                                        />
                                                    </div>
                                                    <div className="flex flex-col items-center">
                                                        <label className="text-[10px] font-bold text-gray-500 dark:text-gray-400 block mb-0.5">اللون:</label>
                                                        <button
                                                            type="button"
                                                            onClick={() => setActiveCustomColorPickerId(customType.id)}
                                                            className="w-7 h-7 rounded-lg border border-gray-300 shadow-xs cursor-pointer focus:outline-none transition-transform hover:scale-105"
                                                            style={{ backgroundColor: customType.color || '#8B4513' }}
                                                            title="تغيير لون البطاقة (افتراضي بني)"
                                                        />
                                                    </div>
                                                    <div className="flex flex-col justify-end pt-3.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveCustomType(customType.id)}
                                                            className="p-1.5 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded-md hover:bg-red-50 dark:hover:bg-red-950/30"
                                                            title="حذف هذا النوع"
                                                        >
                                                            <Trash2 className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Button to add another custom type - only appears when each current type has a name written */}
                                    {customHalaqaTypes.length > 0 && customHalaqaTypes.every(ct => ct.name.trim() !== '') && (
                                        <button
                                            type="button"
                                            onClick={handleAddCustomType}
                                            className="w-full py-2 px-3 border-2 border-dashed border-amber-300 dark:border-gray-500 rounded-lg text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50/50 dark:bg-gray-700/40 hover:bg-amber-100/60 transition-all flex items-center justify-center gap-1.5 active:scale-[0.99] animate-fade-in"
                                        >
                                            <Plus className="w-3.5 h-3.5" />
                                            إضافة نوع حلقة أخرى
                                        </button>
                                    )}
                                </div>

                                {/* FilterItem / Select Specific Halaqa */}
                                <div className="mb-4">
                                    <FilterItem
                                        id="halaqas_list"
                                        title="تحديد حلقات معينة (اختياري)"
                                        options={filteredHalaqaItems.map(item => ({
                                            id: item.id,
                                            name: `${item.typeName} - رقم ${item.numberStr} ${item.teacherName ? `(${item.teacherName})` : ''}`
                                        }))}
                                        selectedValues={selectedHalaqaIds}
                                        onSelect={setSelectedHalaqaIds}
                                        search={halaqaSearch}
                                        setSearch={setHalaqaSearch}
                                        openDropdown={openDropdown}
                                        setOpenDropdown={setOpenDropdown}
                                    />
                                </div>
                            </div>

                            {/* Print Note & Generation Buttons */}
                            <div className="pt-4 border-t border-gray-100 dark:border-gray-700 space-y-3">
                                <div className="flex items-center gap-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 px-3.5 py-2.5 rounded-xl shadow-2xs">
                                    <span className="text-base shrink-0">📄</span>
                                    <span>تتم طباعة وإصدار كل بطاقة حلقة في صفحة مستقلة كاملة (بطاقة لكل صفحة - A5 افتراضياً).</span>
                                </div>

                                {/* Generation Buttons: PDF and HTML */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <button
                                        type="button"
                                        onClick={generateHalaqaPDF}
                                        disabled={isGenerating || isGeneratingHtml || activeHalaqaTargets.length === 0}
                                        className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] cursor-pointer"
                                    >
                                        <Printer className="w-5 h-5 shrink-0" />
                                        <span>{isGenerating ? 'جاري الإصدار...' : `إصدار PDF (${activeHalaqaTargets.length})`}</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={generateHalaqaHTML}
                                        disabled={isGenerating || isGeneratingHtml || activeHalaqaTargets.length === 0}
                                        className="w-full py-3 bg-gradient-to-r from-teal-600 to-emerald-700 hover:from-teal-700 hover:to-emerald-800 text-white font-bold rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] cursor-pointer"
                                        title="تصدير بطاقات الحلقات كملف HTML تفاعلي مع خاصية البحث بالطالب أو المعلم أو الحلقة"
                                    >
                                        <Globe className="w-5 h-5 shrink-0" />
                                        <span>{isGeneratingHtml ? 'جاري التصدير...' : `تصدير HTML (${activeHalaqaTargets.length})`}</span>
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Right Column: Card Preview Panel */}
                        <div className="lg:col-span-2 space-y-6">
                            <div className="bg-white dark:bg-gray-800 p-4 sm:p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700">
                                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4 mb-4 pb-3 border-b border-gray-100 dark:border-gray-700">
                                    <div>
                                        <h4 className="text-base sm:text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
                                            <Sparkles className="w-5 h-5 text-amber-500 shrink-0" />
                                            معاينة بطاقات الحلقات
                                        </h4>
                                        <p className="text-xs text-emerald-700 dark:text-emerald-400 font-bold mt-0.5">
                                            {halaqaCardMode === 'with_students'
                                                ? showMemColumns
                                                    ? memColumnsMode === 'filled'
                                                        ? '📊 النمط: قائمة الطلاب مع عمودي الحفظ القديم والجديد (معبأة بالصفحات والأجزاء المكتملة)'
                                                        : '✍️ النمط: قائمة الطلاب مع عمودي الحفظ القديم والجديد (حقول فارغة للتسجيل اليدوي)'
                                                    : `📋 النمط: رقم الحلقة كعنوان + قائمة الطلاب عمودياً (${highlightAmeer ? 'مع تمييز أمير الحلقة ونائبه 👑' : 'بدون تمييز لأمير الحلقة ونائبه'})`
                                                : '🔢 النمط: رقم الحلقة بحجم كبير في المنتصف'}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="text-xs font-bold text-gray-500 dark:text-gray-400">القياس الافتراضي:</span>
                                        <span className="px-2.5 py-1 bg-amber-50 dark:bg-gray-700 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-gray-600 text-xs font-bold rounded-md">
                                            A5 (14.8 × 21 سم)
                                        </span>
                                    </div>
                                </div>

                                {/* Size Presets & Customizer Bar */}
                                <div className="mb-4 bg-gray-50 dark:bg-gray-700/50 p-3 sm:p-4 rounded-xl border border-gray-200 dark:border-gray-600 space-y-3">
                                    {/* Quick Presets Buttons (A5, A4, A3, A2, A6, B5) */}
                                    <div>
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                                                <span>⚡</span>
                                                <span>مقاسات جاهزة للبطاقة (اختر للتعيين المباشر):</span>
                                            </span>
                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 font-medium hidden sm:inline">
                                                الافتراضي: A5
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 sm:gap-2">
                                            {HALAQA_SIZE_PRESETS.map((preset) => {
                                                const isActive = isHalaqaPresetActive(preset);
                                                return (
                                                    <button
                                                        key={preset.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setHalaqaConfig(p => ({
                                                                ...p,
                                                                width: preset.width,
                                                                height: preset.height,
                                                                unit: preset.unit
                                                            }));
                                                            if (preset.id === 'a5') {
                                                                setHalaqaExportMode('a5');
                                                            }
                                                            showToast(`📐 تم ضبط مقاس البطاقة على ${preset.name} (${preset.width} × ${preset.height} مم)`);
                                                        }}
                                                        className={`p-2 rounded-lg text-xs font-bold transition-all border text-center flex flex-col items-center justify-center gap-0.5 ${
                                                            isActive
                                                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm ring-2 ring-emerald-400/40'
                                                                : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 hover:border-gray-300'
                                                        }`}
                                                    >
                                                        <span className="font-extrabold text-sm">{preset.name}</span>
                                                        <span className={`text-[10px] font-normal truncate max-w-full ${isActive ? 'text-emerald-100' : 'text-gray-500 dark:text-gray-400'}`}>
                                                            {preset.id === 'a5' ? 'افتراضي' : `${preset.width / 10}×${preset.height / 10} سم`}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {/* Manual Dimension Inputs */}
                                    <div className="pt-2 border-t border-gray-200/80 dark:border-gray-600 flex flex-wrap gap-3 items-center justify-between">
                                        <span className="text-xs font-bold text-gray-700 dark:text-gray-300">أبعاد بطاقة الحلقة (تخصيص يدوي):</span>
                                        <div className="flex flex-wrap items-center gap-3">
                                            <div className="flex items-center gap-1.5">
                                                <label className="text-xs text-gray-600 dark:text-gray-400 font-bold">العرض:</label>
                                                <input
                                                    type="number"
                                                    value={safeNumberVal(halaqaConfig.width, halaqaConfig.unit === 'cm' ? 14.8 : 148)}
                                                    onChange={e => setHalaqaConfig(p => ({ ...p, width: parseSafeNumber(e.target.value, halaqaConfig.unit === 'cm' ? 14.8 : 148) }))}
                                                    onFocus={e => e.target.select()}
                                                    className="w-16 sm:w-20 p-1.5 text-xs border rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white text-center font-bold"
                                                />
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <label className="text-xs text-gray-600 dark:text-gray-400 font-bold">الارتفاع:</label>
                                                <input
                                                    type="number"
                                                    value={safeNumberVal(halaqaConfig.height, halaqaConfig.unit === 'cm' ? 21 : 210)}
                                                    onChange={e => setHalaqaConfig(p => ({ ...p, height: parseSafeNumber(e.target.value, halaqaConfig.unit === 'cm' ? 21 : 210) }))}
                                                    onFocus={e => e.target.select()}
                                                    className="w-16 sm:w-20 p-1.5 text-xs border rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white text-center font-bold"
                                                />
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <label className="text-xs text-gray-600 dark:text-gray-400 font-bold">الوحدة:</label>
                                                <select
                                                    value={halaqaConfig.unit}
                                                    onChange={e => handleHalaqaUnitChange(e.target.value as any)}
                                                    className="p-1.5 text-xs border rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white font-bold cursor-pointer"
                                                >
                                                    <option value="mm">مم</option>
                                                    <option value="cm">سم</option>
                                                    <option value="in">بوصة</option>
                                                </select>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Rendered Preview Canvas Area */}
                                <div className="bg-gray-100 dark:bg-gray-900 rounded-xl p-4 sm:p-6 min-h-[360px] sm:min-h-[420px] flex flex-col items-center justify-center relative shadow-inner overflow-hidden border border-gray-200 dark:border-gray-700 w-full">
                                    {halaqaPreviewUrl ? (
                                        <div className="relative group max-w-full sm:max-w-sm w-full flex items-center justify-center">
                                            <img
                                                src={halaqaPreviewUrl}
                                                alt="معاينة بطاقة الحلقة"
                                                className="max-h-[380px] sm:max-h-[500px] w-auto max-w-full object-contain rounded-lg shadow-2xl transition-transform duration-300"
                                            />
                                        </div>
                                    ) : (
                                        <div className="text-center py-12 text-gray-400 dark:text-gray-500">
                                            <CreditCard className="w-12 h-12 mx-auto mb-2 opacity-40" />
                                            <p className="text-sm font-bold">لا توجد حلقة محددة للمعاينة</p>
                                        </div>
                                    )}

                                    {/* Navigation controls for Preview */}
                                    {activeHalaqaTargets.length > 0 && (
                                        <div className="mt-4 sm:mt-6 flex items-center gap-3 sm:gap-4 bg-white dark:bg-gray-800 px-3 sm:px-4 py-2 rounded-xl shadow-md border border-gray-200 dark:border-gray-700">
                                            <button
                                                type="button"
                                                onClick={() => setHalaqaPreviewIndex(p => Math.max(0, p - 1))}
                                                disabled={safeHalaqaPreviewIndex <= 0}
                                                className="px-3 py-1.5 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 text-gray-700 dark:text-gray-300 text-xs font-bold rounded-lg disabled:opacity-40 transition-colors"
                                            >
                                                السابق
                                            </button>
                                            <span className="text-xs font-bold text-gray-700 dark:text-gray-300 dir-rtl">
                                                معاينة: {safeHalaqaPreviewIndex + 1} / {activeHalaqaTargets.length}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setHalaqaPreviewIndex(p => Math.min(activeHalaqaTargets.length - 1, p + 1))}
                                                disabled={safeHalaqaPreviewIndex >= activeHalaqaTargets.length - 1}
                                                className="px-3 py-1.5 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 text-gray-700 dark:text-gray-300 text-xs font-bold rounded-lg disabled:opacity-40 transition-colors"
                                            >
                                                التالي
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* Download Image Action */}
                                {halaqaPreviewUrl && (
                                    <div className="mt-4 flex justify-end">
                                        <a
                                            href={halaqaPreviewUrl}
                                            download={`بطاقة_${activeHalaqaTargets[safeHalaqaPreviewIndex]?.typeName || 'حلقة'}_${activeHalaqaTargets[safeHalaqaPreviewIndex]?.numberStr || 'preview'}.png`}
                                            className="w-full sm:w-auto px-4 py-2.5 bg-emerald-50 dark:bg-gray-700 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-gray-600 rounded-lg text-xs font-bold border border-emerald-200 dark:border-gray-600 flex items-center justify-center gap-2 transition-colors shadow-xs"
                                        >
                                            <Download className="w-4 h-4" />
                                            تنزيل صورة المعاينة (PNG)
                                        </a>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {showAmeerColorPicker && (() => {
                const currentAmeerColor = effectiveStageColors[AMEER_STAGE_KEY] || DEFAULT_AMEER_CARD_COLOR;
                const otherStages = stages.filter(st => st !== AMEER_STAGE_KEY && effectiveStageColors[st]);
                return (
                    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowAmeerColorPicker(false)}>
                        <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-2xl flex flex-col items-center gap-3 animate-fade-in max-w-xs w-full" onClick={(e) => e.stopPropagation()}>
                            <div className="w-full flex justify-between items-center pb-2 border-b border-gray-100 dark:border-gray-700">
                                <div className="flex items-center gap-1.5">
                                    <span className="w-3.5 h-3.5 rounded-full border border-black/10 inline-block shadow-xs" style={{ backgroundColor: currentAmeerColor }} />
                                    <h3 className="text-sm font-bold text-gray-800 dark:text-gray-100">تخصيص لون: {AMEER_STAGE_KEY}</h3>
                                </div>
                                <button type="button" onClick={() => setShowAmeerColorPicker(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-sm cursor-pointer">✕</button>
                            </div>

                            <HexColorPicker
                                color={currentAmeerColor}
                                onChange={(color) => handleStageColorChange(AMEER_STAGE_KEY, color)}
                            />

                            {otherStages.length > 0 && (
                                <div className="w-full bg-amber-50/70 dark:bg-gray-700/40 p-2 rounded-xl border border-amber-200/70 dark:border-gray-600">
                                    <span className="text-[10px] font-bold text-amber-900 dark:text-amber-200 block mb-1">
                                        📋 نسخ ولصق نفس لون مرحلة أخرى مباشرة:
                                    </span>
                                    <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto scrollbar-hidden">
                                        {otherStages.map((st) => {
                                            const targetCol = effectiveStageColors[st];
                                            const isSame = currentAmeerColor.toLowerCase() === targetCol.toLowerCase();
                                            return (
                                                <button
                                                    key={st}
                                                    type="button"
                                                    onClick={() => handleStageColorChange(AMEER_STAGE_KEY, targetCol)}
                                                    className={`flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border transition-all cursor-pointer ${isSame ? 'bg-amber-200 dark:bg-amber-800 text-amber-950 dark:text-white border-amber-400 shadow-xs' : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-600 hover:bg-amber-100 dark:hover:bg-gray-700'}`}
                                                    title={`تطبيق نفس لون ${st} (${targetCol})`}
                                                >
                                                    <span className="w-2.5 h-2.5 rounded-full inline-block shrink-0 shadow-2xs" style={{ backgroundColor: targetCol }} />
                                                    <span className="truncate max-w-[90px]">{st}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            <div className="w-full">
                                <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-1.5 block">ألوان مقترحة:</span>
                                <div className="flex flex-wrap gap-1.5 justify-center">
                                    {[
                                        { name: 'عنابي ملكي (افتراضي)', color: '#881337' },
                                        { name: 'أخضر', color: '#059669' },
                                        { name: 'أزرق', color: '#2563eb' },
                                        { name: 'برتقالي', color: '#ea580c' },
                                        { name: 'بنفسجي', color: '#7c3aed' },
                                        { name: 'كهرماني', color: '#d97706' },
                                        { name: 'سماوي', color: '#0891b2' },
                                        { name: 'وردي', color: '#db2777' },
                                        { name: 'نيلي', color: '#4f46e5' },
                                        { name: 'أحمر', color: '#dc2626' },
                                    ].map(swatch => (
                                        <button
                                            key={swatch.color}
                                            type="button"
                                            onClick={() => handleStageColorChange(AMEER_STAGE_KEY, swatch.color)}
                                            className={`w-6 h-6 rounded-full border-2 shadow-xs transition-transform hover:scale-110 active:scale-95 cursor-pointer ${
                                                currentAmeerColor.toLowerCase() === swatch.color.toLowerCase()
                                                    ? 'border-black dark:border-white scale-110'
                                                    : 'border-white dark:border-gray-700'
                                            }`}
                                            style={{ backgroundColor: swatch.color }}
                                            title={swatch.name}
                                        />
                                    ))}
                                </div>
                            </div>

                            <div className="w-full flex items-center gap-1.5 bg-gray-50 dark:bg-gray-700/50 p-1.5 rounded-lg border border-gray-200 dark:border-gray-600">
                                <span className="text-xs font-bold text-gray-500 dark:text-gray-400 shrink-0">HEX:</span>
                                <input
                                    type="text"
                                    value={currentAmeerColor}
                                    onChange={(e) => handleStageColorChange(AMEER_STAGE_KEY, e.target.value)}
                                    onFocus={e => e.target.select()}
                                    className="w-full bg-transparent text-sm font-mono text-center text-gray-800 dark:text-gray-200 focus:outline-none uppercase font-bold"
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        const hex = currentAmeerColor.startsWith('#') ? currentAmeerColor : `#${currentAmeerColor}`;
                                        try { navigator.clipboard.writeText(hex); } catch (err) {}
                                        setCopiedAmeerColorSuccess(true);
                                        setTimeout(() => setCopiedAmeerColorSuccess(false), 2000);
                                    }}
                                    className="px-2 py-1 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-[10px] font-bold rounded border border-gray-200 dark:border-gray-600 shrink-0 flex items-center gap-1 shadow-2xs cursor-pointer"
                                    title="نسخ كود اللون"
                                >
                                    {copiedAmeerColorSuccess ? <Check className="w-3 h-3 text-emerald-600" /> : null}
                                    <span>{copiedAmeerColorSuccess ? 'تم' : 'نسخ'}</span>
                                </button>
                            </div>

                            <div className="flex gap-2 w-full pt-1">
                                <button
                                    type="button"
                                    onClick={() => setShowAmeerColorPicker(false)}
                                    className="flex-1 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold text-xs shadow-md transition-colors cursor-pointer"
                                >
                                    تم واعتماد
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        handleStageColorChange(AMEER_STAGE_KEY, null);
                                        setShowAmeerColorPicker(false);
                                    }}
                                    className="flex-1 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-xl font-bold text-xs transition-colors cursor-pointer"
                                >
                                    استعادة الافتراضي
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {showNameColorPicker && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setShowNameColorPicker(false)}>
                    <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-2xl flex flex-col items-center gap-4 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200">اختر لون النص</h3>
                        <HexColorPicker color={config.nameColor} onChange={(color) => setConfig(p => ({...p, nameColor: color}))} />
                        <div className="w-full flex items-center gap-2 bg-gray-50 dark:bg-gray-700/50 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600">
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">HEX:</span>
                            <input 
                                type="text" 
                                value={config.nameColor} 
                                onChange={(e) => setConfig(p => ({...p, nameColor: e.target.value}))}
                                onFocus={e => e.target.select()}
                                className="w-full bg-transparent text-sm font-mono text-center text-gray-800 dark:text-gray-200 focus:outline-none uppercase"
                            />
                        </div>
                        <div className="flex gap-2 w-full">
                            <button onClick={() => setShowNameColorPicker(false)} className="flex-1 py-2 bg-green-600 text-white rounded-xl font-bold text-xs shadow-lg">تم</button>
                        </div>
                    </div>
                </div>
            )}

            {showMemColorPicker && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setShowMemColorPicker(false)}>
                    <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-2xl flex flex-col items-center gap-4 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200">اختر لون بطاقة حلقات الحفظ</h3>
                        <HexColorPicker color={memorizationColor} onChange={(color) => {
                            setMemorizationColor(color);
                            localStorage.setItem('halaqa_card_mem_color', color);
                        }} />
                        <div className="w-full flex items-center gap-2 bg-gray-50 dark:bg-gray-700/50 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600">
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">HEX:</span>
                            <input 
                                type="text" 
                                value={memorizationColor} 
                                onChange={(e) => {
                                    setMemorizationColor(e.target.value);
                                    localStorage.setItem('halaqa_card_mem_color', e.target.value);
                                }}
                                onFocus={e => e.target.select()}
                                className="w-full bg-transparent text-sm font-mono text-center text-gray-800 dark:text-gray-200 focus:outline-none uppercase"
                            />
                        </div>
                        <div className="flex gap-2 w-full">
                            <button onClick={() => setShowMemColorPicker(false)} className="flex-1 py-2 bg-emerald-600 text-white rounded-xl font-bold text-xs shadow-lg">تم</button>
                        </div>
                    </div>
                </div>
            )}

            {showSardColorPicker && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setShowSardColorPicker(false)}>
                    <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-2xl flex flex-col items-center gap-4 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200">اختر لون بطاقة حلقات السرد</h3>
                        <HexColorPicker color={sardColor} onChange={(color) => {
                            setSardColor(color);
                            localStorage.setItem('halaqa_card_sard_color', color);
                        }} />
                        <div className="w-full flex items-center gap-2 bg-gray-50 dark:bg-gray-700/50 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600">
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">HEX:</span>
                            <input 
                                type="text" 
                                value={sardColor} 
                                onChange={(e) => {
                                    setSardColor(e.target.value);
                                    localStorage.setItem('halaqa_card_sard_color', e.target.value);
                                }}
                                onFocus={e => e.target.select()}
                                className="w-full bg-transparent text-sm font-mono text-center text-gray-800 dark:text-gray-200 focus:outline-none uppercase"
                            />
                        </div>
                        <div className="flex gap-2 w-full">
                            <button onClick={() => setShowSardColorPicker(false)} className="flex-1 py-2 bg-emerald-600 text-white rounded-xl font-bold text-xs shadow-lg">تم</button>
                        </div>
                    </div>
                </div>
            )}

            {showGenericColorPicker && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setShowGenericColorPicker(false)}>
                    <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-2xl flex flex-col items-center gap-4 animate-fade-in max-w-xs w-full mx-4" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200">اختر لون البطاقات العامة</h3>
                        <HexColorPicker color={genericCardsColor} onChange={(color) => {
                            handleUpdateGenericCardsColor(color);
                        }} />
                        <div className="w-full">
                            <span className="text-[11px] font-bold text-gray-500 dark:text-gray-400 block mb-1.5 text-right">ألوان مقترحة:</span>
                            <div className="flex flex-wrap gap-1.5 justify-center">
                                {['#059669', '#2563EB', '#7C3AED', '#D97706', '#DC2626', '#0D9488', '#1E3A8A', '#8B4513', '#475569'].map(preset => (
                                    <button
                                        key={preset}
                                        type="button"
                                        onClick={() => handleUpdateGenericCardsColor(preset)}
                                        className={`w-6 h-6 rounded-md border transition-transform hover:scale-110 ${genericCardsColor.toLowerCase() === preset.toLowerCase() ? 'ring-2 ring-blue-600 ring-offset-1 border-white' : 'border-gray-300'}`}
                                        style={{ backgroundColor: preset }}
                                        title={preset}
                                    />
                                ))}
                            </div>
                        </div>
                        <div className="w-full flex items-center gap-2 bg-gray-50 dark:bg-gray-700/50 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600">
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">HEX:</span>
                            <input 
                                type="text" 
                                value={genericCardsColor} 
                                onChange={(e) => {
                                    handleUpdateGenericCardsColor(e.target.value);
                                }}
                                onFocus={e => e.target.select()}
                                className="w-full bg-transparent text-sm font-mono text-center text-gray-800 dark:text-gray-200 focus:outline-none uppercase"
                            />
                        </div>
                        <div className="flex gap-2 w-full">
                            <button onClick={() => setShowGenericColorPicker(false)} className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-lg transition-colors">تم</button>
                        </div>
                    </div>
                </div>
            )}

            {activeCustomColorPickerId && (() => {
                const currentCustomType = customHalaqaTypes.find(t => t.id === activeCustomColorPickerId);
                if (!currentCustomType) return null;
                const currentColor = currentCustomType.color || '#8B4513';
                const brownPresets = ['#8B4513', '#78350F', '#92400E', '#5D4037', '#6D4C41', '#A0522D', '#D97706', '#059669', '#2563EB', '#7C3AED'];

                return (
                    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={() => setActiveCustomColorPickerId(null)}>
                        <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-2xl flex flex-col items-center gap-4 animate-fade-in max-w-xs w-full mx-4" onClick={(e) => e.stopPropagation()}>
                            <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200">
                                اختر لون بطاقة {currentCustomType.name ? `"${currentCustomType.name}"` : 'الحلقات المخصصة'}
                            </h3>
                            <HexColorPicker 
                                color={currentColor} 
                                onChange={(color) => {
                                    handleUpdateCustomType(activeCustomColorPickerId, { color });
                                }} 
                            />
                            
                            {/* Preset color swatches */}
                            <div className="w-full">
                                <span className="text-[11px] font-bold text-gray-500 dark:text-gray-400 block mb-1.5 text-right">ألوان مقترحة:</span>
                                <div className="flex flex-wrap gap-1.5 justify-center">
                                    {brownPresets.map(preset => (
                                        <button
                                            key={preset}
                                            type="button"
                                            onClick={() => handleUpdateCustomType(activeCustomColorPickerId, { color: preset })}
                                            className={`w-6 h-6 rounded-md border transition-transform hover:scale-110 ${currentColor.toLowerCase() === preset.toLowerCase() ? 'ring-2 ring-amber-600 ring-offset-1 border-white' : 'border-gray-300'}`}
                                            style={{ backgroundColor: preset }}
                                            title={preset}
                                        />
                                    ))}
                                </div>
                            </div>

                            <div className="w-full flex items-center gap-2 bg-gray-50 dark:bg-gray-700/50 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600">
                                <span className="text-xs font-bold text-gray-500 dark:text-gray-400">HEX:</span>
                                <input 
                                    type="text" 
                                    value={currentColor} 
                                    onChange={(e) => {
                                        handleUpdateCustomType(activeCustomColorPickerId, { color: e.target.value });
                                    }}
                                    onFocus={e => e.target.select()}
                                    className="w-full bg-transparent text-sm font-mono text-center text-gray-800 dark:text-gray-200 focus:outline-none uppercase"
                                />
                            </div>
                            <div className="flex gap-2 w-full">
                                <button onClick={() => setActiveCustomColorPickerId(null)} className="flex-1 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl font-bold text-xs shadow-lg transition-colors">تم</button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
};
