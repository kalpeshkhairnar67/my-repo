import { ClipboardList, Plus, Send, FolderKanban, Paperclip, Download } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState, UploadProgress } from '../components/StatusState';
import { RecordDetails, RecordDetailsDialog } from '../components/RecordDetailsDialog';
import type { DailyReport, DirectoryUser, ProjectFile, ProjectRecord, TaskComment, TaskRecord } from '../types';

export function ProjectTaskPage() {
  const { token, user } = useAuth();
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [reports, setReports] = useState<DailyReport[]>([]);
  const [selectedTask, setSelectedTask] = useState('');
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [projectFiles, setProjectFiles] = useState<ProjectFile[]>([]);
  const [taskFiles, setTaskFiles] = useState<ProjectFile[]>([]);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [reportEmployeeFilter, setReportEmployeeFilter] = useState('');
  const [reportFiles, setReportFiles] = useState<ProjectFile[]>([]);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const uploadLock = useRef(false);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const selectedReport = reports.find((report) => report.id === selectedReportId) ?? null;
  const reportMembers = selectedProject?.members.filter((member) =>
    ['EMPLOYEE', 'TEAM_LEADER', 'PROJECT_MANAGER'].includes(member.role)) ?? [];
  const defaultReportUserId = reportMembers.some((member) => member.userId === user?.id)
    ? user?.id ?? ''
    : reportMembers.find((member) => member.role === 'EMPLOYEE')?.userId ?? '';
  const visibleReports = reports.filter((report) => !reportEmployeeFilter || report.userId === reportEmployeeFilter);
  const canCreateProject = user?.role === 'ADMIN' || user?.role === 'PROJECT_MANAGER';
  const canManageTasks = user?.role === 'ADMIN' || user?.role === 'PROJECT_MANAGER' || user?.role === 'TEAM_LEADER';

  const loadProjects = useCallback(async () => {
    if (!token) return;
    const [available, people] = await Promise.all([api.projects(token), api.messageDirectory(token)]);
    setProjects(available);
    setDirectory(people);
    setSelectedProjectId((current) => current && available.some((project) => project.id === current)
      ? current
      : available[0]?.id ?? '');
  }, [token]);

  const loadProjectData = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const [visibleTasks, visibleReports] = await Promise.all([
      api.projectTasks(token, selectedProjectId || undefined, signal),
      api.dailyReports(token, selectedProjectId || undefined, signal),
    ]);
    if (signal?.aborted) return;
    setTasks(visibleTasks);
    setReports(visibleReports);
    setSelectedTask((current) => current && visibleTasks.some((task) => task.id === current)
      ? current
      : visibleTasks[0]?.id ?? '');
  }, [token, selectedProjectId]);

  useEffect(() => {
    setLoading(true);
    loadProjects()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Project records could not be loaded'))
      .finally(() => setLoading(false));
  }, [loadProjects]);

  useEffect(() => {
    const controller = new AbortController();
    loadProjectData(controller.signal).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'Tasks and reports could not be loaded');
      }
    });
    return () => controller.abort();
  }, [loadProjectData]);

  useEffect(() => {
    if (!token || !selectedTask) {
      setComments([]);
      setTaskFiles([]);
      return;
    }
    const controller = new AbortController();
    Promise.all([
      api.taskComments(token, selectedTask, controller.signal),
      api.taskFiles(token, selectedTask, controller.signal),
    ])
      .then(([taskComments, files]) => {
        if (controller.signal.aborted) return;
        setComments(taskComments);
        setTaskFiles(files);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Task discussion could not be loaded');
        }
      });
    return () => controller.abort();
  }, [token, selectedTask]);

  useEffect(() => {
    if (!token || !selectedProjectId) {
      setProjectFiles([]);
      return;
    }
    const controller = new AbortController();
    api.projectFiles(token, selectedProjectId, controller.signal)
      .then((files) => {
        if (!controller.signal.aborted) setProjectFiles(files);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Project documents could not be loaded');
        }
      });
    return () => controller.abort();
  }, [token, selectedProjectId]);

  useEffect(() => {
    if (!token || !selectedReportId) {
      setReportFiles([]);
      return;
    }
    const controller = new AbortController();
    api.reportFiles(token, selectedReportId, controller.signal)
      .then((files) => {
        if (!controller.signal.aborted) setReportFiles(files);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Report attachments could not be loaded');
        }
      });
    return () => controller.abort();
  }, [token, selectedReportId]);

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    if (selectedMemberIds.length === 0) {
      setError('Select at least one project member.');
      return;
    }
    const modules = String(form.get('modules') ?? '').split(',').map((name) => name.trim()).filter(Boolean);
    try {
      const created = await api.createProject(token, {
        name: String(form.get('name')),
        client: String(form.get('client')),
        projectManagerId: String(form.get('projectManagerId') ?? '') || undefined,
        teamLeaderId: String(form.get('teamLeaderId') ?? '') || undefined,
        startDate: String(form.get('startDate')),
        endDate: String(form.get('endDate') ?? '') || undefined,
        description: String(form.get('description')),
        requirements: String(form.get('requirements')),
        memberIds: selectedMemberIds,
        modules,
      });
      formElement.reset();
      setSelectedMemberIds([]);
      await loadProjects();
      setSelectedProjectId(created.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Project could not be created');
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !selectedProjectId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.createTask(token, {
        projectId: selectedProjectId,
        assigneeId: String(form.get('assigneeId')),
        title: String(form.get('title')),
        priority: String(form.get('priority')),
        dueDate: String(form.get('dueDate') ?? '') || undefined,
        description: String(form.get('description') ?? ''),
      });
      formElement.reset();
      await loadProjectData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Task could not be created');
    }
  }

  async function changeStatus(task: TaskRecord, status: TaskRecord['status']) {
    if (!token) return;
    try {
      await api.updateTaskStatus(token, task.id, status);
      await loadProjectData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Task status could not be changed');
    }
  }

  async function changeProjectStatus(status: ProjectRecord['status']) {
    if (!token || !selectedProjectId) return;
    try {
      await api.updateProjectStatus(token, selectedProjectId, status);
      await loadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Project status could not be changed');
    }
  }

  async function changeModuleStatus(moduleId: string, status: ProjectRecord['modules'][number]['status']) {
    if (!token || !selectedProjectId) return;
    try {
      await api.updateProjectModuleStatus(token, selectedProjectId, moduleId, status);
      await loadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Module status could not be changed');
    }
  }

  async function submitComment(event: FormEvent) {
    event.preventDefault();
    if (!token || !selectedTask || !comment.trim()) return;
    try {
      await api.addTaskComment(token, selectedTask, comment);
      setComment('');
      setComments(await api.taskComments(token, selectedTask));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Comment could not be added');
    }
  }

  async function createReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !selectedProjectId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.createDailyReport(token, {
        projectId: selectedProjectId,
        userId: canManageTasks ? String(form.get('userId') ?? '') : undefined,
        reportDate: String(form.get('reportDate')),
        workDone: String(form.get('workDone')),
        hours: Number(form.get('hours')),
        blockers: String(form.get('blockers') ?? ''),
        nextPlan: String(form.get('nextPlan') ?? ''),
      });
      formElement.reset();
      await loadProjectData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Daily report could not be submitted');
    }
  }

  async function attachFile(target: 'project' | 'task' | 'report', id: string, file?: File) {
    if (!token || !file || uploadLock.current) return;
    uploadLock.current = true;
    setUploadProgress(0);
    setError('');
    try {
      if (target === 'project') {
        await api.uploadProjectFile(token, id, file, setUploadProgress);
        setProjectFiles(await api.projectFiles(token, id));
      } else if (target === 'task') {
        await api.uploadTaskFile(token, id, file, setUploadProgress);
        setTaskFiles(await api.taskFiles(token, id));
      } else {
        await api.uploadReportFile(token, id, file, setUploadProgress);
        setReportFiles(await api.reportFiles(token, id));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Attachment could not be uploaded');
    } finally {
      uploadLock.current = false;
      setUploadProgress(null);
    }
  }

  async function downloadFile(file: ProjectFile) {
    if (!token) return;
    try {
      const blob = await api.projectFile(token, file.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.originalFilename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'File could not be downloaded');
    }
  }

  if (loading) return <StatusState loading />;
  if (error && !projects.length) return <StatusState message={error} onRetry={() => void loadProjects()} />;

  return (
    <div className="page-stack">
      <div className="welcome-row">
        <div><p className="eyebrow">Scoped delivery workspace</p><h1>Projects, tasks & reports</h1></div>
        <label className="project-select-label">Project
          <select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)}>
            <option value="">All visible projects</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {uploadProgress !== null && <UploadProgress label="Project attachment" value={uploadProgress} />}

      {canCreateProject && <form className="panel project-form" onSubmit={(event) => void createProject(event)}>
        <h2><FolderKanban size={17} /> Create a project</h2>
        <div className="project-form-grid">
          <label>Name<input name="name" required maxLength={180} /></label>
          <label>Client<input name="client" required maxLength={180} /></label>
          {user?.role === 'ADMIN' && <label>Project manager
            <select name="projectManagerId"><option value="">Not assigned</option>{directory.filter((person) => person.role === 'PROJECT_MANAGER').map((person) => <option key={person.id} value={person.id}>{person.displayName}</option>)}</select>
          </label>}
          <label>Team leader<select name="teamLeaderId" defaultValue="">
            <option value="">No team leader</option>
            {directory.filter((person) => person.role === 'TEAM_LEADER').map((person) => <option key={person.id} value={person.id}>{person.displayName}</option>)}
          </select></label>
          <label>Start date<input name="startDate" type="date" required /></label>
          <label>End date<input name="endDate" type="date" /></label>
          <label>Modules<input name="modules" placeholder="Design, API, QA" /></label>
          <details className="project-member-details">
            <summary>Team members · {selectedMemberIds.length} selected</summary>
            <div className="project-member-list">
              {directory.filter((person) => ['EMPLOYEE', 'TEAM_LEADER', 'PROJECT_MANAGER'].includes(person.role)).map((person) => (
                <label className="project-member-option" key={person.id}>
                  <input type="checkbox" checked={selectedMemberIds.includes(person.id)}
                    onChange={(event) => setSelectedMemberIds((current) => event.target.checked
                      ? [...current, person.id]
                      : current.filter((id) => id !== person.id))} />
                  <span><strong>{person.displayName}</strong><small>{person.role.replace(/_/g, ' ')}</small></span>
                </label>
              ))}
            </div>
          </details>
          <label>Description<textarea name="description" rows={2} required maxLength={2000} /></label>
          <label>Requirements<textarea name="requirements" rows={2} required /></label>
        </div>
        <button type="submit" className="button button-primary"><Plus size={15} /> Create project</button>
      </form>}

      {selectedProject && <section className="panel project-summary">
        <div><p className="eyebrow">{selectedProject.client}</p><h2>{selectedProject.name}</h2><p>{selectedProject.description}</p></div>
        {canManageTasks
          ? <label className="project-status-control">Project status<select value={selectedProject.status} onChange={(event) => void changeProjectStatus(event.target.value as ProjectRecord['status'])}><option value="ONGOING">Ongoing</option><option value="ON_HOLD">On hold</option><option value="COMPLETED">Completed</option></select></label>
          : <p className="muted">Status: {selectedProject.status.replace('_', ' ')}</p>}
        <div className="project-summary-stats">
          <span><b>{selectedProject.completedTasks}/{selectedProject.taskCount}</b> tasks complete</span>
          <span><b>{selectedProject.members.length}</b> team members</span>
          <span><b>{selectedProject.modules.length}</b> modules</span>
        </div>
        <p className="muted">Project manager: {selectedProject.projectManagerName ?? 'Unassigned'} · Team leader: {selectedProject.teamLeaderName}</p>
        <p>{selectedProject.requirements}</p>
        <div className="project-module-list">{selectedProject.modules.map((module) => <span key={module.id}>{module.name}{canManageTasks
          ? <select aria-label={`Status for module ${module.name}`} value={module.status} onChange={(event) => void changeModuleStatus(module.id, event.target.value as ProjectRecord['modules'][number]['status'])}><option value="PENDING">Pending</option><option value="IN_PROGRESS">In progress</option><option value="COMPLETED">Completed</option></select>
          : ` · ${module.status.replace('_', ' ')}`}</span>)}</div>
      </section>}

      {selectedProject && <section className="panel project-files">
        <h2><Paperclip size={16} /> Project documents</h2>
        {canManageTasks && <label className="file-upload-button">Upload project document<input type="file" accept="image/png,image/jpeg,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" disabled={uploadProgress !== null} onChange={(event) => void attachFile('project', selectedProject.id, event.target.files?.[0])} /></label>}
        <FileList files={projectFiles} onDownload={(file) => void downloadFile(file)} />
      </section>}

      {canManageTasks && selectedProject && <form className="panel task-create-form" onSubmit={(event) => void createTask(event)}>
        <h2><Plus size={17} /> Assign a task</h2>
        <label>Task title<input name="title" required maxLength={180} /></label>
        <label>Assignee<select name="assigneeId" required defaultValue="">
          <option value="" disabled>Select a project member</option>
          {selectedProject.members.map((member) => <option key={member.userId} value={member.userId}>{member.displayName}</option>)}
        </select></label>
        <label>Priority<select name="priority" defaultValue="MEDIUM"><option>LOW</option><option>MEDIUM</option><option>HIGH</option><option>URGENT</option></select></label>
        <label>Due date<input name="dueDate" type="date" /></label>
        <label>Description<textarea name="description" maxLength={2000} rows={2} /></label>
        <button type="submit" className="button button-primary"><Plus size={15} /> Add task</button>
      </form>}

      <section className="panel task-panel">
        <h2><ClipboardList size={17} /> Tasks</h2>
        {tasks.length === 0 ? <p className="muted">No tasks are visible in this scope.</p> : (
          <div className="table-scroll"><table className="data-table">
            <thead><tr><th>Task</th><th>Project</th><th>Assignee</th><th>Priority</th><th>Due</th><th>Status</th></tr></thead>
            <tbody>{tasks.map((task) => <tr key={task.id}>
              <td><button type="button" className="task-title-button" onClick={() => setSelectedTask(task.id)}>{task.title}</button><small>{task.description}</small></td>
              <td>{task.projectName}</td><td>{task.assigneeName}</td><td>{task.priority}</td><td>{task.dueDate ?? '—'}</td>
              <td><select aria-label={`Status for ${task.title}`} value={task.status} onChange={(event) => void changeStatus(task, event.target.value as TaskRecord['status'])}>
                <option value="PENDING">Pending</option><option value="IN_PROGRESS">In progress</option><option value="COMPLETED">Completed</option>
              </select></td>
            </tr>)}</tbody>
          </table></div>
        )}
      </section>

      {selectedTask && <section className="panel task-comments">
        <h2>Task discussion</h2>
        {comments.map((item) => <article key={item.id}><strong>{item.authorName}</strong><p>{item.body}</p><small>{new Date(item.createdAt).toLocaleString()}</small></article>)}
        <form className="comment-compose" onSubmit={(event) => void submitComment(event)}>
          <input aria-label="Task comment" value={comment} onChange={(event) => setComment(event.target.value)} maxLength={2000} placeholder="Add a comment…" />
          <button type="submit" className="button button-secondary" disabled={!comment.trim()}><Send size={14} /> Comment</button>
        </form>
      </section>}
      {selectedTask && <section className="panel project-files">
        <h2><Paperclip size={16} /> Task attachments</h2>
        <label className="file-upload-button">Attach file<input type="file" accept="image/png,image/jpeg,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" disabled={uploadProgress !== null} onChange={(event) => void attachFile('task', selectedTask, event.target.files?.[0])} /></label>
        <FileList files={taskFiles} onDownload={(file) => void downloadFile(file)} />
      </section>}

      {selectedProject && <form className="panel daily-report-form" onSubmit={(event) => void createReport(event)}>
        <h2>Submit a daily report</h2>
        {canManageTasks && <label>Employee
          <select name="userId" required defaultValue={defaultReportUserId}>
            {reportMembers.map((member) => <option key={member.userId} value={member.userId}>
              {member.displayName}{member.userId === user?.id ? ' · You' : ''}
            </option>)}
          </select>
        </label>}
        <label>Date<input name="reportDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /></label>
        <label>Hours<input name="hours" type="number" step="0.25" min="0" max="24" required /></label>
        <label>Work done<textarea name="workDone" rows={3} required maxLength={3000} /></label>
        <label>Blockers<textarea name="blockers" rows={2} maxLength={2000} /></label>
        <label>Next plan<textarea name="nextPlan" rows={2} maxLength={2000} /></label>
        <button type="submit" className="button button-primary">Submit report</button>
      </form>}
      <section className="panel">
        <div className="panel-heading"><div><h2>Daily reports</h2><p>Submitted work summaries and attachments.</p></div>
          <label className="report-filter">Employee
            <select value={reportEmployeeFilter} onChange={(event) => setReportEmployeeFilter(event.target.value)}>
              <option value="">All employees</option>
              {[...new Map(reports.map((report) => [report.userId, report.userName])).entries()]
                .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        </div>
        {reports.length === 0 ? <p className="muted">No daily reports are visible in this scope.</p>
          : visibleReports.length === 0 ? <p className="muted">No reports match this employee.</p> : (
          <div className="table-scroll"><table className="data-table">
            <thead><tr><th>Date</th><th>Employee</th><th>Project</th><th>Hours</th><th>Summary</th><th>Details</th></tr></thead>
            <tbody>{visibleReports.map((report) => <tr key={report.id}><td>{report.reportDate}</td><td>{report.userName}</td><td>{report.projectName}</td><td>{report.hours}</td><td><span className="report-summary">{report.workDone}</span></td><td><button type="button" className="button button-secondary" onClick={() => setSelectedReportId(report.id)}>Advanced View</button></td></tr>)}</tbody>
          </table></div>
        )}
      </section>
      <RecordDetailsDialog open={Boolean(selectedReport)} title={selectedReport?.userName ?? 'Daily report'}
        eyebrow="Project report" onClose={() => setSelectedReportId('')}>
        {selectedReport && <>
          <RecordDetails fields={[
            ['Report date', selectedReport.reportDate], ['Project', selectedReport.projectName], ['Employee', selectedReport.userName],
            ['Submitted by', selectedReport.createdByName],
            ['Hours', selectedReport.hours], ['Work done', selectedReport.workDone], ['Blockers', selectedReport.blockers],
            ['Next plan', selectedReport.nextPlan], ['Submitted', new Date(selectedReport.createdAt).toLocaleString()],
          ]} />
          {(selectedReport.userId === user?.id || canManageTasks) && <label className="file-upload-button">Upload report attachment<input type="file" accept="image/png,image/jpeg,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" disabled={uploadProgress !== null} onChange={(event) => void attachFile('report', selectedReport.id, event.target.files?.[0])} /></label>}
          <h3>Attachments</h3>
          <FileList files={reportFiles} onDownload={(file) => void downloadFile(file)} />
        </>}
      </RecordDetailsDialog>
    </div>
  );
}

function FileList({ files, onDownload }: { files: ProjectFile[]; onDownload: (file: ProjectFile) => void }) {
  if (!files.length) return <p className="muted">No files attached.</p>;
  return <ul className="project-file-list">{files.map((file) => (
    <li key={file.id}><span>{file.originalFilename}<small>{file.uploadedByName} · {(file.fileSize / 1024).toFixed(0)} KB</small></span><button type="button" className="icon-button" aria-label={`Download ${file.originalFilename}`} onClick={() => onDownload(file)}><Download size={14} /></button></li>
  ))}</ul>;
}
