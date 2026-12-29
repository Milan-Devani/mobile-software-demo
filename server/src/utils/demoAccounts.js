// Legacy aliases apply only to the original seeded account IDs and roles.
// Existing database users, passwords and authentication checks are preserved.
export const DEMO_ACCOUNTS = [
  { id: '10000000-0000-0000-0000-000000000001', role_id: 'admin', email: 'admin@demo.com', legacyEmail: 'admin@mobotech.com' },
  { id: '10000000-0000-0000-0000-000000000002', role_id: 'technician', email: 'tech@demo.com', legacyEmail: 'tech@mobotech.com' },
  { id: '10000000-0000-0000-0000-000000000003', role_id: 'staff', email: 'staff@demo.com', legacyEmail: 'staff@mobotech.com' },
  { id: '10000000-0000-0000-0000-000000000007', role_id: 'developer', email: 'developer@demo.com', legacyEmail: 'developer@mobotech.com' },
];

export async function findLoginUser(users, email) {
  const exact = await users.findByEmail(email);
  if (exact) return exact;
  const account = DEMO_ACCOUNTS.find(row => row.email === email || row.legacyEmail === email);
  if (!account) return null;
  const alternate = await users.findByEmail(account.email === email ? account.legacyEmail : account.email);
  return alternate?.id === account.id && alternate.role_id === account.role_id ? alternate : null;
}
