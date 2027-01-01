export type Role = 'ADMIN' | 'HR' | 'PROJECT_MANAGER' | 'TEAM_LEADER' | 'EMPLOYEE';

export interface UserProfile {
  id: string;
  employeeId: string;
  displayName: string;
  username: string;
  email: string;
  role: Role;
  department?: string;
  designation?: string;
  active: boolean;
  forcePasswordChange?: boolean;
}

export interface EmployeeProfile {
  userId: string;
  employeeId: string;
  displayName: string;
  username: string;
  email: string;
  role: Role;
  active: boolean;
  phone: string | null;
  department: string | null;
  designation: string | null;
  joiningDate: string | null;
  dateOfBirth: string | null;
}

export interface EmployeeProfileContactPayload {
  phone: string | null;
  dateOfBirth: string | null;
}

export interface EmployeeProfileUpdatePayload extends EmployeeProfileContactPayload {
  department: string | null;
  designation: string | null;
  joiningDate: string | null;
}

export interface AuthResponse {
  accessToken: string;
  user: UserProfile;
}

export interface AttendanceDay {
  date: string;
  status: string;
  regularSeconds: number;
  overtimeSeconds: number;
}

export type AttendanceWorkMode = 'WFO' | 'WFH';

export interface AttendanceSummary {
  checkedIn: boolean;
  startedAt: string | null;
  workMode: AttendanceWorkMode | null;
  regularSecondsToday: number;
  regularSecondsThisWeek: number;
  overtimeSecondsThisWeek: number;
  weeklyTargetSeconds: number;
  week: AttendanceDay[];
}

export interface AttendanceHistory {
  id: string;
  startedAt: string;
  checkedOutAt: string | null;
  type: 'REGULAR' | 'OVERTIME';
  workMode: AttendanceWorkMode;
  closeReason: string | null;
  durationSeconds: number;
  reviewRequired: boolean;
}

export interface AttendanceTeamMember {
  userId: string;
  employeeId: string;
  displayName: string;
  role: Role;
  status: string;
  startedAt: string | null;
  checkedIn: boolean;
  workMode: AttendanceWorkMode | null;
}

export interface AttendanceReview {
  id: string;
  userId: string;
  employeeId: string;
  displayName: string;
  startedAt: string;
  checkedOutAt: string | null;
  type: 'OVERTIME';
  workMode: AttendanceWorkMode;
  closeReason: string | null;
  durationSeconds: number;
}

export interface AttendancePolicy {
  workStart: string;
  workEnd: string;
  weeklyTargetHours: number;
  lateThresholdMinutes: number;
  overtimeReviewHours: number;
  timezone: string;
}

export interface CalendarDay {
  date: string;
  dayType: 'HOLIDAY' | 'OFF_DAY' | 'WORKING_SATURDAY';
  label: string | null;
}

export type LeaveType = 'PAID' | 'SICK';
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface LeaveBalance {
  year: number;
  leaveType: LeaveType;
  entitledDays: number;
  usedDays: number;
  pendingDays: number;
  availableDays: number;
}

export interface LeaveRequestRecord {
  id: string;
  applicantId: string;
  employeeId: string;
  applicantName: string;
  applicantRole: Role;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  requestedDays: number;
  reason: string;
  status: LeaveStatus;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  attachmentId: string | null;
  attachmentName: string | null;
  createdAt: string;
}

export interface LeavePolicy {
  paidDaysPerYear: number;
  sickDaysPerYear: number;
  sickCertificateAfterDays: number;
}

export interface WorkforceSummary {
  total: number;
  present: number;
  absent: number;
  onProject: number;
  pendingApprovals: number;
}

export interface FeedItem {
  id: string;
  title: string;
  date: string;
  time?: string;
  place?: string;
  description?: string;
}

export interface FeedRecord {
  id: string;
  authorName: string;
  title: string;
  startsAt: string;
  place: string;
  description: string;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  name: string | null;
  kind: 'GENERAL' | 'PRIVATE';
  otherUserName: string | null;
  unreadCount: number;
  lastMessage: string | null;
  lastMessageAt: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: Role;
  body: string;
  sentAt: string;
  deliveredAt: string | null;
  readAt: string | null;
  attachmentId: string | null;
  attachmentName: string | null;
  attachmentType: string | null;
}

export interface ChatMessagePage {
  messages: ChatMessage[];
  hasMore: boolean;
  nextBeforeSentAt: string | null;
  nextBeforeId: string | null;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  senderName: string | null;
  contextLabel: string | null;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface UnreadCounts {
  messages: number;
  notifications: number;
}

export interface DirectoryUser {
  id: string;
  displayName: string;
  role: Role;
}

export interface ProjectRecord {
  id: string;
  name: string;
  client: string;
  projectManagerId: string | null;
  projectManagerName: string | null;
  teamLeaderId: string | null;
  teamLeaderName: string | null;
  startDate: string;
  endDate: string | null;
  description: string;
  requirements: string;
  status: 'ONGOING' | 'COMPLETED' | 'ON_HOLD';
  taskCount: number;
  completedTasks: number;
  members: Array<{ userId: string; displayName: string; role: Role; memberRole: string }>;
  modules: Array<{ id: string; name: string; description: string; status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' }>;
}

export interface TaskRecord {
  id: string;
  projectId: string;
  projectName: string;
  assigneeId: string;
  assigneeName: string;
  title: string;
  priority: string;
  dueDate: string | null;
  description: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  createdAt: string;
  updatedAt: string;
}

export interface TaskComment {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface DailyReport {
  id: string;
  projectId: string;
  projectName: string;
  userId: string;
  userName: string;
  createdById: string;
  createdByName: string;
  reportDate: string;
  workDone: string;
  hours: number;
  blockers: string;
  nextPlan: string;
  createdAt: string;
}

export interface ProjectFile {
  id: string;
  originalFilename: string;
  contentType: string;
  fileSize: number;
  uploadedByName: string;
  createdAt: string;
  targetType: 'PROJECT' | 'TASK' | 'DAILY_REPORT';
}

export interface ComplaintRecord {
  id: string;
  category: string;
  subject: string;
  description: string;
  urgency: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  anonymous: boolean;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED';
  resolution: string;
  submitterName: string | null;
  submittedAt: string;
}

export interface PerformanceReview {
  id: string;
  reviewerName: string;
  rating: number;
  review: string;
  createdAt: string;
}

export interface PerformanceRecord {
  userId: string;
  displayName: string;
  role: Role;
  taskCount: number;
  completedTasks: number;
  delayedTasks: number;
  averageRating: number | null;
  reviews: PerformanceReview[];
}

export interface HiringCandidate {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  jobTitle: string;
  experienceYears: number;
  skills: string;
  source: string;
  status: 'NEW' | 'SCREENING' | 'INTERVIEW' | 'SELECTED' | 'REJECTED';
  createdAt: string;
}

export interface HrFile {
  id: string;
  originalFilename: string;
  contentType: string;
  fileSize: number;
  uploadedByName: string;
  createdAt: string;
}

export interface OnboardingItem {
  id: string;
  title: string;
  completed: boolean;
  completedAt: string | null;
}

export interface OnboardingRecord {
  id: string;
  userId: string;
  displayName: string;
  startDate: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  items: OnboardingItem[];
  files: HrFile[];
}

export interface FinanceAccount {
  id: string;
  companyName: string;
  accountNumber: string;
  upiId: string;
  openingBalance: number;
  income: number;
  expenses: number;
  currentBalance: number;
}

export interface FinanceTransaction {
  id: string;
  accountId: string;
  transactionType: 'INCOME' | 'EXPENSE';
  category: string;
  description: string;
  counterparty: string;
  amount: number;
  paymentMode: string;
  transactionDate: string;
  createdByName: string;
  createdAt: string;
}

export interface FinanceSummary {
  income: number;
  expenses: number;
  net: number;
}

export interface CollectionLink {
  id: string;
  title: string;
  category: 'BUSINESS' | 'GP' | 'OTHER';
  executiveName: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  submissionId: string | null;
}

export interface CreatedCollectionLink {
  id: string;
  title: string;
  category: CollectionLink['category'];
  executiveName: string;
  token: string;
  expiresAt: string;
}

export interface PublicCollectionForm {
  title: string;
  category: CollectionLink['category'];
  executiveName: string;
  expiresAt: string;
}

export interface CollectionSubmission {
  id: string;
  linkId: string;
  linkTitle: string;
  category: CollectionLink['category'];
  customerName: string;
  email: string;
  phone: string;
  place: string;
  company: string;
  purpose: string;
  budget: string;
  timeline: string;
  details: string;
  filledBy: string;
  extraFields: Record<string, string>;
  submittedAt: string;
  file: { id: string; originalFilename: string; contentType: string; fileSize: number } | null;
}

export interface DashboardData {
  greeting: string;
  attendance: AttendanceSummary;
  workforce: WorkforceSummary;
  feed: FeedItem[];
  team: AttendanceTeamMember[];
  date: string;
  today: string;
}

export interface SetupPayload {
  setupToken: string;
  employeeId: string;
  displayName: string;
  username: string;
  email: string;
  password: string;
}

export interface UserCreatePayload {
  employeeId: string;
  displayName: string;
  username: string;
  email: string;
  password: string;
  role: Role;
}

export interface UserUpdatePayload {
  employeeId: string;
  displayName: string;
  username: string;
  email: string;
  role: Role;
  active: boolean;
}
