// DESIGN SKELETON – not deployed, not tested against live WhatsApp credentials.
// Secrets must be set with `supabase secrets set` (never committed): WA_TOKEN, WA_PHONE_NUMBER_ID, CRON_SECRET.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!); // server-side only
const TEMPLATE: Record<string, string> = { before_due: "payment_due_tomorrow", on_due: "payment_due_today", overdue: "payment_overdue" }; // must be approved in Meta

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) return new Response("forbidden", { status: 403 });
  const { data: rows, error } = await sb.rpc("reminder_candidates");
  if (error) return new Response(error.message, { status: 500 });
  let sent = 0, failed = 0;
  for (const r of rows ?? []) {
    // 1) reserve the send: the UNIQUE constraint makes duplicates impossible
    const { data: log, error: e1 } = await sb.from("reminder_logs").insert({
      shop_id: r.shop_id, customer_id: r.customer_id, transaction_id: r.transaction_id,
      reminder_type: r.reminder_type, scheduled_for: new Date().toISOString().slice(0, 10),
      status: "pending", channel: "whatsapp_cloud_api",
    }).select("id").single();
    if (e1) continue; // already reserved/sent today
    const { data: c } = await sb.from("customers").select("name,phone").eq("id", r.customer_id).single();
    const { data: s } = await sb.from("shops").select("name").eq("id", r.shop_id).single();
    // 2) send the approved template
    const res = await fetch(`https://graph.facebook.com/v21.0/${Deno.env.get("WA_PHONE_NUMBER_ID")}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("WA_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: "91" + c!.phone, type: "template",
        template: { name: TEMPLATE[r.reminder_type], language: { code: "hi" }, components: [{ type: "body", parameters: [
          { type: "text", text: c!.name }, { type: "text", text: `₹${(r.remaining_paise / 100).toFixed(0)}` },
          { type: "text", text: s!.name }, { type: "text", text: r.due_date }] }] } }),
    });
    const j = await res.json();
    // 3) record the outcome ("delivered" is set later by the WhatsApp webhook, never here)
    await sb.from("reminder_logs").update(res.ok
      ? { status: "sent", wa_message_id: j.messages?.[0]?.id }
      : { status: "failed", error: JSON.stringify(j.error ?? j).slice(0, 500) }).eq("id", log.id);
    res.ok ? sent++ : failed++;
  }
  return Response.json({ sent, failed });
});
