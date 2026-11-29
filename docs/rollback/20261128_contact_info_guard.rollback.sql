-- Rollback for 20261128090000_contact_info_guard.sql. NOT a migration. Removes the contact-detail guard only.
drop trigger if exists reject_contact_info on public.messages;
drop trigger if exists reject_contact_info on public.booking_messages;
drop trigger if exists reject_contact_info on public.likes;
drop trigger if exists reject_contact_info on public.profiles;
drop trigger if exists reject_contact_info on public.companion_profiles;
drop trigger if exists reject_contact_info on public.companion_services;
drop trigger if exists reject_contact_info on public.bookings;
drop function if exists private.reject_contact_info();
drop function if exists private.contact_info(text, boolean);
drop function if exists private.contact_message(text);
