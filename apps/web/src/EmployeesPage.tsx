import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { Employee, EmployeePage, Team } from '@prodflow/contracts';
import { api, ApiFailure } from './api';
import { ModalFrame } from './ModalFrame';

const pageSize = 25;
const newTeam = 'new';
const displayName = (employee: Employee) =>
  [employee.firstName, employee.lastName].filter(Boolean).join(' ') || employee.username;

type EditorProps = {
  employee: Employee | null;
  teams: Team[];
  onClose: () => void;
  onSaved: (message: string) => void;
  onUnauthorized: () => void;
};

function EmployeeEditor({ employee, teams, onClose, onSaved, onUnauthorized }: EditorProps) {
  const [accountMode, setAccountMode] = useState('new');
  const [team, setTeam] = useState(employee?.teamId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const profileFields = employee || accountMode === 'new';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const body = {
      employeeNumber: fields.get('employeeNumber'),
      phone: fields.get('phone'),
      position: fields.get('position'),
      teamId: team && team !== newTeam ? team : null,
      ...(team === newTeam ? { newTeamName: fields.get('newTeamName') } : {}),
      ...(employee ? {} : { username: fields.get('username') }),
      ...(!employee && accountMode === 'new' ? { password: fields.get('password') } : {}),
      ...(profileFields
        ? { firstName: fields.get('firstName'), lastName: fields.get('lastName') }
        : {}),
    };
    setError('');
    setBusy(true);
    try {
      await api(employee ? `/employees/${employee.id}` : '/employees', {
        method: employee ? 'PUT' : 'POST',
        body: JSON.stringify(body),
      });
      onSaved(employee ? 'Zapisano zmiany pracownika.' : 'Dodano pracownika.');
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) onUnauthorized();
      else setError((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <ModalFrame label="employee-editor-title" onClose={onClose} busy={busy}>
      <div className="modal-heading">
        <h2 id="employee-editor-title">{employee ? 'Edytuj pracownika' : 'Dodaj pracownika'}</h2>
        <button
          className="icon-button"
          aria-label="Zamknij formularz"
          onClick={onClose}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        {!employee && (
          <label>
            Konto pracownika
            <select value={accountMode} onChange={(event) => setAccountMode(event.target.value)}>
              <option value="new">Utwórz nowe konto</option>
              <option value="existing">Powiąż istniejące konto</option>
            </select>
          </label>
        )}
        <div className="employee-fields">
          <label>
            Login
            <input
              name="username"
              defaultValue={employee?.username}
              readOnly={Boolean(employee)}
              autoComplete="off"
              maxLength={150}
              required
            />
          </label>
          <label>
            Numer pracownika
            <input
              name="employeeNumber"
              required
              maxLength={20}
              defaultValue={employee?.employeeNumber}
            />
          </label>
          {profileFields && (
            <>
              <label>
                Imię
                <input
                  name="firstName"
                  required
                  maxLength={150}
                  defaultValue={employee?.firstName}
                />
              </label>
              <label>
                Nazwisko
                <input name="lastName" required maxLength={150} defaultValue={employee?.lastName} />
              </label>
            </>
          )}
          <label>
            Stanowisko
            <input name="position" maxLength={80} defaultValue={employee?.position ?? ''} />
          </label>
          <label>
            Telefon
            <input name="phone" type="tel" maxLength={30} defaultValue={employee?.phone ?? ''} />
          </label>
        </div>
        {!employee && accountMode === 'new' && (
          <label>
            Hasło konta (co najmniej 12 znaków)
            <input
              name="password"
              type="password"
              required
              minLength={12}
              maxLength={256}
              autoComplete="new-password"
            />
          </label>
        )}
        <label>
          Zespół
          <select value={team} onChange={(event) => setTeam(event.target.value)}>
            <option value="">Bez zespołu</option>
            {teams.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            <option value={newTeam}>Utwórz nowy zespół</option>
          </select>
        </label>
        {team === newTeam && (
          <label>
            Nazwa nowego zespołu
            <input name="newTeamName" required maxLength={100} />
          </label>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Anuluj
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Zapisywanie…' : 'Zapisz'}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

function EmployeeActivity({
  employee,
  onClose,
  onSaved,
  onUnauthorized,
}: Omit<EditorProps, 'employee' | 'teams'> & { employee: Employee }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = !employee.active;
  const action = active ? 'Aktywuj' : 'Dezaktywuj';

  async function save() {
    setBusy(true);
    setError('');
    try {
      await api(`/employees/${employee.id}/activity`, {
        method: 'PATCH',
        body: JSON.stringify({ active }),
      });
      onSaved(active ? 'Aktywowano konto pracownika.' : 'Dezaktywowano konto pracownika.');
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) onUnauthorized();
      else setError((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <ModalFrame label="employee-activity-title" onClose={onClose} busy={busy}>
      <div className="modal-heading">
        <h2 id="employee-activity-title">{action} konto</h2>
      </div>
      <p>
        <strong>{displayName(employee)}</strong> · {employee.employeeNumber}
      </p>
      <p className="muted">
        {active
          ? 'Pracownik będzie mógł ponownie się zalogować. Zakończone przydziały pozostaną w historii.'
          : 'Pracownik straci dostęp. Otwarte wpisy czasu i przydziały zostaną zakończone, a historia pozostanie dostępna.'}
      </p>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        <button className="secondary" onClick={onClose} disabled={busy}>
          Anuluj
        </button>
        <button className="primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Zapisywanie…' : action}
        </button>
      </div>
    </ModalFrame>
  );
}

export function EmployeesPage({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamsError, setTeamsError] = useState('');
  const [result, setResult] = useState<EmployeePage>({ employees: [], hasMore: false });
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [teamId, setTeamId] = useState('');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<
    { type: 'editor'; employee: Employee | null } | { type: 'activity'; employee: Employee } | null
  >(null);

  useEffect(() => {
    const request = new AbortController();
    setTeamsError('');
    api<Team[]>('/employees/teams', { signal: request.signal })
      .then((items) => {
        if (!request.signal.aborted) setTeams(items);
      })
      .catch((error) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiFailure && error.status === 401) onUnauthorized();
        else setTeamsError((error as Error).message);
      });
    return () => request.abort();
  }, [revision, onUnauthorized]);

  useEffect(() => {
    const request = new AbortController();
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(page * pageSize),
    });
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    if (teamId) params.set('teamId', teamId);
    setLoading(true);
    setError('');
    api<EmployeePage>(`/employees?${params}`, { signal: request.signal })
      .then((data) => {
        if (!request.signal.aborted) setResult(data);
      })
      .catch((error) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiFailure && error.status === 401) onUnauthorized();
        else setError((error as Error).message);
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [search, status, teamId, page, revision, onUnauthorized]);

  function saved(message: string) {
    setDialog(null);
    setNotice(message);
    setRevision((value) => value + 1);
  }

  return (
    <>
      {notice && (
        <div className="success" role="status">
          {notice}
        </div>
      )}
      {(error || teamsError) && (
        <div className="error" role="alert">
          {error || teamsError}
        </div>
      )}
      <section className="panel">
        <div className="panel-heading">
          <h2>Ewidencja pracowników</h2>
          <button className="primary" onClick={() => setDialog({ type: 'editor', employee: null })}>
            <Plus size={17} /> Dodaj pracownika
          </button>
        </div>
        <form
          className="employee-filters"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(0);
            setSearch(draft.trim());
          }}
        >
          <label>
            Szukaj pracownika
            <input
              type="search"
              value={draft}
              maxLength={150}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Nazwisko, numer lub login"
            />
          </label>
          <label>
            Status
            <select
              value={status}
              onChange={(event) => {
                setPage(0);
                setStatus(event.target.value);
              }}
            >
              <option value="">Wszystkie</option>
              <option value="active">Aktywni</option>
              <option value="inactive">Nieaktywni</option>
            </select>
          </label>
          <label>
            Zespół
            <select
              value={teamId}
              onChange={(event) => {
                setPage(0);
                setTeamId(event.target.value);
              }}
            >
              <option value="">Wszystkie zespoły</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <button className="secondary">
            <Search size={16} /> Szukaj
          </button>
          <button
            type="button"
            className="secondary"
            disabled={loading}
            onClick={() => setRevision((value) => value + 1)}
          >
            Odśwież
          </button>
        </form>
        {loading ? (
          <p className="panel-foot" role="status">
            Pobieranie pracowników…
          </p>
        ) : (
          !error &&
          (result.employees.length > 0 ? (
            <div className="table-scroll">
              <table aria-label="Pracownicy">
                <thead>
                  <tr>
                    <th>Pracownik</th>
                    <th>Konto</th>
                    <th>Zespół</th>
                    <th>Status</th>
                    <th>Czynności</th>
                  </tr>
                </thead>
                <tbody>
                  {result.employees.map((employee) => (
                    <tr key={employee.id}>
                      <td>
                        <strong>{displayName(employee)}</strong>
                        <small>
                          {employee.employeeNumber}
                          {employee.position && ` · ${employee.position}`}
                        </small>
                      </td>
                      <td>{employee.username}</td>
                      <td>{employee.teamName ?? 'Bez zespołu'}</td>
                      <td>
                        <span className={`badge ${employee.active ? 'in_progress' : 'cancelled'}`}>
                          <i /> {employee.active ? 'Aktywny' : 'Nieaktywny'}
                        </span>
                      </td>
                      <td>
                        {employee.manageable ? (
                          <div className="employee-buttons">
                            <button
                              className="text-button"
                              aria-label={`Edytuj: ${displayName(employee)}`}
                              onClick={() => setDialog({ type: 'editor', employee })}
                            >
                              Edytuj
                            </button>
                            <button
                              className="text-button"
                              aria-label={`${employee.active ? 'Dezaktywuj' : 'Aktywuj'}: ${displayName(employee)}`}
                              onClick={() => setDialog({ type: 'activity', employee })}
                            >
                              {employee.active ? 'Dezaktywuj' : 'Aktywuj'}
                            </button>
                          </div>
                        ) : (
                          <span className="muted">Konto uprzywilejowane</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="panel-foot">Brak pracowników spełniających kryteria.</p>
          ))
        )}
        {(page > 0 || result.hasMore) && (
          <div className="panel-foot employee-pagination">
            <button
              className="secondary"
              disabled={page === 0 || loading}
              onClick={() => setPage((value) => value - 1)}
            >
              Poprzednia
            </button>
            <span>Strona {page + 1}</span>
            <button
              className="secondary"
              disabled={!result.hasMore || loading}
              onClick={() => setPage((value) => value + 1)}
            >
              Następna
            </button>
          </div>
        )}
      </section>
      {dialog?.type === 'editor' && (
        <EmployeeEditor
          employee={dialog.employee}
          teams={teams}
          onClose={() => setDialog(null)}
          onSaved={saved}
          onUnauthorized={onUnauthorized}
        />
      )}
      {dialog?.type === 'activity' && (
        <EmployeeActivity
          employee={dialog.employee}
          onClose={() => setDialog(null)}
          onSaved={saved}
          onUnauthorized={onUnauthorized}
        />
      )}
    </>
  );
}
