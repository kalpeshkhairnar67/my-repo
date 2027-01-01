import type { AttendanceHistory, AttendancePolicy, AttendanceReview, AttendanceSummary, AttendanceTeamMember, AttendanceWorkMode, AuthResponse, CalendarDay, ChatMessage, ChatMessagePage, CollectionLink, CollectionSubmission, ComplaintRecord, ConversationSummary, CreatedCollectionLink, DailyReport, DashboardData, DirectoryUser, EmployeeProfile, EmployeeProfileContactPayload, EmployeeProfileUpdatePayload, FeedRecord, FinanceAccount, FinanceSummary, FinanceTransaction, HiringCandidate, HrFile, LeaveBalance, LeavePolicy, LeaveRequestRecord, LeaveStatus, LeaveType, NotificationItem, OnboardingRecord, PerformanceRecord, ProjectFile, ProjectRecord, PublicCollectionForm, SetupPayload, TaskComment, TaskRecord, UnreadCounts, UserCreatePayload, UserProfile, UserUpdatePayload } from '../types';
import { retryUnauthorized } from './retry';

export type ApiError = Error & { status?: number };
export type UploadProgressHandler = (progress: number) => void;

const apiBaseUrl = ((import.meta.env.VITE_API_URL as string | undefined) ?? '/api').replace(/\/$/, '');
const webSocketEndpoint = new URL(apiBaseUrl, window.location.origin);
export const webSocketUrl = `${webSocketEndpoint.protocol === 'https:' ? 'wss:' : 'ws:'}//${webSocketEndpoint.host}/ws`;
let refreshInFlight: Promise<AuthResponse> | null = null;

async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const response = await send(path, token, init);
  const authenticatedResponse = await retryUnauthorized(
    response,
    Boolean(token),
    (refreshedToken) => send(path, refreshedToken, init),
    refreshSession,
    () => window.dispatchEvent(new Event('sargcrm:session-expired')),
  );
  return parseResponse<T>(authenticatedResponse);
}

async function requestWithUploadProgress<T>(
  path: string,
  token: string | undefined,
  body: FormData,
  onProgress: UploadProgressHandler,
): Promise<T> {
  const response = await sendWithUploadProgress(path, token, body, onProgress);
  const authenticatedResponse = await retryUnauthorized(
    response,
    Boolean(token),
    (refreshedToken) => sendWithUploadProgress(path, refreshedToken, body, onProgress),
    refreshSession,
    () => window.dispatchEvent(new Event('sargcrm:session-expired')),
  );
  return parseResponse<T>(authenticatedResponse);
}

function sendWithUploadProgress(
  path: string,
  token: string | undefined,
  body: FormData,
  onProgress: UploadProgressHandler,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBaseUrl}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 30_000;
    xhr.setRequestHeader('Accept', 'application/json');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    xhr.addEventListener('load', () => {
      if (xhr.status === 0) {
        const error = new Error('Cannot connect to server') as ApiError;
        error.status = 0;
        reject(error);
        return;
      }
      const headers = new Headers();
      xhr.getAllResponseHeaders().trim().split(/[\r\n]+/).filter(Boolean).forEach((line) => {
        const separator = line.indexOf(':');
        if (separator > 0) headers.append(line.slice(0, separator), line.slice(separator + 1).trim());
      });
      onProgress(100);
      resolve(new Response([204, 205, 304].includes(xhr.status) ? null : xhr.responseText, {
        status: xhr.status,
        statusText: xhr.statusText,
        headers,
      }));
    });
    xhr.addEventListener('error', () => {
      const error = new Error('Cannot connect to server') as ApiError;
      error.status = 0;
      reject(error);
    });
    xhr.addEventListener('timeout', () => {
      const error = new Error('The request timed out. Please try again.') as ApiError;
      error.status = 0;
      reject(error);
    });
    xhr.addEventListener('abort', () => reject(new DOMException('The request was aborted.', 'AbortError')));
    onProgress(0);
    xhr.send(body);
  });
}

async function send(path: string, token: string | undefined, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (init.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const timeout = AbortSignal.timeout(30_000);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return await fetch(`${apiBaseUrl}${path}`, { ...init, credentials: 'include', headers, signal });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    if (cause instanceof DOMException && cause.name === 'TimeoutError') {
      const error = new Error('The request timed out. Please try again.') as ApiError;
      error.status = 0;
      throw error;
    }
    if (!(cause instanceof TypeError)) throw cause;
    const error = new Error('Cannot connect to server') as ApiError;
    error.status = 0;
    throw error;
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw await responseError(response);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function responseError(response: Response): Promise<ApiError> {
  let message = `Request failed with status ${response.status}`;
  try {
    const payload = (await response.json()) as { message?: string; error?: string };
    message = payload.message ?? payload.error ?? message;
  } catch {
    // Keep the HTTP status message for non-JSON responses.
  }
  const error = new Error(message) as ApiError;
  error.status = response.status;
  return error;
}

function refreshSession(): Promise<AuthResponse> {
  if (!refreshInFlight) {
    refreshInFlight = send('/auth/refresh', undefined, { method: 'POST' })
      .then(parseResponse<AuthResponse>)
      .then((result) => {
        window.dispatchEvent(new CustomEvent<AuthResponse>('sargcrm:session-refreshed', { detail: result }));
        return result;
      })
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export const api = {
  login: (username: string, password: string) =>
    request<AuthResponse>('/auth/login', undefined, { method: 'POST', body: JSON.stringify({ username, password }) }),
  setup: (payload: SetupPayload) =>
    request<AuthResponse>('/setup', undefined, { method: 'POST', body: JSON.stringify(payload) }),
  me: (token: string) => request<{ user: UserProfile }>('/auth/me', token),
  refresh: () => request<AuthResponse>('/auth/refresh', undefined, { method: 'POST' }),
  dashboard: (token: string, date?: string, signal?: AbortSignal) =>
    request<DashboardData>(`/dashboard${date ? `?date=${encodeURIComponent(date)}` : ''}`, token, { signal }),
  logout: (token: string) => request<void>('/auth/logout', token, { method: 'POST' }),
  changePassword: (token: string, currentPassword: string, newPassword: string) =>
    request<void>('/auth/password', token, { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }),
  users: (token: string, search = '', signal?: AbortSignal) =>
    request<UserProfile[]>(`/users${search ? `?search=${encodeURIComponent(search)}` : ''}`, token, { signal }),
  createUser: (token: string, payload: UserCreatePayload) =>
    request<UserProfile>('/users', token, { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (token: string, userId: string, payload: UserUpdatePayload) =>
    request<UserProfile>(`/users/${encodeURIComponent(userId)}`, token, { method: 'PUT', body: JSON.stringify(payload) }),
  employeeProfile: (token: string, userId: string, signal?: AbortSignal) =>
    request<EmployeeProfile>(`/profiles/${encodeURIComponent(userId)}`, token, { signal }),
  updateEmployeeProfileContact: (token: string, userId: string, payload: EmployeeProfileContactPayload) =>
    request<EmployeeProfile>(`/profiles/${encodeURIComponent(userId)}/contact`, token, { method: 'PUT', body: JSON.stringify(payload) }),
  updateEmployeeProfile: (token: string, userId: string, payload: EmployeeProfileUpdatePayload) =>
    request<EmployeeProfile>(`/profiles/${encodeURIComponent(userId)}`, token, { method: 'PUT', body: JSON.stringify(payload) }),
  employeeProfileFiles: (token: string, userId: string, signal?: AbortSignal) =>
    request<HrFile[]>(`/profiles/${encodeURIComponent(userId)}/files`, token, { signal }),
  uploadEmployeeProfileFile: (token: string, userId: string, file: File, onProgress?: UploadProgressHandler) =>
    uploadHrFile(`/profiles/${encodeURIComponent(userId)}/files`, token, file, onProgress),
  employeeProfileFile: (token: string, fileId: string) =>
    download(`/profiles/files/${encodeURIComponent(fileId)}`, token),
  resetUserPassword: (token: string, userId: string) =>
    request<{ temporaryPassword: string }>(`/users/${encodeURIComponent(userId)}/reset-password`, token, { method: 'POST' }),
  checkIn: (token: string, workMode: AttendanceWorkMode = 'WFO') =>
    request<AttendanceSummary>('/attendance/check-in', token, { method: 'POST', body: JSON.stringify({ workMode }) }),
  checkOut: (token: string) => request<AttendanceSummary>('/attendance/check-out', token, { method: 'POST' }),
  attendanceHistory: (token: string, from: string, to: string, signal?: AbortSignal) =>
    request<AttendanceHistory[]>(`/attendance/history?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, token, { signal }),
  attendanceTeam: (token: string, date: string, signal?: AbortSignal) =>
    request<AttendanceTeamMember[]>(`/attendance/team?date=${encodeURIComponent(date)}`, token, { signal }),
  attendanceTeamCsv: (token: string, date: string) =>
    download(`/attendance/team/export?date=${encodeURIComponent(date)}`, token, 'text/csv'),
  attendanceSummary: (token: string, weekOf?: string, signal?: AbortSignal) =>
    request<AttendanceSummary>(`/attendance/summary${weekOf ? `?weekOf=${encodeURIComponent(weekOf)}` : ''}`, token, { signal }),
  attendanceReviews: (token: string, signal?: AbortSignal) =>
    request<AttendanceReview[]>('/attendance/reviews', token, { signal }),
  correctOvertime: (token: string, sessionId: string, correctedCheckOutAt: string, reason: string) =>
    request<AttendanceHistory>(`/attendance/${encodeURIComponent(sessionId)}/correction`, token, {
      method: 'PUT',
      body: JSON.stringify({ correctedCheckOutAt, reason }),
    }),
  attendancePolicy: (token: string, signal?: AbortSignal) =>
    request<AttendancePolicy>('/attendance/policy', token, { signal }),
  updateAttendancePolicy: (token: string, policy: Omit<AttendancePolicy, 'timezone'>) =>
    request<AttendancePolicy>('/attendance/policy', token, { method: 'PUT', body: JSON.stringify(policy) }),
  calendarMonth: (token: string, month: string, signal?: AbortSignal) =>
    request<CalendarDay[]>(`/calendar?month=${encodeURIComponent(month)}`, token, { signal }),
  setCalendarDay: (token: string, date: string, dayType: CalendarDay['dayType'], label: string) =>
    request<CalendarDay>(`/calendar/${encodeURIComponent(date)}`, token, {
      method: 'PUT',
      body: JSON.stringify({ dayType, label }),
    }),
  removeCalendarDay: (token: string, date: string) =>
    request<void>(`/calendar/${encodeURIComponent(date)}`, token, { method: 'DELETE' }),
  leaveBalances: (token: string, year: number, userId?: string, signal?: AbortSignal) =>
    request<LeaveBalance[]>(`/leave/balances?year=${year}${userId ? `&userId=${encodeURIComponent(userId)}` : ''}`, token, { signal }),
  leaveRequests: (token: string, signal?: AbortSignal) =>
    request<LeaveRequestRecord[]>('/leave/requests', token, { signal }),
  applyForLeave: (
    token: string,
    payload: { leaveType: LeaveType; startDate: string; endDate: string; reason: string },
    certificate?: File,
    onProgress?: UploadProgressHandler,
  ) => {
    const form = new FormData();
    form.append('request', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    if (certificate) form.append('medicalCertificate', certificate);
    return onProgress
      ? requestWithUploadProgress<LeaveRequestRecord>('/leave/requests', token, form, onProgress)
      : request<LeaveRequestRecord>('/leave/requests', token, { method: 'POST', body: form });
  },
  decideLeave: (token: string, requestId: string, status: Exclude<LeaveStatus, 'PENDING'>, note: string) =>
    request<LeaveRequestRecord>(`/leave/requests/${encodeURIComponent(requestId)}/decision`, token, {
      method: 'PUT',
      body: JSON.stringify({ status, note }),
    }),
  leavePolicy: (token: string, signal?: AbortSignal) => request<LeavePolicy>('/leave/policy', token, { signal }),
  updateLeavePolicy: (token: string, policy: LeavePolicy) =>
    request<LeavePolicy>('/leave/policy', token, { method: 'PUT', body: JSON.stringify(policy) }),
  leaveAttachment: (token: string, attachmentId: string) =>
    download(`/leave/attachments/${encodeURIComponent(attachmentId)}`, token),
  conversations: (token: string) => request<ConversationSummary[]>('/messages/conversations', token),
  messageDirectory: (token: string) => request<DirectoryUser[]>('/messages/directory', token),
  openConversation: (token: string, recipientId: string) =>
    request<ConversationSummary>('/messages/conversations', token, {
      method: 'POST',
      body: JSON.stringify({ recipientId }),
    }),
  conversationMessages: (
    token: string,
    conversationId: string,
    cursor?: { sentAt: string; id: string },
  ) => {
    const params = new URLSearchParams({ limit: '50' });
    if (cursor) {
      params.set('beforeSentAt', cursor.sentAt);
      params.set('beforeId', cursor.id);
    }
    return request<ChatMessagePage>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/messages?${params}`,
      token,
    );
  },
  sendMessage: (
    token: string,
    conversationId: string,
    body: string,
    attachment?: File,
    onProgress?: UploadProgressHandler,
  ) => {
    const form = new FormData();
    form.append('body', body);
    if (attachment) form.append('attachment', attachment);
    const path = `/messages/conversations/${encodeURIComponent(conversationId)}`;
    return onProgress
      ? requestWithUploadProgress<ChatMessage>(path, token, form, onProgress)
      : request<ChatMessage>(path, token, { method: 'POST', body: form });
  },
  messageAttachment: (token: string, attachmentId: string) =>
    download(`/messages/attachments/${encodeURIComponent(attachmentId)}`, token),
  markMessageRead: (token: string, messageId: string) =>
    request<void>(`/messages/${encodeURIComponent(messageId)}/read`, token, { method: 'PUT' }),
  notifications: (token: string) => request<NotificationItem[]>('/notifications', token),
  unreadCounts: (token: string) => request<UnreadCounts>('/notifications/unread-count', token),
  markNotificationRead: (token: string, id: string) =>
    request<void>(`/notifications/${encodeURIComponent(id)}/read`, token, { method: 'PUT' }),
  markAllNotificationsRead: (token: string) =>
    request<void>('/notifications/read-all', token, { method: 'PUT' }),
  feed: (token: string) => request<FeedRecord[]>('/feed', token),
  createFeed: (
    token: string,
    payload: { title: string; startsAt: string; place: string; description: string }
  ) => request<FeedRecord>('/feed', token, { method: 'POST', body: JSON.stringify(payload) }),
  deleteFeed: (token: string, id: string) =>
    request<void>(`/feed/${encodeURIComponent(id)}`, token, { method: 'DELETE' }),
  projects: (token: string) => request<ProjectRecord[]>('/projects', token),
  createProject: (token: string, payload: {
    name: string; client: string; projectManagerId?: string; teamLeaderId?: string;
    startDate: string; endDate?: string; description: string; requirements: string;
    memberIds: string[]; modules: string[];
  }) => request<ProjectRecord>('/projects', token, { method: 'POST', body: JSON.stringify(payload) }),
  updateProjectStatus: (token: string, projectId: string, status: ProjectRecord['status']) =>
    request<ProjectRecord>(`/projects/${encodeURIComponent(projectId)}/status`, token, {
      method: 'PUT', body: JSON.stringify({ status }),
    }),
  updateProjectModuleStatus: (
    token: string,
    projectId: string,
    moduleId: string,
    status: ProjectRecord['modules'][number]['status']
  ) => request<ProjectRecord['modules'][number]>(
    `/projects/${encodeURIComponent(projectId)}/modules/${encodeURIComponent(moduleId)}/status`,
    token,
    { method: 'PUT', body: JSON.stringify({ status }) },
  ),
  projectTasks: (token: string, projectId?: string, signal?: AbortSignal) =>
    request<TaskRecord[]>(`/tasks${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`, token, { signal }),
  createTask: (token: string, payload: {
    projectId: string; assigneeId: string; title: string; priority: string;
    dueDate?: string; description?: string;
  }) => request<TaskRecord>('/tasks', token, { method: 'POST', body: JSON.stringify(payload) }),
  updateTaskStatus: (token: string, taskId: string, status: TaskRecord['status']) =>
    request<TaskRecord>(`/tasks/${encodeURIComponent(taskId)}/status`, token, {
      method: 'PUT', body: JSON.stringify({ status }),
    }),
  taskComments: (token: string, taskId: string, signal?: AbortSignal) =>
    request<TaskComment[]>(`/tasks/${encodeURIComponent(taskId)}/comments`, token, { signal }),
  addTaskComment: (token: string, taskId: string, body: string) =>
    request<TaskComment>(`/tasks/${encodeURIComponent(taskId)}/comments`, token, {
      method: 'POST', body: JSON.stringify({ body }),
    }),
  dailyReports: (token: string, projectId?: string, signal?: AbortSignal) =>
    request<DailyReport[]>(`/daily-reports${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`, token, { signal }),
  createDailyReport: (token: string, payload: {
    projectId: string; userId?: string; reportDate: string; workDone: string; hours: number; blockers: string; nextPlan: string;
  }) => request<DailyReport>('/daily-reports', token, { method: 'POST', body: JSON.stringify(payload) }),
  projectFiles: (token: string, projectId: string, signal?: AbortSignal) =>
    request<ProjectFile[]>(`/projects/${encodeURIComponent(projectId)}/files`, token, { signal }),
  uploadProjectFile: (token: string, projectId: string, file: File, onProgress?: UploadProgressHandler) =>
    uploadFile(`/projects/${encodeURIComponent(projectId)}/files`, token, file, onProgress),
  taskFiles: (token: string, taskId: string, signal?: AbortSignal) =>
    request<ProjectFile[]>(`/tasks/${encodeURIComponent(taskId)}/files`, token, { signal }),
  uploadTaskFile: (token: string, taskId: string, file: File, onProgress?: UploadProgressHandler) =>
    uploadFile(`/tasks/${encodeURIComponent(taskId)}/files`, token, file, onProgress),
  reportFiles: (token: string, reportId: string, signal?: AbortSignal) =>
    request<ProjectFile[]>(`/daily-reports/${encodeURIComponent(reportId)}/files`, token, { signal }),
  uploadReportFile: (token: string, reportId: string, file: File, onProgress?: UploadProgressHandler) =>
    uploadFile(`/daily-reports/${encodeURIComponent(reportId)}/files`, token, file, onProgress),
  projectFile: (token: string, fileId: string) =>
    download(`/files/${encodeURIComponent(fileId)}`, token),
  complaints: (token: string) => request<ComplaintRecord[]>('/complaints', token),
  submitComplaint: (token: string, payload: {
    category: string; subject: string; description: string; urgency: ComplaintRecord['urgency']; anonymous: boolean;
  }) => request<ComplaintRecord>('/complaints', token, { method: 'POST', body: JSON.stringify(payload) }),
  decideComplaint: (
    token: string,
    complaintId: string,
    status: ComplaintRecord['status'],
    resolution: string
  ) => request<ComplaintRecord>(`/complaints/${encodeURIComponent(complaintId)}/decision`, token, {
    method: 'PUT', body: JSON.stringify({ status, resolution }),
  }),
  performance: (token: string) => request<PerformanceRecord[]>('/performance', token),
  addPerformanceReview: (token: string, userId: string, rating: number, review: string) =>
    request<PerformanceRecord>(`/performance/${encodeURIComponent(userId)}/reviews`, token, {
      method: 'POST', body: JSON.stringify({ rating, review }),
    }),
  hiringCandidates: (token: string) => request<HiringCandidate[]>('/hiring/candidates', token),
  createHiringCandidate: (token: string, payload: {
    fullName: string; email: string; phone: string; jobTitle: string; experienceYears: number; skills: string; source: string;
  }) => request<HiringCandidate>('/hiring/candidates', token, { method: 'POST', body: JSON.stringify(payload) }),
  updateHiringStatus: (token: string, candidateId: string, status: HiringCandidate['status']) =>
    request<HiringCandidate>(`/hiring/candidates/${encodeURIComponent(candidateId)}/status`, token, {
      method: 'PUT', body: JSON.stringify({ status }),
    }),
  candidateFiles: (token: string, candidateId: string, signal?: AbortSignal) =>
    request<HrFile[]>(`/hiring/candidates/${encodeURIComponent(candidateId)}/files`, token, { signal }),
  uploadCandidateFile: (token: string, candidateId: string, file: File, onProgress?: UploadProgressHandler) =>
    uploadHrFile(`/hiring/candidates/${encodeURIComponent(candidateId)}/files`, token, file, onProgress),
  onboardings: (token: string) => request<OnboardingRecord[]>('/onboarding', token),
  createOnboarding: (token: string, payload: { userId: string; startDate: string; checklist: string[] }) =>
    request<OnboardingRecord>('/onboarding', token, { method: 'POST', body: JSON.stringify(payload) }),
  updateOnboardingItem: (token: string, onboardingId: string, itemId: string, completed: boolean) =>
    request<OnboardingRecord>(`/onboarding/${encodeURIComponent(onboardingId)}/items/${encodeURIComponent(itemId)}`, token, {
      method: 'PUT', body: JSON.stringify({ completed }),
    }),
  uploadOnboardingFile: (token: string, onboardingId: string, file: File, onProgress?: UploadProgressHandler) =>
    uploadHrFile(`/onboarding/${encodeURIComponent(onboardingId)}/files`, token, file, onProgress),
  hrFile: (token: string, fileId: string) => download(`/hr/files/${encodeURIComponent(fileId)}`, token),
  financeAccounts: (token: string) => request<FinanceAccount[]>('/finance/accounts', token),
  createFinanceAccount: (token: string, payload: {
    companyName: string; accountNumber: string; upiId: string; openingBalance: number;
  }) => request<FinanceAccount>('/finance/accounts', token, { method: 'POST', body: JSON.stringify(payload) }),
  financeTransactions: (token: string, accountId: string, signal?: AbortSignal) =>
    request<FinanceTransaction[]>(`/finance/accounts/${encodeURIComponent(accountId)}/transactions`, token, { signal }),
  addFinanceTransaction: (token: string, accountId: string, payload: {
    transactionType: FinanceTransaction['transactionType']; category: string; description: string;
    counterparty: string; amount: number; paymentMode: string; transactionDate: string;
  }) => request<FinanceTransaction>(`/finance/accounts/${encodeURIComponent(accountId)}/transactions`, token, {
    method: 'POST', body: JSON.stringify(payload),
  }),
  financeSummary: (token: string, from: string, to: string) =>
    request<FinanceSummary>(`/finance/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, token),
  collectionLinks: (token: string) => request<CollectionLink[]>('/collection/links', token),
  createCollectionLink: (token: string, payload: {
    title: string; category: CollectionLink['category']; expiresInHours: number; executiveName: string;
  }) => request<CreatedCollectionLink>('/collection/links', token, {
    method: 'POST', body: JSON.stringify(payload),
  }),
  revokeCollectionLink: (token: string, linkId: string) =>
    request<void>(`/collection/links/${encodeURIComponent(linkId)}`, token, { method: 'DELETE' }),
  collectionSubmissions: (token: string) => request<CollectionSubmission[]>('/collection/submissions', token),
  collectionFile: (token: string, fileId: string) => download(`/collection/files/${encodeURIComponent(fileId)}`, token),
  publicCollectionForm: (token: string, signal?: AbortSignal) =>
    request<PublicCollectionForm>(`/public/collection/${encodeURIComponent(token)}`, undefined, { signal }),
  submitCollection: (token: string, payload: {
    customerName: string; email: string; phone: string; place: string; company: string;
    purpose: string; budget: string; timeline: string; details: string; extraFields: Record<string, string>;
  }, photo?: File, onProgress?: UploadProgressHandler) => {
    const form = new FormData();
    form.append('submission', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    if (photo) form.append('photo', photo);
    const path = `/public/collection/${encodeURIComponent(token)}`;
    return onProgress
      ? requestWithUploadProgress<CollectionSubmission>(path, undefined, form, onProgress)
      : request<CollectionSubmission>(path, undefined, { method: 'POST', body: form });
  },
};

function uploadFile(
  path: string,
  token: string,
  file: File,
  onProgress?: UploadProgressHandler,
): Promise<ProjectFile> {
  const form = new FormData();
  form.append('file', file);
  return onProgress
    ? requestWithUploadProgress<ProjectFile>(path, token, form, onProgress)
    : request<ProjectFile>(path, token, { method: 'POST', body: form });
}

function uploadHrFile(
  path: string,
  token: string,
  file: File,
  onProgress?: UploadProgressHandler,
): Promise<HrFile> {
  const form = new FormData();
  form.append('file', file);
  return onProgress
    ? requestWithUploadProgress<HrFile>(path, token, form, onProgress)
    : request<HrFile>(path, token, { method: 'POST', body: form });
}

async function download(path: string, token: string, accept = 'application/octet-stream'): Promise<Blob> {
  const init: RequestInit = { headers: { Accept: accept } };
  const response = await send(path, token, init);
  const authenticatedResponse = await retryUnauthorized(
    response,
    true,
    (refreshedToken) => send(path, refreshedToken, init),
    refreshSession,
    () => window.dispatchEvent(new Event('sargcrm:session-expired')),
  );
  if (!authenticatedResponse.ok) throw await responseError(authenticatedResponse);
  return authenticatedResponse.blob();
}
