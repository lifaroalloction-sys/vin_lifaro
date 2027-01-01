import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getDefaultKey(keysEnv: string, legacyEnv: string) {
  const keysJson = Deno.env.get(keysEnv);
  if (keysJson) {
    const keys = JSON.parse(keysJson);
    if (typeof keys.default === "string" && keys.default) return keys.default;
  }
  return Deno.env.get(legacyEnv);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = getDefaultKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const serviceRoleKey = getDefaultKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: "Server-side Supabase credentials are not configured" }, 500);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) {
    return jsonResponse({ error: "Sign in as an administrator first" }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userResult, error: userError } = await userClient.auth.getUser();
  if (userError || !userResult.user) {
    return jsonResponse({ error: "Your administrator session is invalid or expired" }, 401);
  }

  const { data: isAdmin, error: roleError } = await userClient.rpc("is_admin");
  if (roleError || isAdmin !== true) {
    return jsonResponse({ error: roleError?.message || "Administrator access is required" }, 403);
  }

  let body: { displayName?: unknown; email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }

  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (displayName.length < 1 || displayName.length > 80) {
    return jsonResponse({ error: "Enter a name between 1 and 80 characters" }, 400);
  }
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse({ error: "Enter a valid email address" }, 400);
  }
  const passwordBytes = new TextEncoder().encode(password).length;
  if (passwordBytes < 8 || passwordBytes > 128) {
    return jsonResponse({ error: "Password must be 8-128 bytes long" }, 400);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: adminEmails, error: adminEmailsError } = await adminClient
    .from("admins")
    .select("email");
  if (adminEmailsError || !adminEmails) {
    return jsonResponse({ error: `Could not verify the administrator list: ${adminEmailsError?.message || "No administrator records returned"}` }, 500);
  }
  if (adminEmails.some((admin) => admin.email.trim().toLowerCase() === email)) {
    return jsonResponse({ error: "Use the Admin sign-in role for administrator accounts" }, 400);
  }

  const { error: viewerError } = await adminClient
    .from("viewers")
    .upsert({ email, display_name: displayName }, { onConflict: "email" });
  if (viewerError) {
    return jsonResponse({ error: `Could not approve this user: ${viewerError.message}` }, 500);
  }

  let existingUserId: string | null = null;
  for (let page = 1; ; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) {
      return jsonResponse({ error: `Could not check existing accounts: ${error.message}` }, 500);
    }
    existingUserId = data.users.find((user) => user.email?.toLowerCase() === email)?.id || null;
    if (existingUserId || data.users.length < 1000) break;
  }

  if (existingUserId) {
    const { error } = await adminClient.auth.admin.updateUserById(existingUserId, {
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });
    if (error) {
      return jsonResponse({ error: `Could not update the user's password: ${error.message}` }, 500);
    }
    return jsonResponse({ created: false, email });
  }

  const { error: createError } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: displayName },
  });
  if (createError) {
    return jsonResponse({ error: `Could not create the user account: ${createError.message}` }, 500);
  }

  return jsonResponse({ created: true, email });
});
