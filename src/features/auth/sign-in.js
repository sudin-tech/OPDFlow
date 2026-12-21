import { apiFetch } from '../../lib/api.js';

export function signInWithEmail({ email, password }) {
  return apiFetch('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function signOut() {
  return apiFetch('/api/auth/sign-out', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
