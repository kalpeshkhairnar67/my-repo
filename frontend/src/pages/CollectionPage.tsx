import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState, UploadProgress } from '../components/StatusState';
import type { CollectionLink, CollectionSubmission, CreatedCollectionLink, PublicCollectionForm } from '../types';

type CollectionInputType = 'text' | 'email' | 'tel' | 'date' | 'number';
type CollectionField = { name: string; label: string; type: CollectionInputType; multiline: boolean };

function collectionFields(specification: string): CollectionField[] {
  return specification.split('|').map((definition) => {
    const [name, label, kind = 'text'] = definition.split(':');
    const inputTypes: Record<string, CollectionInputType> = {
      email: 'email', tel: 'tel', date: 'date', number: 'number',
    };
    return { name, label, type: inputTypes[kind] ?? 'text', multiline: kind === 'area' };
  });
}

const websiteFields = collectionFields(
  'workType:Work type|websiteType:Website type (business / e-commerce / portfolio)|pages:Number of pages|features:Features required:area|techStack:Tech stack / tool kit|domain:Domain (have / need)|hosting:Hosting (have / need)|reference:Reference websites|content:Content and photos given by|totalAmount:Total quoted amount|advance:Advance payment|paymentTerms:Payment terms|amc:Yearly maintenance (AMC)',
);

const gpSections: { title: string; fields: CollectionField[] }[] = [
  { title: 'Main details', fields: collectionFields('gpName:GP name|district:District|taluka:Taluka|villages:Villages|pincode:PIN code|sarpanchName:Sarpanch name|sarpanchMobile:Sarpanch mobile:tel|gramsevakName:Gram Sevak name|gramsevakMobile:Gram Sevak mobile:tel') },
  ...Array.from({ length: 15 }, (_, index) => {
    const number = index + 1;
    return {
      title: `Yojana ${number}`,
      fields: collectionFields(`y${number}name:Yojana name|y${number}status:Status (completed / ongoing / planned)|y${number}year:Year|y${number}amount:Amount|y${number}people:Beneficiaries|y${number}info:Details:area`),
    };
  }),
  { title: 'Development works', fields: collectionFields('worksDone:Completed works:area|worksOngoing:Ongoing works:area|worksPlanned:Planned works:area') },
  { title: 'Members and staff', fields: collectionFields('upSarpanchName:Up-Sarpanch name|upSarpanchMobile:Up-Sarpanch mobile:tel|members:Members (name, ward, mobile):area|staff:Staff (name, post, mobile):area|operatorName:Computer operator|operatorMobile:Operator mobile:tel|termEnd:Term ends on:date') },
  { title: 'Village information', fields: collectionFields('population:Population:number|male:Male:number|female:Female:number|households:Households:number|voters:Voters:number|wards:Wards:number|area:Area (hectare)|history:About / history of village:area|places:Temples and important places:area') },
  { title: 'Facilities', fields: collectionFields('schools:Schools|anganwadi:Anganwadi|health:Health centre|water:Water supply|toilets:Toilets|streetLights:Street lights|roads:Roads|drainage:Drainage|waste:Waste management|electricity:Electricity|transport:Transport') },
  { title: 'Tax and income', fields: collectionFields('houseTax:House tax:number|waterTax:Water tax:number|taxRecovery:Tax recovery %|annualIncome:Annual income:number|grants:Grants received:area') },
  { title: 'Notices, gallery and services', fields: collectionFields('notices:Notices / news:area|events:Events / Gram Sabha:area|photos:Photos available (what, with whom):area|certificates:Certificates / online services:area|complaints:Complaint system needed?|emergency:Important phone numbers:area') },
  { title: 'Website and digital', fields: collectionFields('hasWebsite:Has website?|websiteUrl:Website address|officeEmail:Office email:email|language:Website language|currentSoftware:Software in use|computers:Computers|internet:Internet|requirement:What do they need?:area') },
  { title: 'Sales visit', fields: collectionFields('visitDate:Visit date:date|personMet:Person met|interest:Interest level|quotedPrice:Quoted price|advance:Advance amount|followUp:Follow up date:date|remarks:Remarks:area') },
];

function DynamicFields({ fields }: { fields: CollectionField[] }) {
  return <>{fields.map((field) => <label key={field.name}>{field.label}
    {field.multiline
      ? <textarea name={field.name} data-extra-field maxLength={1000} rows={3} />
      : <input name={field.name} data-extra-field type={field.type} maxLength={1000} />}
  </label>)}</>;
}

function fieldLabel(name: string): string {
  return [...websiteFields, ...gpSections.flatMap((section) => section.fields)]
    .find((field) => field.name === name)?.label
    ?? name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
}

export function CollectionPage() {
  const { token } = useAuth();
  const [links, setLinks] = useState<CollectionLink[]>([]);
  const [submissions, setSubmissions] = useState<CollectionSubmission[]>([]);
  const [newLink, setNewLink] = useState<CreatedCollectionLink | null>(null);
  const [activeSubmission, setActiveSubmission] = useState<CollectionSubmission | null>(null);
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    const [availableLinks, received] = await Promise.all([
      api.collectionLinks(token), api.collectionSubmissions(token),
    ]);
    setLinks(availableLinks);
    setSubmissions(received);
  }, [token]);

  useEffect(() => {
    load().catch((cause: unknown) => setError(message(cause, 'Collection records could not be loaded')))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    const dialog = detailsDialog.current;
    if (!dialog) return;
    if (activeSubmission && !dialog.open) dialog.showModal();
    if (!activeSubmission && dialog.open) dialog.close();
  }, [activeSubmission]);

  async function createLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const created = await api.createCollectionLink(token, {
        title: String(form.get('title')),
        category: String(form.get('category')) as CollectionLink['category'],
        expiresInHours: Number(form.get('expiresInHours')),
        executiveName: String(form.get('executiveName') ?? ''),
      });
      setNewLink(created);
      formElement.reset();
      await load();
    } catch (cause) {
      setError(message(cause, 'Collection link could not be created'));
    }
  }

  async function download(fileId: string, filename: string) {
    if (!token) return;
    try {
      const blob = await api.collectionFile(token, fileId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(message(cause, 'Collection photo could not be downloaded'));
    }
  }

  async function revokeLink(link: CollectionLink) {
    if (!token || !window.confirm(`Revoke the unused link "${link.title}"?`)) return;
    try {
      await api.revokeCollectionLink(token, link.id);
      await load();
    } catch (cause) {
      setError(message(cause, 'Collection link could not be revoked'));
    }
  }

  if (loading) return <StatusState loading />;
  const submissionUrl = newLink
    ? `${window.location.origin}/collection/submit/${encodeURIComponent(newLink.token)}`
    : '';
  return <div className="page-stack">
    <header className="welcome-row"><div><p className="eyebrow">Public intake</p><h1>Executive collection</h1>
      <p className="muted">Issue one-time links and review submitted business data.</p></div></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <form className="panel auth-form" onSubmit={(event) => void createLink(event)}>
      <h2>Create one-time intake link</h2>
      <label>Link title<input name="title" required maxLength={180} placeholder="Business inquiry" /></label>
      <label>Category<select name="category" defaultValue="BUSINESS">
        <option value="BUSINESS">Business</option><option value="GP">GP</option><option value="OTHER">Other</option>
      </select></label>
      <label>Expires in hours<input name="expiresInHours" type="number" min="1" max="720" defaultValue="72" required /></label>
      <label>Executive name<input name="executiveName" maxLength={250} placeholder="Executive attribution (optional)" /></label>
      <button className="button button-primary" type="submit">Generate secure link</button>
    </form>
    {newLink && <section className="panel">
      <h2>Copy this link now</h2>
      <p>This secret is shown only once. The link expires {new Date(newLink.expiresAt).toLocaleString()} and accepts one submission.</p>
      <a href={submissionUrl}>{submissionUrl}</a>
    </section>}
    <section className="panel"><h2>Issued links</h2>
      {links.length === 0 ? <p className="muted">No collection links have been issued.</p> : <div className="table-scroll collection-links-scroll"><table className="data-table">
        <thead><tr><th>Title</th><th>Category</th><th>Executive</th><th>Created</th><th>Expires</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{links.map((link) => <tr key={link.id}><td>{link.title}</td><td>{link.category}</td><td>{link.executiveName || '—'}</td>
          <td>{new Date(link.createdAt).toLocaleString()}</td><td>{new Date(link.expiresAt).toLocaleString()}</td>
          <td>{link.usedAt ? `Used ${new Date(link.usedAt).toLocaleString()}`
            : link.revokedAt ? `Revoked ${new Date(link.revokedAt).toLocaleString()}`
              : new Date(link.expiresAt) <= new Date() ? 'Expired' : 'Unused'}</td>
          <td>{!link.usedAt && !link.revokedAt && new Date(link.expiresAt) > new Date()
            && <button className="button button-secondary" type="button" onClick={() => void revokeLink(link)}>Revoke</button>}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    <section className="panel"><h2>Received submissions</h2>
      {submissions.length === 0 ? <p className="muted">No submissions have been received.</p>
        : submissions.map((submission) => <article className="user-row" key={submission.id}>
          <div className="collection-submission-info">
            <strong>{submission.customerName} · {submission.company || submission.linkTitle}</strong>
            <p className="collection-submission-preview">{submission.details || submission.purpose || 'No summary provided.'}</p>
            <small>{submission.linkTitle} · {submission.category} · {new Date(submission.submittedAt).toLocaleString()}</small>
          </div>
          <div className="collection-submission-actions">
            <button className="button button-secondary" type="button" onClick={() => setActiveSubmission(submission)}>
              Advanced View
            </button>
            {submission.file && <button className="button button-secondary" type="button"
              onClick={() => void download(submission.file!.id, submission.file!.originalFilename)}>
              Download file
            </button>}
          </div>
        </article>)}
    </section>
    <dialog ref={detailsDialog} className="collection-details-dialog"
      aria-labelledby="collection-details-title"
      onClose={() => setActiveSubmission(null)}
      onClick={(event) => {
        if (event.target === event.currentTarget) detailsDialog.current?.close();
      }}>
      {activeSubmission && <>
        <div className="collection-details-heading">
          <div><p className="eyebrow">{activeSubmission.category} submission</p>
            <h2 id="collection-details-title">{activeSubmission.customerName}</h2></div>
          <button type="button" className="button button-secondary"
            onClick={() => detailsDialog.current?.close()}>Close</button>
        </div>
        <p className="muted">{activeSubmission.linkTitle} · Received {new Date(activeSubmission.submittedAt).toLocaleString()}</p>
        <dl className="collection-details-grid">
          <dt>Company</dt><dd>{activeSubmission.company || '—'}</dd>
          <dt>Email</dt><dd>{activeSubmission.email || '—'}</dd>
          <dt>Phone</dt><dd>{activeSubmission.phone || '—'}</dd>
          <dt>Location</dt><dd>{activeSubmission.place || '—'}</dd>
          <dt>Purpose</dt><dd>{activeSubmission.purpose || '—'}</dd>
          <dt>Budget</dt><dd>{activeSubmission.budget || '—'}</dd>
          <dt>Timeline</dt><dd>{activeSubmission.timeline || '—'}</dd>
          <dt>Filled by</dt><dd>{activeSubmission.filledBy || 'Form link'}</dd>
          <dt>Details</dt><dd className="collection-details-long">{activeSubmission.details || '—'}</dd>
        </dl>
        {Object.entries(activeSubmission.extraFields ?? {}).filter(([, value]) => value.trim()).length > 0 && <>
          <h3>Additional information</h3>
          <dl className="collection-details-grid">
            {Object.entries(activeSubmission.extraFields ?? {}).filter(([, value]) => value.trim())
              .map(([name, value]) => <div key={name}>
                <dt>{fieldLabel(name)}</dt><dd>{value}</dd>
              </div>)}
          </dl>
        </>}
        {activeSubmission.file && <p className="collection-details-file">
          <strong>Attachment:</strong> {activeSubmission.file.originalFilename}
          <button type="button" className="button button-secondary"
            onClick={() => void download(activeSubmission.file!.id, activeSubmission.file!.originalFilename)}>
            Download file
          </button>
        </p>}
      </>}
    </dialog>
  </div>;
}

export function PublicCollectionPage() {
  const { token = '' } = useParams();
  const [form, setForm] = useState<PublicCollectionForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setForm(null);
    setError('');
    api.publicCollectionForm(token, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setForm(result);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(message(cause, 'This collection link is unavailable'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const values = new FormData(formElement);
    const photo = formElement.querySelector<HTMLInputElement>('input[name="photo"]')?.files?.[0];
    const extraFields = Object.fromEntries(Array.from(
      formElement.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-extra-field]'),
      (field) => [field.name, field.value],
    ));
    setSubmitting(true);
    try {
      await api.submitCollection(token, {
        customerName: String(values.get('customerName') ?? ''),
        email: String(values.get('email') ?? ''),
        phone: String(values.get('phone') ?? ''),
        place: String(values.get('place') ?? ''),
        company: String(values.get('company') ?? ''),
        purpose: String(values.get('purpose') ?? ''),
        budget: String(values.get('budget') ?? ''),
        timeline: String(values.get('timeline') ?? ''),
        details: String(values.get('details') ?? ''),
        extraFields,
      }, photo, photo ? setUploadProgress : undefined);
      setSubmitted(true);
    } catch (cause) {
      setError(message(cause, 'Your information could not be submitted'));
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  }

  if (loading) return <StatusState loading />;
  if (error && !form) return <StatusState message={error} />;
  if (submitted) return <main className="public-intake-shell">
    <div className="public-intake-brand"><img src="/brand/sarg-mark.svg" alt="" /><span>Sarg Softech · Executive collection</span></div>
    <section className="auth-card public-intake-card"><h1>Submission received</h1>
      <p>Thank you. Your information has been received.</p></section>
  </main>;
  return <main className="public-intake-shell">
    <div className="public-intake-brand"><img src="/brand/sarg-mark.svg" alt="" /><span>Sarg Softech · Executive collection</span></div>
    <section className="auth-card public-intake-card">
      <p className="eyebrow">{form?.category} collection</p><h1>{form?.title}</h1>
      <p className="muted">This one-time link expires {form && new Date(form.expiresAt).toLocaleString()}.</p>
      {form?.executiveName && <p className="public-intake-executive">Collected by <strong>{form.executiveName}</strong></p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {form?.category === 'GP' ? <div className="page-stack">
        {gpSections.map((section, index) => <details key={section.title} open={index === 0}>
          <summary>{section.title}</summary>
          <div className="auth-form"><DynamicFields fields={section.fields} /></div>
        </details>)}
      </div> : <>
        <label>Contact name<input name="customerName" required maxLength={180} /></label>
        <label>Email<input type="email" name="email" maxLength={254} /></label>
        <label>Phone<input name="phone" maxLength={40} /></label>
        <label>Location<input name="place" maxLength={180} /></label>
        <label>Company<input name="company" maxLength={180} /></label>
        <label>Purpose<input name="purpose" maxLength={180} /></label>
        <label>Budget<input name="budget" maxLength={100} /></label>
        <label>Timeline<input name="timeline" maxLength={100} /></label>
        <label>Details<textarea name="details" maxLength={3000} rows={4} /></label>
        <DynamicFields fields={websiteFields} />
      </>}
      <label>Photo (optional)<input type="file" name="photo" accept="image/png,image/jpeg" disabled={submitting} /></label>
      {uploadProgress !== null && <UploadProgress label="Photo upload" value={uploadProgress} />}
      <button type="submit" className="button button-primary" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit information'}</button>
    </form>
    </section>
  </main>;
}

function message(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}
