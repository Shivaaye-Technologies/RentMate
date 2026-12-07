#!/usr/bin/env bash
# High-volume race tests for the contact guard's split check (contact guard v9/v10) through the real booking-chat triggers
# on a real, disposable PostgreSQL server. PGlite has one connection and cannot run these.
#
# Usage: PGHOST=... PGPORT=... PGUSER=... [PGPASSWORD=...] [RACE_TRIALS=300] scripts/test-contact-race.sh
# It creates and drops its own database (rentmate_contact_race_<pid>). Never point it at staging or production.
#
# Every trial sends two fragments from two connections at the same moment, with no artificial delay ("plain"), and
# in "barrier" trials from two transactions that are already open and insert at the same instant (the order that broke
# version 8: transaction start before the lock). Then it checks:
#   1. two halves of a phone number are never both stored as "98765", "43210" (stored the other way round they read
#      "43210 98765", which is also what sending them one after the other in that order allows);
#   2. "pay me" and "directly" are both stored only in the order "directly", "pay me" (which reads as nothing);
#   3. the stored order (created_at) equals the order in which the guard checked the messages (a test-only sequence
#      taken inside the same lock, after the guard ran);
#   4. the split check still works afterwards: "98765" then "43210" sent one after the other is refused;
#   5. (v10) whatever was stored, the member's stored messages read together in stored order are never a contact detail
#      (private.contact_info_joined), for every fragment set: punctuation, emoji and keycap separators ("98765:"
#      "43210", "98765*" "*43210", keycaps), a word split mid-word ("pay me di" "rectly") and three-way fragments
#      ("9876" "5 . 4321" "0") sent at the same moment.
set -euo pipefail
cd "$(dirname "$0")/.."

TRIALS="${RACE_TRIALS:-300}"
DB="rentmate_contact_race_$$"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
cleanup() { "${PSQL[@]}" -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

"${PSQL[@]}" -d postgres -c "create database $DB"
{
  sed -E "s/^create role ([a-z_]+) nologin;/do \$\$ begin create role \1 nologin; exception when duplicate_object then null; end \$\$;/" \
    supabase/tests/supabase_stubs.sql
  for f in supabase/migrations/*.sql; do cat "$f"; echo; done
} | "${PSQL[@]}" -d "$DB" >/dev/null 2>&1
echo "Migrations applied to a fresh PostgreSQL $("${PSQL[@]}" -d "$DB" -c 'show server_version')."

CM=33333333-0000-4000-8000-000000000001
MB=33333333-0000-4000-8000-000000000002
SVC=44444444-0000-4000-8000-000000000001
"${PSQL[@]}" -d "$DB" >/dev/null <<SQL
insert into auth.users (id, email, aud, role) values
  ('$CM', 'cm@contact-race.test', 'authenticated', 'authenticated'),
  ('$MB', 'mb@contact-race.test', 'authenticated', 'authenticated');
insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select id, 'Racer', 30, 'friendship', 18, 60 from auth.users where email like '%@contact-race.test';
insert into public.companion_profiles (user_id, headline, city, status, verified)
  values ('$CM', 'City walks guide', 'Pune', 'approved', true);
insert into public.companion_services (id, companion_id, category, title, pricing, price_inr, min_minutes, max_minutes)
  values ('$SVC', '$CM', 'coffee', 'Coffee chat', 'hourly', 500, 60, 120);
insert into public.companion_availability (companion_id, weekday, start_minute, end_minute, timezone)
  select '$CM', d, 0, 1440, 'Asia/Kolkata' from generate_series(0, 6) d;

-- Test-only helpers (this database only).
create schema race;
create table race.bookings (n int primary key, id uuid);
create sequence race.checked;
create table race.seen (message_id uuid primary key, checked bigint not null);
-- Runs after the guard, inside the same conversation lock: the order in which messages were checked and stored.
create function race.note() returns trigger language plpgsql security definer set search_path = '' as \$\$
begin insert into race.seen values (new.id, nextval('race.checked')); return new; end \$\$;
create trigger zz_race_note after insert on public.booking_messages for each row execute function race.note();
create function race.send(who uuid, bk int, body text) returns text language plpgsql as \$\$
declare b uuid := (select id from race.bookings where n = bk);
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.booking_messages (booking_id, body) values (b, body);
  exception
    when check_violation then reset role; return 'refused';
    when others then reset role; return 'error: ' || sqlerrm;
  end;
  reset role; return 'sent';
end \$\$;
create function race.reset(bk int) returns void language plpgsql as \$\$
begin
  set local session_replication_role = replica;
  -- All race bookings, so the 20-messages-a-minute limit never interferes.
  delete from public.booking_messages where booking_id in (select id from race.bookings);
end \$\$;
SQL

for n in 1 2 3 4; do
  id=$("${PSQL[@]}" -d "$DB" <<SQL | grep -E '^[0-9a-f-]{36}$'
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$MB","role":"authenticated"}', true) is null;
select public.booking_request('$SVC',
  (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '$((n + 4)) days 11 hours') at time zone 'Asia/Kolkata',
  60, 'Cafe', '', 'contact-race-$n-000000');
commit;
SQL
)
  "${PSQL[@]}" -d "$DB" -c "insert into race.bookings values ($n, '$id')"
done

send() { "${PSQL[@]}" -d "$DB" -c "select race.send('$1', $2, \$q\$$3\$q\$)"; }
# Barrier mode: open the transaction, wait for the shared instant, then insert.
send_at() {
  "${PSQL[@]}" -d "$DB" -c "begin" -c "select pg_sleep_until('$4'::timestamptz) is null" \
    -c "select race.send('$1', $2, \$q\$$3\$q\$)" -c "commit" | grep -E '^(sent|refused|error.*)$'
}
stored() {
  "${PSQL[@]}" -d "$DB" -c "select coalesce(string_agg(m.body, '|' order by m.created_at), '') from public.booking_messages m
    where m.booking_id = (select id from race.bookings where n = $1) and m.kind = 'text'"
}
order_ok() {
  "${PSQL[@]}" -d "$DB" -c "select count(*) = 0 from (
      select s.checked, lag(s.checked) over (order by m.created_at, m.id) prev
      from public.booking_messages m join race.seen s on s.message_id = m.id
      where m.booking_id = (select id from race.bookings where n = $1)) x where prev > checked"
}

fail=0
declare -A count
note() { count[$1]=$((${count[$1]:-0} + 1)); }
KEY5=$(printf '9\xef\xb8\x8f\xe2\x83\xa38\xef\xb8\x8f\xe2\x83\xa37\xef\xb8\x8f\xe2\x83\xa36\xef\xb8\x8f\xe2\x83\xa35\xef\xb8\x8f\xe2\x83\xa3')
KEY0=$(printf '4\xef\xb8\x8f\xe2\x83\xa33\xef\xb8\x8f\xe2\x83\xa32\xef\xb8\x8f\xe2\x83\xa31\xef\xb8\x8f\xe2\x83\xa30\xef\xb8\x8f\xe2\x83\xa3')
joined_clean() { # 5. the member's stored messages, read together in stored order, are not a contact detail
  # Two readings: the guard's own, and (seventh review) an independent one that does not use the guard: the digits of
  # the stored messages in order must not contain a mobile number. A weakened guard cannot pass the second.
  "${PSQL[@]}" -d "$DB" -c "select private.contact_info_joined(coalesce(string_agg(private.contact_normalise(m.body), chr(31)
      order by m.created_at, m.id), '')) is null
      and regexp_replace(coalesce(string_agg(m.body, '' order by m.created_at, m.id), ''), '[^0-9]', '', 'g') !~ '[6-9][0-9]{9}'
    from public.booking_messages m
    where m.booking_id = (select id from race.bookings where n = $1) and m.kind = 'text' and m.sender_id = '$MB'"
}
for ((i = 1; i <= TRIALS; i++)); do
  bk=$((i % 4 + 1))
  c=""
  case $((i % 12)) in
    0 | 1) a="98765"; b="43210" ;;
    2 | 3) a="pay me"; b="directly" ;;
    4 | 5) a="cross"; b="cross" ;;
    6) a="98765:"; b="43210" ;;
    7) a="98765*"; b="*43210" ;;
    8) a="$KEY5"; b="$KEY0" ;;
    9) a="pay me di"; b="rectly" ;;
    10) a="9876"; b="5 . 4321"; c="0" ;;
    *) a="98765 :)"; b="43210" ;;
  esac
  "${PSQL[@]}" -d "$DB" -c "select race.reset($bk)" >/dev/null
  if [ "$a" = cross ]; then
    # Both participants at once: the member's second half and the companion's reply race. The reply never hides the
    # split, whichever is stored first.
    mode=cross
    send "$MB" "$bk" "98765" >/dev/null
    ra=$(mktemp); rb=$(mktemp)
    send "$CM" "$bk" "ok?" >"$ra" & send "$MB" "$bk" "43210" >"$rb" & wait
    sa=$(cat "$ra"); sb=$(cat "$rb"); rm -f "$ra" "$rb"
    note "cross trials"
    case "$sa $sb" in *error*) echo "FAIL trial $i (cross): unexpected error: $sa / $sb"; fail=1 ;; esac
    [ "$sb" = sent ] && { echo "FAIL trial $i (cross): second half sent around the reply: $(stored "$bk")"; fail=1; }
    [ "$(order_ok "$bk")" != t ] && { echo "FAIL trial $i (cross): stored order differs from checked order"; fail=1; }
    continue
  elif (((i / 12) % 2)); then
    mode=plain
    ra=$(mktemp); rb=$(mktemp); rc=$(mktemp)
    send "$MB" "$bk" "$a" >"$ra" & send "$MB" "$bk" "$b" >"$rb" &
    if [ -n "$c" ]; then send "$MB" "$bk" "$c" >"$rc" & fi
    wait
  else
    mode=barrier
    at=$("${PSQL[@]}" -d "$DB" -c "select (clock_timestamp() + interval '300 milliseconds')::text")
    ra=$(mktemp); rb=$(mktemp); rc=$(mktemp)
    send_at "$MB" "$bk" "$a" "$at" >"$ra" & send_at "$MB" "$bk" "$b" "$at" >"$rb" &
    if [ -n "$c" ]; then send_at "$MB" "$bk" "$c" "$at" >"$rc" & fi
    wait
  fi
  sa=$(cat "$ra"); sb=$(cat "$rb"); sc=$(cat "$rc"); rm -f "$ra" "$rb" "$rc"
  case "$sc" in *error*) echo "FAIL trial $i ($mode): unexpected error: $sc"; fail=1 ;; esac
  if [ "$(joined_clean "$bk")" != t ]; then echo "FAIL trial $i ($mode): stored messages read together as a contact detail: $(stored "$bk")"; fail=1; fi
  s=$(stored "$bk")
  note "$mode trials"
  case "$sa $sb" in *error*) echo "FAIL trial $i ($mode): unexpected error: $sa / $sb"; fail=1 ;; esac
  [ "$sa" = sent ] && [ "$sb" = sent ] && note "$mode both sent ($s)"
  if [ "$s" = "98765|43210" ]; then echo "FAIL trial $i ($mode): both phone halves stored in order: $s"; fail=1; fi
  if [ "$s" = "pay me|directly" ]; then echo "FAIL trial $i ($mode): stored 'pay me|directly'"; fail=1; fi
  if [ "$(order_ok "$bk")" != t ]; then echo "FAIL trial $i ($mode): stored order differs from checked order"; fail=1; fi
  # 4. Sequential attempts afterwards.
  r1=$(send "$MB" "$bk" "11111")
  r2=$(send "$MB" "$bk" "98765")
  r3=$(send "$MB" "$bk" "43210")
  case "$r1 $r2 $r3" in *error*) echo "FAIL trial $i ($mode): unexpected error: $r1 / $r2 / $r3"; fail=1 ;; esac
  if [ "$r3" != refused ]; then echo "FAIL trial $i ($mode): sequential split phone after the race: $r1 $r2 $r3 ($(stored "$bk"))"; fail=1; fi
done

for k in "${!count[@]}"; do echo "     $k: ${count[$k]}"; done | sort
if [ "$fail" -eq 0 ]; then echo "ok   contact race: $TRIALS trials, no phone halves stored together, no 'pay me|directly', stored messages never read as a contact detail, stored order = checked order, split check intact"; fi
exit "$fail"
