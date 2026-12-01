import { readFileSync, writeFileSync } from "node:fs";
const src = readFileSync("apps/web/src/contactGuard.ts", "utf8");
const v1Start = src.indexOf("export const CONTACT_EXAMPLES:");
const block = src.slice(v1Start, src.indexOf("];", v1Start));
const rows = [...block.matchAll(/\["((?:[^"\\]|\\.)*)", (null|"[a-z]+")\]/g)].map((m) => [
  m[1],
  m[2] === "null" ? null : m[2].slice(1, -1),
]);
const q = (s) => "'" + s.replace(/'/g, "''") + "'";
const values = rows.map(([t, k]) => `    (${q(t)}, ${k ? q(k) : "null"})`).join(",\n");
const sql = `-- Contact-detail guard (migration 20261128090000). Always rolls back. Every result must start with "ok".
-- The examples below are generated from CONTACT_EXAMPLES in apps/web/src/contactGuard.ts (the web test checks that
-- they match), so the database and the apps refuse exactly the same things.
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  m uuid;
  r text := ''; bad text := ''; n bigint; e record;
begin
  for e in select * from (values
${values}
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;
  r := r || case when private.contact_info('Engineer at Paytm', false) is null and private.contact_info('Call 9876543210', false) = 'phone'
                 then 'ok job titles may name employers but not numbers; ' else 'FAIL job mode; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a, b]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a, b]) u;
  insert into public.likes (liker_id, liked_id) values (a, b), (b, a);
  select id into m from public.matches where (user_a = a and user_b = b) or (user_a = b and user_b = a);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'whatsapp me on 98765 43210');
    r := r || 'FAIL number sent in chat; ';
  exception when check_violation then r := r || 'ok phone numbers are refused in chat; ';
  end;
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'add me on insta');
    r := r || 'FAIL app name sent; ';
  exception when check_violation then r := r || 'ok outside apps are refused in chat; ';
  end;
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Coffee at 5:30 near Hauz Khas?');
  select count(*) into n from public.messages where match_id = m;
  r := r || case when n = 1 then 'ok normal messages still send; ' else 'FAIL normal message; ' end;
  begin
    update public.profiles set bio = 'Text me asha@okaxis' where id = a;
    r := r || 'FAIL UPI in bio; ';
  exception when check_violation then r := r || 'ok UPI IDs are refused in profiles; ';
  end;
  update public.profiles set job = 'Product manager at PhonePe' where id = a;
  r := r || 'ok employers can be named in the job title; ';
  begin
    update public.profiles set job = 'DM @asha_pm' where id = a;
    r := r || 'FAIL handle in job; ';
  exception when check_violation then r := r || 'ok handles are refused in job titles; ';
  end;
  reset role;
  -- A row written before this rule (simulated as the owner) must not block unrelated edits.
  alter table public.profiles disable trigger reject_contact_info;
  update public.profiles set bio = 'old bio with 9876543210' where id = b;
  alter table public.profiles enable trigger reject_contact_info;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.profiles set looking_for = 'relationship' where id = b;
  r := r || 'ok older rows do not block unrelated edits; ';
  begin
    update public.profiles set bio = 'new bio, call 9876543210' where id = b;
    r := r || 'FAIL changed bio with number; ';
  exception when check_violation then r := r || 'ok changing the text re-checks it; ';
  end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
`;
writeFileSync("supabase/tests/contact_info_guard.sql", sql);
console.log(rows.length, "examples");

// ===== Version 2 (migration 20261128120000): every example, the per-kind messages, and every guarded table. =====
const blockV2 = src.slice(
  src.indexOf("CONTACT_EXAMPLES_V2:"),
  src.indexOf("];", src.indexOf("CONTACT_EXAMPLES_V2:")),
);
const rowsV2 = [...blockV2.matchAll(/\["((?:[^"\\]|\\.)*)", (null|"[a-z]+")\]/g)].map((m) => [
  m[1],
  m[2] === "null" ? null : m[2].slice(1, -1),
]);
const msgBlock = src.slice(
  src.indexOf("CONTACT_MESSAGES:"),
  src.indexOf("};", src.indexOf("CONTACT_MESSAGES:")),
);
const messages = [...msgBlock.matchAll(/(\w+):\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1], m[2]]);
const valuesV2 = [...rows, ...rowsV2].map(([t, k]) => `    (${q(t)}, ${k ? q(k) : "null"})`).join(",\n");
const msgValues = messages.map(([k, m]) => `    (${q(k)}, ${q(m)})`).join(",\n");
const sqlV2 = `-- Contact-detail guard version 2 (migration 20261128120000). Always rolls back. Every result must start with "ok".
-- Generated by scripts/gen-contact-guard-test.mjs from CONTACT_EXAMPLES, CONTACT_EXAMPLES_V2 and CONTACT_MESSAGES in
-- apps/web/src/contactGuard.ts (the web test checks that they match), so the database and the apps agree.
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  m uuid;
  svc uuid;
  r text := ''; bad text := ''; n bigint; e record; st text; dt text;
  email_msg text := private.contact_message('email');
begin
  for e in select * from (values
${valuesV2}
  ) as x(t, k) loop
    if private.contact_info(e.t) is distinct from e.k then
      bad := bad || format('[%s => %s, expected %s] ', e.t, coalesce(private.contact_info(e.t), 'null'), coalesce(e.k, 'null'));
    end if;
  end loop;
  r := r || case when bad = '' then 'ok all ${rows.length + rowsV2.length} shared examples agree with the app rules; ' else 'FAIL ' || bad || '; ' end;
  bad := '';
  for e in select * from (values
${msgValues}
  ) as x(k, msg) loop
    if private.contact_message(e.k) is distinct from e.msg then bad := bad || e.k || ' '; end if;
  end loop;
  r := r || case when bad = '' then 'ok each kind has the same message as the apps; ' else 'FAIL messages ' || bad || '; ' end;
  r := r || case when private.contact_info('Engineer at Paytm', false) is null and private.contact_info('Call ९८७६५४३२१०', false) = 'phone'
                 then 'ok job titles may name employers but not numbers in any script; ' else 'FAIL job mode; ' end;

  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@contact2.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a, b]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a, b]) u;
  insert into public.likes (liker_id, liked_id) values (b, a);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  begin
    insert into public.likes (liker_id, liked_id, is_super, message) values (a, b, true, 'abc at gmail dot com');
    r := r || 'FAIL email in a like note; ';
  exception when check_violation then
    get stacked diagnostics st = message_text, dt = pg_exception_detail;
    r := r || case when dt = 'contact:email' and st = email_msg
                   then 'ok like notes are checked and say what was found; ' else 'FAIL like note detail ' || dt || '; ' end;
  end;
  insert into public.likes (liker_id, liked_id, is_super, message) values (a, b, true, 'Sorry about the no-show last time, coffee?');
  select id into m from public.matches where (user_a = a and user_b = b) or (user_a = b and user_b = a);
  r := r || case when m is not null then 'ok an ordinary like note with "no-show" is sent; ' else 'FAIL like note refused; ' end;
  begin
    insert into public.messages (match_id, sender_id, body) values (m, a, 'mera ९८७६५४३२१० hai');
    r := r || 'FAIL Devanagari number in chat; ';
  exception when check_violation then r := r || 'ok Devanagari digits are refused in chat; ';
  end;
  insert into public.messages (match_id, sender_id, body) values (m, a, 'Rates 1500 2000 2500 3000, call me. In the evening?');
  r := r || 'ok price lists and ordinary sentences still send; ';
  begin
    update public.profiles set bio = 'find me: example dot com' where id = a;
    r := r || 'FAIL spelled link in bio; ';
  exception when check_violation then
    get stacked diagnostics dt = pg_exception_detail;
    r := r || case when dt = 'contact:link' then 'ok spelled-out links are refused in profiles; ' else 'FAIL bio detail ' || dt || '; ' end;
  end;
  update public.profiles set job = 'Product manager at PhonePe' where id = a;
  r := r || 'ok employers can still be named in the job title; ';
  reset role;

  -- Companion text: profile and services (as the companion, after approval, the way the apps write them).
  insert into private.user_roles (user_id, role) values (b, 'admin');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  begin
    insert into public.companion_profiles (user_id, headline, city, area, about)
      values (a, 'Friendly city guide', 'Delhi', 'Saket', 'Ping me on 98765, 43210');
    r := r || 'FAIL comma-split number in companion profile; ';
  exception when check_violation then r := r || 'ok comma-separated numbers are refused in companion profiles; ';
  end;
  insert into public.companion_profiles (user_id, headline, city, area, about)
    values (a, 'Friendly city guide', 'Delhi', 'Saket', 'Museum walks, 2 hours, from 1500 to 2500 tokens');
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(a, 'approved', true, 'Identity and age checked');
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  begin
    insert into public.companion_services (companion_id, category, title, pricing, price_inr, min_minutes, max_minutes, description)
      values (a, 'coffee', 'Coffee chat', 'hourly', 900, 60, 120, 'Book me directly: asha[at]yahoo[dot]in');
    r := r || 'FAIL spelled email in a service; ';
  exception when check_violation then r := r || 'ok companion services are checked; ';
  end;
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, min_minutes, max_minutes, description)
    values (a, 'coffee', 'Coffee chat', 'hourly', 900, 60, 120, 'Rates 1500 2000 2500 3000 by length') returning id into svc;
  r := r || case when svc is not null then 'ok a service with a price list is saved; ' else 'FAIL service; ' end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
`;
writeFileSync("supabase/tests/contact_guard_v2.sql", sqlV2);
console.log(rows.length + rowsV2.length, "examples in version 2");
