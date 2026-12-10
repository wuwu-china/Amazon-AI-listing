import { randomUUID } from 'node:crypto';
import { emptyWorkspace } from '../demo.mjs';

process.env.LISTING_FUNCTION = '1';
const { handleRequest, checkDueVerification } = await import('../server.mjs');

const sessions = new Map();
const sessionMinutes = 30;
const cookieName = 'listing_demo';

export default async function demo(request, response) {
  const url = new URL(request.url, 'http://localhost');
  const route = url.searchParams.get('_route');
  if (route) {
    url.searchParams.delete('_route');
    url.pathname = '/api/' + route;
    request.url = url.pathname + url.search;
  }

  const id = request.headers.cookie?.split(';').map(pair => pair.trim())
    .find(pair => pair.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const now = Date.now();
  for (const [key, session] of sessions) {
    if (session.expires <= now) sessions.delete(key);
  }
  const existing = sessions.get(id);
  const sessionId = existing ? id : randomUUID();
  const session = existing ?? { workspace: emptyWorkspace() };
  if (existing) sessions.delete(id);
  if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
  session.expires = now + sessionMinutes * 60_000;
  sessions.set(sessionId, session);
  response.setHeader('Set-Cookie', cookieName + '=' + sessionId +
    '; Path=/api; Secure; HttpOnly; SameSite=Lax; Max-Age=' + sessionMinutes * 60);
  checkDueVerification(session.workspace, true);
  return handleRequest(request, response, session.workspace, { publicDemo: true });
}
