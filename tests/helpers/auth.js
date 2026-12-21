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
