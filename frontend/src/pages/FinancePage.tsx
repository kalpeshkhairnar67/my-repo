import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { StatusState } from '../components/StatusState';
import type { FinanceAccount, FinanceSummary, FinanceTransaction } from '../types';

const today = localDate();
const monthStart = `${today.slice(0, 7)}-01`;

export function FinancePage() {
  const { token } = useAuth();
  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [selectedAccount, setSelectedAccount] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    const [availableAccounts, currentSummary] = await Promise.all([
      api.financeAccounts(token), api.financeSummary(token, monthStart, today),
    ]);
    setAccounts(availableAccounts);
    setSummary(currentSummary);
    setSelectedAccount((current) => current && availableAccounts.some((account) => account.id === current)
      ? current : availableAccounts[0]?.id ?? '');
  }, [token]);

  useEffect(() => {
    load().catch((cause: unknown) => setError(message(cause, 'Finance records could not be loaded')))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (!token || !selectedAccount) {
      setTransactions([]);
      return;
    }
    const controller = new AbortController();
    api.financeTransactions(token, selectedAccount, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setTransactions(rows);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(message(cause, 'Account transactions could not be loaded'));
      });
    return () => controller.abort();
  }, [selectedAccount, token]);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.createFinanceAccount(token, {
        companyName: String(form.get('companyName')),
        accountNumber: String(form.get('accountNumber')),
        upiId: String(form.get('upiId') ?? ''),
        openingBalance: Number(form.get('openingBalance')),
      });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(message(cause, 'Company account could not be created'));
    }
  }

  async function createTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !selectedAccount) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api.addFinanceTransaction(token, selectedAccount, {
        transactionType: String(form.get('transactionType')) as FinanceTransaction['transactionType'],
        category: String(form.get('category')),
        description: String(form.get('description') ?? ''),
        counterparty: String(form.get('counterparty') ?? ''),
        amount: Number(form.get('amount')),
        paymentMode: String(form.get('paymentMode')),
        transactionDate: String(form.get('transactionDate')),
      });
      formElement.reset();
      await Promise.all([load(), api.financeTransactions(token, selectedAccount).then(setTransactions)]);
    } catch (cause) {
      setError(message(cause, 'Finance transaction could not be recorded'));
    }
  }

  if (loading) return <StatusState loading />;
  return <div className="page-stack">
    <header className="welcome-row"><div><p className="eyebrow">Finance</p><h1>Company accounts</h1>
      <p className="muted">Account balances are derived from an append-only transaction ledger.</p></div></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <section className="finance-summary-grid" aria-label="Monthly finance summary">
      <article><span>Income this month</span><strong>{money(summary?.income ?? 0)}</strong></article>
      <article><span>Expenses this month</span><strong>{money(summary?.expenses ?? 0)}</strong></article>
      <article><span>Net this month</span><strong>{money(summary?.net ?? 0)}</strong></article>
    </section>
    <form className="panel auth-form" onSubmit={(event) => void createAccount(event)}>
      <h2><Plus size={17} /> Add company account</h2>
      <label>Company name<input name="companyName" required maxLength={180} /></label>
      <label>Account number<input name="accountNumber" required maxLength={80} /></label>
      <label>UPI ID<input name="upiId" maxLength={120} /></label>
      <label>Opening balance<input type="number" name="openingBalance" min="0" step="0.01" defaultValue="0" required /></label>
      <button className="button button-primary" type="submit">Create account</button>
    </form>
    <section className="panel finance-accounts-panel">
      <div className="panel-heading"><div><h2>Company accounts</h2><p>Select an account to review its transactions.</p></div>
        <span className="muted">{accounts.length} account{accounts.length === 1 ? '' : 's'}</span>
      </div>
      {accounts.length === 0 ? <p className="muted">No company accounts have been added.</p> : (
        <div className="finance-account-list">
          {accounts.map((account) => <button type="button" key={account.id}
            className={`finance-account-card${selectedAccount === account.id ? ' finance-account-selected' : ''}`}
            aria-pressed={selectedAccount === account.id} onClick={() => setSelectedAccount(account.id)}>
            <span>{account.companyName}</span>
            <small>Account {account.accountNumber}{account.upiId ? ` · ${account.upiId}` : ''}</small>
            <strong>{money(account.currentBalance)}</strong>
            <small>Income {money(account.income)} · Expenses {money(account.expenses)}</small>
          </button>)}
        </div>
      )}
    </section>
    {selectedAccount && <form className="panel auth-form" onSubmit={(event) => void createTransaction(event)}>
      <h2>Record transaction</h2>
      <label>Type<select name="transactionType"><option value="INCOME">Income</option><option value="EXPENSE">Expense</option></select></label>
      <label>Category<input name="category" required maxLength={100} /></label>
      <label>Amount<input type="number" name="amount" min="0.01" step="0.01" required /></label>
      <label>Payment mode<input name="paymentMode" required maxLength={40} placeholder="Bank transfer, cash..." /></label>
      <label>Counterparty<input name="counterparty" maxLength={180} /></label>
      <label>Date<input type="date" name="transactionDate" defaultValue={today} required /></label>
      <label>Description<textarea name="description" maxLength={500} rows={2} /></label>
      <button className="button button-primary" type="submit">Record transaction</button>
    </form>}
    <section className="panel"><h2>Recent transactions</h2>
      {transactions.length === 0 ? <p className="muted">No transactions recorded for this account.</p>
        : <div className="table-scroll finance-transactions-scroll"><table className="data-table">
          <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Description</th><th>Counterparty</th><th>Amount</th></tr></thead>
          <tbody>{transactions.map((transaction) => <tr key={transaction.id}>
            <td>{transaction.transactionDate}</td><td>{transaction.transactionType}</td><td>{transaction.category}</td>
            <td>{transaction.description || '—'}<small>{transaction.paymentMode} · by {transaction.createdByName}</small></td>
            <td>{transaction.counterparty || '—'}</td><td>{money(transaction.amount)}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
  </div>;
}

function money(value: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
}

function localDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function message(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}
