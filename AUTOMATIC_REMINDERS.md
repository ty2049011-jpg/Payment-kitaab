# Automatic payment alerts – architecture (design, NOT deployed)

Status: design only. Nothing here is active. Manual click-to-chat reminders already work in the app.
A simple `wa.me` link never delivers a message by itself, so SmartKhata does not claim automatic delivery today.

## Requirements before enabling
1. A **Meta WhatsApp Business Platform** (Cloud API) account, a verified business, and a phone number.
2. **Approved message templates** (utility category) for: due tomorrow, due today, overdue.
3. **Customer consent** stored per customer (`customers.whatsapp_consent`, `consent_at` – already in the schema).
4. Shop owner opt-in (`reminder_settings.enabled`, default `false`).
5. Secrets in **Supabase Edge Function secrets** only: `WA_TOKEN`, `WA_PHONE_NUMBER_ID`, `SUPABASE_SERVICE_ROLE_KEY`. Never in `index.html` or the repo.

## Flow
```
pg_cron (daily, e.g. 09:00 IST)
  -> pg_net HTTP POST (with a shared secret header)
  -> Edge Function send-reminders
       1. rpc reminder_candidates(today)         (server-side FIFO allocation, consent + settings filters)
       2. insert reminder_logs(status='pending') -- UNIQUE(customer_id, transaction_id, reminder_type, scheduled_for)
          => a duplicate insert fails, so the same reminder can never be sent twice
       3. POST graph.facebook.com/<ver>/<phone_number_id>/messages  (template message)
       4. update reminder_logs -> sent | failed (store wa_message_id / error)
WhatsApp webhook -> Edge Function wa-webhook -> update reminder_logs -> delivered | failed
```

## Candidate query (to be reviewed/tested before use)
```sql
create or replace function public.reminder_candidates(p_today date default current_date)
returns table(shop_id uuid, customer_id uuid, transaction_id uuid, due_date date, remaining_paise bigint, reminder_type text)
language sql stable security definer set search_path='' as $$
  with active as (
    select e.* from public.ledger_entries e
    where e.entry_type in ('udhaar','payment')
      and not exists (select 1 from public.ledger_entries r where r.reverses_entry_id = e.id)
  ), paid as (
    select customer_id, coalesce(sum(-amount_paise),0) as paid from active where entry_type='payment' group by customer_id
  ), cr as (
    select a.shop_id, a.customer_id, a.transaction_id, a.amount_paise as amt,
           sum(a.amount_paise) over (partition by a.customer_id order by a.entry_date, a.created_at, a.id) as cum
    from active a where a.entry_type='udhaar'
  ), rem as (
    select cr.*, t.due_date,
           greatest(0, least(cr.amt, cr.cum - coalesce(p.paid,0))) as remaining
    from cr join public.udhaar_transactions t on t.id = cr.transaction_id
    left join paid p on p.customer_id = cr.customer_id
  )
  select rem.shop_id, rem.customer_id, rem.transaction_id, rem.due_date, rem.remaining,
         case when rem.due_date = p_today + 1 then 'before_due'
              when rem.due_date = p_today     then 'on_due'
              when rem.due_date < p_today and (p_today - rem.due_date) % 3 = 0 then 'overdue' end
  from rem
  join public.customers c on c.id = rem.customer_id and c.whatsapp_consent
  join public.reminder_settings s on s.shop_id = rem.shop_id and s.enabled
  where rem.remaining > 0
    and case when rem.due_date = p_today + 1 then s.before_due
             when rem.due_date = p_today     then s.on_due
             else s.after_due end
    and (rem.due_date between p_today and p_today + 1 or (rem.due_date < p_today and (p_today - rem.due_date) % 3 = 0));
$$;
revoke execute on function public.reminder_candidates(date) from public, anon, authenticated;  -- service role only
```

## Scheduling (after the function is deployed)
```sql
select cron.schedule('smartkhata-daily-reminders','30 3 * * *',   -- 03:30 UTC = 09:00 IST
  $$ select net.http_post(url:='https://<project-ref>.supabase.co/functions/v1/send-reminders',
     headers:=jsonb_build_object('x-cron-secret', '<stored in vault>')) $$);
```

## Safety rules
- Send only to customers with consent; include shop identity in the template; honour a stop/opt-out reply (set `whatsapp_consent=false`).
- Rate-limit per shop; retry only `failed` rows with a cap; never retry `sent`.
- Delivery status comes only from the WhatsApp webhook – the UI must show `sent` / `delivered` only when the API says so.
- Test with Meta's test number and a rolled-back SQL test before any real customer is messaged.
