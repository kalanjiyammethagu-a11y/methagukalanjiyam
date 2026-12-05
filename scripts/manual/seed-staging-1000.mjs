/**
 * Manual staging/local seed script: creates 2 normal users, 1 admin, and 1,000+ books.
 * NEVER run against production.
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey || url.includes("yxghkhizyjsfrevtekbc")) {
  console.error("Refusing to run: point NEXT_PUBLIC_SUPABASE_URL to a local/staging Supabase instance.");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

async function main() {
  const users = [
    { email: "qa-user1@example.com", password: "QaUser1!Pass2026", role: "customer", name: "QA User One" },
    { email: "qa-user2@example.com", password: "QaUser2!Pass2026", role: "customer", name: "QA User Two" },
    { email: "qa-admin@example.com", password: "QaAdmin!Pass2026", role: "admin", name: "QA Admin" },
  ];

  for (const u of users) {
    const { data, error } = await supabase.auth.admin.createUser({
      email: u.email,
      password: u.password,
      email_confirm: true,
      user_metadata: { full_name: u.name, email_verified: true },
    });
    if (error && !error.message.includes("already")) throw error;
    if (data?.user?.id) {
      await supabase.from("profiles").upsert({ id: data.user.id, role: u.role, full_name: u.name });
    }
  }

  const batch = Array.from({ length: 1000 }, (_, i) => ({
    slug: `qa-seed-book-${i + 1}`,
    title: `QA Seed Book ${i + 1}`,
    title_en: `QA Seed Book ${i + 1}`,
    title_ta: `சோதனை நூல் ${i + 1}`,
    author: "QA Author",
    price: 150 + (i % 50) * 10,
    stock: 10 + (i % 20),
    status: "published",
  }));

  for (let i = 0; i < batch.length; i += 200) {
    const { error } = await supabase.from("books").upsert(batch.slice(i, i + 200), { onConflict: "slug" });
    if (error) throw error;
  }

  console.log("Seeded 2 users, 1 admin, and 1,000 books.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
