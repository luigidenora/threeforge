async function call(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = await res.json();

  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);

  return json;
}

/** `{ project, blueprint, user }`, or an offline state when the page runs without the lab server. */
export async function loadState() {
  try {
    return await call('GET', '/state');
  } catch {
    return { project: null, blueprint: null, user: { level: null, lang: null }, skill: null, offline: true };
  }
}

export const saveProfile = (answers) => call('POST', '/profile', { answers });
export const saveDecision = (id, choice, measured, note) => call('POST', '/decision', { id, choice, measured, note });
export const saveUser = (patch) => call('POST', '/user', patch);
