create extension if not exists pg_net with schema extensions;
create or replace function public.notify_booking() returns trigger language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(url := 'https://ozskglxatefgrjrrbhob.supabase.co/functions/v1/notify', body := jsonb_build_object('ref', new.ref), headers := '{"Content-Type":"application/json"}'::jsonb);
  return new;
end $$;
revoke execute on function public.notify_booking() from public, anon, authenticated;
create trigger bookings_notify after insert or update of status, proof_path on public.bookings for each row execute function public.notify_booking();
update public.settings set data = data || '{"notifyEmail":"miguel@premiumsolutions.pt","siteUrl":"https://premiumsolutions-pt.github.io/jnation-2027/"}'::jsonb where id = 1;
