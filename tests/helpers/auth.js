import request from 'supertest';

export const APP_ORIGIN = 'http://localhost:5173';

/** Sign in a supertest agent and return it with cookies preserved. */
export async function signInAgent(app, email, password = 'TestPassword!2026') {
  const agent = request.agent(app);
  const response = await agent
    .post('/api/auth/sign-in/email')
    .set('Origin', APP_ORIGIN)
    .send({ email, password });
  if (response.status !== 200) {
    throw new Error(`Sign-in failed for ${email}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return agent;
}

/** Sign in through the main app and return the session cookie pair for another Express app. */
export async function signInCookie(app, email, password = 'TestPassword!2026') {
  const response = await request(app)
    .post('/api/auth/sign-in/email')
    .set('Origin', APP_ORIGIN)
    .send({ email, password });
  if (response.status !== 200) {
    throw new Error(`Sign-in failed for ${email}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  const cookies = response.headers['set-cookie'] || [];
  const sessionCookie = cookies.find((cookie) => cookie.startsWith('opdflow.session_token='));
  if (!sessionCookie) {
    throw new Error(`Sign-in for ${email} did not return a session cookie`);
  }
  return sessionCookie.split(';')[0];
}
