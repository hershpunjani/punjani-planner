export async function getUsers(env) {
  const { results } = await env.DB.prepare('SELECT * FROM users').all();
  return Object.fromEntries(results.map((u) => [u.id, u]));
}
