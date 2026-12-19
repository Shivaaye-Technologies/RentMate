#!/usr/bin/env bash
# Real concurrency tests for the booking engine. PGlite (npm run test:db) has one connection, so it cannot prove what
# happens when two requests arrive at the same moment; this script uses a real, disposable PostgreSQL server.
#
# Usage: PGHOST=... PGPORT=... PGUSER=... [PGPASSWORD=...] scripts/test-db-concurrency.sh
# It creates and drops its own database (rentmate_concurrency_<pid>). Never point it at production.
set -euo pipefail
cd "$(dirname "$0")/.."

DB="rentmate_concurrency_$$"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
cleanup() { "${PSQL[@]}" -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

"${PSQL[@]}" -d postgres -c "create database $DB"
{
  # Roles are cluster-wide: create them only if this server does not have them yet.
  sed -E "s/^create role ([a-z_]+) nologin;/do \$\$ begin create role \1 nologin; exception when duplicate_object then null; end \$\$;/" \
    supabase/tests/supabase_stubs.sql
  for f in supabase/migrations/*.sql; do cat "$f"; echo; done
} | "${PSQL[@]}" -d "$DB" >/dev/null
echo "Migrations applied to a fresh PostgreSQL $("${PSQL[@]}" -d "$DB" -c 'show server_version')."

CM=11111111-0000-4000-8000-000000000001
M1=11111111-0000-4000-8000-000000000002
M2=11111111-0000-4000-8000-000000000003
SVC=22222222-0000-4000-8000-000000000001
SLOT="(date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '5 days 11 hours') at time zone 'Asia/Kolkata'"

"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into auth.users (id, email, aud, role) values
  ('$CM', 'cm@race.test', 'authenticated', 'authenticated'),
  ('$M1', 'm1@race.test', 'authenticated', 'authenticated'),
  ('$M2', 'm2@race.test', 'authenticated', 'authenticated');
insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select id, 'Racer', 30, 'friendship', 18, 60 from auth.users where email like '%@race.test';
insert into public.companion_profiles (user_id, headline, city, status, verified)
  values ('$CM', 'City walks guide', 'Pune', 'approved', true);
insert into public.companion_services (id, companion_id, category, title, pricing, price_inr, min_minutes, max_minutes)
  values ('$SVC', '$CM', 'coffee', 'Coffee chat', 'hourly', 500, 60, 120);
insert into public.companion_availability (companion_id, weekday, start_minute, end_minute, timezone)
  select '$CM', d, 0, 1440, 'Asia/Kolkata' from generate_series(0, 6) d;
SQL

as_user() { # $1 user, $2 sql, $3 seconds to hold the transaction open
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$1","role":"authenticated"}', true) is null;
$2
select pg_sleep($3);
commit;
SQL
}

# Two members request the same slot (requests do not reserve; acceptance does).
B1=$(as_user "$M1" "select public.booking_request('$SVC', $SLOT, 60, 'Cafe on FC Road', '', 'race-key-0001');" 0 | grep -E '^[0-9a-f-]{36}$')
B2=$(as_user "$M2" "select public.booking_request('$SVC', $SLOT, 60, 'Cafe on FC Road', '', 'race-key-0002');" 0 | grep -E '^[0-9a-f-]{36}$')

# 1. The companion accepts both at the same moment from two connections.
as_user "$CM" "select public.booking_respond('$B1', 'accept', null);" 3 >/tmp/race_a.$$ &
sleep 1
as_user "$CM" "select public.booking_respond('$B2', 'accept', null);" 0 >/tmp/race_b.$$ || true
wait
accepted=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.bookings where id in ('$B1', '$B2') and status = 'accepted'")
if [ "$accepted" = "1" ] && grep -q "overlaps another accepted booking" /tmp/race_b.$$; then
  ok "simultaneous accepts of one slot: exactly one wins, the other gets a clear error"
else
  bad "simultaneous accepts: $accepted accepted; second session said: $(tr '\n' ' ' </tmp/race_b.$$)"
fi

# 2. The same member sends the same request twice at the same moment (double tap / network retry).
REQ="select 'id=' || public.booking_request('$SVC', $SLOT + interval '1 day', 60, 'Cafe on FC Road', '', 'same-key-0777');"
as_user "$M1" "$REQ" 3 >/tmp/race_c.$$ &
sleep 1
as_user "$M1" "$REQ" 0 >/tmp/race_d.$$ || true
wait
rows=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.bookings where idempotency_key = 'same-key-0777'")
id_c=$(grep -o 'id=.*' /tmp/race_c.$$ || true)
id_d=$(grep -o 'id=.*' /tmp/race_d.$$ || true)
if [ "$rows" = "1" ] && [ -n "$id_c" ] && [ "$id_c" = "$id_d" ]; then
  ok "simultaneous retries with one idempotency key: one booking, both callers get its id"
else
  bad "idempotent retry: rows=$rows first=[$id_c] second=[$id_d] $(tr '\n' ' ' </tmp/race_d.$$)"
fi

# 3. Member and companion act on one booking at once: cancel vs accept. The row lock serialises them.
B3=$(as_user "$M2" "select public.booking_request('$SVC', $SLOT + interval '2 days', 60, 'Cafe on FC Road', '', 'race-key-0003');" 0 | grep -E '^[0-9a-f-]{36}$')
as_user "$M2" "select public.booking_cancel('$B3', 'changed plans');" 3 >/tmp/race_e.$$ &
sleep 1
as_user "$CM" "select public.booking_respond('$B3', 'accept', null);" 0 >/tmp/race_f.$$ || true
wait
st=$("${PSQL[@]}" -d "$DB" -c "select status from public.bookings where id = '$B3'")
events=$("${PSQL[@]}" -d "$DB" -c "select string_agg(coalesce(from_status, '-') || '>' || to_status, ',' order by created_at) from public.booking_events where booking_id = '$B3'")
if [ "$st" = "cancelled" ] && grep -q "can no longer be answered" /tmp/race_f.$$ && [ "$events" = "->requested,requested>cancelled" ]; then
  ok "cancel and accept at once: the first wins, the second is refused, history stays consistent ($events)"
else
  bad "cancel vs accept: status=$st events=$events second said: $(tr '\n' ' ' </tmp/race_f.$$)"
fi

# 4. Two spends against one wallet at the same moment (100-token bonus, 60 each): exactly one may succeed.
# private.ledger_post is server-only, so this runs as the database owner, the way server code would call it.
spend() { # $1 key, $2 seconds to hold
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
select 'entry=' || private.ledger_post('$M1', -60, 'video_call', 'call', 'race', '$1');
select pg_sleep($2);
commit;
SQL
}
spend "race-spend-0001" 3 >/tmp/race_g.$$ &
sleep 1
spend "race-spend-0002" 0 >/tmp/race_h.$$ || true
wait
bal=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M1'")
sum=$("${PSQL[@]}" -d "$DB" -c "select sum(delta) from public.token_ledger where user_id = '$M1'")
if [ "$bal" = "40" ] && [ "$sum" = "40" ] && grep -q "Not enough tokens" /tmp/race_h.$$; then
  ok "two simultaneous spends from one wallet: one succeeds, the other is refused, balance never negative"
else
  bad "concurrent spends: balance=$bal ledger_sum=$sum second said: $(tr '\n' ' ' </tmp/race_h.$$)"
fi

# 5. The same spend replayed at the same moment (webhook retry): charged once.
spend "race-spend-0003" 3 >/tmp/race_i.$$ &
sleep 1
spend "race-spend-0003" 0 >/tmp/race_j.$$ || true
wait
rows=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.token_ledger where idempotency_key = 'race-spend-0003'")
# 40 tokens cannot cover 60, so both attempts must be refused and nothing posted; then retry with a fundable amount.
if [ "$rows" = "0" ] && grep -q "Not enough tokens" /tmp/race_i.$$; then
  "${PSQL[@]}" -d "$DB" -c "select private.ledger_post('$M2', -10, 'message', 'msg', 'r', 'race-spend-0004')" >/dev/null
  (echo "begin; select private.ledger_post('$M2', -10, 'message', 'msg', 'r', 'race-spend-0005'); select pg_sleep(3); commit;" \
    | "${PSQL[@]}" -d "$DB" >/tmp/race_k.$$ 2>&1) &
  sleep 1
  echo "select private.ledger_post('$M2', -10, 'message', 'msg', 'r', 'race-spend-0005');" | "${PSQL[@]}" -d "$DB" >/tmp/race_l.$$ 2>&1 || true
  wait
  rows=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.token_ledger where idempotency_key = 'race-spend-0005'")
  bal=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M2'")
  if [ "$rows" = "1" ] && [ "$bal" = "80" ]; then
    ok "a spend replayed at the same moment is charged once (balance $bal)"
  else
    bad "replayed spend: rows=$rows balance=$bal $(tr '\n' ' ' </tmp/race_l.$$)"
  fi
else
  bad "unfundable replay: rows=$rows $(tr '\n' ' ' </tmp/race_i.$$)"
fi

# 6. Token-funded bookings (sandbox): two requests from one member at the same moment with different request keys.
# The member has 100 tokens and each request holds 80, so exactly one may succeed and the other must leave nothing.
M3=11111111-0000-4000-8000-000000000004
TSVC=22222222-0000-4000-8000-000000000002
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into auth.users (id, email, aud, role) values ('$M3', 'm3@race.test', 'authenticated', 'authenticated');
insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  values ('$M3', 'Racer', 30, 'friendship', 18, 60);
update public.profiles set is_tester = true where id in ('$CM', '$M3');
update public.booking_token_settings set sandbox_spend_enabled = true;
insert into public.companion_services (id, companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
  values ('$TSVC', '$CM', 'coffee', 'Coffee chat (tokens)', 'hourly', 500, 80, 60, 120);
SQL
TREQ() { echo "select 'id=' || public.booking_request_with_tokens('$TSVC', $SLOT + interval '$1', 60, 'Cafe on FC Road', '', '$2');"; }
as_user "$M3" "$(TREQ '3 days' token-race-0001)" 3 >/tmp/race_m.$$ &
sleep 1
as_user "$M3" "$(TREQ '4 days' token-race-0002)" 0 >/tmp/race_n.$$ || true
wait
bal=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M3'")
nb=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.bookings where member_id = '$M3'")
nh=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_token_holds where member_id = '$M3'")
if [ "$bal" = "20" ] && [ "$nb" = "1" ] && [ "$nh" = "1" ] && grep -q "id=" /tmp/race_m.$$ && grep -q "Not enough tokens" /tmp/race_n.$$; then
  ok "two token bookings at once from one wallet: one holds 80, the other is refused and leaves no booking"
else
  bad "token booking race: balance=$bal bookings=$nb holds=$nh second said: $(tr '\n' ' ' </tmp/race_n.$$)"
fi

# 7. The same token booking request sent twice at the same moment (double tap): one booking, one hold, one debit.
"${PSQL[@]}" -d "$DB" -c "select private.ledger_post('$M3', 200, 'sandbox_grant', 'sandbox', null, 'sandbox-race-grant')" >/dev/null
as_user "$M3" "$(TREQ '5 days' token-same-0777)" 3 >/tmp/race_o.$$ &
sleep 1
as_user "$M3" "$(TREQ '5 days' token-same-0777)" 0 >/tmp/race_p.$$ || true
wait
bal=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M3'")
nb=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.bookings where idempotency_key = 'token-same-0777'")
nh=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_token_holds h join public.bookings b on b.id = h.booking_id where b.idempotency_key = 'token-same-0777'")
id_o=$(grep -o 'id=.*' /tmp/race_o.$$ || true)
id_p=$(grep -o 'id=.*' /tmp/race_p.$$ || true)
if [ "$bal" = "140" ] && [ "$nb" = "1" ] && [ "$nh" = "1" ] && [ -n "$id_o" ] && [ "$id_o" = "$id_p" ]; then
  ok "a token booking retried at the same moment: one booking, one hold, charged once (balance $bal)"
else
  bad "token booking retry: balance=$bal bookings=$nb holds=$nh first=[$id_o] second=[$id_p] $(tr '\n' ' ' </tmp/race_p.$$)"
fi

# 8. Reject and cancel at the same moment on one held booking: the hold is refunded exactly once.
B9=${id_o#id=}
as_user "$CM" "select public.booking_respond('$B9', 'reject', 'busy');" 3 >/tmp/race_q.$$ &
sleep 1
as_user "$M3" "select public.booking_cancel('$B9', 'changed plans');" 0 >/tmp/race_r.$$ || true
wait
refunds=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.token_ledger where idempotency_key = 'booking_refund:$B9'")
bal=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M3'")
if [ "$refunds" = "1" ] && [ "$bal" = "220" ]; then
  ok "reject and cancel at once: the hold is refunded exactly once (balance $bal)"
else
  bad "double refund race: refunds=$refunds balance=$bal"
fi

# 9. The same Google Play purchase recorded twice at the same moment (app retry and second device): credited once.
"${PSQL[@]}" -d "$DB" -c "select private.set_integration_secret('play_billing', 'k9Qw2Lr7Zp4Xv1Tn8Bs5Hd3Jf6Gm0Ca9Ue2Yi7Ro4Wl1Pq8Nt5Kb3Mc6Vx0Az2'); update public.billing_settings set sandbox_enabled = true; update public.store_products set enabled = true where product_id = 'rentmate_tokens_100';" >/dev/null
before=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M3'")
record() { # $1 seconds to hold
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
set local role anon;
select 'out=' || ((public.billing_record_play_purchase('k9Qw2Lr7Zp4Xv1Tn8Bs5Hd3Jf6Gm0Ca9Ue2Yi7Ro4Wl1Pq8Nt5Kb3Mc6Vx0Az2', '$M3', 'rentmate_tokens_100',
  encode(sha256('race-purchase-token'::bytea), 'hex'), 'GPA.race', 'purchased', true, 1, now(), null))->>'outcome');
select pg_sleep($1);
commit;
SQL
}
record 3 >/tmp/race_s.$$ &
sleep 1
record 0 >/tmp/race_t.$$ || true
wait
after=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M3'")
credits=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.token_ledger where reason = 'token_purchase' and user_id = '$M3'")
if [ "$credits" = "1" ] && [ "$after" = "$((before + 100))" ] && grep -q "out=credited" /tmp/race_s.$$ && grep -q "out=already_recorded" /tmp/race_t.$$; then
  ok "one Play purchase recorded twice at once: credited exactly once (balance $after)"
else
  bad "purchase race: credits=$credits before=$before after=$after first=$(tr '\n' ' ' </tmp/race_s.$$) second=$(tr '\n' ' ' </tmp/race_t.$$)"
fi

# 10. Two settlement job runs at the same moment (two API processes): every finished booking is decided once.
M4=11111111-0000-4000-8000-000000000005
ADM=11111111-0000-4000-8000-000000000006
JOBS_SECRET='Rv3Tq8Lm2Xp7Wz1Kn5Bs9Hd4Jf6Gc0Ya8Ue2Ti7Ro4Wl1Pq8Nv5Kb3Mc6Vx0Az9'
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into auth.users (id, email, aud, role) values
  ('$M4', 'm4@race.test', 'authenticated', 'authenticated'), ('$ADM', 'adm@race.test', 'authenticated', 'authenticated');
insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  values ('$M4', 'Racer', 30, 'friendship', 18, 60), ('$ADM', 'Admin', 30, 'friendship', 18, 60);
update public.profiles set is_tester = true where id = '$M4';
insert into private.user_roles (user_id, role) values ('$ADM', 'admin');
select private.ledger_post('$M4', 500, 'sandbox_grant', 'sandbox', null, 'sandbox-settle-grant');
select private.set_integration_secret('booking_jobs', '$JOBS_SECRET');
SQL
S1=$(as_user "$M4" "$(TREQ '8 days' settle-race-0001)" 0 | grep -o 'id=.*' | sed 's/id=//')
S2=$(as_user "$M4" "$(TREQ '9 days' settle-race-0002)" 0 | grep -o 'id=.*' | sed 's/id=//')
S3=$(as_user "$M4" "$(TREQ '10 days' settle-race-0003)" 0 | grep -o 'id=.*' | sed 's/id=//')
for b in "$S1" "$S2" "$S3"; do as_user "$CM" "select public.booking_respond('$b', 'accept', null);" 0 >/dev/null; done
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
update public.bookings b set starts_at = now() - interval '3 days' - v.k * interval '2 hours',
                             ends_at = now() - interval '3 days' - v.k * interval '2 hours' + interval '1 hour'
from (values ('$S1'::uuid, 0), ('$S2'::uuid, 1), ('$S3'::uuid, 2)) v(id, k) where b.id = v.id;
SQL
# The member confirms S1 and S2; nobody confirms S3 (it must go to review, not settle).
as_user "$M4" "select public.booking_complete('$S1'); select public.booking_complete('$S2');" 0 >/dev/null
settle() { # $1 seconds to hold
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
set local role anon;
select 'out=' || completed || '/' || held_for_review from public.booking_jobs_settle('$JOBS_SECRET', 100);
select pg_sleep($1);
commit;
SQL
}
settle 3 >/tmp/race_u.$$ &
sleep 1
settle 0 >/tmp/race_v.$$ || true
wait
earn=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.creator_booking_earnings where booking_id in ('$S1', '$S2', '$S3')")
settled=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_token_hold_events where event = 'settled' and booking_id in ('$S1', '$S2', '$S3')")
frozen=$("${PSQL[@]}" -d "$DB" -c "select string_agg(status, ',') from public.booking_token_holds where booking_id = '$S3'")
if [ "$earn" = "2" ] && [ "$settled" = "2" ] && [ "$frozen" = "frozen" ] && grep -q "out=2/1" /tmp/race_u.$$ && grep -q "out=0/0" /tmp/race_v.$$; then
  ok "two settlement runs at once: each booking decided once (2 settled, 1 held for review)"
else
  bad "settlement race: earnings=$earn settled=$settled S3=$frozen first=$(tr '\n' ' ' </tmp/race_u.$$) second=$(tr '\n' ' ' </tmp/race_v.$$)"
fi

# 11. Two admins reverse the same disputed settlement at the same moment: the member is refunded once.
as_user "$M4" "select public.booking_dispute('$S1', 'The companion left after five minutes.');" 0 >/dev/null
before=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M4'")
as_user "$ADM" "select public.admin_decide_settled_dispute('$S1', 'reverse', 'Refund after review (first)');" 3 >/tmp/race_w.$$ &
sleep 1
as_user "$ADM" "select public.admin_decide_settled_dispute('$S1', 'reverse', 'Refund after review (second)');" 0 >/tmp/race_x.$$ || true
wait
after=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M4'")
refunds=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.token_ledger where idempotency_key = 'booking_reversal:$S1'")
revs=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_settlement_reversals where booking_id = '$S1'")
if [ "$refunds" = "1" ] && [ "$revs" = "1" ] && [ "$after" = "$((before + 80))" ] && grep -q "Only disputed bookings" /tmp/race_x.$$; then
  ok "two reversals of one settlement at once: refunded once (balance $before -> $after), the second is refused"
else
  bad "reversal race: refunds=$refunds reversals=$revs before=$before after=$after second=$(tr '\n' ' ' </tmp/race_x.$$)"
fi

# ===== Companion withdrawals, payouts and gifts (migrations 20261203100000-20261203112000) =====
PSEC=Pay0uts_Race_Secret-Ab3dEfGhIjKlMnOpQrStUv
VSEC=Ver1f_Race_Secret-Ab3dEfGhIjKlMnOpQrStUvWxY
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
update public.profiles set is_tester = true where id in ('$CM', '$M1');
select private.set_integration_secret('payouts', '$PSEC');
select private.set_integration_secret('verification', '$VSEC');
update public.payout_settings set sandbox_enabled = true, hold_days = 0, min_withdrawal_tokens = 100,
  paise_per_token = 100, rate_approval = 'Concurrency test rate (not a real rate)';
select public.verification_record_result('$VSEC', 'race-gid-0001', '$CM', 'government_id', 'verified', 'vendor_x',
  'race-ref', clock_timestamp(), true, 'female', '1111');
select public.payouts_record_event('$PSEC', 'race-ben-0001', 'beneficiary', 'ben_race_1', 'verified', null, '$CM', '4321');
select private.earnings_post('$CM', 5000, 0, 0, 'gift_earning', 'gift', 'seed', 'race-seed-0001');
SQL

# 12. The same withdrawal request sent twice at the same moment (double tap / retry): one request, one reservation.
WREQ="select 'id=' || public.request_withdrawal(1000, 'race-wd-0001');"
as_user "$CM" "$WREQ" 3 >/tmp/race_pay_a.$$ &
sleep 1
as_user "$CM" "$WREQ" 0 >/tmp/race_pay_b.$$ || true
wait
rows=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.withdrawal_requests where creator_id = '$CM'")
reserved=$("${PSQL[@]}" -d "$DB" -c "select reserved from public.creator_earnings_accounts where creator_id = '$CM'")
wa=$(grep -o 'id=.*' /tmp/race_pay_a.$$ || true)
wb=$(grep -o 'id=.*' /tmp/race_pay_b.$$ || true)
if [ "$rows" = "1" ] && [ "$reserved" = "1000" ] && [ -n "$wa" ] && [ "$wa" = "$wb" ]; then
  ok "simultaneous withdrawal retries with one key: one request, 1000 reserved once, both callers get its id"
else
  bad "withdrawal retry race: rows=$rows reserved=$reserved first=[$wa] second=[$wb] $(tr '\n' ' ' </tmp/race_pay_b.$$)"
fi
WID=${wa#id=}
as_user "$ADM" "select public.admin_decide_withdrawal('$WID', true, 'Approved for the race test');" 0 >/dev/null

# 13. Two payout workers claim at the same moment: the payout is claimed by exactly one.
claim() { # $1 seconds to hold
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
select 'c=' || id from public.payouts_claim('$PSEC', 10);
select pg_sleep($1);
commit;
SQL
}
claim 3 >/tmp/race_pay_c.$$ &
sleep 1
claim 0 >/tmp/race_pay_d.$$ || true
wait
claims=$(cat /tmp/race_pay_c.$$ /tmp/race_pay_d.$$ | grep -c '^c=' || true)
attempts=$("${PSQL[@]}" -d "$DB" -c "select attempts from public.withdrawal_requests where id = '$WID'")
if [ "$claims" = "1" ] && [ "$attempts" = "1" ]; then
  ok "two payout workers at once: the payout is claimed once (skip locked)"
else
  bad "claim race: claims=$claims attempts=$attempts"
fi
"${PSQL[@]}" -d "$DB" -c "select public.payouts_mark_submitted('$PSEC', '$WID', 'po_race_0001')" >/dev/null

# 14. The provider delivers the same "paid" webhook twice at the same moment: paid out once.
event() { # $1 seconds to hold
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
select 'o=' || public.payouts_record_event('$PSEC', 'race-po-paid-0001', 'payout', 'po_race_0001', 'paid');
select pg_sleep($1);
commit;
SQL
}
event 3 >/tmp/race_pay_e.$$ &
sleep 1
event 0 >/tmp/race_pay_f.$$ || true
wait
paid=$("${PSQL[@]}" -d "$DB" -c "select paid_out || '/' || reserved from public.creator_earnings_accounts where creator_id = '$CM'")
entries=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.creator_earnings_ledger where reason = 'withdrawal_paid' and creator_id = '$CM'")
if [ "$paid" = "1000/0" ] && [ "$entries" = "1" ] && grep -q 'o=paid' /tmp/race_pay_e.$$ && grep -q 'o=duplicate' /tmp/race_pay_f.$$; then
  ok "duplicate payout webhooks at once: paid out once, the second delivery is reported as a duplicate"
else
  bad "webhook race: paid/reserved=$paid entries=$entries first=$(tr '\n' ' ' </tmp/race_pay_e.$$) second=$(tr '\n' ' ' </tmp/race_pay_f.$$)"
fi

# 15. The same gift sent twice at the same moment: one gift, one charge, both callers get its id.
MATCH=$("${PSQL[@]}" -d "$DB" -c "insert into public.matches (user_a, user_b) values (least('$M1'::uuid, '$CM'::uuid), greatest('$M1'::uuid, '$CM'::uuid)) returning id")
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
update public.gift_settings set sandbox_enabled = true;
insert into public.gift_catalog_versions (gift_key, name, token_price, commission_pct, active, effective_from, reason,
  proposed_by, status, decided_by, decided_at)
values ('rose', 'Rose', 10, 20, true, now() - interval '1 minute', 'Race test gift', '$M2', 'approved', '$ADM', now());
SQL
before=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M1'")
GIFT="select 'g=' || public.send_gift('rose', '$CM', 'match', '$MATCH', 'race-gift-0001');"
as_user "$M1" "$GIFT" 3 >/tmp/race_pay_g.$$ &
sleep 1
as_user "$M1" "$GIFT" 0 >/tmp/race_pay_h.$$ || true
wait
gifts=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.gift_sends where sender_id = '$M1'")
after=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$M1'")
ga=$(grep -o 'g=.*' /tmp/race_pay_g.$$ || true)
gb=$(grep -o 'g=.*' /tmp/race_pay_h.$$ || true)
if [ "$gifts" = "1" ] && [ "$after" = "$((before - 10))" ] && [ -n "$ga" ] && [ "$ga" = "$gb" ]; then
  ok "simultaneous gift retries with one key: one gift, charged once ($before -> $after), both callers get its id"
else
  bad "gift retry race: gifts=$gifts before=$before after=$after first=[$ga] second=[$gb] $(tr '\n' ' ' </tmp/race_pay_h.$$)"
fi

# 16. A phone number split across two messages sent at the same moment: the rolling contact check must still see the
# first half, so exactly one of the two is refused (contact guard v4).
as_user "$M1" "insert into public.messages (match_id, sender_id, body) values ('$MATCH', '$M1', '98765');" 3 >/tmp/race_pay_i.$$ 2>&1 &
sleep 1
as_user "$M1" "insert into public.messages (match_id, sender_id, body) values ('$MATCH', '$M1', '43210');" 0 >/tmp/race_pay_j.$$ 2>&1 || true
wait
sent=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.messages where match_id = '$MATCH' and body in ('98765', '43210')")
if [ "$sent" = "1" ] && grep -qi "phone" /tmp/race_pay_j.$$; then
  ok "a number split across two simultaneous messages: one is refused, so the halves never both arrive"
else
  bad "split-message race: $sent of 2 halves stored; second session said: $(tr '\n' ' ' </tmp/race_pay_j.$$)"
fi

# 17. Contact guard v7: an unfinished in-app payment sentence and its negative continuation sent at the same moment.
# The lock must make the second send see the first, so the continuation is refused and only the first is stored.
as_user "$CM" "insert into public.messages (match_id, sender_id, body) values ('$MATCH', '$CM', 'direct payment through the app');" 3 >/tmp/race_pay_k.$$ 2>&1 &
sleep 1
as_user "$CM" "insert into public.messages (match_id, sender_id, body) values ('$MATCH', '$CM', 'is way too expensive');" 0 >/tmp/race_pay_l.$$ 2>&1 || true
wait
sent=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.messages where match_id = '$MATCH' and sender_id = '$CM' and body in ('direct payment through the app', 'is way too expensive')")
if [ "$sent" = "1" ] && grep -qi "split across messages" /tmp/race_pay_l.$$; then
  ok "an in-app payment sentence and its negative continuation sent at once: the continuation is refused (v7)"
else
  bad "v7 split race: $sent of 2 stored; second session said: $(tr '\n' ' ' </tmp/race_pay_l.$$)"
fi

# 18. Contact guard v8: the same with sentence punctuation, which version 7 treated as the end of the unit. Sent by M2
# in a fresh match with CM so earlier cases do not join in.
"${PSQL[@]}" -d "$DB" -c "insert into public.matches (user_a, user_b) values (least('$M2'::uuid, '$CM'::uuid), greatest('$M2'::uuid, '$CM'::uuid)) on conflict do nothing" >/dev/null 2>&1 || true
MATCH2=$("${PSQL[@]}" -d "$DB" -c "select id from public.matches where (user_a = '$M2' and user_b = '$CM') or (user_a = '$CM' and user_b = '$M2') limit 1")
if [ -n "$MATCH2" ]; then
  as_user "$M2" "insert into public.messages (match_id, sender_id, body) values ('$MATCH2', '$M2', 'direct payment through the app.');" 3 >/tmp/race_pay_m.$$ 2>&1 &
  sleep 1
  as_user "$M2" "insert into public.messages (match_id, sender_id, body) values ('$MATCH2', '$M2', 'is way too expensive');" 0 >/tmp/race_pay_n.$$ 2>&1 || true
  wait
  sent=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.messages where match_id = '$MATCH2' and sender_id = '$M2'")
  if [ "$sent" = "1" ] && grep -qi "split across messages" /tmp/race_pay_n.$$; then
    ok "a punctuated in-app payment sentence and its continuation sent at once: the continuation is refused (v8)"
  else
    bad "v8 split race: $sent of 2 stored; first: $(tr '\n' ' ' </tmp/race_pay_m.$$) second: $(tr '\n' ' ' </tmp/race_pay_n.$$)"
  fi
else
  bad "v8 split race: could not create a match between M2 and CM"
fi

# 19. Marketplace chat and live chat (migration 20261212090000). The split check takes a per-conversation or per-room
# lock, before row-level security runs. Only the conversation's participants and the room's allowed viewers may take
# it: anyone else (a member claiming another sender, or an outsider writing as themselves) must get 42501 at once,
# without waiting on a lock another connection holds, and the same 42501 whatever the text. A real participant still
# waits for the lock and is refused when the message completes a number split across their own messages.
# Live-room chat has since been closed (20261212100000_live_rooms_closed): its check below proves nobody gets in.
# Live-room outsider: M2, blocked by the host (CM), so not allowed in the room.
ATT=$M2
CONV=33333333-0000-4000-8000-000000000001
STREAM=33333333-0000-4000-8000-000000000002
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into public.conversations (id, member_id, companion_id) values ('$CONV', '$M1', '$CM');
insert into public.conversation_messages (conversation_id, sender_id, body) values ('$CONV', '$M1', '98765');
insert into public.live_providers (key, name, api_endpoint, credential_env, integration_status, permitted_categories,
                                   contract_status, terms_reviewed_at)
select 'livekit', 'LiveKit', 'wss://example.livekit.cloud', 'LIVEKIT', 'testing', array_agg(key), 'negotiating', now()
from public.content_categories where available
on conflict (key) do update set integration_status = 'testing';
insert into public.creators (user_id, stage_name, country_code, categories, status)
select '$CM', 'Host Name', 'IN', array[key], 'approved' from public.content_categories where available limit 1;
insert into public.live_streams (id, creator_id, provider_key, title, category, status, started_at)
select '$STREAM', '$CM', 'livekit', 'Evening', key, 'live', now() from public.content_categories where available limit 1;
insert into public.live_chat_messages (stream_id, sender_id, body) values ('$STREAM', '$M1', '98765');
insert into public.blocks (blocker_id, blocked_id) values ('$CM', '$ATT');
SQL
send_as() { # $1 signed-in user, $2 table, $3 key column, $4 key, $5 sender_id, $6 body, $7 lock_timeout
  psql -X -q -At -d "$DB" 2>&1 <<SQL
\set VERBOSITY sqlstate
begin;
set local role authenticated;
set local lock_timeout = '$7';
select set_config('request.jwt.claims', '{"sub":"$1","role":"authenticated"}', true) is null;
insert into public.$2 ($3, sender_id, body) values ('$4', '$5', '$6');
commit;
SQL
}
hold_lock() { # $1 lock key; held for 3 seconds by another connection
  "${PSQL[@]}" -d "$DB" -c "begin; select pg_advisory_xact_lock(hashtextextended('$1', 0)); select pg_sleep(3); commit;" \
    >/dev/null 2>&1 &
  sleep 1
}
ms_since() { echo $((($(date +%s%N) - $1) / 1000000)); }
for target in "conversation_messages conversation_id $CONV c"; do
  set -- $target
  table=$1 col=$2 key=$3 lock="chat:$4:$3"
  # Without a held lock: the same answer for a guess that completes the victim's number and a neutral one, from a
  # spoofed sender and from an outsider writing as themselves.
  answers=""
  for who in "$M1" "$ATT"; do
    for body in 43210 "hello there"; do
      answers="$answers|$(send_as "$ATT" "$table" "$col" "$key" "$who" "$body" 1500ms | grep ERROR || true)"
    done
  done
  # With the lock held by another connection: neither may wait for it.
  hold_lock "$lock"
  start=$(date +%s%N)
  spoofed=$(send_as "$ATT" "$table" "$col" "$key" "$M1" 43210 1500ms | grep ERROR || true)
  spoofed_ms=$(ms_since "$start")
  start=$(date +%s%N)
  outsider=$(send_as "$ATT" "$table" "$col" "$key" "$ATT" 43210 1500ms | grep ERROR || true)
  outsider_ms=$(ms_since "$start")
  wait || true
  if [ "$answers" = "|ERROR:  42501|ERROR:  42501|ERROR:  42501|ERROR:  42501" ] \
    && [ "$spoofed" = "ERROR:  42501" ] && [ "$outsider" = "ERROR:  42501" ] \
    && [ "$spoofed_ms" -lt 1000 ] && [ "$outsider_ms" -lt 1000 ]; then
    ok "$table: spoofed senders and outsiders get 42501 for every text and never wait on the lock (${spoofed_ms} / ${outsider_ms} ms)"
  else
    bad "$table outsiders: answers '$answers' while locked: spoofed '$spoofed' after ${spoofed_ms} ms, outsider '$outsider' after ${outsider_ms} ms"
  fi
  # The participant (M1) still takes the lock: they wait for it, then the second half of their number is refused.
  hold_lock "$lock"
  start=$(date +%s%N)
  member=$(send_as "$M1" "$table" "$col" "$key" "$M1" 43210 10s | grep ERROR || true)
  member_ms=$(ms_since "$start")
  wait || true
  if [ "$member" = "ERROR:  23514" ] && [ "$member_ms" -ge 1500 ]; then
    ok "$table: a participant waits for the lock (${member_ms} ms) and the split number is refused"
  else
    bad "$table participant: '$member' after ${member_ms} ms (expected 23514 after waiting for the lock)"
  fi
done
# Live-room chat is closed (20261212100000_live_rooms_closed, task 1b): signed-in users have no insert privilege, so
# everyone, a participant included, gets 42501 before any trigger runs, and never waits on a room lock.
answers=""
hold_lock "chat:l:$STREAM"
start=$(date +%s%N)
for who in "$M1" "$ATT"; do
  answers="$answers|$(send_as "$who" live_chat_messages stream_id "$STREAM" "$who" 43210 1500ms | grep ERROR || true)"
  answers="$answers|$(send_as "$ATT" live_chat_messages stream_id "$STREAM" "$M1" "hello there" 1500ms | grep ERROR || true)"
done
live_ms=$(ms_since "$start")
wait || true
if [ "$answers" = "|ERROR:  42501|ERROR:  42501|ERROR:  42501|ERROR:  42501" ] && [ "$live_ms" -lt 1500 ]; then
  ok "live_chat_messages: closed, so everyone (participant, outsider, spoofed sender) gets 42501 at once (${live_ms} ms for 4)"
else
  bad "live_chat_messages closed: answers '$answers' after ${live_ms} ms"
fi

# 21. Account deletion against a token booking at the same moment (20261218090000): the deletion check must see a
# booking that is being made, as companion or as member, and a booking made while a deletion runs must fail cleanly.
CD=11111111-0000-4000-8000-0000000000d1   # companion who tries to delete the account
CE=11111111-0000-4000-8000-0000000000d2   # companion deleted first (case c)
MD=11111111-0000-4000-8000-0000000000d3   # member booking CD
ME=11111111-0000-4000-8000-0000000000d4   # member who tries to delete the account while booking
MF=11111111-0000-4000-8000-0000000000d5   # member booking CE while CE is deleted
DSVC=22222222-0000-4000-8000-0000000000d1
ESVC=22222222-0000-4000-8000-0000000000d2
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into auth.users (id, email, aud, role)
  select u, u::text || '@delrace.test', 'authenticated', 'authenticated' from unnest(array['$CD','$CE','$MD','$ME','$MF']::uuid[]) u;
insert into public.profiles (id, display_name, age, looking_for, age_min, age_max, is_tester)
  select u, 'Racer', 30, 'friendship', 18, 60, true from unnest(array['$CD','$CE','$MD','$ME','$MF']::uuid[]) u;
insert into public.companion_profiles (user_id, headline, city, status, verified)
  values ('$CD', 'Museum walks guide', 'Pune', 'approved', true), ('$CE', 'Food walks guide', 'Pune', 'approved', true);
insert into public.companion_services (id, companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
  values ('$DSVC', '$CD', 'coffee', 'Coffee (tokens)', 'hourly', 500, 80, 60, 120),
         ('$ESVC', '$CE', 'coffee', 'Coffee (tokens)', 'hourly', 500, 80, 60, 120);
insert into public.companion_availability (companion_id, weekday, start_minute, end_minute, timezone)
  select c, d, 0, 1440, 'Asia/Kolkata' from unnest(array['$CD','$CE']::uuid[]) c, generate_series(0, 6) d;
select private.ledger_post(u, 400, 'admin_adjustment', 'test', null, 'delrace-fund-' || u) from unnest(array['$MD','$ME','$MF']::uuid[]) u;
SQL
DREQ() { echo "select 'id=' || public.booking_request_with_tokens('$1', $SLOT + interval '$2', 60, 'Cafe on FC Road', '', '$3');"; }
as_owner() { # $1 sql, $2 seconds to hold the transaction open
  "${PSQL[@]}" -d "$DB" 2>&1 <<SQL
begin;
$1
select pg_sleep($2);
commit;
SQL
}
# a) A member's booking with companion CD is in progress when CD's account is deleted: the deletion waits, then sees
#    the hold and is refused; CD and the booking stay.
as_user "$MD" "$(DREQ "$DSVC" '6 days' delrace-0001)" 3 >/tmp/race_y.$$ &
sleep 1
as_owner "delete from auth.users where id = '$CD';" 0 >/tmp/race_z.$$ || true
wait
held=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_token_holds where companion_id = '$CD' and status = 'held'")
alive=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.profiles where id = '$CD'")
if grep -q "id=" /tmp/race_y.$$ && grep -q "money is in flight: companion_booking_open" /tmp/race_z.$$ && [ "$held" = "1" ] && [ "$alive" = "1" ]; then
  ok "companion deleted during a booking: the deletion waits, sees the new hold and is refused"
else
  bad "companion deletion race: holds=$held profile=$alive booking: $(tr '\n' ' ' </tmp/race_y.$$) deletion: $(tr '\n' ' ' </tmp/race_z.$$)"
fi
# b) The same with the member: ME books CD and deletes the account at the same moment.
as_user "$ME" "$(DREQ "$DSVC" '7 days' delrace-0002)" 3 >/tmp/race_y.$$ &
sleep 1
as_owner "delete from auth.users where id = '$ME';" 0 >/tmp/race_z.$$ || true
wait
held=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_token_holds where member_id = '$ME' and status = 'held'")
alive=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.profiles where id = '$ME'")
if grep -q "id=" /tmp/race_y.$$ && grep -q "money is in flight: booking_tokens_held" /tmp/race_z.$$ && [ "$held" = "1" ] && [ "$alive" = "1" ]; then
  ok "member deleted during their own booking: the deletion waits, sees the hold and is refused"
else
  bad "member deletion race: holds=$held profile=$alive booking: $(tr '\n' ' ' </tmp/race_y.$$) deletion: $(tr '\n' ' ' </tmp/race_z.$$)"
fi
# c) CE's deletion is in progress when MF books CE: the booking waits, then fails; no booking, hold or charge is left.
before=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$MF'")
as_owner "delete from auth.users where id = '$CE';" 3 >/tmp/race_z.$$ &
sleep 1
as_user "$MF" "$(DREQ "$ESVC" '6 days' delrace-0003)" 0 >/tmp/race_y.$$ || true
wait
after=$("${PSQL[@]}" -d "$DB" -c "select balance from public.token_wallets where user_id = '$MF'")
nh=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.booking_token_holds where member_id = '$MF'")
gone=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.profiles where id = '$CE'")
if ! grep -q "id=" /tmp/race_y.$$ && grep -q "ERROR" /tmp/race_y.$$ && [ "$nh" = "0" ] && [ "$before" = "$after" ] && [ "$gone" = "0" ]; then
  ok "booking made while the companion's deletion runs: it fails, nothing is held or charged ($before -> $after)"
else
  bad "booking after deletion: holds=$nh balance $before -> $after profile=$gone booking: $(tr '\n' ' ' </tmp/race_y.$$)"
fi
# d) The narrowest version: a hold is written while holding only the lock every new booking takes on the companion
#    (key share on companion_profiles, from the bookings foreign key). Foreign-key checks are skipped for this owner
#    fixture so nothing else serialises the two sessions; the deletion's own lock must make it wait and refuse.
CG=11111111-0000-4000-8000-0000000000d6
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into auth.users (id, email, aud, role) values ('$CG', 'cg@delrace.test', 'authenticated', 'authenticated');
insert into public.profiles (id, display_name, age, looking_for, age_min, age_max) values ('$CG', 'Racer', 30, 'friendship', 18, 60);
insert into public.companion_profiles (user_id, headline, city, status, verified) values ('$CG', 'Park walks guide', 'Pune', 'approved', true);
SQL
as_owner "select 1 from public.companion_profiles where user_id = '$CG' for key share;
set local session_replication_role = replica;
insert into public.booking_token_holds (booking_id, member_id, companion_id, tokens, status)
  values (gen_random_uuid(), '$MD', '$CG', 80, 'held');" 3 >/tmp/race_y.$$ &
sleep 1
as_owner "delete from auth.users where id = '$CG';" 0 >/tmp/race_z.$$ || true
wait
alive=$("${PSQL[@]}" -d "$DB" -c "select count(*) from public.profiles where id = '$CG'")
if grep -q "money is in flight: companion_booking_open" /tmp/race_z.$$ && [ "$alive" = "1" ]; then
  ok "a hold written under only the companion key-share lock: the deletion waits for it and is refused"
else
  bad "companion lock race: profile=$alive deletion: $(tr '\n' ' ' </tmp/race_z.$$)"
fi

rm -f /tmp/race_pay_[a-n].$$
rm -f /tmp/race_[a-z].$$
exit $fail
