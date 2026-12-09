import React, { useState, useMemo } from 'react';
import { 
  Fingerprint, 
  Search, 
  Plus, 
  FileSpreadsheet,
  Eye,
  EyeOff,
  Calendar,
  Filter,
  ChevronRight,
  ChevronLeft,
  Clock,
  Layers,
  Sparkles,
  Info,
  Edit2,
  Trash2,
  Save,
  X,
  AlertCircle,
  ScanFace,
  CreditCard,
  AlertTriangle,
  History,
  ArrowRightLeft,
  HelpCircle,
  CheckCheck,
  ShieldCheck
} from 'lucide-react';
import { AttendanceRecord, Worker, Device, FactorySettings, HRAuditRecord, GatePass, PunchType, ShiftRule, LeaveRecord } from '../types';
import { processSmartAttendanceLogs, exportToExcel } from '../utils/attendanceEngine';
import { CustomDatePicker } from './CustomDatePicker';

const formatLocalDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const getLocalToday = () => formatLocalDate(new Date());

export interface GroupedAttendanceRow {
  rowKey: string;
  workerCode: number;
  workerName: string;
  department: string;
  displayDate: string;
  lastPunchTime: string;
  checkInRecord?: AttendanceRecord;
  checkOutRecord?: AttendanceRecord;
  allPunches: AttendanceRecord[];
  hasMissingIn: boolean;
  missingInRecord?: AttendanceRecord;
  hasAmbiguous: boolean;
  ambiguousRecord?: AttendanceRecord;
  hasPassReturn: boolean;
  hasTemporaryPass: boolean;
  hasMissedPunch: boolean;
  missedPunchReason?: string;
  isDuplicateIgnored: boolean;
  isHROverride: boolean;
  lateMinutes?: number;
  overtimeHours?: number;
  isEarlyDeparture?: boolean;
  earlyDepartureMinutes?: number;
  deviceNames: string[];
  punchTypes: PunchType[];
  notes: string[];
}

interface AttendanceLogsProps {
  records?: AttendanceRecord[];
  processedAttendanceRecords?: AttendanceRecord[];
  workers: Worker[];
  devices: Device[];
  shifts?: ShiftRule[];
  shiftEndTime?: string;
  settings?: FactorySettings;
  auditLog?: HRAuditRecord[];
  gatePasses?: GatePass[];
  leaves?: LeaveRecord[];
  onAddManualRecord: (record: AttendanceRecord) => void;
  onUpdateRecord?: (record: AttendanceRecord) => void;
  onDeleteRecord?: (id: string) => void;
  onAddAuditRecord?: (record: HRAuditRecord) => void;
  onAddGatePass?: (gatePass: GatePass) => void;
  onUpdateGatePass?: (gatePass: GatePass) => void;
  onNavigateToCreateGatePass?: (prefill: { workerCode: number; date: string; exitTime?: string }) => void;
}

type DatePreset = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom';

export const AttendanceLogs: React.FC<AttendanceLogsProps> = ({
  records = [],
  processedAttendanceRecords,
  workers,
  devices,
  shifts = [],
  shiftEndTime = '16:30',
  settings,
  auditLog = [],
  gatePasses = [],
  leaves = [],
  onAddManualRecord,
  onUpdateRecord,
  onDeleteRecord,
  onAddAuditRecord,
  onAddGatePass,
  onUpdateGatePass,
  onNavigateToCreateGatePass,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedDept, setSelectedDept] = useState<string>('all');
  const [selectedState, setSelectedState] = useState<string>('all');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('all');

  // Ambiguous Punch Resolution Modal State (Point 4 & Bug 2)
  const [resolvingRecord, setResolvingRecord] = useState<AttendanceRecord | null>(null);
  const [resolutionChoice, setResolutionChoice] = useState<'temporary_pass' | 'out_with_pass' | 'final_out' | 'late_in' | 'duplicate'>('temporary_pass');
  const [selectedAmbiguousPassId, setSelectedAmbiguousPassId] = useState<string>('');
  const [expectedReturnTime, setExpectedReturnTime] = useState<string>('14:30');
  const [passReason, setPassReason] = useState<string>('تصريح شخصي معتمد');

  // Missing IN Quick Override Modal State (Point 5 & Bug 1)
  const [overridingRecord, setOverridingRecord] = useState<AttendanceRecord | null>(null);
  const [missingInTime, setMissingInTime] = useState<string>('08:00');
  const [missingInEditor, setMissingInEditor] = useState<string>('مسؤول الموارد البشرية');
  const [overrideReason, setOverrideReason] = useState<string>('نسيان بصمة الصباح وتواجد بالعمل');

  // Audit Log Modal State (Point 7)
  const [showAuditModal, setShowAuditModal] = useState<boolean>(false);
  const [auditSearchQuery, setAuditSearchQuery] = useState<string>('');

  // Edit Punch Modal State
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [editWorkerCode, setEditWorkerCode] = useState<number>(0);
  const [editDate, setEditDate] = useState<string>('');
  const [editTime, setEditTime] = useState<string>('');
  const [editState, setEditState] = useState<'IN' | 'OUT'>('IN');
  const [editPunchType, setEditPunchType] = useState<PunchType>('FINGERPRINT');
  const [editDeviceId, setEditDeviceId] = useState<number>(0);
  const [editLateMinutes, setEditLateMinutes] = useState<number>(0);
  const [editOvertimeHours, setEditOvertimeHours] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [selectedLinkedPassId, setSelectedLinkedPassId] = useState<string>('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  
  // Multi-punch selection modal for consolidated daily rows (Task 9)
  const [multiPunchModal, setMultiPunchModal] = useState<{
    mode: 'edit' | 'delete';
    row: GroupedAttendanceRow;
  } | null>(null);
  
  // Date Filtering State
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const todayISO = getLocalToday();
  const [customFromDate, setCustomFromDate] = useState<string>(todayISO);
  const [customToDate, setCustomToDate] = useState<string>(todayISO);

  // Real Dynamic Deduplication State
  const [filterDuplicates, setFilterDuplicates] = useState<boolean>(true);
  const [duplicateThresholdMinutes, setDuplicateThresholdMinutes] = useState<number>(10);

  // Pagination State (for 10,000+ records lightning-fast rendering)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(100);

  // Manual record form modal
  const [showManualModal, setShowManualModal] = useState<boolean>(false);
  const [manualWorkerCode, setManualWorkerCode] = useState<number>(workers.length > 0 ? workers[0].code : 101);
  const [manualType, setManualType] = useState<'IN' | 'OUT'>('IN');
  const [manualTime, setManualTime] = useState<string>('08:00');
  const [manualDate, setManualDate] = useState<string>(todayISO);
  const [manualReason, setManualReason] = useState<string>('');
  const [manualEditor, setManualEditor] = useState<string>('مسؤول الموارد البشرية');

  // Fast map lookup for worker info
  const workerMap = useMemo(() => {
    const map = new Map<number, Worker>();
    workers.forEach((w) => map.set(w.code, w));
    return map;
  }, [workers]);

  // Matching gate passes for Ambiguous Resolution Modal (Stage 3)
  const matchingAmbiguousPasses = useMemo(() => {
    if (!resolvingRecord) return [];
    const targetDate = resolvingRecord.workDate || resolvingRecord.displayDate;
    return gatePasses.filter(
      (gp) =>
        Number(gp.workerCode) === Number(resolvingRecord.workerCode) &&
        (gp.date === targetDate || gp.date === resolvingRecord.displayDate) &&
        (gp.status === 'active' || gp.status === 'completed')
    );
  }, [resolvingRecord, gatePasses]);

  // Matching gate passes for Edit Modal retroactive linking (Stage 4)
  const editMatchingPasses = useMemo(() => {
    if (!editingRecord) return [];
    return gatePasses.filter(
      (gp) =>
        Number(gp.workerCode) === Number(editWorkerCode) &&
        gp.date === editDate &&
        (gp.status === 'active' || gp.status === 'completed')
    );
  }, [editingRecord, gatePasses, editWorkerCode, editDate]);

  // Smart Attendance Processing (Dynamic Cooldown, 1st & Last Punch, Shift Reactivity, 3-zone Single Punch)
  const { smartRecords, detectedDuplicatesCount, missedPunchesCount, ambiguousCount, missingInCount } = useMemo(() => {
    const source = (processedAttendanceRecords && processedAttendanceRecords.length > 0)
      ? processedAttendanceRecords
      : processSmartAttendanceLogs(records, { 
          shiftStartTime: settings?.standardShiftStart || '08:00',
          shiftEndTime: settings?.standardShiftEnd || shiftEndTime,
          bangladeshiShiftStart: settings?.bangladeshiShiftStart || '08:00',
          bangladeshiShiftEnd: settings?.bangladeshiShiftEnd || '18:30',
          earlyDepartureWindowMinutes: settings?.earlyDepartureWindowMinutes ?? 30,
          duplicateWindowMinutes: settings?.duplicateWindowMinutes ?? 60,
          overtimeGraceMinutes: settings?.overtimeGraceMinutes ?? 30,
          overnightCutoffHour: settings?.overnightCutoffHour ?? 6,
          workers,
          workerMap,
        });

    let dupCount = 0;
    let missedCount = 0;
    let ambigCount = 0;
    let missingCount = 0;

    const enriched = source.map((rec) => {
      const worker = workerMap.get(rec.workerCode);
      const effectiveName = (worker && worker.name && !worker.name.startsWith('عامل كود #') && !worker.name.startsWith('عامل كود'))
        ? worker.name 
        : rec.workerName;
      const effectiveDept = worker?.department || rec.department;

      if (rec.isDuplicateIgnored) dupCount++;
      if (rec.isMissedPunch) missedCount++;
      if (rec.isAmbiguousSinglePunch) ambigCount++;
      if (rec.missingInPunch) missingCount++;

      return {
        ...rec,
        workerName: effectiveName,
        department: effectiveDept,
      };
    });

    // Re-sort descending (newest records first) using fast string comparison
    enriched.sort((a, b) => {
      const keyA = `${a.displayDate}T${a.displayTime}:00`;
      const keyB = `${b.displayDate}T${b.displayTime}:00`;
      return keyB.localeCompare(keyA);
    });

    return { 
      smartRecords: enriched, 
      detectedDuplicatesCount: dupCount, 
      missedPunchesCount: missedCount,
      ambiguousCount: ambigCount,
      missingInCount: missingCount
    };
  }, [processedAttendanceRecords, records, workerMap, settings, shiftEndTime, workers]);

  // Filtered records by Date, Deduplication, Department, State, and Search
  const filteredRecords = useMemo(() => {
    const today = getLocalToday();
    const yesterdayDate = formatLocalDate(new Date(Date.now() - 86400000));
    const sevenDaysAgo = formatLocalDate(new Date(Date.now() - 7 * 86400000));
    const monthStart = today.slice(0, 7) + '-01';

    return smartRecords.filter((rec) => {
      // 1. Deduplication filter (< 60 minutes)
      if (filterDuplicates && rec.isDuplicateIgnored) return false;

      // 2. Date presets (workDate is single source of truth for work shifts)
      const recordDate = rec.workDate || rec.displayDate;
      if (datePreset === 'today' && recordDate !== today) return false;
      if (datePreset === 'yesterday' && recordDate !== yesterdayDate) return false;
      if (datePreset === 'week' && recordDate < sevenDaysAgo) return false;
      if (datePreset === 'month' && recordDate < monthStart) return false;
      if (datePreset === 'custom') {
        if (customFromDate && recordDate < customFromDate) return false;
        if (customToDate && recordDate > customToDate) return false;
      }

      // 3. Department filter
      if (selectedDept !== 'all' && rec.department !== selectedDept) return false;

      // 4. Punch state & special filters
      if (selectedState === 'IN' && rec.resolvedState !== 'IN') return false;
      if (selectedState === 'OUT' && rec.resolvedState !== 'OUT') return false;
      if (selectedState === 'AMBIGUOUS' && !rec.isAmbiguousSinglePunch) return false;
      if (selectedState === 'MISSING_IN' && !rec.missingInPunch) return false;
      if (selectedState === 'MISSED' && !rec.isMissedPunch) return false;
      if (selectedState === 'HR_OVERRIDE' && !rec.isHROverride && !rec.isManual) return false;

      // 5. Device filter
      if (selectedDeviceId !== 'all' && String(rec.deviceId) !== selectedDeviceId) return false;

      // 6. Text search query (Name, Code, Dept)
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesName = rec.workerName.toLowerCase().includes(q);
        const matchesCode = rec.workerCode.toString().includes(q);
        const matchesDept = rec.department.toLowerCase().includes(q);
        const matchesDevice = rec.deviceName.toLowerCase().includes(q);
        if (!matchesName && !matchesCode && !matchesDept && !matchesDevice) return false;
      }

      return true;
    });
  }, [
    smartRecords,
    filterDuplicates,
    datePreset,
    customFromDate,
    customToDate,
    selectedDept,
    selectedState,
    selectedDeviceId,
    searchQuery,
  ]);

  // Departments list for dropdown
  const departments = useMemo(() => {
    const set = new Set<string>();
    workers.forEach((w) => set.add(w.department));
    records.forEach((r) => set.add(r.department));
    return Array.from(set).filter(Boolean);
  }, [workers, records]);

  // Daily Consolidated Attendance Rows (Task 9)
  const groupedRows: GroupedAttendanceRow[] = useMemo(() => {
    const map = new Map<string, GroupedAttendanceRow>();

    filteredRecords.forEach((rec) => {
      const workDay = rec.workDate || rec.displayDate;
      const key = `${rec.workerCode}_${workDay}`;
      const recPunchTime = `${rec.displayDate}T${rec.displayTime}:00`;
      let row = map.get(key);
      if (!row) {
        row = {
          rowKey: key,
          workerCode: rec.workerCode,
          workerName: rec.workerName,
          department: rec.department,
          displayDate: workDay,
          lastPunchTime: recPunchTime,
          allPunches: [],
          hasMissingIn: false,
          hasAmbiguous: false,
          hasPassReturn: false,
          hasTemporaryPass: false,
          hasMissedPunch: false,
          isDuplicateIgnored: false,
          isHROverride: false,
          deviceNames: [],
          punchTypes: [],
          notes: [],
        };
        map.set(key, row);
      } else {
        if (!row.lastPunchTime || recPunchTime.localeCompare(row.lastPunchTime) > 0) {
          row.lastPunchTime = recPunchTime;
        }
      }

      row.allPunches.push(rec);

      if (rec.resolvedState === 'IN') {
        if (!row.checkInRecord || rec.displayTime < row.checkInRecord.displayTime) {
          row.checkInRecord = rec;
        }
        if (rec.lateMinutes && (!row.lateMinutes || rec.lateMinutes > row.lateMinutes)) {
          row.lateMinutes = rec.lateMinutes;
        }
      } else if (rec.resolvedState === 'OUT') {
        if (!row.checkOutRecord || rec.displayTime > row.checkOutRecord.displayTime) {
          row.checkOutRecord = rec;
        }
        if (rec.overtimeHours && (!row.overtimeHours || rec.overtimeHours > row.overtimeHours)) {
          row.overtimeHours = rec.overtimeHours;
        }
        if (rec.isEarlyDeparture) {
          row.isEarlyDeparture = true;
          row.earlyDepartureMinutes = rec.earlyDepartureMinutes;
        }
      }

      if (rec.missingInPunch) {
        row.hasMissingIn = true;
        row.missingInRecord = rec;
      }
      if (rec.isAmbiguousSinglePunch) {
        row.hasAmbiguous = true;
        row.ambiguousRecord = rec;
      }
      if (rec.isReturnFromPass) row.hasPassReturn = true;
      if (rec.ambiguousResolution === 'temporary_pass') row.hasTemporaryPass = true;
      if (rec.isMissedPunch) {
        row.hasMissedPunch = true;
        row.missedPunchReason = rec.missedPunchReason;
      }
      if (rec.isDuplicateIgnored) row.isDuplicateIgnored = true;
      if (rec.isHROverride || rec.isManual) row.isHROverride = true;

      if (rec.deviceName && !row.deviceNames.includes(rec.deviceName)) {
        row.deviceNames.push(rec.deviceName);
      }
      if (rec.punchType && !row.punchTypes.includes(rec.punchType)) {
        row.punchTypes.push(rec.punchType);
      }
      if (rec.manualNote && !row.notes.includes(rec.manualNote)) {
        row.notes.push(rec.manualNote);
      }

      // Check if worker punched on a scheduled leave day (⚠️ قطع إجازة)
      const isOnLeaveDay = leaves.some((l) =>
        Number(l.workerCode) === Number(rec.workerCode) && (
          (l.startDate && l.endDate && rec.displayDate >= l.startDate && rec.displayDate <= l.endDate) ||
          (l.specificDates && l.specificDates.includes(rec.displayDate))
        )
      );
      if (isOnLeaveDay && !row.notes.includes('⚠️ قطع إجازة')) {
        row.notes.push('⚠️ قطع إجازة');
      }
    });

    const rows = Array.from(map.values());
    rows.sort((a, b) => b.lastPunchTime.localeCompare(a.lastPunchTime));
    return rows;
  }, [filteredRecords, leaves]);

  // Pagination calculation based on grouped daily rows
  const totalPages = Math.max(1, Math.ceil(groupedRows.length / pageSize));
  const validPage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const startIndex = (validPage - 1) * pageSize;
    return groupedRows.slice(startIndex, startIndex + pageSize);
  }, [groupedRows, validPage, pageSize]);

  // Handle Export to Excel with full details
  const handleExportExcel = () => {
    if (filteredRecords.length === 0) return;
    const exportData = filteredRecords.map((r) => ({
      'كود العامل': r.workerCode,
      'اسم العامل': r.workerName,
      'القسم': r.department,
      'التاريخ': r.displayDate,
      'الوقت': r.displayTime,
      'الحالة': r.resolvedState === 'IN' ? 'حضور' : 'انصراف',
      'طريقة التسجيل': r.punchType === 'FACE' ? 'بصمة وجه' : r.punchType === 'CARD' ? 'كارت' : r.punchType === 'MANUAL' ? 'يدوي (HR)' : 'بصمة إصبع',
      'الماكينة': r.deviceName,
      'حالة الحركة': r.isMissedPunch ? 'بصمة ناقصة' : r.isHROverride ? 'معتمد HR' : r.isDuplicateIgnored ? 'تكرار مستبعد' : 'حركة سليمة',
      'ملاحظات': r.manualNote || '',
    }));

    const dateLabel = datePreset === 'today' ? 'اليوم' : datePreset === 'all' ? 'الكل' : datePreset;
    exportToExcel(
      exportData, 
      'سجل_الحركات', 
      `سجل_حركات_البصمة_${dateLabel}_${getLocalToday()}`
    );
  };

  const handleSaveManual = (e: React.FormEvent) => {
    e.preventDefault();
    const worker = workers.find((w) => w.code === manualWorkerCode);
    if (!worker) return;

    const workerShift = shifts.find((s) => s.id === worker.shiftId) || shifts[0];
    const otGraceMinutes = settings?.overtimeGraceMinutes ?? 30;

    let isOvertime = false;
    let overtimeHours: number | undefined = undefined;
    let lateMinutes: number | undefined = undefined;
    let autoNote = manualReason ? manualReason.trim() : 'تسجيل يدوي بواسطة HR';

    if (manualType === 'OUT') {
      const shiftEndStr = workerShift ? workerShift.endTime : (worker.shiftId === 'bangladeshi' ? '18:30' : (settings?.standardShiftEnd || '16:30'));
      const [endH, endM] = shiftEndStr.split(':').map((v: string) => parseInt(v, 10) || 0);
      const shiftEndMinutes = endH * 60 + endM;
      const [mH, mM] = manualTime.split(':').map((v: string) => parseInt(v, 10) || 0);
      const manualMinutes = mH * 60 + mM;
      const pastEnd = manualMinutes - shiftEndMinutes;

      if (pastEnd > otGraceMinutes) {
        isOvertime = true;
        overtimeHours = Number((pastEnd / 60).toFixed(2));
        autoNote += ` (إضافي متوقع: ${overtimeHours} س)`;
      }
    } else if (manualType === 'IN') {
      const shiftStartStr = workerShift ? workerShift.startTime : (settings?.standardShiftStart || '08:00');
      const [startH, startM] = shiftStartStr.split(':').map((v: string) => parseInt(v, 10) || 0);
      const shiftStartMinutes = startH * 60 + startM;
      const [mH, mM] = manualTime.split(':').map((v: string) => parseInt(v, 10) || 0);
      const manualMinutes = mH * 60 + mM;
      const graceMinutes = (workerShift ? workerShift.generalGraceMinutes : (settings?.defaultGraceMinutes ?? 15)) + (worker.customGraceMinutes || 0);
      const diff = Math.max(0, manualMinutes - (shiftStartMinutes + graceMinutes));
      if (diff > 0) {
        lateMinutes = diff;
        autoNote += ` (تأخير: ${diff} د)`;
      }
    }

    const newRecord: AttendanceRecord = {
      id: `man-${Date.now()}`,
      workerCode: worker.code,
      workerName: worker.name,
      department: worker.department,
      timestamp: `${manualDate}T${manualTime}:00`,
      displayDate: manualDate,
      displayTime: manualTime,
      rawState: manualType,
      resolvedState: manualType,
      deviceId: 0,
      deviceName: 'تسجيل يدوي',
      punchType: 'MANUAL',
      isManual: true,
      isHROverride: true,
      isMissedPunch: false,
      isDuplicateIgnored: false,
      isOvertime,
      overtimeHours,
      lateMinutes,
      manualNote: autoNote,
      manualEditor: manualEditor,
    };

    onAddManualRecord(newRecord);

    // Audit Log Entry (Point 7)
    if (onAddAuditRecord) {
      onAddAuditRecord({
        id: `audit-${Date.now()}`,
        timestamp: new Date().toISOString(),
        displayTime: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
        displayDate: getLocalToday(),
        modifiedBy: manualEditor || 'مسؤول الموارد البشرية',
        workerCode: worker.code,
        workerName: worker.name,
        recordId: newRecord.id,
        recordDate: manualDate,
        recordTime: manualTime,
        actionType: 'ADD_MANUAL_PUNCH',
        oldValue: 'لا يوجد',
        newValue: `${manualType === 'IN' ? 'حضور' : 'انصراف'} (${manualTime})`,
        reason: manualReason || 'إضافة حركة يدوية مباشرة',
      });
    }

    setShowManualModal(false);
    setManualReason('');
  };

  const handleStartEdit = (rec: AttendanceRecord) => {
    setEditingRecord(rec);
    setEditWorkerCode(rec.workerCode);
    setEditDate(rec.displayDate);
    setEditTime(rec.displayTime);
    setEditState(rec.resolvedState);
    setEditPunchType(rec.punchType || 'FINGERPRINT');
    setEditDeviceId(rec.deviceId);
    setEditLateMinutes(rec.lateMinutes || 0);
    setEditOvertimeHours(rec.overtimeHours !== undefined ? String(rec.overtimeHours) : '');
    setEditNote(rec.manualNote || '');
    setSelectedLinkedPassId(rec.linkedPermissionId || '');
  };

      const handleSaveEdit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!editingRecord) return;
      const worker = workerMap.get(editWorkerCode);
      const device = devices.find((d) => d.id === editDeviceId);
      const oldDesc = (editingRecord.resolvedState === 'IN' ? 'حضور' : 'انصراف') + ' (' + editingRecord.displayTime + ')';
      const newDesc = (editState === 'IN' ? 'حضور' : 'انصراف') + ' (' + editTime + ')';
      const isLinkedToPass = Boolean(selectedLinkedPassId);
      const updatedRecord: AttendanceRecord = {
      ...editingRecord,
      workerCode: editWorkerCode,
      workerName: worker ? worker.name : editingRecord.workerName,
      department: worker ? worker.department : editingRecord.department,
      displayDate: editDate,
      displayTime: editTime,
      timestamp: editDate + 'T' + editTime + ':00',
      rawState: editState,
      resolvedState: editState,
      punchType: editPunchType,
      deviceId: editDeviceId,
      deviceName: device ? device.name : editingRecord.deviceName,
      isManual: true,
      isHROverride: true,
      isMissedPunch: false,
      missingInPunch: false,
      isDuplicateIgnored: false,
      isEarlyDeparture: isLinkedToPass ? false : undefined,
      earlyDepartureMinutes: isLinkedToPass ? 0 : undefined,
      earlyDepartureReason: undefined,
      linkedPermissionId: selectedLinkedPassId || undefined,
      lateMinutes: editState === 'IN' && editLateMinutes > 0 ? editLateMinutes : undefined,
      overtimeHours: isLinkedToPass ? undefined : (editOvertimeHours.trim() === '' ? undefined : Number(editOvertimeHours)),
      isOvertime: isLinkedToPass ? false : Number(editOvertimeHours) > 0,
      ...(isLinkedToPass && editState === 'OUT'
      ? {
      isEarlyDeparture: false,
      earlyDepartureMinutes: 0,
      earlyDepartureReason: undefined,
      }
      : {}),
      manualNote: isLinkedToPass
      ? 'انصراف بتصريح معتمد'
      : (editNote.trim() ? editNote.trim() : 'تم التعديل والاعتماد يدوياً (HR Override)'),
      };
      if (onUpdateRecord) {
      onUpdateRecord(updatedRecord);
      }
      if (isLinkedToPass && onUpdateGatePass) {
      const matchedPass = gatePasses.find((p) => p.id === selectedLinkedPassId);
      if (matchedPass) {
      onUpdateGatePass({
      ...matchedPass,
      status: 'completed',
      returnTime: matchedPass.type === 'rest_of_day'
      ? matchedPass.returnTime
      : (editTime ? editTime.slice(0, 5) : matchedPass.returnTime),
      });
      }
      }
      if (onAddAuditRecord) {
      onAddAuditRecord({
      id: 'audit-' + Date.now(),
      timestamp: new Date().toISOString(),
      displayTime: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
      displayDate: getLocalToday(),
      modifiedBy: 'مسؤول الموارد البشرية',
      workerCode: editWorkerCode,
      workerName: worker ? worker.name : editingRecord.workerName,
      recordId: editingRecord.id,
      recordDate: editDate,
      recordTime: editTime,
      actionType: 'MANUAL_EDIT',
      oldValue: oldDesc,
      newValue: isLinkedToPass ? newDesc + ' -انصراف بتصريح معتمد' : newDesc,
      reason: isLinkedToPass
      ? 'ربط حركة البصمة بتصريح معتمد وتعديلها يدوياً'
      : (editNote.trim() || 'تعديل بيانات البصمة يدوياً'),
      });
      }
      setEditingRecord(null);
      };

  const handleDeletePunch = (id: string) => {
    const target = records.find((r) => r.id === id);
    if (onDeleteRecord) {
      onDeleteRecord(id);
    }

    // Audit Log Entry (Point 7)
    if (onAddAuditRecord && target) {
      onAddAuditRecord({
        id: `audit-${Date.now()}`,
        timestamp: new Date().toISOString(),
        displayTime: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
        displayDate: getLocalToday(),
        modifiedBy: 'مسؤول الموارد البشرية',
        workerCode: target.workerCode,
        workerName: target.workerName,
        recordId: target.id,
        recordDate: target.displayDate,
        recordTime: target.displayTime,
        actionType: 'DELETE_PUNCH',
        oldValue: `${target.resolvedState === 'IN' ? 'حضور' : 'انصراف'} (${target.displayTime})`,
        newValue: 'حذف نهائي من السجلات',
        reason: 'حذف حركة بصمة خاطئة أو مكررة يدوياً',
      });
    }

    setDeleteConfirmId(null);
  };

  // Point 4: Ambiguous Window Resolution Popup Handler (Bug 2 & 3: 3 Choices)
  const handleConfirmAmbiguousResolution = () => {
    if (!resolvingRecord || !onUpdateRecord) return;
    const worker = workerMap.get(resolvingRecord.workerCode);
    const workerName = worker?.name || resolvingRecord.workerName;
    const nowIso = new Date().toISOString();
    const curTime = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    const curDate = getLocalToday();

    if (resolutionChoice === 'duplicate') {
      const updated: AttendanceRecord = {
        ...resolvingRecord,
        isAmbiguousSinglePunch: false,
        ambiguousResolution: 'duplicate',
        isDuplicateIgnored: true,
        isHROverride: true,
        isMissedPunch: false,
        missedPunchReason: undefined,
        manualNote: 'تم تجاهل بصمة مكررة من HR',
      };
      onUpdateRecord(updated);

      if (onAddAuditRecord) {
        onAddAuditRecord({
          id: `audit-${Date.now()}`,
          timestamp: nowIso,
          displayTime: curTime,
          displayDate: curDate,
          modifiedBy: 'مسؤول الموارد البشرية',
          workerCode: resolvingRecord.workerCode,
          workerName: workerName,
          recordId: resolvingRecord.id,
          recordDate: resolvingRecord.displayDate,
          recordTime: resolvingRecord.displayTime,
          actionType: 'RESOLVE_AMBIGUOUS_DUPLICATE',
          oldValue: `بصمة في نافذة الغموض (${resolvingRecord.displayTime})`,
          newValue: 'تم تجاهل بصمة مكررة من HR',
          reason: 'تم تجاهل بصمة مكررة من HR لوجود بصمة حضور صباحية سابقة',
        });
      }
    } else if (resolutionChoice === 'temporary_pass') {
      const passId = `pass-${Date.now()}`;
      const updated: AttendanceRecord = {
        ...resolvingRecord,
        rawState: 'OUT',
        resolvedState: 'OUT',
        isAmbiguousSinglePunch: false,
        ambiguousResolution: 'temporary_pass',
        expectedReturnTime: expectedReturnTime,
        linkedPermissionId: passId,
        isHROverride: true,
        isManual: true,
        isMissedPunch: false,
        missedPunchReason: undefined,
        manualNote: `تصريح خروج مؤقت (عودة متوقعة: ${expectedReturnTime}) - ${passReason}`,
      };
      onUpdateRecord(updated);

      // Create Gate Pass automatically
      if (onAddGatePass) {
        const newPass: GatePass = {
          id: passId,
          workerCode: resolvingRecord.workerCode,
          workerName: workerName,
          department: resolvingRecord.department,
          date: resolvingRecord.displayDate,
          exitTime: resolvingRecord.displayTime,
          returnTime: expectedReturnTime,
          type: 'temporary',
          reason: 'personal_excused',
          reasonText: passReason,
          approvedBy: 'مسؤول الموارد البشرية',
          status: 'active',
        };
        onAddGatePass(newPass);
      }

      // Record in Audit Log (Point 7)
      if (onAddAuditRecord) {
        onAddAuditRecord({
          id: `audit-${Date.now()}`,
          timestamp: nowIso,
          displayTime: curTime,
          displayDate: curDate,
          modifiedBy: 'مسؤول الموارد البشرية',
          workerCode: resolvingRecord.workerCode,
          workerName: workerName,
          recordId: resolvingRecord.id,
          recordDate: resolvingRecord.displayDate,
          recordTime: resolvingRecord.displayTime,
          actionType: 'RESOLVE_AMBIGUOUS_PASS',
          oldValue: `بصمة في نافذة الغموض (${resolvingRecord.displayTime})`,
          newValue: `تصريح مؤقت حتى ${expectedReturnTime}`,
          reason: passReason,
        });
      }
    } else if (resolutionChoice === 'out_with_pass') {
      const selectedPass = matchingAmbiguousPasses.find((p) => p.id === selectedAmbiguousPassId) || matchingAmbiguousPasses[0];
      if (!selectedPass) return;

      const updated: AttendanceRecord = {
        ...resolvingRecord,
        rawState: 'OUT',
        resolvedState: 'OUT',
        isAmbiguousSinglePunch: false,
        ambiguousResolution: 'out_with_pass',
        linkedPermissionId: selectedPass.id,
        isHROverride: true,
        isManual: true,
        isMissedPunch: false,
        missedPunchReason: undefined,
        isEarlyDeparture: false,
        earlyDepartureMinutes: 0,
        earlyDepartureReason: undefined,
        isOvertime: false,
        overtimeHours: 0,
        manualNote: 'انصراف بتصريح معتمد',
      };
      onUpdateRecord(updated);

      if (onUpdateGatePass) {
        onUpdateGatePass({
          ...selectedPass,
          status: 'completed',
          returnTime: selectedPass.type === 'rest_of_day'
            ? selectedPass.returnTime
            : resolvingRecord.displayTime.slice(0, 5),
        });
      }

      if (onAddAuditRecord) {
        onAddAuditRecord({
          id: `audit-${Date.now()}`,
          timestamp: nowIso,
          displayTime: curTime,
          displayDate: curDate,
          modifiedBy: 'مسؤول الموارد البشرية',
          workerCode: resolvingRecord.workerCode,
          workerName: workerName,
          recordId: resolvingRecord.id,
          recordDate: resolvingRecord.displayDate,
          recordTime: resolvingRecord.displayTime,
          actionType: 'RESOLVE_AMBIGUOUS_OUT_WITH_PASS',
          oldValue: `بصمة في نافذة الغموض (${resolvingRecord.displayTime})`,
          newValue: `انصراف بتصريح معتمد (${selectedPass.reasonText})`,
          reason: `ربط البصمة بتصريح #${selectedPass.id} واعتمادها كانصراف بتصريح`,
        });
      }
    } else if (resolutionChoice === 'late_in') {
      // Choice 3 (Bug 2 & 3): Late IN
      const workerShift = shifts.find((s) => s.id === worker?.shiftId) || shifts[0];
      const shiftStartStr = workerShift ? workerShift.startTime : (settings?.standardShiftStart || '08:00');
      const [sH, sM] = shiftStartStr.split(':').map((v: string) => parseInt(v, 10) || 0);
      const shiftStartMinutes = sH * 60 + sM;
      const [pHStr, pMStr] = (resolvingRecord.displayTime || '12:00').split(':');
      const punchMinutes = (parseInt(pHStr, 10) || 12) * 60 + (parseInt(pMStr, 10) || 0);
      const graceMinutes = (workerShift ? workerShift.generalGraceMinutes : (settings?.defaultGraceMinutes ?? 15)) + (worker?.customGraceMinutes || 0);
      const rawLateMinutes = Math.max(0, punchMinutes - (shiftStartMinutes + graceMinutes));

      // Point 1: Search GatePasses for delay permissions for this worker on this date
      const delayPass = gatePasses.find((gp) =>
        gp.workerCode === resolvingRecord.workerCode &&
        gp.date === resolvingRecord.displayDate &&
        (gp.type === 'delay' || (gp.reasonText && gp.reasonText.includes('تأخير')) || (gp.reasonText && gp.reasonText.includes('إذن تأخير')))
      );

      let approvedDelayMinutes = 0;
      if (delayPass) {
        if (delayPass.returnTime && delayPass.exitTime) {
          const [eH, eM] = delayPass.exitTime.split(':').map((v) => parseInt(v, 10) || 0);
          const [rH, rM] = delayPass.returnTime.split(':').map((v) => parseInt(v, 10) || 0);
          approvedDelayMinutes = Math.max(0, (rH * 60 + rM) - (eH * 60 + eM));
        } else if (delayPass.returnTime) {
          const [rH, rM] = delayPass.returnTime.split(':').map((v) => parseInt(v, 10) || 0);
          approvedDelayMinutes = Math.max(0, (rH * 60 + rM) - shiftStartMinutes);
        } else {
          approvedDelayMinutes = 120; // 2 hours default if unspecified
        }
      }

      let calculatedLateMinutes = rawLateMinutes;
      let lateNote = rawLateMinutes > 0 
        ? `اعتماد حضور متأخر (+${rawLateMinutes} د تأخير بعد سماحية ${graceMinutes} د من ${shiftStartStr})`
        : `اعتماد حضور ضمن فترة السماح (${graceMinutes} د)`;

      if (delayPass && approvedDelayMinutes > 0) {
        if (rawLateMinutes <= approvedDelayMinutes) {
          calculatedLateMinutes = 0;
          lateNote = `حضور متأخر بإذن (تمت تغطية التأخير بالكامل بموجب إذن التأخير حتى ${delayPass.returnTime || '-'})`;
        } else {
          calculatedLateMinutes = rawLateMinutes - approvedDelayMinutes;
          lateNote = `حضور متأخر بإذن جزئي: تم خصم ${approvedDelayMinutes} دقيقة إذن، والمتبقي ${calculatedLateMinutes} دقيقة تأخير`;
        }
      }

      if (passReason) {
        lateNote += ` - ${passReason}`;
      }

      const updated: AttendanceRecord = {
        ...resolvingRecord,
        rawState: 'IN',
        resolvedState: 'IN',
        isAmbiguousSinglePunch: false,
        ambiguousResolution: 'late_in',
        lateMinutes: calculatedLateMinutes,
        linkedPermissionId: delayPass?.id,
        isHROverride: true,
        isManual: true,
        isMissedPunch: false,
        missingInPunch: false,
        missedPunchReason: undefined,
        manualNote: lateNote,
      };
      onUpdateRecord(updated);

      if (onAddAuditRecord) {
        onAddAuditRecord({
          id: `audit-${Date.now()}`,
          timestamp: nowIso,
          displayTime: curTime,
          displayDate: curDate,
          modifiedBy: 'مسؤول الموارد البشرية',
          workerCode: resolvingRecord.workerCode,
          workerName: workerName,
          recordId: resolvingRecord.id,
          recordDate: resolvingRecord.displayDate,
          recordTime: resolvingRecord.displayTime,
          actionType: 'RESOLVE_AMBIGUOUS_LATE_IN',
          oldValue: `بصمة في نافذة الغموض (${resolvingRecord.displayTime})`,
          newValue: calculatedLateMinutes === 0 
            ? `حضور متأخر بإذن (0 د تأخير - مغطى بإذن)` 
            : `اعتماد كحضور متأخر (+${calculatedLateMinutes} د تأخير)`,
          reason: lateNote,
        });
      }
    } else {
      // Choice 2: Final OUT
      const updated: AttendanceRecord = {
        ...resolvingRecord,
        rawState: 'OUT',
        resolvedState: 'OUT',
        isAmbiguousSinglePunch: false,
        ambiguousResolution: 'final_out',
        isHROverride: true,
        isManual: true,
        isMissedPunch: false,
        missedPunchReason: undefined,
        manualNote: 'انصراف نهائي معتمد (إغلاق يوم العامل)',
      };
      onUpdateRecord(updated);

      // Record in Audit Log (Point 7)
      if (onAddAuditRecord) {
        onAddAuditRecord({
          id: `audit-${Date.now()}`,
          timestamp: nowIso,
          displayTime: curTime,
          displayDate: curDate,
          modifiedBy: 'مسؤول الموارد البشرية',
          workerCode: resolvingRecord.workerCode,
          workerName: workerName,
          recordId: resolvingRecord.id,
          recordDate: resolvingRecord.displayDate,
          recordTime: resolvingRecord.displayTime,
          actionType: 'RESOLVE_AMBIGUOUS_OUT',
          oldValue: `بصمة في نافذة الغموض (${resolvingRecord.displayTime})`,
          newValue: 'انصراف نهائي',
          reason: 'اعتماد انصراف نهائي وإغلاق اليوم',
        });
      }
    }

    setResolvingRecord(null);
  };

  // Point 5 & Bug 1 Fix: Missing IN Manual Addition Handler (Zero mutation of original OUT machine punch!)
  const handleConfirmOverrideToIn = () => {
    if (!overridingRecord || !onAddManualRecord) return;
    const worker = workerMap.get(overridingRecord.workerCode);
    const workerName = worker?.name || overridingRecord.workerName;
    const nowIso = new Date().toISOString();
    const curTime = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    const curDate = getLocalToday();
    const targetDate = overridingRecord.workDate || overridingRecord.displayDate;

    // CRITICAL: DO NOT MUTATE THE ORIGINAL OUT RECORD!
    // Create a new manual punch for the morning IN:
    const newInRecord: AttendanceRecord = {
      id: `manual-in-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      workerCode: overridingRecord.workerCode,
      workerName: workerName,
      department: worker?.department || overridingRecord.department,
      timestamp: `${targetDate}T${missingInTime}:00`,
      displayDate: targetDate,
      workDate: targetDate,
      displayTime: missingInTime,
      rawState: 'IN',
      resolvedState: 'IN',
      punchType: 'MANUAL',
      deviceId: 0,
      deviceName: 'تسجيل يدوي (تصحيح حضور صباحي)',
      isManual: true,
      isHROverride: true,
      manualEditor: missingInEditor,
      manualNote: `تصحيح حضور ناقص (مرتبط بانصراف ${overridingRecord.displayTime}) - السبب: ${overrideReason}`,
      missingInPunch: false,
      isMissedPunch: false,
    };

    onAddManualRecord(newInRecord);

    // Record in Audit Log (Point 7)
    if (onAddAuditRecord) {
      onAddAuditRecord({
        id: `audit-${Date.now()}`,
        timestamp: nowIso,
        displayTime: curTime,
        displayDate: curDate,
        modifiedBy: missingInEditor,
        workerCode: overridingRecord.workerCode,
        workerName: workerName,
        recordId: overridingRecord.id,
        recordDate: targetDate,
        recordTime: overridingRecord.displayTime,
        actionType: 'RESOLVE_MISSING_IN',
        oldValue: `بصمة انصراف منفردة (${overridingRecord.displayTime}) دون حضور صباحي`,
        newValue: `إضافة بصمة حضور جديدة الساعة (${missingInTime}) والإبقاء على الانصراف دون تغيير`,
        reason: overrideReason,
      });
    }

    setOverridingRecord(null);
  };

  return (
    <div className="space-y-3.5">
      {/* Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
            <Fingerprint className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <span>سجل حركات البصمة</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-blue-400 font-mono border border-slate-700">
                {filteredRecords.length.toLocaleString('ar-EG')} حركة
              </span>
            </h2>
            <p className="text-[11px] text-slate-400">
              إجمالي السجلات المسحوبة: <span className="font-mono text-slate-300 font-bold">{records.length.toLocaleString('ar-EG')}</span>
              {detectedDuplicatesCount > 0 && (
                <span className="text-amber-400 mr-2">
                  (تم رصد {detectedDuplicatesCount} بصمة مكررة)
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Deduplication Toggle (Smart 1-Hour Rule) */}
          <button
            onClick={() => {
              setFilterDuplicates(!filterDuplicates);
              setCurrentPage(1);
            }}
            title="تجاهل تكرار البصمة الأقل من ساعة واحدة (Smart Deduplication)"
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
              filterDuplicates
                ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {filterDuplicates ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>استبعاد التكرار (&lt; 1 ساعة)</span>
            {detectedDuplicatesCount > 0 && filterDuplicates && (
              <span className="px-1.5 py-0.2 rounded-full bg-blue-800 text-[10px] font-mono">
                -{detectedDuplicatesCount}
              </span>
            )}
          </button>

          {/* Add Manual Record */}
          {workers.length > 0 && (
            <button
              onClick={() => {
                setManualWorkerCode(workers[0].code);
                setShowManualModal(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة حركة يدوية</span>
            </button>
          )}

          {/* Export to Excel */}
          {filteredRecords.length > 0 && (
            <button
              onClick={handleExportExcel}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              <span>تصدير Excel ({filteredRecords.length})</span>
            </button>
          )}

          {/* HR Audit Log Modal Button (Point 7) */}
          <button
            onClick={() => setShowAuditModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-900/30 hover:bg-purple-900/50 text-purple-300 text-xs font-medium border border-purple-700/50 transition-colors cursor-pointer"
            title="سجل تدقيق تعديلات الموارد البشرية (Audit Log)"
          >
            <History className="w-3.5 h-3.5 text-purple-400" />
            <span>سجل التدقيق ({auditLog.length})</span>
          </button>
        </div>
      </div>

      {/* Date Range Selection Bar */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-400 font-medium flex items-center gap-1 ml-1">
            <Calendar className="w-3.5 h-3.5 text-blue-400" />
            <span>نطاق العرض:</span>
          </span>

          <button
            onClick={() => { setDatePreset('all'); setCurrentPage(1); }}
            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
              datePreset === 'all'
                ? 'bg-blue-600 text-white font-medium shadow-sm'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            كل السجلات (الأرشيف)
          </button>

          <button
            onClick={() => { setDatePreset('today'); setCurrentPage(1); }}
            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
              datePreset === 'today'
                ? 'bg-blue-600 text-white font-medium shadow-sm'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            اليوم فقط
          </button>

          <button
            onClick={() => { setDatePreset('yesterday'); setCurrentPage(1); }}
            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
              datePreset === 'yesterday'
                ? 'bg-blue-600 text-white font-medium shadow-sm'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            أمس
          </button>

          <button
            onClick={() => { setDatePreset('week'); setCurrentPage(1); }}
            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
              datePreset === 'week'
                ? 'bg-blue-600 text-white font-medium shadow-sm'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            آخر 7 أيام
          </button>

          <button
            onClick={() => { setDatePreset('month'); setCurrentPage(1); }}
            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
              datePreset === 'month'
                ? 'bg-blue-600 text-white font-medium shadow-sm'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            الشهر الحالي
          </button>

          <button
            onClick={() => { setDatePreset('custom'); setCurrentPage(1); }}
            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
              datePreset === 'custom'
                ? 'bg-blue-600 text-white font-medium shadow-sm'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            فترة مخصصة
          </button>
        </div>

        {datePreset === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">من:</span>
            <CustomDatePicker
              value={customFromDate}
              onChange={(val) => { setCustomFromDate(val); setCurrentPage(1); }}
            />
            <span className="text-slate-400">إلى:</span>
            <CustomDatePicker
              value={customToDate}
              onChange={(val) => { setCustomToDate(val); setCurrentPage(1); }}
            />
          </div>
        )}
      </div>

      {/* Advanced Search & Filtering Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-lg p-2.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            placeholder="بحث باسم العامل، الكود، أو القسم..."
            className="w-full bg-slate-950 border border-slate-800 rounded pr-8 pl-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        {departments.length > 0 && (
          <select
            value={selectedDept}
            onChange={(e) => { setSelectedDept(e.target.value); setCurrentPage(1); }}
            className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            <option value="all">كل الأقسام</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        )}

        <select
          value={selectedState}
          onChange={(e) => { setSelectedState(e.target.value); setCurrentPage(1); }}
          className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
        >
          <option value="all">كل الحركات</option>
          <option value="IN">حضور فقط</option>
          <option value="OUT">انصراف فقط</option>
          <option value="AMBIGUOUS">بصمات غامضة تحتاج قرار HR ({ambiguousCount})</option>
          <option value="MISSING_IN">تسوية حضور مطلوبة ({missingInCount})</option>
          <option value="MISSED">بصمات تحتاج تسوية ({missedPunchesCount})</option>
          <option value="HR_OVERRIDE">معتمد ومعدل يدوياً (HR)</option>
        </select>

        {devices.length > 0 && (
          <select
            value={selectedDeviceId}
            onChange={(e) => { setSelectedDeviceId(e.target.value); setCurrentPage(1); }}
            className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
          >
            <option value="all">كل الماكينات</option>
            {devices.map((d) => (
              <option key={d.id} value={String(d.id)}>{d.name} ({d.ip})</option>
            ))}
          </select>
        )}

        {/* Page Size */}
        <select
          value={pageSize}
          onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
          className="bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-300 font-mono focus:outline-none focus:border-blue-500 cursor-pointer"
        >
          <option value={50}>50 في الصفحة</option>
          <option value={100}>100 في الصفحة</option>
          <option value={250}>250 في الصفحة</option>
          <option value={500}>500 في الصفحة</option>
        </select>
      </div>

      {/* Main Records Table with High-Performance Rendering */}
      <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden shadow-sm">
        {paginatedRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-slate-950 text-slate-400 text-[11px] border-b border-slate-800">
                  <th className="py-2.5 px-3 font-semibold">كود العامل</th>
                  <th className="py-2.5 px-3 font-semibold">اسم العامل</th>
                  <th className="py-2.5 px-3 font-semibold">القسم</th>
                  <th className="py-2.5 px-3 font-semibold">التاريخ</th>
                  <th className="py-2.5 px-3 font-semibold text-center text-emerald-400">حضور (Check-In)</th>
                  <th className="py-2.5 px-3 font-semibold text-center text-blue-400">انصراف (Check-Out)</th>
                  <th className="py-2.5 px-3 font-semibold text-center">طريقة البصمة</th>
                  <th className="py-2.5 px-3 font-semibold">الماكينة</th>
                  <th className="py-2.5 px-3 font-semibold">ملاحظات</th>
                  <th className="py-2.5 px-3 font-semibold text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {paginatedRows.map((row) => (
                  <tr 
                    key={row.rowKey} 
                    className={`hover:bg-slate-850 transition-colors ${
                      row.isDuplicateIgnored 
                        ? 'bg-amber-950/20 opacity-75' 
                        : row.hasAmbiguous
                          ? 'bg-amber-950/30 border-l-2 border-amber-500'
                          : row.hasMissedPunch 
                            ? 'bg-rose-950/15' 
                            : ''
                    }`}
                  >
                    <td className="py-2 px-3 text-slate-300 font-bold">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-blue-300 text-[11px]">
                        {row.workerCode}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-white font-sans font-medium">
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{row.workerName}</span>
                          {row.isHROverride && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-sans font-normal" title="حركة معتمدة أو مضافة يدوياً بواسطة HR">
                              معتمد HR
                            </span>
                          )}
                          {row.allPunches.length > 1 && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-blue-300 border border-slate-700 font-mono" title="عدد الحركات المسجلة لهذا اليوم">
                              {row.allPunches.length} حركات
                            </span>
                          )}
                        </div>

                        {row.hasMissingIn && row.missingInRecord && (
                          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                            <span className="text-[10px] px-2 py-0.5 rounded bg-rose-600 text-white font-sans font-bold flex items-center gap-1 border border-rose-700 animate-pulse">
                              <AlertCircle className="w-3 h-3" />
                              <span>تسوية حضور مطلوبة</span>
                            </span>
                            <button
                              onClick={() => {
                                setOverridingRecord(row.missingInRecord!);
                                setMissingInTime('08:00');
                                setMissingInEditor('مسؤول الموارد البشرية');
                                setOverrideReason('نسيان بصمة الصباح وتواجد بالعمل');
                              }}
                              className="px-2 py-0.5 rounded bg-rose-950/70 hover:bg-rose-900 text-rose-300 hover:text-white border border-rose-700 text-[10px] font-sans font-bold flex items-center gap-1 transition-colors cursor-pointer"
                              title="إضافة بصمة حضور صباحية جديدة للعامل دون المساس ببصمة الانصراف"
                            >
                              <Plus className="w-3 h-3" />
                              <span>إضافة حضور صباحي (IN)</span>
                            </button>
                          </div>
                        )}

                        {row.hasAmbiguous && row.ambiguousRecord && (
                          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-sans font-bold flex items-center gap-1 border border-amber-500/40">
                              <HelpCircle className="w-3 h-3 text-amber-400" />
                              <span>نافذة الغموض (12:00-15:59)</span>
                            </span>
                            {onUpdateRecord && (
                              <button
                                onClick={() => {
                                  const amb = row.ambiguousRecord!;
                                  const ambDate = amb.workDate || amb.displayDate;
                                  const matched = gatePasses.filter(
                                    (gp) =>
                                      Number(gp.workerCode) === Number(amb.workerCode) &&
                                      (gp.date === ambDate || gp.date === amb.displayDate) &&
                                      (gp.status === 'active' || gp.status === 'completed')
                                  );
                                  setResolvingRecord(amb);
                                  setSelectedAmbiguousPassId(matched[0]?.id || '');
                                  setResolutionChoice(amb.hasMorningIn ? 'duplicate' : 'temporary_pass');
                                  setExpectedReturnTime('14:30');
                                  setPassReason('تصريح شخصي معتمد');
                                }}
                                className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-sans font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-sm"
                                title="تحديد نوع البصمة: تصريح مؤقت أم انصراف نهائي؟"
                              >
                                <HelpCircle className="w-3 h-3" />
                                <span>تحديد نوع الحركة (HR)</span>
                              </button>
                            )}
                          </div>
                        )}

                        {row.hasPassReturn && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-sans font-bold border border-cyan-500/40 flex items-center gap-1 w-fit mt-0.5">
                            <CheckCheck className="w-2.5 h-2.5" />
                            <span>حضور بعد تصريح</span>
                          </span>
                        )}

                        {row.hasTemporaryPass && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-sans font-medium border border-amber-500/30 flex items-center gap-1 w-fit mt-0.5">
                            <span>تصريح مؤقت (خروج)</span>
                          </span>
                        )}

                        {row.hasMissedPunch && (
                          <span className="text-[9px] text-rose-400 font-sans flex items-center gap-1 mt-0.5" title={row.missedPunchReason}>
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            <span>{row.missedPunchReason || 'بصمة ناقصة'}</span>
                          </span>
                        )}

                        {row.isDuplicateIgnored && (
                          <span className="text-[9px] text-amber-400/80 font-sans mt-0.5">
                            تكرار مستبعد (أقل من ساعة)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-slate-300 font-sans text-[11px]">
                      {row.department}
                    </td>
                    <td className="py-2 px-3 text-slate-300 text-[11px]">
                      {row.displayDate}
                    </td>

                    {/* عمود حضور (Check-In) */}
                    <td className="py-2 px-3 text-center">
                      {row.checkInRecord ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="text-xs font-bold text-emerald-400 font-mono bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-500/30">
                            {row.checkInRecord.displayTime}
                          </span>
                          {(row.lateMinutes || 0) > 0 && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-sans font-bold" title={`تأخير: ${row.lateMinutes} دقيقة`}>
                              +{row.lateMinutes} د تأخير
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-600 font-mono text-sm font-bold">—</span>
                      )}
                    </td>

                    {/* عمود انصراف (Check-Out) */}
                    <td className="py-2 px-3 text-center">
                      {row.checkOutRecord ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="text-xs font-bold text-blue-400 font-mono bg-blue-950/40 px-2 py-0.5 rounded border border-blue-500/30">
                            {row.checkOutRecord.displayTime}
                          </span>
                          {row.isEarlyDeparture && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-sans" title={`انصراف مبكر: ${row.earlyDepartureMinutes || 0} دقيقة`}>
                              انصراف مبكر (-{row.earlyDepartureMinutes || 0} د)
                            </span>
                          )}
                          {(row.overtimeHours || 0) > 0 && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 font-sans font-bold" title={`إضافي: ${row.overtimeHours} ساعة`}>
                              +{row.overtimeHours} س إضافي
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-600 font-mono text-sm font-bold">—</span>
                      )}
                    </td>

                    {/* طريقة البصمة */}
                    <td className="py-2 px-3 text-center">
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        {row.punchTypes.map((pt, idx) => {
                          if (pt === 'FACE') {
                            return (
                              <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-medium bg-purple-500/15 text-purple-300 border border-purple-500/30">
                                <ScanFace className="w-3 h-3 text-purple-400 shrink-0" />
                                <span>وجه</span>
                              </span>
                            );
                          }
                          if (pt === 'CARD') {
                            return (
                              <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                <CreditCard className="w-3 h-3 text-amber-400 shrink-0" />
                                <span>كارت</span>
                              </span>
                            );
                          }
                          if (pt === 'MANUAL') {
                            return (
                              <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                                <Edit2 className="w-3 h-3 text-indigo-400 shrink-0" />
                                <span>يدوي</span>
                              </span>
                            );
                          }
                          return (
                            <span key={idx} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                              <Fingerprint className="w-3 h-3 text-cyan-400 shrink-0" />
                              <span>إصبع</span>
                            </span>
                          );
                        })}
                      </div>
                    </td>

                    {/* الماكينة */}
                    <td className="py-2 px-3 text-slate-300 font-sans text-[11px]">
                      {row.deviceNames.join('، ') || '—'}
                    </td>

                    {/* ملاحظات */}
                    <td className="py-2 px-3 text-slate-400 font-sans text-[11px]">
                      {row.notes.join(' | ') || '—'}
                    </td>

                    {/* إجراءات */}
                    <td className="py-2 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => {
                            if (row.allPunches.length === 1) {
                              handleStartEdit(row.allPunches[0]);
                            } else {
                              setMultiPunchModal({ mode: 'edit', row });
                            }
                          }}
                          className="p-1 rounded bg-slate-800 hover:bg-blue-600/30 text-slate-300 hover:text-blue-400 transition-colors cursor-pointer"
                          title={row.allPunches.length > 1 ? `اختيار حركة للتعديل (${row.allPunches.length} حركات مسجلة)` : 'تعديل بصمة العامل'}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        {onDeleteRecord && (
                          <button
                            onClick={() => {
                              if (row.allPunches.length === 1) {
                                setDeleteConfirmId(row.allPunches[0].id);
                              } else {
                                setMultiPunchModal({ mode: 'delete', row });
                              }
                            }}
                            className="p-1 rounded bg-slate-800 hover:bg-rose-600/30 text-slate-300 hover:text-rose-400 transition-colors cursor-pointer"
                            title={row.allPunches.length > 1 ? `اختيار حركة للحذف (${row.allPunches.length} حركات مسجلة)` : 'حذف الحركة'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10 text-center text-xs text-slate-400 space-y-2">
            <Info className="w-7 h-7 mx-auto text-slate-600 mb-1" />
            <p className="font-medium text-slate-300">لا توجد حركات مسجلة تطابق خيارات التصفية الحالية.</p>
            <p className="text-[11px] text-slate-500">
              جرّب اختيار "كل السجلات (الأرشيف)" أو إلغاء تفعيل "استبعاد التكرار" للاطلاع على كامل السجلات.
            </p>
          </div>
        )}

        {/* Pagination Bar */}
        {groupedRows.length > pageSize && (
          <div className="bg-slate-950 p-2.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-slate-400 font-mono text-[11px]">
              عرض السجلات من <span className="text-white font-bold">{((validPage - 1) * pageSize) + 1}</span> إلى{' '}
              <span className="text-white font-bold">{Math.min(validPage * pageSize, groupedRows.length)}</span> من أصل{' '}
              <span className="text-blue-400 font-bold">{groupedRows.length.toLocaleString('ar-EG')}</span> يوم عمل (إجمالي {filteredRecords.length.toLocaleString('ar-EG')} حركة)
            </div>

            <div className="flex items-center gap-1.5 font-mono">
              <button
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={validPage <= 1}
                className="px-2.5 py-1 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="font-sans text-xs">السابق</span>
              </button>

              <span className="text-slate-300 px-2 text-[11px]">
                صفحة <span className="text-white font-bold">{validPage}</span> من{' '}
                <span className="text-white font-bold">{totalPages}</span>
              </span>

              <button
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={validPage >= totalPages}
                className="px-2.5 py-1 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
              >
                <span className="font-sans text-xs">التالي</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Manual Modal */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h3 className="text-xs font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                <span>إضافة حركة يدوية (تصحيح HR)</span>
              </h3>
              <button 
                onClick={() => setShowManualModal(false)} 
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveManual} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-300 block mb-1">العامل:</label>
                <select
                  value={manualWorkerCode}
                  onChange={(e) => setManualWorkerCode(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-white cursor-pointer"
                >
                  {workers.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.code} - {w.name} ({w.department})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-300 block mb-1">نوع الحركة:</label>
                  <select
                    value={manualType}
                    onChange={(e) => setManualType(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-white cursor-pointer"
                  >
                    <option value="IN">حضور</option>
                    <option value="OUT">انصراف</option>
                  </select>
                </div>

                <div>
                  <label className="text-slate-300 block mb-1">الوقت:</label>
                  <input
                    type="time"
                    value={manualTime}
                    onChange={(e) => setManualTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-white font-mono"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-300 block mb-1">التاريخ:</label>
                <CustomDatePicker
                  value={manualDate}
                  onChange={(val) => setManualDate(val)}
                  className="w-full"
                />
              </div>

              <div>
                <label className="text-slate-300 block mb-1">سبب التسجيل اليدوي:</label>
                <input
                  type="text"
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-white"
                  placeholder="مثلاً: عطل قارئ البصمة، نسيان البصمة، مأمورية عمل..."
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="px-3 py-1.5 rounded bg-slate-800 text-slate-300 text-xs hover:bg-slate-700 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                >
                  حفظ الحركة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Punch Modal (Point 5) */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-blue-400" />
                <h3 className="text-sm font-bold text-white">
                  تعديل بصمة العامل #{editingRecord.workerCode} ({editingRecord.workerName})
                </h3>
              </div>
              <button 
                onClick={() => setEditingRecord(null)} 
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-300 block mb-1">كود العامل:</label>
                  <select
                    value={editWorkerCode}
                    onChange={(e) => setEditWorkerCode(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white cursor-pointer"
                  >
                    {workers.map((w) => (
                      <option key={w.code} value={w.code}>
                        {w.code} - {w.name} ({w.department})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-slate-300 block mb-1">نوع الحركة (حضور / انصراف):</label>
                  <select
                    value={editState}
                    onChange={(e) => setEditState(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white cursor-pointer"
                  >
                    <option value="IN">حضور (Check-In)</option>
                    <option value="OUT">انصراف (Check-Out)</option>
                  </select>
                </div>
              </div>

              {/* Stage 4: Retroactive Gate Pass Linking Section */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-slate-300 font-medium">ربط بتصريح (Link to Pass):</label>
                  {onNavigateToCreateGatePass && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRecord(null);
                        onNavigateToCreateGatePass({
                          workerCode: editWorkerCode,
                          date: editDate,
                          exitTime: editTime ? editTime.slice(0, 5) : '12:00',
                        });
                      }}
                      className="text-[11px] px-2.5 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/40 font-medium transition-colors cursor-pointer"
                    >
                      + الذهاب لإنشاء تصريح جديد
                    </button>
                  )}
                </div>
                <select
                  value={selectedLinkedPassId}
                  onChange={(e) => setSelectedLinkedPassId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-white cursor-pointer"
                >
                  <option value="">-- بدون ربط بتصريح --</option>
                  {editMatchingPasses.map((gp) => (
                    <option key={gp.id} value={gp.id}>
                      {gp.reasonText} ({gp.exitTime}{gp.returnTime ? ` - ${gp.returnTime}` : ''}) [{gp.status === 'active' ? 'ساري' : 'مكتمل'}]
                    </option>
                  ))}
                </select>
                {editMatchingPasses.length === 0 && (
                  <p className="text-[11px] text-slate-500">
                    لا توجد تصاريح سارية أو مكتملة مسجلة لهذا العامل بتاريخ {editDate}. يمكنك الضغط على "الذهاب لإنشاء تصريح جديد".
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-300 block mb-1">التاريخ:</label>
                  <CustomDatePicker
                    value={editDate}
                    onChange={(val) => setEditDate(val)}
                    className="w-full"
                  />
                </div>

                <div>
                  <label className="text-slate-300 block mb-1">الوقت الدقيق (ساعة:دقيقة:ثانية):</label>
                  <input
                    type="time"
                    step="1"
                    value={editTime}
                    onChange={(e) => setEditTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white font-mono"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-300 block mb-1">طريقة البصمة:</label>
                  <select
                    value={editPunchType}
                    onChange={(e) => setEditPunchType(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white cursor-pointer"
                  >
                    <option value="FINGERPRINT">بصمة يد (Fingerprint)</option>
                    <option value="FACE">بصمة وجه (Face)</option>
                    <option value="CARD">كارت (Card)</option>
                    <option value="MANUAL">يدوي / تصحيح إدارة (Manual)</option>
                  </select>
                </div>

                <div>
                  <label className="text-slate-300 block mb-1">الماكينة المسجل عليها:</label>
                  <select
                    value={editDeviceId}
                    onChange={(e) => setEditDeviceId(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white cursor-pointer"
                  >
                    <option value={0}>تسجيل يدوي (بدون ماكينة)</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} (#{d.id})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {editState === 'IN' && (
                <div>
                  <label className="text-slate-300 block mb-1">دقائق التأخير المرصودة (0 إذا كان في الموعد):</label>
                  <input
                    type="number"
                    min="0"
                    value={editLateMinutes}
                    onChange={(e) => setEditLateMinutes(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white font-mono"
                  />
                </div>
              )}

              {editState === 'OUT' && (
                <div>
                  <label className="text-slate-300 block mb-1">ساعات العمل الإضافي المعتمدة (اختياري):</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={editOvertimeHours}
                    onChange={(e) => setEditOvertimeHours(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white font-mono"
                    placeholder="مثلاً: 1.5 أو 2"
                  />
                </div>
              )}

              <div>
                <label className="text-slate-300 block mb-1">ملاحظات وسبب التعديل:</label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white"
                  placeholder="مثلاً: تصحيح خطأ بصمة خروج بدلاً من دخول، مأمورية عمل..."
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-3 py-1.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ التعديل</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-sm w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center gap-2 text-rose-400">
              <AlertCircle className="w-5 h-5" />
              <h3 className="text-sm font-bold text-white">تأكيد حذف حركة البصمة</h3>
            </div>
            <p className="text-xs text-slate-300">
              هل أنت متأكد من حذف هذه الحركة نهائياً من سجل الحركات؟ لا يمكن التراجع عن هذا الإجراء.
            </p>
            <div className="pt-2 flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                onClick={() => handleDeletePunch(deleteConfirmId)}
                className="px-3.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Point 4: Ambiguous Window Resolution Modal */}
      {resolvingRecord && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/40 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-amber-400">
                <HelpCircle className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">
                  نافذة الغموض والتصاريح (12:00 - 15:59)
                </h3>
              </div>
              <button 
                onClick={() => setResolvingRecord(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Worker Details Card */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">العامل:</span>
                <span className="font-bold text-white font-sans">
                  {resolvingRecord.workerName} (كود #{resolvingRecord.workerCode})
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">وقت وتاريخ البصمة:</span>
                <span className="font-mono text-amber-300 font-bold">
                  {resolvingRecord.displayDate} @ {resolvingRecord.displayTime}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">القسم:</span>
                <span className="text-slate-300 font-sans">{resolvingRecord.department}</span>
              </div>
            </div>

            {/* Question Prompt */}
            <div className="bg-amber-950/30 border border-amber-500/30 rounded-lg p-3 text-xs text-amber-200">
              <p className="font-bold mb-1">سؤال الموارد البشرية (HR Decision):</p>
              <p>البصمة دي تصريح مؤقت (بعودة) ولا انصراف نهائي؟</p>
            </div>

              {/* Selection Options */}
            <div className="space-y-2.5 text-xs">
              <label 
                onClick={() => setResolutionChoice('temporary_pass')}
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                  resolutionChoice === 'temporary_pass' 
                    ? 'bg-amber-950/40 border-amber-500 text-white' 
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="ambiguous_choice"
                  checked={resolutionChoice === 'temporary_pass'}
                  onChange={() => setResolutionChoice('temporary_pass')}
                  className="mt-0.5 text-amber-500 focus:ring-amber-500"
                />
                <div className="space-y-1">
                  <span className="font-bold text-sm block text-amber-300">1. تصريح خروج مؤقت (Temporary Pass)</span>
                  <span className="text-[11px] text-slate-400 block">
                    تسجيل خروج مؤقت وإصدار تصريح، واستثناء بصمة العودة من قاعدة التكرار لتسجيلها كـ "حضور بعد تصريح".
                  </span>
                </div>
              </label>

              {resolutionChoice === 'temporary_pass' && (
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2.5 text-xs mr-4">
                  <div>
                    <label className="text-slate-300 block mb-1 font-medium">وقت العودة المتوقع:</label>
                    <input
                      type="time"
                      value={expectedReturnTime}
                      onChange={(e) => setExpectedReturnTime(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded p-1.5 text-white font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 block mb-1 font-medium">سبب أو مبرر التصريح:</label>
                    <input
                      type="text"
                      value={passReason}
                      onChange={(e) => setPassReason(e.target.value)}
                      placeholder="مثلاً: مهمة عمل رسمية، عيادة التأمين، إذن شخصي..."
                      className="w-full bg-slate-900 border border-slate-700 rounded p-1.5 text-white"
                      required
                    />
                  </div>
                </div>
              )}

              {/* Stage 3: Out with Pass Option (only when matching gate passes exist) */}
              {matchingAmbiguousPasses.length > 0 && (
                <>
                  <label 
                    onClick={() => {
                      setResolutionChoice('out_with_pass');
                      if (!selectedAmbiguousPassId && matchingAmbiguousPasses[0]) {
                        setSelectedAmbiguousPassId(matchingAmbiguousPasses[0].id);
                      }
                    }}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                      resolutionChoice === 'out_with_pass' 
                        ? 'bg-cyan-950/40 border-cyan-500 text-white' 
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ambiguous_choice"
                      checked={resolutionChoice === 'out_with_pass'}
                      onChange={() => {
                        setResolutionChoice('out_with_pass');
                        if (!selectedAmbiguousPassId && matchingAmbiguousPasses[0]) {
                          setSelectedAmbiguousPassId(matchingAmbiguousPasses[0].id);
                        }
                      }}
                      className="mt-0.5 text-cyan-500 focus:ring-cyan-500"
                    />
                    <div className="space-y-1">
                      <span className="font-bold text-sm block text-cyan-300">انصراف بتصريح (Out with Pass)</span>
                      <span className="text-[11px] text-slate-400 block">
                        ربط هذه البصمة بتصريح مسجل للعامل في نفس اليوم وإغلاق التصريح تلقائياً دون خصم انصراف مبكر.
                      </span>
                    </div>
                  </label>

                  {resolutionChoice === 'out_with_pass' && (
                    <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2 text-xs mr-4">
                      <label className="text-slate-300 block font-medium">اختر التصريح المرتبط:</label>
                      <select
                        value={selectedAmbiguousPassId}
                        onChange={(e) => setSelectedAmbiguousPassId(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-white cursor-pointer"
                      >
                        {matchingAmbiguousPasses.map((gp) => (
                          <option key={gp.id} value={gp.id}>
                            {gp.reasonText} ({gp.exitTime}{gp.returnTime ? ` - ${gp.returnTime}` : ''}) [{gp.status === 'active' ? 'ساري' : 'مكتمل'}]
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}

              <label 
                onClick={() => setResolutionChoice('final_out')}
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                  resolutionChoice === 'final_out' 
                    ? 'bg-blue-950/40 border-blue-500 text-white' 
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="ambiguous_choice"
                  checked={resolutionChoice === 'final_out'}
                  onChange={() => setResolutionChoice('final_out')}
                  className="mt-0.5 text-blue-600 focus:ring-blue-500"
                />
                <div className="space-y-1">
                  <span className="font-bold text-sm block text-blue-300">انصراف نهائي (Final OUT)</span>
                  <span className="text-[11px] text-slate-400 block">
                    تسجيل انصراف نهائي للعامل وإغلاق اليوم بدون انتظار عودة، واحتساب الانصراف المبكر إن وُجد.
                  </span>
                </div>
              </label>

              {/* Task 2: If worker has a morning IN punch, replace Late IN with Duplicate Option */}
              {resolvingRecord.hasMorningIn ? (
                <label 
                  onClick={() => setResolutionChoice('duplicate')}
                  className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                    resolutionChoice === 'duplicate' 
                      ? 'bg-rose-950/40 border-rose-500 text-white' 
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="ambiguous_choice"
                    checked={resolutionChoice === 'duplicate'}
                    onChange={() => setResolutionChoice('duplicate')}
                    className="mt-0.5 text-rose-500 focus:ring-rose-500"
                  />
                  <div className="space-y-1">
                    <span className="font-bold text-sm block text-rose-300">بصمة إضافية / مكررة (Duplicate)</span>
                    <span className="text-[11px] text-slate-400 block">
                      تم رصد بصمة حضور صباحية سابقة لنفس العامل اليوم، سيتم استبعاد هذه البصمة كبصمة مكررة/إضافية مع الحفاظ عليها في السجل.
                    </span>
                  </div>
                </label>
              ) : (
                <label 
                  onClick={() => setResolutionChoice('late_in')}
                  className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                    resolutionChoice === 'late_in' 
                      ? 'bg-emerald-950/40 border-emerald-500 text-white' 
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="ambiguous_choice"
                    checked={resolutionChoice === 'late_in'}
                    onChange={() => setResolutionChoice('late_in')}
                    className="mt-0.5 text-emerald-600 focus:ring-emerald-500"
                  />
                  <div className="space-y-1">
                    <span className="font-bold text-sm block text-emerald-300">تسوية حضور (Late IN)</span>
                    <span className="text-[11px] text-slate-400 block">
                      اعتماد البصمة كـ حضور (IN)، ويحسب النظام التأخير آلياً من موعد بداية الوردية ({settings?.standardShiftStart || '08:00'} صباحاً) حتى وقت البصمة ({resolvingRecord.displayTime}).
                    </span>
                  </div>
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setResolvingRecord(null)}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmAmbiguousResolution}
                className="px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-bold cursor-pointer transition-colors"
              >
                تأكيد واعتماد القرار وتوثيق التدقيق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Point 5 & Bug 1 Fix: Missing IN Manual Addition Modal */}
      {overridingRecord && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-emerald-500/40 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-emerald-400">
                <Plus className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">
                  إضافة بصمة حضور صباحي مفقودة (Missing IN)
                </h3>
              </div>
              <button 
                onClick={() => setOverridingRecord(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-lg p-3 text-xs text-emerald-200 space-y-1">
              <p className="font-bold flex items-center gap-1.5 text-emerald-300">
                <CheckCheck className="w-4 h-4" />
                <span>حماية بيانات الماكينة الأصلية:</span>
              </p>
              <p className="text-[11px] leading-relaxed">
                لن يتم تغيير بصمة الانصراف الأصلية المسجلة من الماكينة (<span className="font-mono font-bold text-white">{overridingRecord.displayTime}</span>). سيقوم النظام بإضافة بصمة حضور صباحية جديدة ومستقلة لهذا اليوم لتوثيق حضور العامل مع الحفاظ الكامل على دقة السجلات.
              </p>
            </div>

            {/* Worker Info */}
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">العامل:</span>
                <span className="font-bold text-white">{overridingRecord.workerName} (#{overridingRecord.workerCode})</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">بصمة الانصراف الأصلية:</span>
                <span className="font-mono text-blue-300 font-bold">{overridingRecord.displayDate} @ {overridingRecord.displayTime}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">القسم:</span>
                <span className="text-slate-300">{overridingRecord.department}</span>
              </div>
            </div>

            {/* Input for missing morning check-in time */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="text-slate-300 block font-medium">وقت بصمة الحضور الصباحية:</label>
                <input
                  type="time"
                  value={missingInTime}
                  onChange={(e) => setMissingInTime(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white font-mono outline-none focus:border-emerald-500"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300 block font-medium">المسؤول المنفذ:</label>
                <input
                  type="text"
                  value={missingInEditor}
                  onChange={(e) => setMissingInEditor(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white outline-none focus:border-emerald-500"
                  required
                />
              </div>
            </div>

            {/* Override Reason Input */}
            <div className="text-xs space-y-1">
              <label className="text-slate-300 block font-medium">سبب ومبرر إضافة الحضور (يوثق بسجل التدقيق):</label>
              <input
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="مثلاً: نسيان البصمة الصباحية وتواجده بالعمل، عطل بالماكينة..."
                className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-white outline-none focus:border-emerald-500"
                required
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setOverridingRecord(null)}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmOverrideToIn}
                className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer transition-colors"
              >
                إضافة بصمة الحضور الصباحية وتوثيق التدقيق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Point 7: HR Audit Log Modal (سجل تدقيق التعديلات) */}
      {showAuditModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <span>سجل تدقيق تعديلات الموارد البشرية (HR Audit Log)</span>
                    <span className="px-2 py-0.5 rounded-full bg-purple-900/40 text-purple-300 text-xs font-mono border border-purple-700/50">
                      {auditLog.length} تعديل موثق
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    توثيق كامل لكافة التعديلات اليدوية، تغيير نوع الحركات، واعتمادات نافذة الغموض
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setShowAuditModal(false)}
                className="text-slate-400 hover:text-white text-base cursor-pointer p-1"
              >
                ✕
              </button>
            </div>

            {/* Audit Toolbar */}
            <div className="p-3 bg-slate-950/40 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditSearchQuery}
                  onChange={(e) => setAuditSearchQuery(e.target.value)}
                  placeholder="بحث في سجل التدقيق باسم العامل أو الكود أو نوع الإجراء..."
                  className="w-full bg-slate-900 border border-slate-800 rounded pr-8 pl-3 py-1.5 text-xs text-slate-200 outline-none focus:border-purple-500"
                />
              </div>

              {auditLog.length > 0 && (
                <button
                  onClick={() => {
                    const exportData = auditLog.map((item, idx) => ({
                      'م': idx + 1,
                      'التاريخ والوقت': `${item.displayDate} ${item.displayTime}`,
                      'المنفذ': item.modifiedBy,
                      'كود العامل': item.workerCode,
                      'اسم العامل': item.workerName,
                      'نوع الإجراء': item.actionType === 'RESOLVE_AMBIGUOUS_PASS'
                        ? 'اعتماد تصريح مؤقت'
                        : item.actionType === 'RESOLVE_AMBIGUOUS_OUT_WITH_PASS'
                        ? 'انصراف بتصريح معتمد'
                        : item.actionType === 'RESOLVE_AMBIGUOUS_OUT'
                        ? 'اعتماد انصراف نهائي'
                        : item.actionType === 'RESOLVE_AMBIGUOUS_LATE_IN'
                        ? 'تسوية حضور (Late IN)'
                        : item.actionType === 'RESOLVE_AMBIGUOUS_DUPLICATE'
                        ? 'بصمة إضافية / مكررة'
                        : (item.actionType === 'RESOLVE_MISSING_IN' || item.actionType === 'OVERRIDE_OUT_TO_IN')
                        ? 'إضافة حضور صباحي'
                        : item.actionType === 'MANUAL_EDIT'
                        ? 'تعديل يدوي'
                        : item.actionType === 'ADD_MANUAL_PUNCH'
                        ? 'إضافة حركة يدوية'
                        : 'حذف بصمة',
                      'القيمة السابقة': item.oldValue,
                      'القيمة الجديدة': item.newValue,
                      'سبب ومبرر التعديل': item.reason,
                    }));
                    exportToExcel(exportData, 'سجل_التدقيق_HR', `سجل_تدقيق_تعديلات_HR_${getLocalToday()}`);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                  <span>تصدير سجل التدقيق إلى Excel</span>
                </button>
              )}
            </div>

            {/* Audit Log Table */}
            <div className="flex-1 overflow-y-auto p-3">
              {auditLog.length > 0 ? (
                <div className="border border-slate-800 rounded-lg overflow-hidden">
                  <table className="w-full text-right text-xs">
                    <thead>
                      <tr className="bg-slate-950 text-slate-400 text-[11px] border-b border-slate-800">
                        <th className="py-2.5 px-3 font-semibold text-center w-10">م</th>
                        <th className="py-2.5 px-3 font-semibold">تاريخ ووقت الإجراء</th>
                        <th className="py-2.5 px-3 font-semibold">المسؤول (المنفذ)</th>
                        <th className="py-2.5 px-3 font-semibold">العامل</th>
                        <th className="py-2.5 px-3 font-semibold text-center">نوع الإجراء</th>
                        <th className="py-2.5 px-3 font-semibold">القيمة السابقة</th>
                        <th className="py-2.5 px-3 font-semibold">القيمة الجديدة</th>
                        <th className="py-2.5 px-3 font-semibold">السبب والمبرر</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-sans">
                      {auditLog
                        .filter((item) => {
                          if (!auditSearchQuery.trim()) return true;
                          const q = auditSearchQuery.toLowerCase();
                          return (
                            item.workerName.toLowerCase().includes(q) ||
                            String(item.workerCode).includes(q) ||
                            item.reason.toLowerCase().includes(q) ||
                            item.actionType.toLowerCase().includes(q)
                          );
                        })
                        .map((entry, idx) => (
                          <tr key={entry.id} className="hover:bg-slate-850/60 transition-colors">
                            <td className="py-2 px-3 text-center text-slate-500 font-mono text-[11px]">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-3 text-slate-300 font-mono text-[11px]">
                              {entry.displayDate} {entry.displayTime}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-200">
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">
                                {entry.modifiedBy}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span className="font-bold text-white block">{entry.workerName}</span>
                              <span className="text-[10px] text-blue-400 font-mono">#{entry.workerCode}</span>
                            </td>
                            <td className="py-2 px-3 text-center">
                              {entry.actionType === 'RESOLVE_AMBIGUOUS_PASS' ? (
                                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                  تصريح مؤقت
                                </span>
                              ) : entry.actionType === 'RESOLVE_AMBIGUOUS_OUT_WITH_PASS' ? (
                                <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">
                                  انصراف بتصريح
                                </span>
                              ) : entry.actionType === 'RESOLVE_AMBIGUOUS_OUT' ? (
                                <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-bold">
                                  انصراف نهائي
                                </span>
                              ) : entry.actionType === 'RESOLVE_AMBIGUOUS_LATE_IN' ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                  تسوية حضور
                                </span>
                              ) : entry.actionType === 'RESOLVE_AMBIGUOUS_DUPLICATE' ? (
                                <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                  بصمة مكررة
                                </span>
                              ) : (entry.actionType === 'RESOLVE_MISSING_IN' || entry.actionType === 'OVERRIDE_OUT_TO_IN') ? (
                                <span className="px-2 py-0.5 rounded bg-teal-500/20 text-teal-300 border border-teal-500/30 text-[10px] font-bold">
                                  إضافة حضور صباحي
                                </span>
                              ) : entry.actionType === 'ADD_MANUAL_PUNCH' ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                  إضافة يدوية
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-bold">
                                  تعديل حركة
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-400 text-[11px]">
                              {entry.oldValue}
                            </td>
                            <td className="py-2 px-3 font-medium text-emerald-300 text-[11px]">
                              {entry.newValue}
                            </td>
                            <td className="py-2 px-3 text-slate-300 text-[11px]">
                              {entry.reason}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-10 text-center text-xs text-slate-400 space-y-1">
                  <ShieldCheck className="w-8 h-8 mx-auto text-slate-600 mb-2" />
                  <p className="font-bold text-slate-300">لا توجد تعديلات يدوية مسجلة في سجل التدقيق حتى الآن.</p>
                  <p className="text-[11px] text-slate-500">
                    أي تعديل يقوم به مسؤول HR على البصمات الغامضة أو تصحيح الحركات سيظهر هنا تلقائياً بتوثيق كامل.
                  </p>
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-950/80 border-t border-slate-800 flex justify-end">
              <button
                onClick={() => setShowAuditModal(false)}
                className="px-4 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task 9: Multi-Punch Selection Modal for consolidated daily rows */}
      {multiPunchModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                {multiPunchModal.mode === 'edit' ? (
                  <Edit2 className="w-4 h-4 text-blue-400" />
                ) : (
                  <Trash2 className="w-4 h-4 text-rose-400" />
                )}
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {multiPunchModal.mode === 'edit'
                      ? 'تحديد حركة البصمة للتعديل'
                      : 'تحديد حركة البصمة للحذف'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    العامل: <span className="text-slate-200 font-bold">{multiPunchModal.row.workerName}</span> (#{multiPunchModal.row.workerCode}) | التاريخ: <span className="font-mono text-cyan-300">{multiPunchModal.row.displayDate}</span>
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setMultiPunchModal(null)} 
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-slate-300">
                يحتوي هذا اليوم على <span className="font-bold text-white font-mono">{multiPunchModal.row.allPunches.length}</span> حركات بصمة مسجلة. الرجاء اختيار الحركة التي ترغب في {multiPunchModal.mode === 'edit' ? 'تعديلها' : 'حذفها'}:
              </p>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {multiPunchModal.row.allPunches.map((punch, idx) => (
                  <div
                    key={punch.id || idx}
                    className="p-3 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-slate-800 text-slate-400 flex items-center justify-center font-mono text-[10px]">
                        {idx + 1}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            punch.resolvedState === 'IN'
                              ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/30'
                              : 'bg-blue-950/60 text-blue-300 border border-blue-500/30'
                          }`}>
                            {punch.resolvedState === 'IN' ? 'حضور (Check-In)' : 'انصراف (Check-Out)'}
                          </span>
                          <span className="font-mono font-bold text-white text-xs">
                            {punch.displayTime}
                          </span>
                          {punch.isHROverride && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                              معتمد HR
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-2">
                          <span>الماكينة: {punch.deviceName || 'بدون'}</span>
                          {punch.manualNote && (
                            <span className="text-slate-500">| {punch.manualNote}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const targetPunch = punch;
                        const mode = multiPunchModal.mode;
                        setMultiPunchModal(null);
                        if (mode === 'edit') {
                          handleStartEdit(targetPunch);
                        } else {
                          setDeleteConfirmId(targetPunch.id);
                        }
                      }}
                      className={`px-3 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                        multiPunchModal.mode === 'edit'
                          ? 'bg-blue-600 hover:bg-blue-500 text-white'
                          : 'bg-rose-600 hover:bg-rose-500 text-white'
                      }`}
                    >
                      {multiPunchModal.mode === 'edit' ? 'تعديل هذه الحركة' : 'حذف هذه الحركة'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setMultiPunchModal(null)}
                className="px-4 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
