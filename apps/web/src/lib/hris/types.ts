import type {
  AttendanceLogResult,
  AttendanceMethod,
  AttendanceStatus,
  EmploymentStatus,
  FaceStatus,
  FaceTemplateSource,
  Gender,
  HolidayType,
  PaginationMeta,
} from '@hris/shared';

/** Bentuk respons API organisasi & karyawan yang dipakai halaman web. */

export interface Ref {
  id: string;
  name: string;
}

export interface EmployeeListItem {
  id: string;
  companyId: string;
  employeeNo: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  employmentStatus: EmploymentStatus;
  joinDate: string;
  faceStatus: FaceStatus;
  allowRemote: boolean;
  isActive: boolean;
  deactivatedAt: string | null;
  hasAccount: boolean;
  accountActive: boolean;
  department: Ref | null;
  position: Ref | null;
  workLocation: Ref | null;
  manager: { id: string; fullName: string; employeeNo: string } | null;
}

export interface EmployeeDetail extends EmployeeListItem {
  birthDate: string | null;
  gender: Gender | null;
  address: string | null;
  createdAt: string;
  updatedAt: string;
  headOf: Ref | null;
  account: {
    id: string;
    email: string;
    isActive: boolean;
    isLocked: boolean;
    lastLoginAt: string | null;
    role: { id: string; code: string; name: string };
  } | null;
  counts: { documents: number; subordinates: number; devices: number };
  leaveBalances: {
    leaveType: { id: string; code: string; name: string };
    entitled: number;
    used: number;
    remaining: number;
  }[];
  attendanceThisMonth: { month: string; byStatus: Record<string, number> };
}

export interface EmployeeDocument {
  id: string;
  type: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: { id: string; email: string } | null;
}

export interface Lookups {
  companyId: string;
  departments: { id: string; code: string; name: string; parentId: string | null }[];
  positions: { id: string; name: string; level: number }[];
  workLocations: Ref[];
  roles: { id: string; code: string; name: string }[];
}

export interface Department {
  id: string;
  companyId: string;
  code: string;
  name: string;
  parentId: string | null;
  head: { id: string; fullName: string; employeeNo: string } | null;
  employeeCount: number;
}

export type DepartmentNode = Department & { children: DepartmentNode[] };

export interface Position {
  id: string;
  companyId: string;
  name: string;
  level: number;
  employeeCount: number;
}

export interface Company {
  id: string;
  name: string;
  code: string;
  timezone: string;
  employeeCount: number;
}

// ----------------------------------------------------------------- Fase 4: lokasi, shift, jadwal

export interface WorkLocation {
  id: string;
  companyId: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  radiusM: number;
  /** [longitude, latitude] (GeoJSON). */
  polygon: [number, number][] | null;
  timezone: string | null;
  effectiveTimezone: string;
  isActive: boolean;
  employeeCount: number;
  deviceCount: number;
}

export interface Shift {
  id: string;
  companyId: string;
  name: string;
  code: string;
  startMinute: number;
  endMinute: number;
  crossesMidnight: boolean;
  lateToleranceMin: number;
  earlyCheckinMin: number;
  breakMinutes: number;
  color: string | null;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  workMinutes: number;
  scheduleDayCount?: number;
}

export interface WorkSchedule {
  id: string;
  companyId: string;
  name: string;
  cycleDays: number;
  activeAssignments: number;
  days: { dayIndex: number; shiftId: string | null; shift: Shift | null }[];
}

export interface ScheduleAssignment {
  id: string;
  startDate: string;
  endDate: string | null;
  cycleAnchorDate: string;
  employee: { id: string; employeeNo: string; fullName: string };
  schedule: { id: string; name: string; cycleDays: number };
}

export interface HolidayRef {
  name: string;
  type: HolidayType;
}

export interface ScheduleCalendar {
  from: string;
  to: string;
  dates: { date: string; weekday: number; holiday: HolidayRef | null }[];
  shifts: Shift[];
  rows: {
    employee: {
      id: string;
      employeeNo: string;
      fullName: string;
      allowRemote: boolean;
      department: { id: string; name: string } | null;
    };
    days: {
      date: string;
      shiftId: string | null;
      assignmentId: string | null;
      scheduleName: string | null;
      holiday: HolidayRef | null;
      remote: boolean;
    }[];
  }[];
  pagination: PaginationMeta;
}

export interface Holiday {
  id: string;
  companyId: string;
  date: string;
  name: string;
  type: HolidayType;
}

export interface RemoteWorkDay {
  id: string;
  date: string;
  reason: string | null;
  employee: { id: string; employeeNo: string; fullName: string };
  createdBy: { id: string; email: string } | null;
}

// ------------------------------------------------------------------ wajah (Fase 5)

export type FaceEnrollmentStatus = 'PENDING' | 'ACTIVE' | 'REJECTED';

export interface FaceStatusInfo {
  employeeId: string;
  fullName: string;
  faceStatus: FaceStatus;
  consent: { version: string; agreedAt: string; current: boolean } | null;
  currentConsentVersion: string;
  latestEnrollment: {
    id: string;
    status: FaceEnrollmentStatus;
    source: FaceTemplateSource;
    rejectReason: string | null;
    photoCount: number;
    createdAt: string;
    reviewedAt: string | null;
  } | null;
  engine: { status: 'ready' | 'loading' | 'unavailable'; modelVersion: string };
  rules: { photosMin: number; photosMax: number; requireHrApproval: boolean };
}

export interface FaceEnrollmentItem {
  id: string;
  employeeId: string;
  status: FaceEnrollmentStatus;
  source: FaceTemplateSource;
  modelVersion: string;
  qualityScore: number;
  photoCount: number;
  duplicateScore: number | null;
  rejectReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  employee: { id: string; employeeNo: string; fullName: string; department: Ref | null };
  duplicateEmployee: { id: string; employeeNo: string; fullName: string } | null;
  photoUrl: string | null;
}

export interface FaceEnrollResult {
  id: string;
  employeeId: string;
  status: FaceEnrollmentStatus;
  source: FaceTemplateSource;
  qualityScore: number;
  duplicate: { employeeId: string; similarity: number } | true | null;
  message: string;
}

// ------------------------------------------------------------------ absensi (Fase 6)

export interface AttendanceShiftRef {
  id?: string;
  code: string;
  name: string;
  startMinute: number;
  endMinute: number;
  color?: string | null;
}

export interface AttendanceRecord {
  id: string;
  workDate: string;
  status: AttendanceStatus;
  checkInAt: string | null;
  checkOutAt: string | null;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workMinutes: number;
  overtimeMinutes: number;
  source: AttendanceMethod | null;
  isRemote: boolean;
  note: string | null;
  shift: AttendanceShiftRef | null;
}

export interface AttendanceToday {
  now: string;
  employee: { id: string; fullName: string; employeeNo: string };
  schedule: {
    workDate: string;
    phase: 'BEFORE_WINDOW' | 'CHECK_IN_OPEN' | 'IN_SHIFT' | 'AFTER_SHIFT' | 'NO_SHIFT';
    shift: AttendanceShiftRef | null;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    isRestDay: boolean;
    holiday: { name: string } | null;
    remote: { allowed: boolean; reason: string | null };
  };
  attendance: AttendanceRecord | null;
  nextAction: 'IN' | 'OUT' | 'DONE';
  pending: { id: string; type: 'IN' | 'OUT'; method: AttendanceMethod; occurredAt: string }[];
  workLocation: {
    id: string;
    name: string;
    latitude: number;
    longitude: number;
    radiusM: number;
  } | null;
  face: { status: string; engine: 'ready' | 'loading' | 'unavailable' };
  pinSet: boolean;
  methods: { face: boolean; pinPhoto: boolean; qrPhoto: boolean; kiosk: boolean };
  rules: { maxAccuracyM: number; livenessMinScore: number; challengeSteps: number };
  device: { bindingEnabled: boolean; trusted: boolean };
}

export interface AttendanceSubmitResult {
  logId: string;
  type: 'IN' | 'OUT';
  method: AttendanceMethod;
  result: 'ACCEPTED' | 'PENDING_REVIEW';
  occurredAt: string;
  workDate: string | null;
  flags: string[];
  faceScore: number | null;
  livenessScore: number | null;
  attendance: AttendanceRecord | null;
  employee?: { id: string; fullName: string; employeeNo: string };
  message: string;
}

export interface AttendanceLogItem {
  id: string;
  employeeId: string | null;
  type: 'IN' | 'OUT';
  method: AttendanceMethod;
  result: AttendanceLogResult;
  occurredAt: string;
  workDate: string | null;
  rejectReason: string | null;
  flags: string[];
  faceScore: number | null;
  livenessScore: number | null;
  distanceM: number | null;
  accuracyM: number | null;
  note: string | null;
  hasPhoto: boolean;
  workLocation: Ref | null;
}

export interface AttendanceLogDetail extends AttendanceLogItem {
  latitude: number | null;
  longitude: number | null;
  ip: string | null;
  userAgent: string | null;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
  device: { id: string; name: string; isTrusted: boolean } | null;
  kioskUser: { id: string; email: string } | null;
  employee: { id: string; fullName: string; employeeNo: string } | null;
  attendance: { id: string; status: AttendanceStatus } | null;
  photoUrl: string | null;
}

export interface AttendanceHistoryDay {
  date: string;
  isFuture: boolean;
  shift: AttendanceShiftRef | null;
  holiday: { name: string } | null;
  attendance: Omit<AttendanceRecord, 'workDate' | 'shift' | 'overtimeMinutes'> | null;
  pendingReview: boolean;
}

export interface AttendanceHistory {
  employee: { id: string; fullName: string; employeeNo: string };
  month: string;
  timeZone: string;
  days: AttendanceHistoryDay[];
  summary: {
    byStatus: Partial<Record<AttendanceStatus, number>>;
    lateMinutes: number;
    workMinutes: number;
  };
  logs: AttendanceLogItem[];
}

export interface DailyAttendanceRow {
  employee: { id: string; fullName: string; employeeNo: string; department: Ref | null };
  shift: AttendanceShiftRef | null;
  attendance: {
    id: string;
    status: AttendanceStatus;
    checkInAt: string | null;
    checkOutAt: string | null;
    lateMinutes: number;
    earlyLeaveMinutes: number;
    workMinutes: number;
    source: AttendanceMethod | null;
    isRemote: boolean;
  } | null;
  lastLog: {
    id: string;
    type: 'IN' | 'OUT';
    method: AttendanceMethod;
    result: AttendanceLogResult;
    rejectReason: string | null;
    occurredAt: string;
    flags: string[];
  } | null;
}

export interface DailyAttendanceMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  date: string;
  companyId: string;
  holiday: { name: string } | null;
  summary: {
    employees: number;
    present: number;
    late: number;
    absent: number;
    notCheckedIn: number;
    pendingReview: number;
  };
}

export interface AttendanceReviewItem extends AttendanceLogItem {
  employee: { id: string; fullName: string; employeeNo: string; department: Ref | null };
  reviewedAt: string | null;
  photoUrl: string | null;
}

export interface KioskInfo {
  location: Ref;
  company: Ref;
  timeZone: string;
  methods: { face: boolean; pinPhoto: boolean; qrPhoto: boolean; kiosk: boolean };
  engine: 'ready' | 'loading' | 'unavailable';
  qrRotateSec: number;
}

// ----------------------------------------------------------------- Cuti, lembur, koreksi (Fase 7)

export type RequestKind = 'LEAVE' | 'OVERTIME' | 'ATTENDANCE_CORRECTION';
export type RequestStatusValue = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeaveTypeItem {
  id: string;
  companyId: string;
  code: string;
  name: string;
  attendanceStatus: AttendanceStatus;
  annualQuota: number | null;
  accrueMonthly: boolean;
  carryOverMax: number;
  requiresAttachment: boolean;
  isPaid: boolean;
  allowNegative: boolean;
}

export interface LeaveBalanceItem {
  balanceId: string | null;
  leaveType: LeaveTypeItem;
  limited: boolean;
  entitled: number | null;
  carriedOver: number | null;
  adjustment: number | null;
  used: number;
  pending: number;
  available: number | null;
}

export interface LeaveBalanceSummary {
  employeeId: string;
  year: number;
  items: LeaveBalanceItem[];
}

export interface LeaveBalanceRow {
  employee: { id: string; fullName: string; employeeNo: string; departmentName: string | null };
  year: number;
  balances: LeaveBalanceItem[];
}

export interface LeaveAdjustmentItem {
  id: string;
  delta: number;
  note: string;
  createdAt: string;
  createdByName: string | null;
}

export interface ApprovalStepItem {
  id: string;
  stepOrder: number;
  approverType: 'DIRECT_MANAGER' | 'DEPARTMENT_HEAD' | 'ROLE';
  approverName: string | null;
  status: RequestStatusValue;
  note: string | null;
  actedAt: string | null;
  actedByName: string | null;
  /** Diisi bila diputuskan penerima delegasi atas nama penyetuju ini. */
  onBehalfOfName?: string | null;
}

interface RequestBase {
  id: string;
  employee: { id: string; fullName: string; employeeNo: string };
  status: RequestStatusValue;
  decidedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  reason: string;
  approvals: ApprovalStepItem[];
}

export interface LeaveRequestItem extends RequestBase {
  kind: 'LEAVE';
  leaveType: LeaveTypeItem;
  startDate: string;
  endDate: string;
  halfDay: boolean;
  totalDays: number;
  hasAttachment: boolean;
  cancelReason: string | null;
  attachmentUrl?: string | null;
}

export interface OvertimeRequestItem extends RequestBase {
  kind: 'OVERTIME';
  workDate: string;
  startAt: string;
  endAt: string;
  startTime: string;
  endTime: string;
  minutes: number;
  verifiedMinutes: number | null;
  actualCheckInAt: string | null;
  actualCheckOutAt: string | null;
  cancelReason: string | null;
}

export interface CorrectionRequestItem extends RequestBase {
  kind: 'ATTENDANCE_CORRECTION';
  workDate: string;
  requestedCheckInTime: string | null;
  requestedCheckOutTime: string | null;
  currentCheckIn: string | null;
  currentCheckOut: string | null;
  currentStatus: AttendanceStatus | null;
  hasAttachment: boolean;
  attachmentUrl?: string | null;
}

export interface LeavePreview {
  dates: string[];
  skipped: { date: string; reason: 'HOLIDAY' | 'DAY_OFF' | 'WEEKEND' }[];
  totalDays: number;
  available: number | null;
  sufficient: boolean;
  requiresAttachment: boolean;
}

export interface PendingApprovalItem {
  id: string;
  requestType: RequestKind;
  requestId: string;
  stepOrder: number;
  totalSteps: number;
  approverType: ApprovalStepItem['approverType'];
  /** Nama penyetuju asli bila langkah ini sampai ke Anda lewat delegasi. */
  onBehalfOf: string | null;
  createdAt: string;
  employee: { id: string; fullName: string; employeeNo: string };
  title: string;
  detail: string;
  submittedAt: string;
  data: Record<string, unknown>;
}

export type PagedResult<T> = { items: T[]; meta: PaginationMeta };

// ----------------------------------------------------------------- Fase 8: notifikasi & alur

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data: (Record<string, unknown> & { url?: string }) | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreferences {
  emailNotifications: boolean;
  push: { enabled: boolean; publicKey: string | null; devices: number };
}

export interface DelegationItem {
  id: string;
  startDate: string;
  endDate: string;
  reason: string | null;
  revokedAt: string | null;
  createdAt: string;
  status: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'REVOKED';
  delegator: { id: string; name: string } | null;
  delegate: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
}

export interface DelegateCandidate {
  id: string;
  name: string;
  employeeNo: string | null;
  roleName: string;
}

export type FlowRequestType = 'LEAVE' | 'OVERTIME' | 'ATTENDANCE_CORRECTION';

export interface ApprovalFlowStepItem {
  stepOrder: number;
  approverType: 'DIRECT_MANAGER' | 'DEPARTMENT_HEAD' | 'ROLE';
  roleId: string | null;
  roleName: string | null;
}

export interface ApprovalFlowItem {
  requestType: FlowRequestType;
  label: string;
  configured: boolean;
  id: string | null;
  name: string;
  isActive: boolean;
  updatedAt: string | null;
  steps: ApprovalFlowStepItem[];
}

export interface ApprovalFlowsResult {
  roles: { id: string; code: string; name: string }[];
  flows: ApprovalFlowItem[];
}

export interface BulkDecisionResult {
  results: {
    id: string;
    ok: boolean;
    outcome?: string;
    error?: { code: string; message: string };
  }[];
  succeeded: number;
  failed: number;
}

// ------------------------------------------------------------------ Fase 9: dasbor & laporan

export interface ReportEmployeeRef {
  id: string;
  fullName: string;
  employeeNo: string;
  department: string | null;
  position: string | null;
  workLocation: string | null;
}

export type DailyState =
  | 'PRESENT'
  | 'LATE'
  | 'EARLY_LEAVE'
  | 'FORGOT_CHECKOUT'
  | 'ABSENT'
  | 'EXCUSED'
  | 'NOT_CHECKED_IN'
  | 'OFF';

export interface DailyReportRow {
  employee: ReportEmployeeRef;
  shift: { code: string; name: string; startMinute: number; endMinute: number } | null;
  state: DailyState;
  stateLabel: string;
  status: AttendanceStatus | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workMinutes: number;
  source: string | null;
  isRemote: boolean;
  scheduledStart: string | null;
}

export interface DailySummary {
  employees: number;
  scheduled: number;
  present: number;
  late: number;
  earlyLeave: number;
  absent: number;
  excused: number;
  notCheckedIn: number;
  off: number;
}

export interface ReportCompany {
  id: string;
  name: string;
  timeZone: string;
}

export interface RecapRow {
  workingDays: number;
  elapsedWorkingDays: number;
  present: number;
  late: number;
  lateMinutes: number;
  earlyLeave: number;
  earlyLeaveMinutes: number;
  absent: number;
  absentUnrecorded: number;
  leave: number;
  permit: number;
  sick: number;
  businessTrip: number;
  forgotCheckout: number;
  workMinutes: number;
  overtimeMinutes: number;
  overtimeVerifiedMinutes: number;
  attendanceRate: number | null;
}

export interface RecapItem {
  employee: ReportEmployeeRef;
  recap: RecapRow;
  averageLateMinutes?: number;
}

export interface PeriodReportMeta extends PaginationMeta {
  from: string;
  to: string;
  company: ReportCompany;
  totals: RecapRow;
  employeesInScope?: number;
}

export interface DailyReportMeta extends PaginationMeta {
  date: string;
  company: ReportCompany;
  holiday: { name: string } | null;
  summary: DailySummary;
}

export interface FaceRejectionItem {
  id: string;
  occurredAt: string;
  type: 'IN' | 'OUT';
  method: AttendanceMethod;
  rejectReason: string | null;
  reasonLabel: string;
  faceScore: number | null;
  livenessScore: number | null;
  flags: string[];
  employee: { id: string; fullName: string; employeeNo: string } | null;
  workLocation: string | null;
}

export interface FaceRejectionMeta extends PaginationMeta {
  from: string;
  to: string;
  company: ReportCompany;
  summary: {
    rejected: number;
    spoofSuspected: number;
    faceAttempts: number;
    falseRejects: number;
    frr: number | null;
    byReason: { reason: string | null; label: string; count: number }[];
    byMethod: { method: AttendanceMethod; count: number }[];
    perDay: { date: string; count: number }[];
    topEmployees: {
      employee: { id: string; fullName: string; employeeNo: string } | null;
      count: number;
    }[];
  };
}

export interface EmployeeIncidents {
  employee: ReportEmployeeRef;
  from: string;
  to: string;
  recap: RecapRow;
  items: {
    date: string;
    state: DailyState;
    stateLabel: string;
    shift: { code: string; name: string } | null;
    scheduledStart: string | null;
    checkInAt: string | null;
    checkOutAt: string | null;
    lateMinutes: number;
    earlyLeaveMinutes: number;
  }[];
}

export interface ReportExportStatus {
  jobId: string;
  type: string;
  format: 'XLSX' | 'PDF';
  state: string;
  progress: number;
  error: string | null;
  fileName: string | null;
  rows: number | null;
  bytes: number | null;
  downloadUrl: string | null;
  expiresInSec: number | null;
}

export interface TrendPoint {
  date: string;
  present: number;
  late: number;
  absent: number;
  excused: number;
}

export interface MapPoint {
  id: string;
  type: 'IN' | 'OUT';
  method: AttendanceMethod;
  result: AttendanceLogResult;
  rejectReason: string | null;
  occurredAt: string;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  employee: { fullName: string; employeeNo: string } | null;
}

export interface MapLocation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface DashboardOverview {
  date: string;
  company: ReportCompany;
  summary: DailySummary;
  departments: (DailySummary & { name: string })[] | null;
  lateToday: DailyReportRow[];
  notCheckedIn: DailyReportRow[];
  team: DailyReportRow[] | null;
  trend: TrendPoint[];
  map: { points: MapPoint[]; locations: MapLocation[] } | null;
  pending: {
    approvals: number | null;
    faceReviews: number | null;
    attendanceReviews: number | null;
  };
}

export interface MyDashboard {
  today: string;
  month: { from: string; to: string; recap: RecapRow | null };
  pendingRequests: { leave: number; overtime: number; correction: number; total: number };
  upcomingHolidays: { date: string; name: string; type: string }[];
}

// ----------------------------------------------------------------- Fase 10: audit & privasi

export interface AuditActor {
  id: string;
  email: string;
  fullName: string | null;
  employeeNo: string | null;
}

export interface AuditLogItem {
  id: string;
  companyId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  actor: AuditActor | null;
}

export interface AuditLogDetail extends AuditLogItem {
  before: unknown;
  after: unknown;
}

export interface AuditFacets {
  actions: string[];
  entities: string[];
}

export interface EraseBiometricsResult {
  templatesDeleted: number;
  enrollmentsDeleted: number;
  consentsRevoked: number;
  photosDeleted: number;
}
