import { useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { ApiError } from '../api';
import { useRequestScope } from '../hooks/useRequestScope';
import { AccessibleDialog } from './AccessibleDialog';

export function PasswordRecovery({ token, initialEmail, onClose }: {
  token: string | null;
  initialEmail: string;
  onClose: (notice?: string) => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const { request, active } = useRequestScope();
  const title = token ? 'Choose a new password' : 'Forgot password?';
  const field = 'ui-input block w-full mt-1.5 px-3 py-2.5 rounded-xl';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || message) return;
    if (token && password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const data = await request<{ message: string }>(token ? '/api/auth/reset-password' : '/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(token ? { token, password } : { email }),
      });
      if (token) onClose(data.message);
      else setMessage(data.message);
    } catch (failure) {
      if (!active()) return;
      if (token && failure instanceof ApiError && failure.uncertain) {
        onClose('The reset result could not be confirmed. Try signing in with your new password. If it fails, request a new link.');
      } else {
        setError(failure instanceof Error ? failure.message : 'Unable to complete your request. Please try again.');
      }
    } finally {
      lock.current = false;
      if (active()) setBusy(false);
    }
  }

  return <AccessibleDialog title={title} onClose={() => { if (!lock.current) onClose(); }}>
    <div className="absolute inset-0 bg-slate-900/40" aria-hidden="true" />
    <div className="ui-surface relative w-full max-w-md rounded-2xl p-6">
      <div className="flex items-center gap-3">
        <KeyRound aria-hidden="true" className="w-5 h-5 text-blue-600" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="text-sm text-slate-600 mt-3">
        {token ? 'Use at least 12 characters. You’ll need to sign in again after resetting your password.' : 'Enter your registered client email to request a reset link. Staff accounts can contact the appointment office.'}
      </p>
      {message ? <p role="status" className="text-sm text-emerald-800 mt-4">{message}</p> :
        <form id="password-recovery-form" className="space-y-4 mt-4" onSubmit={submit}>
          {token ? <>
            {[
              { id: 'reset-password', label: 'New password', value: password, setValue: setPassword, visible: showPassword, setVisible: setShowPassword },
              { id: 'reset-password-confirm', label: 'Confirm new password', value: confirm, setValue: setConfirm, visible: showConfirm, setVisible: setShowConfirm },
            ].map(({ id, label, value, setValue, visible, setVisible }) => (
              <div key={id}>
                <label htmlFor={id} className="block text-sm">{label}</label>
                <div className="login-password-control">
                  <input id={id} required disabled={busy} type={visible ? 'text' : 'password'} autoComplete="new-password" minLength={12} maxLength={1024} className={field} value={value} onChange={e => setValue(e.target.value)} />
                  <button type="button" className="password-visibility-toggle" aria-controls={id} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onClick={() => setVisible(previous => !previous)}>
                    {visible ? <EyeOff aria-hidden="true" className="w-4 h-4" /> : <Eye aria-hidden="true" className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            ))}
          </> : <label className="block text-sm">Client email<input required disabled={busy} type="email" autoComplete="email" maxLength={255} className={field} value={email} onChange={e => setEmail(e.target.value)} /></label>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </form>}
      <div className="flex flex-wrap justify-end gap-3 mt-5">
        <button disabled={busy} className="ui-button-secondary rounded-lg px-4 py-2" onClick={() => onClose()}>Back to sign in</button>
        {!message && <button type="submit" form="password-recovery-form" disabled={busy} className="ui-button-primary rounded-lg px-4 py-2">{busy ? 'Please wait…' : token ? 'Reset password' : 'Send reset link'}</button>}
      </div>
    </div>
  </AccessibleDialog>;
}
