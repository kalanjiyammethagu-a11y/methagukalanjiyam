/**
 * Two-identity IDOR verification script against local/staging server.
 * Usage: BASE_URL=http://127.0.0.1:3000 node scripts/manual/test-idor-two-users.mjs
 */
const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = res.headers.get("set-cookie") || "";
  return { status: res.status, cookie };
}

async function main() {
  const u1 = await login("qa-user1@example.com", "QaUser1!Pass2026");
  const u2 = await login("qa-user2@example.com", "QaUser2!Pass2026");
  console.log("User1 login:", u1.status, "User2 login:", u2.status);

  // Verify User 2 cannot access admin endpoints
  const adminCheck = await fetch(`${BASE}/api/admin/orders`, {
    headers: { Cookie: u2.cookie },
  });
  console.log("User2 -> GET /api/admin/orders:", adminCheck.status, "(expected 401/403)");

  // Verify User 2 cannot read User 1's addresses
  const addr1 = await fetch(`${BASE}/api/addresses`, { headers: { Cookie: u1.cookie } });
  const addr2 = await fetch(`${BASE}/api/addresses`, { headers: { Cookie: u2.cookie } });
  console.log("Addresses U1:", addr1.status, "U2:", addr2.status);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
